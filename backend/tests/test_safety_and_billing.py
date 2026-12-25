"""Regression tests for script injection through seller content, order
validation, and applying a payment to a subscription exactly once."""
import asyncio
import hashlib
import hmac
import io
import json
import time
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from mongomock_motor import AsyncMongoMockClient

import config
import server

ADMIN = {"x-admin-pin": "0000"}
WEBHOOK_SECRET = "whsec_test"
PAYLOAD = '<img src=x onerror="alert(1)">'


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(config, "UPI_VPA", "team@okaxis")
    monkeypatch.setattr(config, "STRIPE_WEBHOOK_SECRET", WEBHOOK_SECRET)
    server.client = AsyncMongoMockClient()
    server.db = server.client[f"quicksell_safety_test_{id(object())}"]
    return TestClient(server.app)


@pytest.fixture
def seller(client):
    body = client.post("/api/auth/verify-otp", json={"mobile_number": "+917020000001", "code": "123456"}).json()
    headers = {"Authorization": f"Bearer {body['token']}"}
    client.post("/api/handles/claim", json={"handle": "safeshop"}, headers=headers)
    return {"id": body["user"]["id"], "headers": headers}


def run(coro):
    return asyncio.get_event_loop().run_until_complete(coro)


def days_left(client, seller):
    end = client.get("/api/billing/me", headers=seller["headers"]).json()["period_end"]
    return round((datetime.fromisoformat(end) - datetime.now(timezone.utc)).total_seconds() / 86400)


def set_plan(client, seller, plan, days):
    r = client.put(f"/api/admin/sellers/{seller['id']}/subscription", json={"plan": plan, "days": days}, headers=ADMIN)
    assert r.status_code == 200, r.text


def stripe_event(client, seller, session_id="cs_1", plan="standard", **extra):
    payload = json.dumps({
        "id": "evt_1", "object": "event", "type": "checkout.session.completed",
        "data": {"object": {
            "id": session_id, "object": "checkout.session", "payment_status": extra.get("payment_status", "paid"),
            "metadata": {"plan": plan, "seller_id": extra.get("seller_id", seller["id"]), **extra.get("metadata", {})},
        }},
    })
    ts = int(time.time())
    sig = hmac.new(WEBHOOK_SECRET.encode(), f"{ts}.{payload}".encode(), hashlib.sha256).hexdigest()
    return client.post("/api/billing/stripe/webhook", content=payload, headers={"Stripe-Signature": f"t={ts},v1={sig}"})


class TestScriptInjection:
    def test_unsafe_image_urls_are_dropped(self, client, seller):
        p = client.post("/api/products", json={"title": "A", "price": 1, "image_urls": [
            'x" onerror="alert(1)', "javascript:alert(1)", '/api/images?key=a" onerror="alert(1)',
            "https://cdn.example.com/a.jpg", "/api/images?key=sellers/a/b.jpg",
        ]}, headers=seller["headers"]).json()
        assert p["image_urls"] == ["https://cdn.example.com/a.jpg", "/api/images?key=sellers/a/b.jpg"]

    def test_already_stored_unsafe_values_are_neutralised(self, client, seller):
        run(server.db.users.update_one({"id": seller["id"]}, {"$set": {"shop": {
            "maps_url": "javascript:alert(1)", "bg_color": "red;}body{display:none", "header_image_url": 'x");}',
        }}}))
        html = client.get("/api/shop/safeshop").text
        assert "javascript:alert" not in html and "display:none" + ";--" not in html and "red;}body" not in html

    def test_shop_links_are_validated(self, client, seller):
        put = lambda body: client.put("/api/me/shop", json=body, headers=seller["headers"])
        assert put({"maps_url": "javascript:alert(1)"}).status_code == 400
        assert put({"bg_color": "red"}).status_code == 400
        r = put({"maps_url": "maps.app.goo.gl/abc", "bg_color": "#C25B4E", "facebook_url": ""})
        assert r.status_code == 200 and r.json()["shop"]["maps_url"] == "https://maps.app.goo.gl/abc"

    def test_shop_page_only_runs_its_own_scripts(self, client, seller):
        first, second = client.get("/api/shop/safeshop"), client.get("/api/shop/safeshop")
        policy = first.headers["content-security-policy"]
        nonce = policy.split("'nonce-")[1].split("'")[0]
        assert "unsafe-inline" not in policy and first.text.count(f'nonce="{nonce}"') == 2
        assert policy != second.headers["content-security-policy"]

    def test_not_found_page_escapes_the_address(self, client):
        assert "<img" not in client.get("/api/shop/%3Cimg%20src=x%20onerror=alert(1)%3E").text

    def test_only_images_can_be_uploaded(self, client, seller):
        for kind, code in (("text/html", 400), ("image/svg+xml", 400), ("image/jpeg", 200)):
            r = client.post("/api/uploads/presign", json={"filename": "a", "content_type": kind}, headers=seller["headers"])
            assert r.status_code == code, kind

    def test_stored_html_is_never_served_as_html(self, client, monkeypatch):
        class Store:
            def open(self, key):
                return io.BytesIO(b"<script>1</script>"), "text/html; charset=utf-8", 18
        monkeypatch.setattr(server, "get_storage", lambda: Store())
        r = client.get("/api/images", params={"key": "sellers/a/b.html"})
        assert r.headers["content-type"] == "application/octet-stream"
        assert r.headers["x-content-type-options"] == "nosniff"

    def test_unsafe_payment_screenshot_rejected(self, client, seller):
        r = client.post("/api/billing/upi/request", headers=seller["headers"],
                        json={"plan": "standard", "utr_ref": "1", "screenshot_url": "javascript:alert(1)"})
        assert r.status_code == 400


