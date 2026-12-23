"""Tests for the admin-managed plan catalogue (plan_store.py) and coupons:
editing/adding/deactivating plans, honoring a live free-trial length on
signup, and coupon validation/discounting/redemption on the UPI and Stripe
billing paths. Same in-process TestClient + mongomock-motor approach as the
other test files here.
"""
import pytest
from fastapi.testclient import TestClient
from mongomock_motor import AsyncMongoMockClient

import server


@pytest.fixture
def client(monkeypatch):
    import config
    monkeypatch.setattr(config, "UPI_VPA", "team@okaxis")
    server.client = AsyncMongoMockClient()
    server.db = server.client[f"quicksell_plans_test_{id(object())}"]
    return TestClient(server.app)


def _signup(client, mobile):
    r = client.post("/api/auth/verify-otp", json={"mobile_number": mobile, "code": "123456"})
    assert r.status_code == 200, r.text
    return r.json()


def _auth(token):
    return {"Authorization": f"Bearer {token}"}


def _admin_headers():
    return {"x-admin-pin": "0000"}


def _base_plan(**overrides):
    doc = {
        "name": "Test Plan", "product_limit": 10, "duration_days": None,
        "price_inr_month": 100, "price_inr_year": 1200,
        "price_usd_month": 2, "price_usd_year": 24,
        "extras": [], "is_free": False, "active": True,
    }
    doc.update(overrides)
    return doc


class TestAdminPlanCatalogue:
    def test_catalogue_seeded_from_defaults(self, client):
        r = client.get("/api/admin/plans", headers=_admin_headers())
        assert r.status_code == 200
        assert set(r.json().keys()) == {"free", "standard", "business", "enterprise"}

    def test_public_catalogue_reflects_admin_price_change(self, client):
        current = client.get("/api/billing/plans").json()["standard"]
        updated = {**current, "price_inr_month": 199, "price_inr_year": 199 * 12}
        r = client.put("/api/admin/plans/standard", json=updated, headers=_admin_headers())
        assert r.status_code == 200, r.text
        r = client.get("/api/billing/plans")
        assert r.json()["standard"]["price_inr_year"] == 199 * 12

    def test_updating_free_plan_duration_affects_new_signups(self, client):
        free = client.get("/api/admin/plans", headers=_admin_headers()).json()["free"]
        free["duration_days"] = 21
        r = client.put("/api/admin/plans/free", json=free, headers=_admin_headers())
        assert r.status_code == 200, r.text

        body = _signup(client, "+917003000001")
        r = client.get("/api/me", headers=_auth(body["token"]))
        assert r.json()["subscription"]["days_left"] == 21

    def test_cannot_deactivate_the_free_plan(self, client):
        r = client.delete("/api/admin/plans/free", headers=_admin_headers())
        assert r.status_code == 400

    def test_cannot_create_a_second_free_plan(self, client):
        r = client.post("/api/admin/plans/trial2", json=_base_plan(is_free=True), headers=_admin_headers())
        assert r.status_code == 400

    def test_add_a_brand_new_plan(self, client):
        r = client.post("/api/admin/plans/pro", json=_base_plan(name="Pro", product_limit=1000), headers=_admin_headers())
        assert r.status_code == 200, r.text
        r = client.get("/api/billing/plans")
        assert "pro" in r.json()
        assert r.json()["pro"]["product_limit"] == 1000

    def test_deactivating_a_plan_hides_it_but_keeps_existing_subscribers(self, client):
        client.post("/api/admin/plans/pro", json=_base_plan(name="Pro"), headers=_admin_headers())
        body = _signup(client, "+917003000002")
        headers = _auth(body["token"])
        client.put(
            "/api/admin/sellers/%s/subscription" % body["user"]["id"],
            json={"plan": "pro"}, headers=_admin_headers(),
        )
        me = client.get("/api/me", headers=headers).json()
        assert me["subscription"]["plan"] == "pro"

        r = client.delete("/api/admin/plans/pro", headers=_admin_headers())
        assert r.status_code == 200
        assert "pro" not in client.get("/api/billing/plans").json()

        # the seller already on it keeps working, plan info still resolves
        me = client.get("/api/me", headers=headers).json()
        assert me["subscription"]["plan"] == "pro"
        assert me["subscription"]["plan_name"] == "Pro"

        # but it's rejected for a new UPI purchase
        r = client.get("/api/billing/upi/details", params={"plan": "pro"}, headers=headers)
        assert r.status_code == 400

    def test_reactivate_plan(self, client):
        client.post("/api/admin/plans/pro", json=_base_plan(name="Pro"), headers=_admin_headers())
        client.delete("/api/admin/plans/pro", headers=_admin_headers())
        r = client.post("/api/admin/plans/pro/reactivate", headers=_admin_headers())
        assert r.status_code == 200
        assert "pro" in client.get("/api/billing/plans").json()

    def test_admin_stats_mrr_picks_up_new_plans(self, client):
        client.post("/api/admin/plans/pro", json=_base_plan(name="Pro", price_inr_month=800), headers=_admin_headers())
        body = _signup(client, "+917003000003")
        client.put(
            "/api/admin/sellers/%s/subscription" % body["user"]["id"],
            json={"plan": "pro"}, headers=_admin_headers(),
        )
        stats = client.get("/api/admin/stats", headers=_admin_headers()).json()
        assert stats["estimated_mrr_inr"] >= 800


