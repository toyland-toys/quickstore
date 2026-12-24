"""Admin seller-management tests: listing, detail, plan override, and the
cascading delete used to free up a mobile number for re-testing.

Same in-process approach as test_subscriptions.py (TestClient + mongomock-motor,
no live server or real MongoDB needed).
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
    server.db = server.client[f"quicksell_admin_test_{id(object())}"]
    return TestClient(server.app)


def _admin_headers():
    return {"x-admin-pin": "0000"}  # default admin PIN, see get_settings()


def _signup(client, mobile):
    r = client.post("/api/auth/verify-otp", json={"mobile_number": mobile, "code": "123456"})
    assert r.status_code == 200, r.text
    return r.json()


class TestAdminAuth:
    def test_sellers_list_requires_admin_pin(self, client):
        r = client.get("/api/admin/sellers")
        assert r.status_code == 401

    def test_wrong_admin_pin_rejected(self, client):
        r = client.get("/api/admin/sellers", headers={"x-admin-pin": "9999"})
        assert r.status_code == 401


class TestAdminSellerList:
    def test_list_and_search(self, client):
        _signup(client, "+915551110001")
        _signup(client, "+915551110002")
        r = client.get("/api/admin/sellers", headers=_admin_headers())
        assert r.status_code == 200
        body = r.json()
        assert body["total"] == 2
        assert len(body["sellers"]) == 2

        r = client.get("/api/admin/sellers", params={"q": "0001"}, headers=_admin_headers())
        assert r.json()["total"] == 1

    def test_seller_detail_includes_counts(self, client):
        body = _signup(client, "+915551110003")
        token = body["token"]
        seller_id = body["user"]["id"]
        client.post("/api/products", json={"title": "P1", "price": 1.0}, headers={"Authorization": f"Bearer {token}"})
        client.post("/api/products", json={"title": "P2", "price": 1.0}, headers={"Authorization": f"Bearer {token}"})

        r = client.get(f"/api/admin/sellers/{seller_id}", headers=_admin_headers())
        assert r.status_code == 200
        assert r.json()["counts"]["products"] == 2

    def test_unknown_seller_404(self, client):
        r = client.get("/api/admin/sellers/does-not-exist", headers=_admin_headers())
        assert r.status_code == 404

    def test_filter_by_plan(self, client):
        free_seller = _signup(client, "+915551110010")
        std_seller = _signup(client, "+915551110011")
        client.put(
            f"/api/admin/sellers/{std_seller['user']['id']}/subscription", json={"plan": "standard"}, headers=_admin_headers()
        )
        r = client.get("/api/admin/sellers", params={"plan": "standard"}, headers=_admin_headers())
        assert r.status_code == 200
        assert r.json()["total"] == 1
        assert r.json()["sellers"][0]["id"] == std_seller["user"]["id"]

    def test_filter_by_expiring_within_days(self, client):
        soon_seller = _signup(client, "+915551110012")
        far_seller = _signup(client, "+915551110013")
        client.put(
            f"/api/admin/sellers/{soon_seller['user']['id']}/subscription",
            json={"plan": "standard", "days": 10}, headers=_admin_headers(),
        )
        client.put(
            f"/api/admin/sellers/{far_seller['user']['id']}/subscription",
            json={"plan": "standard", "days": 300}, headers=_admin_headers(),
        )
        r = client.get("/api/admin/sellers", params={"expiring_within_days": 30}, headers=_admin_headers())
        assert r.status_code == 200
        ids = [s["id"] for s in r.json()["sellers"]]
        assert soon_seller["user"]["id"] in ids
        assert far_seller["user"]["id"] not in ids


class TestAdminPlanOverride:
    def test_admin_can_set_any_plan_regardless_of_app_env(self, client, monkeypatch):
        body = _signup(client, "+915551110004")
        seller_id = body["user"]["id"]
        monkeypatch.setattr(server.config, "IS_PRODUCTION", True)  # dev-subscribe would be blocked; admin override isn't

        r = client.put(
            f"/api/admin/sellers/{seller_id}/subscription", json={"plan": "enterprise"}, headers=_admin_headers()
        )
        assert r.status_code == 200, r.text
        assert r.json()["plan"] == "enterprise"

    def test_rejects_unknown_plan(self, client):
        body = _signup(client, "+915551110005")
        seller_id = body["user"]["id"]
        r = client.put(
            f"/api/admin/sellers/{seller_id}/subscription", json={"plan": "bogus"}, headers=_admin_headers()
        )
        assert r.status_code == 400


class TestAdminDeleteSeller:
    def test_delete_requires_matching_mobile_confirmation(self, client):
        body = _signup(client, "+915551110006")
        seller_id = body["user"]["id"]
        r = client.request(
            "DELETE", f"/api/admin/sellers/{seller_id}",
            json={"confirm_mobile_number": "+910000000000"}, headers=_admin_headers(),
        )
        assert r.status_code == 400

    def test_delete_cascades_everything_and_frees_mobile_number(self, client):
        mobile = "+915551110007"
        signup = _signup(client, mobile)
        token = signup["token"]
        seller_id = signup["user"]["id"]
        headers = {"Authorization": f"Bearer {token}"}

        client.post("/api/products", json={"title": "P1", "price": 1.0}, headers=headers)
        client.post("/api/groups", json={"name": "G1"}, headers=headers)
        client.post("/api/handles/claim", json={"handle": "deleteme"}, headers=headers)
        client.post("/api/storefront/deleteme/visitors", json={"name": "V1", "mobile": "+919999999999"})

        loop = asyncio.get_event_loop()
        user = loop.run_until_complete(server.db.users.find_one({"mobile_number": mobile}))
        assert loop.run_until_complete(server.db.products.count_documents({"seller_id": user["id"]})) == 1
        assert loop.run_until_complete(server.db.groups.count_documents({"seller_id": user["id"]})) == 1
        assert loop.run_until_complete(server.db.visitors.count_documents({"seller_id": user["id"]})) == 1

        r = client.request(
            "DELETE", f"/api/admin/sellers/{seller_id}",
            json={"confirm_mobile_number": mobile}, headers=_admin_headers(),
        )
        assert r.status_code == 200, r.text

        assert loop.run_until_complete(server.db.users.find_one({"id": seller_id})) is None
        assert loop.run_until_complete(server.db.products.count_documents({"seller_id": seller_id})) == 0
        assert loop.run_until_complete(server.db.groups.count_documents({"seller_id": seller_id})) == 0
        assert loop.run_until_complete(server.db.visitors.count_documents({"seller_id": seller_id})) == 0

        # The whole point: the same mobile number can sign up fresh afterwards.
        fresh = client.post("/api/auth/verify-otp", json={"mobile_number": mobile, "code": "123456"})
        assert fresh.status_code == 200
        assert fresh.json()["is_new"] is True
        assert fresh.json()["user"]["id"] != seller_id


class TestAdminStats:
    def test_stats_reflect_sellers(self, client):
        _signup(client, "+915551110008")
        body = _signup(client, "+915551110009")
        loop = asyncio.get_event_loop()
        loop.run_until_complete(
            server.db.users.update_one({"id": body["user"]["id"]}, {"$set": {"subscription.plan": "business"}})
        )
        r = client.get("/api/admin/stats", headers=_admin_headers())
        assert r.status_code == 200
        stats = r.json()
        assert stats["total_sellers"] == 2
        assert stats["sellers_by_plan"]["business"] == 1
        assert stats["sellers_by_plan"]["free"] == 1
        assert stats["estimated_mrr_inr"] == 490  # one Business seller at ₹490/mo

    def test_expiring_within_30_days(self, client):
        soon_seller = _signup(client, "+915551110014")
        far_seller = _signup(client, "+915551110015")
        client.put(
            f"/api/admin/sellers/{soon_seller['user']['id']}/subscription",
            json={"plan": "standard", "days": 5}, headers=_admin_headers(),
        )
        client.put(
            f"/api/admin/sellers/{far_seller['user']['id']}/subscription",
            json={"plan": "standard", "days": 300}, headers=_admin_headers(),
        )
        r = client.get("/api/admin/stats", headers=_admin_headers())
        assert r.json()["expiring_within_30_days"] == 1

    def test_pending_request_counts(self, client):
        body = _signup(client, "+915551110016")
        client.put(f"/api/admin/sellers/{body['user']['id']}/subscription", json={"plan": "enterprise"}, headers=_admin_headers())
        headers = {"Authorization": f"Bearer {body['token']}"}
        client.post("/api/domain-requests", json={"domain": "www.example.com"}, headers=headers)

        r = client.get("/api/admin/stats", headers=_admin_headers())
        assert r.json()["pending_domain_requests"] == 1
        assert r.json()["pending_payment_requests"] == 0


class TestAdminExtend:
    def test_extend_adds_days_to_existing_period(self, client):
        body = _signup(client, "+915551110010")
        seller_id = body["user"]["id"]
        before = client.get(f"/api/admin/sellers/{seller_id}", headers=_admin_headers()).json()
        days_before = before["subscription"]["days_left"]

        r = client.post(f"/api/admin/sellers/{seller_id}/extend", json={"days": 5}, headers=_admin_headers())
        assert r.status_code == 200, r.text
        assert r.json()["days_left"] == days_before + 5

    def test_extend_rejects_non_positive_days(self, client):
        body = _signup(client, "+915551110011")
        seller_id = body["user"]["id"]
        r = client.post(f"/api/admin/sellers/{seller_id}/extend", json={"days": 0}, headers=_admin_headers())
        assert r.status_code == 400

    def test_extend_reactivates_an_expired_trial(self, client):
        mobile = "+915551110012"
        body = _signup(client, mobile)
        seller_id = body["user"]["id"]
        loop = asyncio.get_event_loop()
        loop.run_until_complete(
            server.db.users.update_one(
                {"id": seller_id},
                {"$set": {"subscription.period_end": (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()}},
            )
        )
        r = client.post(f"/api/admin/sellers/{seller_id}/extend", json={"days": 7}, headers=_admin_headers())
        assert r.status_code == 200
        assert r.json()["active"] is True


class TestAdminSuspend:
    def test_suspend_blocks_seller_api_access(self, client):
        body = _signup(client, "+915551110013")
        token = body["token"]
        seller_id = body["user"]["id"]

        r = client.put(f"/api/admin/sellers/{seller_id}/suspend", json={"suspended": True}, headers=_admin_headers())
        assert r.status_code == 200
        assert r.json()["is_suspended"] is True

        r = client.get("/api/me", headers={"Authorization": f"Bearer {token}"})
        assert r.status_code == 403

    def test_suspend_closes_storefront(self, client):
        body = _signup(client, "+915551110014")
        token = body["token"]
        seller_id = body["user"]["id"]
        client.post("/api/handles/claim", json={"handle": "suspendedshop"}, headers={"Authorization": f"Bearer {token}"})

        client.put(f"/api/admin/sellers/{seller_id}/suspend", json={"suspended": True}, headers=_admin_headers())
        assert client.get("/api/storefront/suspendedshop").status_code == 503

    def test_reactivate_restores_access(self, client):
        body = _signup(client, "+915551110015")
        token = body["token"]
        seller_id = body["user"]["id"]
        client.put(f"/api/admin/sellers/{seller_id}/suspend", json={"suspended": True}, headers=_admin_headers())
        client.put(f"/api/admin/sellers/{seller_id}/suspend", json={"suspended": False}, headers=_admin_headers())
        r = client.get("/api/me", headers={"Authorization": f"Bearer {token}"})
        assert r.status_code == 200


class TestAdminResetPin:
    def test_reset_pin_clears_hash_and_lets_seller_set_a_new_one(self, client):
        body = _signup(client, "+915551110016")
        token = body["token"]
        seller_id = body["user"]["id"]
        headers = {"Authorization": f"Bearer {token}"}

        client.post("/api/auth/set-pin", json={"pin": "1234"}, headers=headers)
        assert client.get("/api/me", headers=headers).json()["has_pin"] is True

        r = client.post(f"/api/admin/sellers/{seller_id}/reset-pin", headers=_admin_headers())
        assert r.status_code == 200
        assert client.get("/api/me", headers=headers).json()["has_pin"] is False

        # Seller can set a fresh PIN without re-verifying the old one.
        r = client.post("/api/auth/set-pin", json={"pin": "5678"}, headers=headers)
        assert r.status_code == 200
        r = client.post("/api/auth/verify-pin", json={"pin": "5678"}, headers=headers)
        assert r.status_code == 200