class TestOrderValidation:
    def order(self, client, items, **buyer):
        body = {"buyer_name": "Asha", "buyer_mobile": "+91 98765-43210", "buyer_address": "Indore", **buyer}
        return client.post("/api/storefront/safeshop/orders", json={**body, "items": items})

    def product(self, client, seller, **fields):
        r = client.post("/api/products", json={"title": "Car", "price": 100, "min_quantity": 5, **fields}, headers=seller["headers"])
        return r.json()["id"]

    def test_valid_order(self, client, seller):
        r = self.order(client, [{"product_id": self.product(client, seller), "quantity": 5}])
        assert r.status_code == 200 and r.json()["total"] == 500

    @pytest.mark.parametrize("quantity", [-5, 0, 4, 100_001])
    def test_bad_quantity(self, client, seller, quantity):
        assert self.order(client, [{"product_id": self.product(client, seller), "quantity": quantity}]).status_code == 400

    def test_repeated_lines_are_combined(self, client, seller):
        pid = self.product(client, seller)
        r = self.order(client, [{"product_id": pid, "quantity": 3}, {"product_id": pid, "quantity": 3}])
        assert len(r.json()["items"]) == 1 and r.json()["total"] == 600

    def test_sold_out_missing_and_empty(self, client, seller):
        sold_out = self.product(client, seller, status="Out of stock")
        assert self.order(client, [{"product_id": sold_out, "quantity": 5}]).status_code == 400
        assert self.order(client, [{"product_id": "gone", "quantity": 5}]).status_code == 400
        assert self.order(client, []).status_code == 400

    @pytest.mark.parametrize("buyer", [{"buyer_name": " "}, {"buyer_address": ""}, {"buyer_mobile": "abc"}, {"buyer_mobile": ""}])
    def test_buyer_details_required(self, client, seller, buyer):
        assert self.order(client, [{"product_id": self.product(client, seller), "quantity": 5}], **buyer).status_code == 400

    @pytest.mark.parametrize("fields", [{"price": -1}, {"min_quantity": 0}, {"making_charges": -5}])
    def test_product_numbers_cannot_be_negative(self, client, seller, fields):
        r = client.post("/api/products", json={"title": "X", "price": 1, **fields}, headers=seller["headers"])
        assert r.status_code == 422


class TestPayments:
    def coupon(self, client):
        client.post("/api/admin/coupons/TEN", json={"discount_type": "percent", "discount_value": 10}, headers=ADMIN)

    def uses(self, client):
        return client.get("/api/admin/coupons", headers=ADMIN).json()[0]["redeemed_count"]

    def test_early_renewal_keeps_remaining_time(self, client, seller):
        set_plan(client, seller, "standard", 100)
        assert stripe_event(client, seller).status_code == 200
        assert days_left(client, seller) == 465

    def test_renewing_after_expiry_or_switching_plan_starts_today(self, client, seller):
        set_plan(client, seller, "standard", 100)
        run(server.db.users.update_one({"id": seller["id"]}, {"$set": {
            "subscription.period_end": (datetime.now(timezone.utc) - timedelta(days=9)).isoformat()}}))
        stripe_event(client, seller)
        assert days_left(client, seller) == 365
        stripe_event(client, seller, "cs_2", plan="business")
        assert days_left(client, seller) == 365

    def test_repeated_stripe_event_applies_once(self, client, seller):
        self.coupon(client)
        for _ in range(3):
            assert stripe_event(client, seller, metadata={"coupon_code": "TEN"}).status_code == 200
        assert days_left(client, seller) == 365 and self.uses(client) == 1
        stripe_event(client, seller, "cs_2")
        stripe_event(client, seller, "cs_1")  # late replay of the first payment
        assert days_left(client, seller) == 730

    def test_unpaid_or_unknown_seller_grants_nothing(self, client, seller):
        assert stripe_event(client, seller, payment_status="unpaid").status_code == 200
        assert stripe_event(client, seller, seller_id="gone").status_code == 200
        assert client.get("/api/billing/me", headers=seller["headers"]).json()["plan"] == "free"

    def upi(self, client, seller, ref):
        return client.post("/api/billing/upi/request", json={"plan": "standard", "utr_ref": ref}, headers=seller["headers"])

    def test_upi_reference_used_once(self, client, seller):
        first = self.upi(client, seller, "ab 123")
        assert first.status_code == 200
        assert self.upi(client, seller, "AB123").status_code == 400
        client.post(f"/api/admin/payment-requests/{first.json()['id']}/reject", headers=ADMIN)
        assert self.upi(client, seller, "AB123").status_code == 200

    def test_old_duplicate_requests_cannot_both_be_approved(self, client, seller):
        first = self.upi(client, seller, "AB123").json()
        run(server.db.payment_requests.insert_one({**first, "id": "dupe", "utr_ref": "ab123"}))
        assert client.post(f"/api/admin/payment-requests/{first['id']}/approve", headers=ADMIN).status_code == 200
        assert client.post("/api/admin/payment-requests/dupe/approve", headers=ADMIN).status_code == 400
        assert days_left(client, seller) == 365

    def test_failed_approval_stays_pending(self, client, seller):
        req = self.upi(client, seller, "1").json()
        run(server.db.users.delete_one({"id": seller["id"]}))
        assert client.post(f"/api/admin/payment-requests/{req['id']}/approve", headers=ADMIN).status_code == 404
        assert client.get("/api/admin/payment-requests", headers=ADMIN).json()["items"][0]["status"] == "pending"

    def test_coupon_edit_is_validated_like_create(self, client):
        self.coupon(client)
        for value in (150, -10):
            r = client.put("/api/admin/coupons/TEN", json={"discount_type": "percent", "discount_value": value}, headers=ADMIN)
            assert r.status_code == 400