class TestCoupons:
    def test_create_and_apply_percent_coupon_to_upi(self, client):
        r = client.post(
            "/api/admin/coupons/SAVE20",
            json={"discount_type": "percent", "discount_value": 20, "applicable_plans": [], "active": True},
            headers=_admin_headers(),
        )
        assert r.status_code == 200, r.text

        body = _signup(client, "+917003000010")
        headers = _auth(body["token"])
        full = client.get("/api/billing/upi/details", params={"plan": "standard"}, headers=headers).json()["amount_inr"]
        r = client.get("/api/billing/upi/details", params={"plan": "standard", "coupon": "save20"}, headers=headers)
        assert r.status_code == 200, r.text
        assert r.json()["amount_inr"] == round(full * 0.8, 2)
        assert r.json()["coupon_applied"] == "SAVE20"

    def test_invalid_coupon_code_rejected(self, client):
        body = _signup(client, "+917003000011")
        headers = _auth(body["token"])
        r = client.get("/api/billing/upi/details", params={"plan": "standard", "coupon": "NOPE"}, headers=headers)
        assert r.status_code == 400

    def test_coupon_restricted_to_specific_plans(self, client):
        client.post(
            "/api/admin/coupons/BIZONLY",
            json={"discount_type": "fixed_inr", "discount_value": 100, "applicable_plans": ["business"], "active": True},
            headers=_admin_headers(),
        )
        body = _signup(client, "+917003000012")
        headers = _auth(body["token"])
        r = client.get("/api/billing/upi/details", params={"plan": "standard", "coupon": "BIZONLY"}, headers=headers)
        assert r.status_code == 400
        r = client.get("/api/billing/upi/details", params={"plan": "business", "coupon": "BIZONLY"}, headers=headers)
        assert r.status_code == 200

    def test_max_redemptions_enforced(self, client):
        client.post(
            "/api/admin/coupons/ONEUSE",
            json={"discount_type": "percent", "discount_value": 10, "applicable_plans": [], "max_redemptions": 1, "active": True},
            headers=_admin_headers(),
        )
        body = _signup(client, "+917003000013")
        headers = _auth(body["token"])
        req_id = client.post(
            "/api/billing/upi/request", json={"plan": "standard", "utr_ref": "U1", "coupon_code": "ONEUSE"}, headers=headers
        ).json()["id"]
        client.post(f"/api/admin/payment-requests/{req_id}/approve", headers=_admin_headers())

        coupon = client.get("/api/admin/coupons", headers=_admin_headers()).json()
        assert next(c for c in coupon if c["code"] == "ONEUSE")["redeemed_count"] == 1

        body2 = _signup(client, "+917003000014")
        r = client.get(
            "/api/billing/upi/details", params={"plan": "standard", "coupon": "ONEUSE"}, headers=_auth(body2["token"])
        )
        assert r.status_code == 400

    def test_coupon_not_redeemed_until_approved(self, client):
        client.post(
            "/api/admin/coupons/PENDING10",
            json={"discount_type": "percent", "discount_value": 10, "applicable_plans": [], "active": True},
            headers=_admin_headers(),
        )
        body = _signup(client, "+917003000015")
        headers = _auth(body["token"])
        req_id = client.post(
            "/api/billing/upi/request", json={"plan": "standard", "utr_ref": "U2", "coupon_code": "PENDING10"}, headers=headers
        ).json()["id"]
        coupon = next(c for c in client.get("/api/admin/coupons", headers=_admin_headers()).json() if c["code"] == "PENDING10")
        assert coupon["redeemed_count"] == 0

        client.post(f"/api/admin/payment-requests/{req_id}/reject", headers=_admin_headers())
        coupon = next(c for c in client.get("/api/admin/coupons", headers=_admin_headers()).json() if c["code"] == "PENDING10")
        assert coupon["redeemed_count"] == 0  # rejected, never redeemed

    def test_cannot_delete_a_redeemed_coupon(self, client):
        client.post(
            "/api/admin/coupons/USEDUP",
            json={"discount_type": "percent", "discount_value": 10, "applicable_plans": [], "active": True},
            headers=_admin_headers(),
        )
        body = _signup(client, "+917003000016")
        headers = _auth(body["token"])
        req_id = client.post(
            "/api/billing/upi/request", json={"plan": "standard", "utr_ref": "U3", "coupon_code": "USEDUP"}, headers=headers
        ).json()["id"]
        client.post(f"/api/admin/payment-requests/{req_id}/approve", headers=_admin_headers())

        r = client.delete("/api/admin/coupons/USEDUP", headers=_admin_headers())
        assert r.status_code == 400

    def test_can_delete_an_unredeemed_coupon(self, client):
        client.post(
            "/api/admin/coupons/UNUSED",
            json={"discount_type": "percent", "discount_value": 10, "applicable_plans": [], "active": True},
            headers=_admin_headers(),
        )
        r = client.delete("/api/admin/coupons/UNUSED", headers=_admin_headers())
        assert r.status_code == 200
        codes = [c["code"] for c in client.get("/api/admin/coupons", headers=_admin_headers()).json()]
        assert "UNUSED" not in codes

    def test_stripe_checkout_applies_coupon_discount(self, client, monkeypatch):
        import config
        import payments
        monkeypatch.setattr(config, "STRIPE_SECRET_KEY", "sk_test_123")
        captured = {}

        def fake_create(**kwargs):
            captured.update(kwargs)
            return "https://checkout.stripe.com/pay/cs_test_xyz"

        monkeypatch.setattr(payments, "create_checkout_session", fake_create)
        client.post(
            "/api/admin/coupons/STRIPE10",
            json={"discount_type": "percent", "discount_value": 10, "applicable_plans": [], "active": True},
            headers=_admin_headers(),
        )
        body = _signup(client, "+917003000017")
        headers = _auth(body["token"])
        full_usd = client.get("/api/billing/plans").json()["business"]["price_usd_year"]

        r = client.post("/api/billing/stripe/checkout", json={"plan": "business", "coupon_code": "stripe10"}, headers=headers)
        assert r.status_code == 200, r.text
        assert captured["coupon_code"] == "STRIPE10"
        assert captured["price_usd_year"] == round(full_usd * 0.9, 2)

    def test_stripe_webhook_redeems_coupon_on_completion(self, client, monkeypatch):
        import payments
        client.post(
            "/api/admin/coupons/WEBHOOK10",
            json={"discount_type": "percent", "discount_value": 10, "applicable_plans": [], "active": True},
            headers=_admin_headers(),
        )
        body = _signup(client, "+917003000018")
        seller_id = body["user"]["id"]

        fake_event = {
            "type": "checkout.session.completed",
            "data": {"object": {
                "id": "cs_test_abc",
                "metadata": {"plan": "business", "seller_id": seller_id, "coupon_code": "WEBHOOK10"},
            }},
        }
        monkeypatch.setattr(payments, "verify_webhook", lambda **kwargs: fake_event)
        r = client.post("/api/billing/stripe/webhook", data=b"{}", headers={"Stripe-Signature": "t=1,v1=fake"})
        assert r.status_code == 200, r.text

        coupon = next(c for c in client.get("/api/admin/coupons", headers=_admin_headers()).json() if c["code"] == "WEBHOOK10")
        assert coupon["redeemed_count"] == 1


