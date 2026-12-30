"""Subscription/entitlement tests.

Unlike test_quicksell_api.py, these don't need a running server or a real
MongoDB: they drive the FastAPI app in-process via TestClient, against
mongomock-motor (an in-memory stand-in for Motor). That's deliberate --
plan enforcement is pure backend logic with no external dependency (Apple
and Google are only involved once a real purchase needs verifying), so it
shouldn't need a live stack to test.
"""
import asyncio
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from mongomock_motor import AsyncMongoMockClient

import server


@pytest.fixture
def client():
    server.client = AsyncMongoMockClient()
    server.db = server.client[f"quicksell_test_{id(object())}"]
    return TestClient(server.app)


def _signup(client, mobile):
    r = client.post("/api/auth/verify-otp", json={"mobile_number": mobile, "code": "123456"})
    assert r.status_code == 200, r.text
    body = r.json()
    return body["token"], body["user"]


def _auth(token):
    return {"Authorization": f"Bearer {token}"}


def _set_plan(plan, mobile, status="active", days_left=300):
    period_end = (datetime.now(timezone.utc) + timedelta(days=days_left)).isoformat()
    return server.db.users.update_one(
        {"mobile_number": mobile},
        {"$set": {"subscription.plan": plan, "subscription.status": status, "subscription.period_end": period_end}},
    )


