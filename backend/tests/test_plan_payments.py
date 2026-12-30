"""Paying for a plan: PayPal, the exact-amount UPI QR, and what the app offers."""
import uuid

import pytest
from fastapi.testclient import TestClient
from mongomock_motor import AsyncMongoMockClient

import paypal
import server

A = {"x-admin-pin": "0000"}


class FakePayPal:
    """Stands in for PayPal's servers and keeps its rules."""

    def __init__(self):
        self.orders, self.captures, self.down, self.held, self.short = {}, 0, False, False, False

    async def call(self, client, method, path, *, body=None, request_id=""):
        if self.down:
            raise paypal.PayPalError("PayPal isn't answering. Try again in a few minutes.")
        if client.auth != ("live-id", "live-secret"):
            raise paypal.PayPalError("PayPal refused these keys.")

        class R:
            status_code = 200

            def __init__(self, data): self.data = data

            def json(self): return self.data
        if path in ("", "/v2/checkout/orders"):
            oid = f"ORDER{len(self.orders)}ABC"
            if path:
                self.orders[oid] = {"id": oid, "status": "PAYER_ACTION_REQUIRED", "purchase_units": body["purchase_units"], "sent": body}
            return R({"id": oid, "links": [{"rel": "payer-action", "href": f"https://www.paypal.com/checkoutnow?token={oid}"}]})
        order = self.orders[path.split("/")[4]]
        if path.endswith("/capture"):
            assert order["status"] == "APPROVED"
            self.captures += 1
            order["status"] = "COMPLETED"
            unit = order["purchase_units"][0]
            amount = {**unit["amount"], **({"value": "1.00"} if self.short else {})}
            unit["payments"] = {"captures": [{"status": "PENDING" if self.held else "COMPLETED", "amount": amount}]}
        return R(order)


@pytest.fixture
def pp(monkeypatch):
    fake = FakePayPal()
    monkeypatch.setattr(paypal.PayPal, "_call", lambda self, *a, **k: fake.call(self, *a, **k))
    return fake


@pytest.fixture
def client():
    server.client = AsyncMongoMockClient()
    server.db = server.client[f"plan_payments_{uuid.uuid4().hex}"]
    return TestClient(server.app)


def ok(r):
    assert r.status_code == 200, r.text
    return r.json()


def signup(c, mobile="+14155550123"):
    return {"Authorization": "Bearer " + ok(c.post("/api/auth/verify-otp", json={"mobile_number": mobile, "code": "123456"}))["token"]}


def turn_on(c, **extra):
    return ok(c.put("/api/admin/payment-settings", json={"paypal_client_id": "live-id", "paypal_secret": "live-secret", **extra}, headers=A))


def start(c, h, pp, **extra):
    url = ok(c.post("/api/billing/paypal/checkout", json={"plan": "business", **extra}, headers=h))["checkout_url"]
    return url.split("token=")[1]