class TestAdminPaymentSettings:
    """Admin-configurable UPI VPA/QR and Stripe keys (see server.py's
    _payment_settings helper and /admin/payment-settings routes) -- these
    let an admin set up or change payment methods from the dashboard
    without touching env vars or redeploying."""

    def test_defaults_to_unconfigured(self, client, monkeypatch):
        import config
        monkeypatch.setattr(config, "UPI_VPA", "")  # the fixture sets this; override back to "unset" for this test
        r = client.get("/api/admin/payment-settings", headers=_admin_headers())
        assert r.status_code == 200
        assert r.json()["upi_vpa"] is None
        assert r.json()["stripe_secret_key_set"] is False

    def test_setting_upi_vpa_makes_it_available(self, client):
        r = client.put(
            "/api/admin/payment-settings", json={"upi_vpa": "shop@okaxis", "upi_payee_name": "My Shop"},
            headers=_admin_headers(),
        )
        assert r.status_code == 200, r.text
        assert r.json()["upi_vpa"] == "shop@okaxis"
        assert client.get("/api/billing/payment-methods").json()["upi_available"] is True

        body = _signup(client, "+917004000010")
        r = client.get("/api/billing/upi/details", params={"plan": "standard"}, headers=_auth(body["token"]))
        assert r.status_code == 200, r.text
        assert r.json()["vpa"] == "shop@okaxis"
        assert r.json()["payee_name"] == "My Shop"

    def test_stripe_secret_key_must_look_like_a_secret_key(self, client):
        r = client.put(
            "/api/admin/payment-settings", json={"stripe_secret_key": "pk_live_notasecret"}, headers=_admin_headers(),
        )
        assert r.status_code == 400

    def test_stripe_secret_key_never_echoed_back_only_masked(self, client):
        r = client.put(
            "/api/admin/payment-settings",
            json={"stripe_secret_key": "sk_live_abcd1234", "stripe_webhook_secret": "whsec_xyz"},
            headers=_admin_headers(),
        )
        assert r.status_code == 200, r.text
        assert "sk_live_abcd1234" not in r.text
        assert r.json()["stripe_secret_key_set"] is True
        assert r.json()["stripe_secret_key_last4"] == "1234"
        assert r.json()["stripe_webhook_secret_set"] is True
        assert client.get("/api/billing/payment-methods").json()["stripe_available"] is True

    def test_qr_image_url_surfaces_on_upi_details(self, client):
        client.put("/api/admin/payment-settings", json={"upi_vpa": "shop@okaxis"}, headers=_admin_headers())
        client.put(
            "/api/admin/payment-settings", json={"upi_qr_image_url": "https://cdn.example.com/qr.png"},
            headers=_admin_headers(),
        )
        body = _signup(client, "+917004000011")
        r = client.get("/api/billing/upi/details", params={"plan": "standard"}, headers=_auth(body["token"]))
        assert r.json()["qr_image_url"] == "https://cdn.example.com/qr.png"

        client.put("/api/admin/payment-settings", json={"clear_upi_qr_image_url": True}, headers=_admin_headers())
        r = client.get("/api/admin/payment-settings", headers=_admin_headers())
        assert r.json()["upi_qr_image_url"] is None

    def test_clearing_stripe_key_disables_it_again(self, client):
        client.put("/api/admin/payment-settings", json={"stripe_secret_key": "sk_live_abcd1234"}, headers=_admin_headers())
        assert client.get("/api/billing/payment-methods").json()["stripe_available"] is True
        client.put("/api/admin/payment-settings", json={"clear_stripe_secret_key": True}, headers=_admin_headers())
        assert client.get("/api/billing/payment-methods").json()["stripe_available"] is False