class TestFreeTrial:
    def test_signup_auto_enrolls_free_trial(self, client):
        token, user = _signup(client, "+911111111111")
        sub = user["subscription"]
        assert sub["plan"] == "free"
        assert sub["active"] is True
        assert sub["days_left"] == 10

    def test_unlimited_products_during_trial(self, client):
        token, _ = _signup(client, "+911111111112")
        for i in range(5):
            r = client.post("/api/products", json={"title": f"P{i}", "price": 10.0}, headers=_auth(token))
            assert r.status_code == 200, r.text

    def test_expired_trial_blocks_new_products(self, client):
        mobile = "+911111111113"
        token, _ = _signup(client, mobile)
        asyncio.get_event_loop().run_until_complete(
            server.db.users.update_one(
                {"mobile_number": mobile},
                {"$set": {"subscription.period_end": (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()}},
            )
        )
        r = client.post("/api/products", json={"title": "late", "price": 1.0}, headers=_auth(token))
        assert r.status_code == 402

    def test_expired_trial_shuts_off_storefront(self, client):
        mobile = "+911111111114"
        token, _ = _signup(client, mobile)
        client.post("/api/handles/claim", json={"handle": "expiredshop"}, headers=_auth(token))
        asyncio.get_event_loop().run_until_complete(
            server.db.users.update_one(
                {"mobile_number": mobile},
                {"$set": {"subscription.period_end": (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()}},
            )
        )
        assert client.get("/api/storefront/expiredshop").status_code == 503
        assert client.get("/api/shop/expiredshop").status_code == 503


class TestPaidPlans:
    def test_standard_plan_product_limit(self, client):
        mobile = "+912222222221"
        token, _ = _signup(client, mobile)
        asyncio.get_event_loop().run_until_complete(_set_plan("standard", mobile))
        r = client.get("/api/billing/me", headers=_auth(token))
        assert r.json()["product_limit"] == 100

    def test_business_plan_blocks_past_cap_but_stays_usable(self, client):
        mobile = "+912222222222"
        token, _ = _signup(client, mobile)
        loop = asyncio.get_event_loop()
        loop.run_until_complete(_set_plan("business", mobile))
        user = loop.run_until_complete(server.db.users.find_one({"mobile_number": mobile}))

        async def seed(n):
            for i in range(n):
                await server.db.products.insert_one({"id": f"p{i}", "seller_id": user["id"], "title": "x", "price": 1})

        loop.run_until_complete(seed(500))
        r = client.post("/api/products", json={"title": "over cap", "price": 1.0}, headers=_auth(token))
        assert r.status_code == 402
        # Everything else about the account keeps working past the cap.
        # limit is capped at 200 per page server-side; total still reports
        # the real count regardless of page size.
        r = client.get("/api/products", params={"limit": 200}, headers=_auth(token))
        assert r.status_code == 200
        assert r.json()["total"] == 500
        assert len(r.json()["items"]) == 200

    def test_visitor_analytics_gated_by_plan(self, client):
        mobile = "+912222222223"
        token, _ = _signup(client, mobile)
        loop = asyncio.get_event_loop()

        loop.run_until_complete(_set_plan("standard", mobile))
        assert client.get("/api/visitors", headers=_auth(token)).status_code == 402

        loop.run_until_complete(_set_plan("business", mobile))
        client.post("/api/handles/claim", json={"handle": "bizplan"}, headers=_auth(token))
        user = loop.run_until_complete(server.db.users.find_one({"mobile_number": mobile}))

        async def seed_visitors(n):
            for i in range(n):
                await server.db.visitors.insert_one({
                    "id": f"v{i}", "seller_id": user["id"], "name": f"V{i}",
                    "created_at": datetime.now(timezone.utc).isoformat(),
                })

        loop.run_until_complete(seed_visitors(80))
        r = client.get("/api/visitors", headers=_auth(token))
        assert r.status_code == 200 and len(r.json()) == 50  # Business: limited history

        loop.run_until_complete(_set_plan("enterprise", mobile))
        r = client.get("/api/visitors", headers=_auth(token))
        assert r.status_code == 200 and len(r.json()) == 80  # Enterprise: full history


class TestBillingEndpoints:
    def test_plans_catalogue(self, client):
        r = client.get("/api/billing/plans")
        catalog = r.json()
        assert catalog["standard"]["product_limit"] == 100
        assert catalog["business"]["product_limit"] == 500
        assert catalog["enterprise"]["product_limit"] == 2000
        assert "visitor_analytics" in catalog["enterprise"]["extras"]

    def test_apple_verify_rejects_malformed_transaction(self, client):
        token, _ = _signup(client, "+913333333331")
        r = client.post("/api/billing/apple/verify", json={"signed_transaction": "not-a-jws"}, headers=_auth(token))
        assert r.status_code == 400

    def test_google_verify_fails_cleanly_when_unconfigured(self, client):
        token, _ = _signup(client, "+913333333332")
        r = client.post("/api/billing/google/verify", json={"purchase_token": "tok"}, headers=_auth(token))
        assert r.status_code == 400

    def test_apple_webhook_rejects_malformed_payload(self, client):
        r = client.post("/api/billing/apple/notifications", json={"signedPayload": "bad"})
        assert r.status_code == 400

    def test_google_webhook_ignores_test_notification(self, client):
        import base64
        import json as j

        payload = base64.b64encode(j.dumps({"testNotification": {"version": "1.0"}}).encode()).decode()
        r = client.post("/api/billing/google/notifications", json={"message": {"data": payload}})
        assert r.status_code == 200


class TestDevSubscribe:
    def test_dev_subscribe_grants_plan_instantly(self, client):
        token, _ = _signup(client, "+914444444441")
        r = client.post("/api/billing/dev/subscribe", json={"plan": "enterprise"}, headers=_auth(token))
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["plan"] == "enterprise"
        assert body["active"] is True
        assert body["product_limit"] == 2000

    def test_dev_subscribe_rejects_unknown_plan(self, client):
        token, _ = _signup(client, "+914444444442")
        r = client.post("/api/billing/dev/subscribe", json={"plan": "bogus"}, headers=_auth(token))
        assert r.status_code == 400

    def test_dev_subscribe_blocked_in_production(self, client, monkeypatch):
        token, _ = _signup(client, "+914444444443")
        monkeypatch.setattr(server.config, "IS_PRODUCTION", True)
        r = client.post("/api/billing/dev/subscribe", json={"plan": "standard"}, headers=_auth(token))
        assert r.status_code == 403

    def test_billing_me_reports_dev_mode_flag(self, client):
        token, _ = _signup(client, "+914444444444")
        r = client.get("/api/billing/me", headers=_auth(token))
        assert r.json()["dev_mode"] is True


class TestPlanEnded:
    """The account is read-only until renewed, and nothing in it is lost."""

    def _seller(self, client, mobile="+919100000001"):
        body = client.post("/api/auth/verify-otp", json={"mobile_number": mobile, "code": "123456"}).json()
        h = _auth(body["token"])
        client.post("/api/handles/claim", json={"handle": "zee" + mobile[-1]}, headers=h)
        p = client.post("/api/products", json={"title": "Car", "price": 10}, headers=h).json()
        return body["user"]["id"], h, p["id"]

    def _end(self, uid, days=1):
        end = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
        asyncio.new_event_loop().run_until_complete(
            server.db.users.update_one({"id": uid}, {"$set": {"subscription.period_end": end}}))

    def test_nothing_can_be_changed_until_renewed(self, client):
        uid, h, pid = self._seller(client)
        self._end(uid)
        changes = [
            ("POST", "products", {"title": "B", "price": 1}), ("PUT", f"products/{pid}", {"title": "New", "price": 1}),
            ("PUT", f"products/{pid}/stock", {"stock_qty": 1}), ("DELETE", f"products/{pid}", None),
            ("POST", "products/import", {"csv": "title,price\nA,1", "dry_run": True}), ("POST", "groups", {"name": "g"}),
            ("PUT", "me/shop", {"title": "New"}), ("POST", "discounts", {"code": "A10", "kind": "percent", "value": 5}),
            ("POST", "uploads/presign", {"filename": "a.jpg"}), ("POST", "team/invite", {}), ("POST", "handles/claim", {"handle": "other"}),
            ("PUT", "orders/x/status", {"status": "Accepted"}),
        ]
        for method, path, body in changes:
            assert client.request(method, f"/api/{path}", json=body, headers=h).status_code == 402, path
        for path in ("me", "products", "orders", "groups", "billing/me", "notifications", f"products/{pid}"):
            assert client.get(f"/api/{path}", headers=h).status_code == 200, path
        assert client.post("/api/auth/set-pin", json={"pin": "1234"}, headers=h).status_code == 200
        assert client.post("/api/exports", json={"kind": "orders"}, headers=h).status_code == 200
        assert client.get("/api/shop/zee1").status_code == 503

        r = client.put(f"/api/admin/sellers/{uid}/subscription", json={"plan": "standard"}, headers={"x-admin-pin": "0000"})
        assert r.status_code == 200
        assert client.put(f"/api/products/{pid}", json={"title": "New", "price": 1}, headers=h).status_code == 200
        assert client.get("/api/shop/zee1").status_code == 200

    def test_can_still_pay_or_leave(self, client):
        uid, h, _ = self._seller(client)
        self._end(uid)
        assert client.post("/api/billing/upi/request", json={"plan": "standard", "utr_ref": "UTR123456"}, headers=h).status_code != 402
        r = client.request("DELETE", "/api/me", json={"confirm_mobile_number": "+919100000001"}, headers=h)
        assert r.status_code == 200

    def test_can_finish_signing_up(self, client):
        body = client.post("/api/auth/verify-otp", json={"mobile_number": "+919100000009", "code": "123456"}).json()
        self._end(body["user"]["id"])
        assert client.post("/api/handles/claim", json={"handle": "late"}, headers=_auth(body["token"])).status_code == 200

    def test_admin_finds_dormant_accounts(self, client):
        a, _, _ = self._seller(client, "+919100000001")
        b, h, _ = self._seller(client, "+919100000002")
        self._seller(client, "+919100000003")
        self._end(a, 100), self._end(b, 40)
        admin = {"x-admin-pin": "0000"}
        find = lambda d: [s["id"] for s in client.get(f"/api/admin/sellers?ended_days={d}", headers=admin).json()["sellers"]]
        assert (find(0), find(90), find(180)) == ([a, b], [a], [])
        assert client.get("/api/admin/stats", headers=admin).json()["plan_ended"] == 2
        assert client.get(f"/api/admin/sellers/{b}", headers=admin).json()["last_seen_at"]