class TestPayPal:
    def test_keys_are_checked_and_never_shown(self, client, pp):
        assert ok(client.get("/api/billing/payment-methods"))["paypal_available"] is False
        r = client.put("/api/admin/payment-settings", json={"paypal_client_id": "x", "paypal_secret": "y"}, headers=A)
        assert r.status_code == 400
        assert client.put("/api/admin/payment-settings", json={"paypal_client_id": "live-id"}, headers=A).status_code == 400
        view = turn_on(client)
        assert view["paypal_set"] and "live-secret" not in str(view) and "live-id" not in str(view)
        log = str(ok(client.get("/api/admin/activity", headers=A)))
        assert "live-secret" not in log and "live-id" not in log
        assert ok(client.get("/api/billing/payment-methods"))["paypal_available"] is True
        ok(client.put("/api/admin/payment-settings", json={"clear_paypal": True}, headers=A))
        assert ok(client.get("/api/billing/payment-methods"))["paypal_available"] is False

    def test_paying_grants_the_plan_once(self, client, pp):
        turn_on(client)
        h = signup(client)
        usd = ok(client.get("/api/billing/plans"))["business"]["price_usd_year"]
        oid = start(client, h, pp)
        sent = pp.orders[oid]["sent"]
        assert sent["purchase_units"][0]["amount"] == {"currency_code": "USD", "value": f"{usd:.2f}"}
        assert ok(client.get("/api/billing/me", headers=h))["plan"] == "free"  # opened, not approved
        assert "not completed" in client.get(f"/api/billing/paypal/return?token={oid}").text
        pp.orders[oid]["status"] = "APPROVED"
        assert "Payment received" in client.get(f"/api/billing/paypal/return?token={oid}").text
        me = ok(client.get("/api/billing/me", headers=h))
        assert (me["plan"], me["active"], me["source"], me["unsettled"]) == ("business", True, "paypal", None)
        client.get(f"/api/billing/paypal/return?token={oid}")
        assert ok(client.get("/api/billing/me", headers=h))["period_end"] == me["period_end"] and pp.captures == 1
        rows = ok(client.get("/api/admin/revenue", headers=A))
        assert str(rows).count(f"paypal-{oid}") == 1

    def test_a_closed_page_is_caught_by_the_app(self, client, pp):
        turn_on(client)
        h = signup(client)
        pp.orders[start(client, h, pp)]["status"] = "APPROVED"
        assert ok(client.get("/api/billing/me", headers=h))["plan"] == "business"

    def test_held_payment_waits(self, client, pp):
        turn_on(client)
        h = signup(client)
        oid = start(client, h, pp)
        pp.held, pp.orders[oid]["status"] = True, "APPROVED"
        assert "checking your payment" in client.get(f"/api/billing/paypal/return?token={oid}").text
        me = ok(client.get("/api/billing/me", headers=h))
        assert (me["plan"], me["unsettled"]) == ("free", {"method": "paypal", "plan": "business", "state": "pending"})
        pp.orders[oid]["purchase_units"][0]["payments"]["captures"][0]["status"] = "COMPLETED"
        assert ok(client.get("/api/billing/me", headers=h))["plan"] == "business"

    def test_wrong_amount_grants_nothing(self, client, pp):
        turn_on(client)
        h = signup(client)
        oid = start(client, h, pp)
        pp.short, pp.orders[oid]["status"] = True, "APPROVED"
        client.get(f"/api/billing/paypal/return?token={oid}")
        assert ok(client.get("/api/billing/me", headers=h))["plan"] == "free"

    def test_billing_still_opens_when_paypal_is_down(self, client, pp):
        turn_on(client)
        h = signup(client)
        oid = start(client, h, pp)
        pp.down = True
        ok(client.get("/api/billing/me", headers=h))
        assert client.get(f"/api/billing/paypal/return?token={oid}").status_code == 200
        assert client.post("/api/billing/paypal/checkout", json={"plan": "business"}, headers=h).status_code == 502

    def test_coupon(self, client, pp):
        turn_on(client)
        h = signup(client)
        for code, off in (("HALF", 50), ("ALL", 100)):
            ok(client.post(f"/api/admin/coupons/{code}", json={"discount_type": "percent", "discount_value": off, "applicable_plans": [], "active": True}, headers=A))
        usd = ok(client.get("/api/billing/plans"))["business"]["price_usd_year"]
        oid = start(client, h, pp, coupon_code="half")
        assert pp.orders[oid]["purchase_units"][0]["amount"]["value"] == f"{usd / 2:.2f}"
        assert client.post("/api/billing/paypal/checkout", json={"plan": "business", "coupon_code": "ALL"}, headers=h).status_code == 400
        pp.orders[oid]["status"] = "APPROVED"
        ok(client.get("/api/billing/me", headers=h))
        coupons = {c["code"]: c["redeemed_count"] for c in ok(client.get("/api/admin/coupons", headers=A))}
        assert coupons == {"HALF": 1, "ALL": 0}

    def test_refusals(self, client, pp):
        h = signup(client)
        assert client.post("/api/billing/paypal/checkout", json={"plan": "business"}, headers=h).status_code == 400
        turn_on(client)
        assert client.post("/api/billing/paypal/checkout", json={"plan": "free"}, headers=h).status_code == 400
        for token in ("", "NOPE12345", "../../x"):
            assert "not found" in client.get("/api/billing/paypal/return", params={"token": token}).text


class TestWhatTheAppOffers:
    def test_by_country(self, client):
        assert ok(client.get("/api/billing/me", headers=signup(client, "+919100000001")))["pays_in"] == "INR"
        assert ok(client.get("/api/billing/me", headers=signup(client, "+14155550123")))["pays_in"] == "USD"

    def test_admin_can_turn_paying_in_the_app_off(self, client):
        assert ok(client.get("/api/billing/payment-methods"))["in_app"] is True
        ok(client.put("/api/admin/payment-settings", json={"pay_in_app": False}, headers=A))
        assert ok(client.get("/api/billing/payment-methods"))["in_app"] is False

    def test_upi_qr_and_status(self, client):
        ok(client.put("/api/admin/payment-settings", json={"upi_vpa": "nowsell@okaxis", "upi_payee_name": "NowSell"}, headers=A))
        h = signup(client, "+919100000001")
        ok(client.post("/api/handles/claim", json={"handle": "zee"}, headers=h))
        d = ok(client.get("/api/billing/upi/details?plan=standard", headers=h))
        assert d["qr"].startswith("data:image/png;base64,")
        assert d["phonepe_link"] == d["upi_link"].replace("upi://", "phonepe://") and f"am={d['amount_inr']}" in d["upi_link"] and "zee" in d["upi_link"]
        req = ok(client.post("/api/billing/upi/request", json={"plan": "standard", "utr_ref": "UTR123456"}, headers=h))
        assert ok(client.get("/api/billing/me", headers=h))["unsettled"] == {"method": "upi", "plan": "standard", "state": "pending"}
        ok(client.post(f"/api/admin/payment-requests/{req['id']}/reject", headers=A))
        assert ok(client.get("/api/billing/me", headers=h))["unsettled"]["state"] == "rejected"
        req = ok(client.post("/api/billing/upi/request", json={"plan": "standard", "utr_ref": "UTR999999"}, headers=h))
        ok(client.post(f"/api/admin/payment-requests/{req['id']}/approve", headers=A))
        me = ok(client.get("/api/billing/me", headers=h))
        assert (me["plan"], me["unsettled"]) == ("standard", None)
