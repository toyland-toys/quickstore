"""Orders, stock, options, discounts, delivery, direct payment, invoices,
reviews, team roles, reports, bulk upload, and the admin extras."""
import asyncio
import itertools
import re
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from mongomock_motor import AsyncMongoMockClient

import commerce
import config
import server

ADMIN = {"X-Admin-PIN": "0000"}
_mobiles = itertools.count(8000000000)


def run(coro):
    return asyncio.new_event_loop().run_until_complete(coro)


class Shop:
    """A signed-up seller with an open shop, and shortcuts for buying from it."""

    def __init__(self, client, handle="toyshop"):
        body = client.post("/api/auth/verify-otp", json={"mobile_number": f"+91{next(_mobiles)}", "code": "123456"}).json()
        self.c, self.handle, self.id = client, handle, body["user"]["id"]
        self.h = {"Authorization": f"Bearer {body['token']}"}
        assert client.post("/api/handles/claim", json={"handle": handle}, headers=self.h).status_code == 200

    def call(self, method, path, body=None, headers=None):
        return self.c.request(method, f"/api{path}", json=body, headers=headers or self.h)

    def product(self, **fields):
        r = self.call("POST", "/products", {"title": "Tractor", "price": 100, **fields})
        assert r.status_code == 200, r.text
        return r.json()

    def shop(self, **fields):
        r = self.call("PUT", "/me/shop", fields)
        assert r.status_code == 200, r.text

    def buy(self, *lines, **fields):
        items = [{"product_id": p["id"], "quantity": q, "options": (o[0] if o else {})} for p, q, *o in lines]
        return self.c.post(f"/api/storefront/{self.handle}/orders", json={
            "buyer_name": "Asha Rao", "buyer_mobile": f"+91{next(_mobiles)}", "buyer_address": "Indore", "items": items, **fields,
        })

    def order(self, *lines, **fields):
        r = self.buy(*lines, **fields)
        assert r.status_code == 200, r.text
        return r.json()

    def move(self, order, status, note=""):
        return self.call("PUT", f"/orders/{order['id']}/status", {"status": status, "note": note})

    def stock(self, p):
        got = self.call("GET", f"/products/{p['id']}").json()
        return got["stock_qty"], got["status"]


@pytest.fixture
def client():
    server.client = AsyncMongoMockClient()
    server.db = server.client[f"selling_{id(object())}"]
    return TestClient(server.app)


@pytest.fixture
def shop(client):
    return Shop(client)


class TestOrders:
    def test_numbers_count_up_per_shop(self, client, shop):
        p = shop.product()
        assert [shop.order((p, 1))["order_no"] for _ in range(2)] == [1001, 1002]
        other = Shop(client, "othershop")
        assert other.order((other.product(), 1))["order_no"] == 1001

    @pytest.mark.parametrize("q", ["asha", "#1001", "1001", "tract", "80000 "])
    def test_search(self, shop, q):
        shop.order((shop.product(), 1))
        other = shop.product(title="Doll")
        shop.order((other, 1), buyer_name="Vik", buyer_mobile="+447700900123")
        q = q.strip()
        r = shop.call("GET", f"/orders?q={q.replace('#', '%23')}").json()
        names = [o["buyer_name"] for o in r["items"]]
        assert names == ["Asha Rao"], (q, names)

    def test_search_text_is_not_a_pattern(self, shop):
        shop.order((shop.product(), 1))
        assert shop.call("GET", "/orders?q=.*").json()["total"] == 0

    def test_other_sellers_cannot_see_or_change_an_order(self, client, shop):
        o = shop.order((shop.product(), 1))
        other = Shop(client, "othershop")
        assert other.call("GET", f"/orders/{o['id']}").status_code == 404
        assert other.move(o, "Accepted").status_code == 404
        assert other.call("PUT", f"/orders/{o['id']}/payment", {"paid": True}).status_code == 404

    def test_status_flow_and_history(self, shop):
        o = shop.order((shop.product(), 1))
        for status, note in [("Accepted", ""), ("Shipped", "Courier AB12"), ("Delivered", "")]:
            assert shop.move(o, status, note).status_code == 200
        got = shop.call("GET", f"/orders/{o['id']}").json()
        assert [h["status"] for h in got["status_history"]] == ["Pending", "Accepted", "Shipped", "Delivered"]
        assert got["status_history"][2]["note"] == "Courier AB12"
        assert shop.move(o, "Cancelled").status_code == 400
        assert shop.move(o, "Lost").status_code == 400

    def test_whatsapp_order_is_saved_without_an_address(self, shop):
        o = shop.order((shop.product(), 1), channel="whatsapp", buyer_address="")
        assert o["channel"] == "whatsapp"
        assert shop.call("GET", "/orders").json()["total"] == 1
        assert shop.buy((shop.product(), 1), buyer_address="").status_code == 400

    def test_one_buyer_cannot_flood_a_shop(self, shop):
        p = shop.product()
        codes = [shop.buy((p, 1), buyer_mobile="+91 98765 43210").status_code for _ in range(6)]
        assert codes == [200] * 5 + [429]

    def test_summary(self, shop):
        p = shop.product()
        shop.move(shop.order((p, 1)), "Accepted")
        o = shop.order((p, 1))
        r = shop.call("GET", "/orders/summary").json()
        assert r["pending"] == 1 and r["latest"]["id"] == o["id"]

    def test_failed_alert_does_not_fail_the_order(self, shop, monkeypatch):
        async def boom(*a):
            raise RuntimeError("no network")
        monkeypatch.setattr(server.orders, "send_push", boom)
        shop.order((shop.product(), 1))

    def test_alert_reaches_registered_devices(self, shop, monkeypatch):
        sent = []

        class Http:
            def __init__(self, **k): pass
            async def __aenter__(self): return self
            async def __aexit__(self, *a): pass
            async def post(self, url, json):
                sent.extend(json)
                return type("R", (), {"json": lambda self: {"data": [{"status": "error", "details": {"error": "DeviceNotRegistered"}}]}})()
        monkeypatch.setattr(server.orders.httpx, "AsyncClient", Http)
        assert shop.call("POST", "/push-tokens", {"token": "nope"}).status_code == 400
        assert shop.call("POST", "/push-tokens", {"token": "ExponentPushToken[abc-1]"}).status_code == 200
        p = shop.product()
        first = shop.order((p, 2))
        assert sent[0]["data"] == {"order_id": first["id"]} and sent[0]["priority"] == "high"
        assert sent[0]["title"] == "New order #1001" and "₹200" in sent[0]["body"]
        shop.order((p, 2))
        assert len(sent) == 1  # Expo said the device is gone, so it's forgotten


class TestStock:
    def test_taken_on_accept_and_returned_on_cancel(self, shop):
        p = shop.product(stock_qty=5)
        o = shop.order((p, 5))
        assert shop.stock(p) == (5, "Available")
        assert shop.move(o, "Accepted").status_code == 200
        assert shop.stock(p) == (0, "Out of stock")
        shop.move(o, "Shipped")
        assert shop.stock(p) == (0, "Out of stock")
        shop.move(o, "Cancelled")
        assert shop.stock(p) == (5, "Available")
        shop.move(o, "Pending")
        shop.move(o, "Accepted")
        assert shop.stock(p) == (0, "Out of stock")

    def test_cannot_order_more_than_there_is(self, shop):
        p = shop.product(stock_qty=3, options=[{"name": "Size", "values": ["S", "M"]}])
        r = shop.buy((p, 2, {"Size": "S"}), (p, 2, {"Size": "M"}))
        assert r.status_code == 400 and "Only 3" in r.json()["detail"]

    def test_accepting_too_much_changes_nothing(self, shop):
        a, b = shop.product(title="A", stock_qty=5), shop.product(title="B", stock_qty=5)
        first, second = shop.order((a, 2), (b, 4)), shop.order((a, 2), (b, 4))
        assert shop.move(first, "Accepted").status_code == 200
        r = shop.move(second, "Accepted")
        assert r.status_code == 400 and "B" in r.json()["detail"]
        assert (shop.stock(a)[0], shop.stock(b)[0]) == (3, 1)
        got = shop.call("GET", f"/orders/{second['id']}").json()
        assert got["status"] == "Pending" and len(got["status_history"]) == 1 and not got.get("invoice")

    def test_uncounted_products_are_left_alone(self, shop):
        p = shop.product()
        shop.move(shop.order((p, 50)), "Accepted")
        assert shop.stock(p) == (None, "Available")

    def test_editing_without_stock_keeps_the_count(self, shop):
        p = shop.product(stock_qty=5)
        shop.move(shop.order((p, 2)), "Accepted")
        shop.call("PUT", f"/products/{p['id']}", {"title": "New name", "price": 90})
        assert shop.stock(p) == (3, "Available")
        shop.call("PUT", f"/products/{p['id']}", {"title": "New name", "price": 90, "stock_qty": None})
        assert shop.stock(p) == (None, "Available")

    def test_restocking_reopens_the_product(self, shop):
        p = shop.product(stock_qty=0)
        assert p["status"] == "Out of stock"
        shop.call("PUT", f"/products/{p['id']}/stock", {"stock_qty": 4})
        assert shop.stock(p) == (4, "Available")


class TestOptionsAndPricing:
    SIZE = [{"name": "Size", "values": ["S", " M ", "M", ""]}]

    def test_choice_is_required_and_checked(self, shop):
        p = shop.product(options=self.SIZE)
        assert p["options"] == [{"name": "Size", "values": ["S", "M"]}]
        assert shop.buy((p, 1)).status_code == 400
        assert shop.buy((p, 1, {"Size": "XXL"})).status_code == 400
        o = shop.order((p, 1, {"Size": "M", "Evil": "x"}))
        assert o["items"][0]["options"] == {"Size": "M"}

    def test_minimum_covers_all_choices_together(self, shop):
        p = shop.product(options=self.SIZE, min_quantity=12)
        assert shop.buy((p, 6, {"Size": "S"}), (p, 5, {"Size": "M"})).status_code == 400
        assert len(shop.order((p, 6, {"Size": "S"}), (p, 6, {"Size": "M"}))["items"]) == 2

    @pytest.mark.parametrize("options", [
        [{"name": "", "values": ["S"]}], [{"name": "Size", "values": []}],
        [{"name": "Size", "values": ["S"]}, {"name": "size", "values": ["M"]}],
        [{"name": n, "values": ["x"]} for n in "abcd"],
    ])
    def test_bad_options_are_refused(self, shop, options):
        assert shop.call("POST", "/products", {"title": "T", "price": 1, "options": options}).status_code == 400

    def test_delivery_and_discount(self, shop):
        shop.shop(delivery_fee=50, free_delivery_above=500)
        p = shop.product()
        shop.call("POST", "/discounts", {"code": "ten", "kind": "percent", "value": 10, "min_order": 200})
        quote = lambda q, code=None: shop.c.post("/api/storefront/toyshop/quote", json={
            "items": [{"product_id": p["id"], "quantity": q}], "discount_code": code})
        assert quote(1).json()["total"] == 150
        assert quote(5).json()["total"] == 500
        # The discount brings it below the free delivery amount.
        assert quote(5, "TEN").json() == {"subtotal": 500, "discount": 50, "discount_code": "TEN", "delivery_fee": 50, "total": 500, "currency": "INR"}
        assert quote(1, "ten").status_code == 400
        assert quote(5, "nope").status_code == 400
        assert shop.order((p, 5), discount_code="ten")["total"] == 500

    def test_fixed_discount_never_goes_below_zero(self, shop):
        shop.call("POST", "/discounts", {"code": "BIG", "kind": "fixed", "value": 9999})
        assert shop.order((shop.product(), 1), discount_code="big")["total"] == 0

    def test_usage_limit_and_release_on_cancel(self, shop):
        shop.call("POST", "/discounts", {"code": "ONCE", "kind": "fixed", "value": 10, "max_uses": 1})
        p = shop.product()
        o = shop.order((p, 1), discount_code="ONCE")
        assert shop.buy((p, 1), discount_code="ONCE").status_code == 400
        shop.move(o, "Cancelled")
        shop.order((p, 1), discount_code="ONCE")

    def test_expired_code_and_bad_codes(self, shop):
        shop.call("POST", "/discounts", {"code": "OLD", "kind": "fixed", "value": 10, "expires_on": "2020-01-01"})
        assert "expired" in shop.buy((shop.product(), 1), discount_code="OLD").json()["detail"]
        for bad in ({"code": "OLD", "kind": "fixed", "value": 1}, {"code": "X", "kind": "fixed", "value": 1},
                    {"code": "PCT", "kind": "percent", "value": 101}, {"code": "DAY", "kind": "fixed", "value": 1, "expires_on": "soon"}):
            assert shop.call("POST", "/discounts", bad).status_code == 400, bad

    def test_sale_price_only_when_higher(self, shop):
        assert shop.product(compare_at_price=150)["compare_at_price"] == 150
        assert shop.product(compare_at_price=80)["compare_at_price"] is None


class TestBuyerPage:
    def test_shows_the_order_and_escapes_it(self, shop):
        o = shop.order((shop.product(title="<script>x</script>"), 1), buyer_name="<b>Asha</b>", note="</script>")
        r = shop.c.get(o["track_path"])
        assert r.status_code == 200 and "Order #1001" in r.text
        assert "<b>Asha" not in r.text and "<script>x" not in r.text
        assert "nonce-" in r.headers["content-security-policy"]
        assert shop.c.get("/api/track/" + "x" * 24).status_code == 404

    def test_direct_payment(self, shop):
        shop.shop(upi_id="toys@okaxis", upi_name="Toy Shop")
        o = shop.order((shop.product(), 2))
        page = shop.c.get(o["track_path"]).text
        assert "upi://pay?pa=toys@okaxis&amp;pn=Toy%20Shop&amp;am=200.00&amp;cu=INR" in page and "data:image/svg+xml" in page
        assert shop.c.post(o["track_path"] + "/payment", json={"reference": "1"}).status_code == 400
        assert shop.c.post(o["track_path"] + "/payment", json={"reference": "4123 4567 8901"}).status_code == 200
        got = shop.call("GET", f"/orders/{o['id']}").json()
        assert (got["payment_status"], got["payment_ref"]) == ("claimed", "412345678901")
        assert shop.call("GET", "/orders?payment=claimed").json()["total"] == 1
        shop.call("PUT", f"/orders/{o['id']}/payment", {"paid": True})
        assert "upi://" not in shop.c.get(o["track_path"]).text
        assert shop.c.post(o["track_path"] + "/payment", json={"reference": "412345678902"}).status_code == 400

    def test_no_upi_for_other_currencies(self, shop):
        shop.shop(upi_id="toys@okaxis", currency="usd")
        page = shop.c.get(shop.order((shop.product(), 2))["track_path"]).text
        assert "upi://" not in page and "$200" in page

    def test_upi_id_is_not_public(self, shop):
        shop.shop(upi_id="toys@okaxis")
        assert "toys@okaxis" not in shop.c.get("/api/storefront/toyshop").text
        assert "toys@okaxis" not in shop.c.get("/api/shop/toyshop").text

    def test_reviews_need_delivery_and_can_be_hidden(self, shop):
        p = shop.product()
        o = shop.order((p, 1))
        review = lambda **b: shop.c.post(o["track_path"] + "/reviews", json={"product_id": p["id"], "rating": 4, "text": "Good", **b})
        assert review().status_code == 400
        shop.move(o, "Delivered")
        assert review(rating=6).status_code == 422
        assert review(product_id="other").status_code == 400
        assert review().status_code == 200
        assert review().status_code == 400
        public = lambda: shop.c.get(f"/api/storefront/toyshop/products/{p['id']}/reviews").json()
        assert public()[0]["buyer_name"] == "Asha" and "seller_id" not in public()[0]
        assert "★ 4.0" in shop.c.get("/api/shop/toyshop").text
        rid = shop.call("GET", "/reviews").json()["items"][0]["id"]
        shop.call("PUT", f"/reviews/{rid}", {"hidden": True})
        assert public() == [] and "★ 4.0" not in shop.c.get("/api/shop/toyshop").text

    def test_shop_address_comes_from_the_website(self, shop):
        shop.product()
        page = shop.c.get("/api/shop/toyshop", headers={"X-Site-Host": "nowsell.online"}).text
        assert '<link rel="canonical" href="https://nowsell.online/toyshop"' in page
        bad = shop.c.get("/api/shop/toyshop", headers={"X-Site-Host": 'x"><script>'}).text
        assert 'x"><script>' not in bad


class TestInvoices:
    def test_none_until_accepted_then_numbered(self, shop):
        shop.shop(invoice_prefix="zee")
        p = shop.product()
        a, b = shop.order((p, 1)), shop.order((p, 1))
        assert shop.c.get(a["track_path"] + "/invoice").status_code == 404
        year = commerce.financial_year()
        numbers = [shop.move(o, "Accepted").json()["order"]["invoice"]["no"] for o in (b, a)]
        assert numbers == [f"ZEE/{year}/0001", f"ZEE/{year}/0002"] and len(numbers[0]) <= 16
        shop.move(a, "Shipped")
        assert shop.call("GET", f"/orders/{a['id']}").json()["invoice"]["no"] == numbers[1]

    def test_gst_invoice_keeps_details_from_the_day(self, shop):
        shop.shop(gstin="23ABCDE1234F1Z5", legal_name="Zee Toys LLP", default_gst_rate=12)
        o = shop.order((shop.product(price=112, hsn_code="9503"), 1), buyer_state="27")
        shop.move(o, "Accepted")
        shop.shop(legal_name="Renamed")
        page = shop.c.get(o["track_path"] + "/invoice").text
        for text in ("Tax invoice", "Zee Toys LLP", "23ABCDE1234F1Z5", "IGST 12%", "₹12.00", "₹100.00", "9503", "Maharashtra (27)"):
            assert text in page, text
        assert "Renamed" not in page

    def test_same_state_splits_the_tax(self):
        order = {"items": [{"title": "A", "quantity": 1, "price_at_purchase": 118, "gst_rate": 18}], "total": 118}
        got = commerce.build_invoice(order, seller_state="23")
        assert got["taxes"] == [{"label": "CGST 9%", "amount": 9}, {"label": "SGST 9%", "amount": 9}]

    def test_paise_always_add_up(self):
        order = {"discount": 10, "delivery_fee": 7.77, "buyer_state": "27", "items": [
            {"title": str(i), "quantity": q, "price_at_purchase": price, "gst_rate": rate}
            for i, (q, price, rate) in enumerate([(3, 33.33, 5), (1, 0.01, 18), (7, 19.99, 12)])]}
        got = commerce.build_invoice(order, seller_state="23")
        expected = round(3 * 33.33 + 0.01 + 7 * 19.99 - 10 + 7.77, 2)
        assert got["total"] == pytest.approx(expected) and sum(l["amount"] for l in got["lines"]) == pytest.approx(expected)
        assert sum(t["amount"] for t in got["taxes"]) == pytest.approx(got["tax"])

    def test_financial_year_turns_over_in_india(self):
        assert commerce.financial_year(datetime(2027, 3, 31, 18, 29, tzinfo=timezone.utc)) == "26-27"
        assert commerce.financial_year(datetime(2027, 3, 31, 18, 31, tzinfo=timezone.utc)) == "27-28"

    @pytest.mark.parametrize("field,value", [("gstin", "123"), ("upi_id", "nope"), ("currency", "RUPEE"), ("invoice_prefix", "TOOLONG"), ("delivery_fee", -1)])
    def test_bad_shop_settings(self, shop, field, value):
        assert shop.call("PUT", "/me/shop", {field: value}).status_code in (400, 422)

    def test_money(self):
        assert [commerce.money(*a) for a in [(12345678,), (1234.5,), (1234567, "USD"), (5, "AED"), (999,)]] == \
            ["₹1,23,45,678", "₹1,234.50", "$1,234,567", "AED 5", "₹999"]


class TestTeam:
    def join(self, shop, role):
        token = shop.call("POST", "/team/invite", {"name": "Ravi", "role": role}).json()["token"]
        return {"Authorization": f"Bearer {shop.c.post('/api/team/redeem', json={'token': token}).json()['token']}"}

    def test_staff_get_orders_and_stock_only(self, shop):
        p = shop.product(stock_qty=5)
        o = shop.order((p, 1))
        h = self.join(shop, "staff")
        allowed = [("GET", "/me", None), ("GET", "/orders", None), ("GET", "/orders/summary", None), ("GET", f"/orders/{o['id']}", None),
                   ("PUT", f"/orders/{o['id']}/status", {"status": "Accepted"}), ("PUT", f"/orders/{o['id']}/payment", {"paid": True}),
                   ("GET", "/products", None), ("PUT", f"/products/{p['id']}/stock", {"stock_qty": 9}), ("GET", "/notifications", None)]
        denied = [("POST", "/products", {"title": "x", "price": 1}), ("PUT", f"/products/{p['id']}", {"title": "x", "price": 1}),
                  ("DELETE", f"/products/{p['id']}", None), ("PUT", "/me/shop", {"title": "x"}), ("GET", "/discounts", None),
                  ("POST", "/exports", {"kind": "orders"}), ("GET", "/reports/sales?date_from=2026-01-01&date_to=2026-01-02", None),
                  ("GET", "/billing/me", None), ("GET", "/team", None), ("DELETE", "/me", {"confirm_mobile_number": "x"})]
        for method, path, body in allowed:
            assert shop.call(method, path, body, h).status_code == 200, path
        for method, path, body in denied:
            assert shop.call(method, path, body, h).status_code == 403, path
        assert shop.call("GET", f"/orders/{o['id']}").json()["status_history"][-1]["by"] == "Ravi"

    def test_manager_runs_the_shop_but_not_the_account(self, shop):
        h = self.join(shop, "manager")
        shop.shop(upi_id="owner@okaxis")
        assert shop.call("POST", "/products", {"title": "x", "price": 1}, h).status_code == 200
        assert shop.call("PUT", "/me/shop", {"tagline": "Hi", "upi_id": "owner@okaxis"}, h).status_code == 200
        assert shop.call("PUT", "/me/shop", {"upi_id": "thief@okaxis"}, h).status_code == 403
        for method, path in (("POST", "/team/invite"), ("POST", "/team/sign-out-others"), ("GET", "/billing/upi/mine"), ("GET", "/domain-requests/mine"), ("POST", "/handles/claim")):
            assert shop.call(method, path, None, h).status_code == 403, path
        assert shop.call("DELETE", "/me", {"confirm_mobile_number": "x"}, h).status_code == 403

    def test_removed_and_changed_members(self, shop):
        h = self.join(shop, "manager")
        member = shop.call("GET", "/team").json()[0]
        assert member["name"] == "Ravi" and "pin_hash" not in member
        shop.call("PUT", f"/team/{member['id']}", {"role": "staff"})
        assert shop.call("GET", "/discounts", None, h).status_code == 403
        shop.call("DELETE", f"/team/{member['id']}")
        assert shop.call("GET", "/me", None, h).status_code == 401
        assert shop.call("GET", "/team").json() == []

    def test_members_have_their_own_pin(self, shop):
        shop.call("POST", "/auth/set-pin", {"pin": "1111"})
        h = self.join(shop, "staff")
        assert shop.call("GET", "/me", None, h).json()["has_pin"] is False
        shop.call("POST", "/auth/set-pin", {"pin": "2222"}, h)
        assert shop.call("POST", "/auth/verify-pin", {"pin": "1111"}).status_code == 200
        assert shop.call("POST", "/auth/verify-pin", {"pin": "1111"}, h).status_code == 401

    def test_sign_out_everyone_else(self, shop):
        h, old = self.join(shop, "manager"), dict(shop.h)
        shop.h = {"Authorization": f"Bearer {shop.call('POST', '/team/sign-out-others').json()['token']}"}
        assert [shop.call("GET", "/me", None, x).status_code for x in (shop.h, old, h)] == [200, 401, 401]


class TestReportsAndFiles:
    def test_sales_report(self, shop):
        a, b = shop.product(title="A"), shop.product(title="B", price=10)
        paid = shop.order((a, 2), (b, 1))
        shop.move(paid, "Delivered")
        shop.call("PUT", f"/orders/{paid['id']}/payment", {"paid": True})
        shop.move(shop.order((a, 1)), "Accepted")
        shop.move(shop.order((a, 1)), "Cancelled")
        shop.order((a, 1))
        shop.c.get("/api/shop/toyshop", headers={"User-Agent": "Mozilla/5.0"})
        shop.c.get("/api/shop/toyshop", headers={"User-Agent": "Googlebot"})
        today = datetime.now(commerce.IST).date()
        r = shop.call("GET", f"/reports/sales?date_from={today - timedelta(days=6)}&date_to={today + timedelta(days=1)}").json()
        assert (r["sales"], r["orders"], r["average_order"], r["paid"], r["unpaid"], r["views"]) == (310, 2, 155, 210, 100, 1)
        assert len(r["days"]) == 8 and sum(d["sales"] for d in r["days"]) == 310
        assert r["by_status"] == {"Pending": 1, "Accepted": 1, "Shipped": 0, "Delivered": 1, "Cancelled": 1}
        assert r["top_products"][0] == {"title": "A", "quantity": 3, "sales": 300}
        assert shop.call("GET", "/reports/sales?date_from=2020-01-01&date_to=2026-01-01").status_code == 400

    def test_days_follow_the_sellers_clock(self, shop):
        o = shop.order((shop.product(), 1))
        shop.move(o, "Accepted")
        run(server.db.orders.update_one({"id": o["id"]}, {"$set": {"created_at": "2026-01-01T20:00:00+00:00"}}))
        path = "/reports/sales?date_from=2026-01-02&date_to=2026-01-02"
        assert shop.call("GET", path + "&tz_offset=330").json()["orders"] == 1
        assert shop.call("GET", path + "&tz_offset=0").json()["orders"] == 0

    def test_order_download(self, client, shop):
        shop.order((shop.product(), 1), buyer_name="=HYPERLINK(1)")
        url = shop.call("POST", "/exports", {"kind": "orders"}).json()["url"]
        r = client.get(url)
        assert r.status_code == 200 and "attachment" in r.headers["content-disposition"]
        assert "'=HYPERLINK" in r.text and ",+918" in r.text
        token = url.rsplit("/", 1)[1]
        assert client.get("/api/me", headers={"Authorization": f"Bearer {token}"}).status_code == 401
        assert client.get("/api/export/" + shop.h["Authorization"].split()[1]).status_code == 410
        assert shop.call("POST", "/exports", {"kind": "sellers"}).status_code == 400

    CSV = ('Title,Price,Min Quantity,Stock Qty,Group,Options,Image URLs\n'
           'Car,"₹1,250",2,10,Toys,Size=S|L; Color=Red,https://a.com/1.jpg\n'
           ',5,,,,,\nDoll,abc,,,,,\nBus,5,0,,,,\nVan,9,,,toys,,javascript:alert(1)\nBall,20,,,toys,,\n')

    def test_bulk_upload(self, shop):
        check = shop.call("POST", "/products/import", {"csv": self.CSV}).json()
        assert check["ready"] == 2 and check["added"] == 0 and [e["row"] for e in check["errors"]] == [3, 4, 5, 6]
        assert shop.call("GET", "/products").json()["total"] == 0
        assert shop.call("POST", "/products/import", {"csv": self.CSV, "dry_run": False}).json()["added"] == 2
        items = shop.call("GET", "/products").json()["items"]
        car = items[0]
        assert (car["title"], car["price"], car["min_quantity"], car["stock_qty"], len(car["options"])) == ("Car", 1250, 2, 10, 2)
        assert len(shop.call("GET", "/groups").json()) == 1 and items[1]["group_id"] == car["group_id"]
        again = shop.c.get(shop.call("POST", "/exports", {"kind": "products"}).json()["url"]).text
        assert shop.call("POST", "/products/import", {"csv": again}).json()["ready"] == 2

    def test_bulk_upload_respects_the_plan(self, client, shop):
        client.put(f"/api/admin/sellers/{shop.id}/subscription", json={"plan": "standard"}, headers=ADMIN)
        csv = "title,price\n" + "\n".join(f"P{i},5" for i in range(101))
        assert shop.call("POST", "/products/import", {"csv": csv}).json()["room"] == 100
        assert shop.call("POST", "/products/import", {"csv": csv, "dry_run": False}).status_code == 402
        assert shop.call("GET", "/products").json()["total"] == 0

    def test_template_works(self, client, shop):
        template = client.get("/api/product-upload-template.csv").text
        assert shop.call("POST", "/products/import", {"csv": template}).json()["errors"] == []


class TestAdmin:
    def get(self, client, path):
        r = client.get(f"/api/admin{path}", headers=ADMIN)
        assert r.status_code == 200, r.text
        return r.json()

    def test_everything_needs_the_pin(self, client, shop):
        for path in ("activity", "revenue", "site-settings", f"sellers/{shop.id}/products", f"sellers/{shop.id}/orders"):
            assert client.get(f"/api/admin/{path}").status_code == 401, path
        # The fifth miss in a row locks the panel, so this one is turned away for that.
        assert client.post("/api/admin/exports", json={"kind": "sellers"}).status_code in (401, 429)

    def test_activity_records_changes_but_never_secrets(self, client, shop):
        client.put("/api/admin/payment-settings", json={"stripe_secret_key": "sk_live_SECRET"}, headers=ADMIN)
        client.put("/api/admin/settings", json={"admin_pin": "987654"}, headers=ADMIN)
        pin = {"X-Admin-PIN": "987654"}
        client.put(f"/api/admin/sellers/{shop.id}/suspend", json={"suspended": True}, headers=pin)
        assert client.post(f"/api/admin/sellers/{shop.id}/extend", json={"days": -1}, headers=pin).status_code == 400
        r = client.get("/api/admin/activity", headers=pin)
        rows = r.json()["items"]
        assert [x["action"] for x in rows] == ["Suspended or reactivated a seller", "Changed admin settings", "Changed payment settings"]
        assert "toyshop" in rows[0]["target"] and rows[0]["details"] == "suspended: True"
        assert "SECRET" not in r.text and "987654" not in r.text
        assert client.get("/api/admin/activity?q=toyshop", headers=pin).json()["total"] == 1

    def test_seller_products_and_orders(self, client, shop):
        p = shop.product()
        shop.product(title="Doll")
        shop.order((p, 1))
        assert self.get(client, f"/sellers/{shop.id}/products?q=doll")["total"] == 1
        got = self.get(client, f"/sellers/{shop.id}/orders?q=asha&status=Pending")
        assert got["total"] == 1 and not got["items"][0]["track_token"]

    def test_revenue_from_upi_and_search(self, client, shop, monkeypatch):
        monkeypatch.setattr(config, "UPI_VPA", "team@okaxis")
        shop.call("POST", "/billing/upi/request", {"plan": "standard", "utr_ref": "UTR123456"})
        assert self.get(client, "/revenue")["totals"] == []
        rid = self.get(client, "/payment-requests?q=toyshop")["items"][0]["id"]
        assert self.get(client, "/payment-requests?q=utr12")["total"] == 1
        assert self.get(client, "/payment-requests?q=zzz")["total"] == 0
        assert client.post(f"/api/admin/payment-requests/{rid}/approve", headers=ADMIN).status_code == 200
        r = self.get(client, "/revenue")
        assert r["totals"] == [{"currency": "INR", "amount": 3588, "payments": 1}] and r["total"] == 1
        assert r["months"][0]["amounts"] == {"INR": 3588}

    def test_payments_approved_earlier_are_counted_once(self, client, shop):
        run(server.db.payment_requests.insert_one({
            "id": "old", "seller_id": shop.id, "plan": "standard", "amount_inr": 100, "status": "approved",
            "utr_ref": "U1", "created_at": "2026-05-01T00:00:00+00:00", "reviewed_at": "2026-05-02T00:00:00+00:00"}))
        for _ in range(2):
            r = self.get(client, "/revenue")
        assert r["totals"][0]["amount"] == 100 and r["months"][0]["month"] == "2026-05"

    @pytest.mark.parametrize("kind", ["sellers", "revenue", "payment-requests", "domains", "activity"])
    def test_downloads(self, client, shop, kind):
        url = client.post("/api/admin/exports", json={"kind": kind}, headers=ADMIN).json()["url"]
        r = client.get(url)
        assert r.status_code == 200 and r.text.startswith("\ufeff")
        if kind == "sellers":
            assert "toyshop" in r.text

    def test_domain_and_notification_search(self, client, shop):
        client.put(f"/api/admin/sellers/{shop.id}/subscription", json={"plan": "enterprise"}, headers=ADMIN)
        shop.call("POST", "/domain-requests", {"domain": "www.zeetoys.com"})
        client.post("/api/admin/notifications", json={"text": "Maintenance", "priority": "standard", "audience_type": "all"}, headers=ADMIN)
        assert [self.get(client, f"/domain-requests?q={q}")["total"] for q in ("zeetoys", "toyshop", "nope")] == [1, 1, 0]
        assert [self.get(client, f"/notifications?q={q}")["total"] for q in ("maint", "nope")] == [1, 0]

    def test_site_links(self, client):
        put = lambda **b: client.put("/api/admin/site-settings", json=b, headers=ADMIN).status_code
        assert put(play_store_url="https://evil.com/x") == 400
        assert put(play_store_url="https://play.google.com/store/apps/details?id=online.nowsell.app") == 200
        site = client.get("/api/site").json()
        assert "online.nowsell.app" in site["play_store_url"] and site["app_store_url"] is None


class TestExpiryReminders:
    def ends_in(self, shop, days, plan="standard"):
        end = (datetime.now(timezone.utc) + timedelta(days=days)).isoformat()
        run(server.db.users.update_one({"id": shop.id}, {"$set": {"subscription": {"plan": plan, "status": "active", "period_end": end}}}))

    def texts(self, shop):
        return [n["text"] for n in shop.call("GET", "/notifications").json()["notifications"]]

    def test_each_step_replaces_the_last(self, client, shop):
        assert self.texts(shop) == []  # a fresh ten-day trial isn't nagged
        self.ends_in(shop, 40)
        assert self.texts(shop) == []
        for days, words in ((25, "ends on"), (5, "ends on"), (0.5, "ends on"), (-1, "is offline")):
            self.ends_in(shop, days)
            for _ in range(2):
                got = self.texts(shop)
            assert len(got) == 1 and words in got[0]
        self.ends_in(shop, 365)
        assert self.texts(shop) == []
        assert client.get("/api/admin/notifications", headers=ADMIN).json()["total"] == 0

    def test_daily_task(self, client, shop, monkeypatch):
        self.ends_in(shop, 5)
        post = lambda secret: client.post("/api/tasks/daily", headers={"X-Task-Secret": secret})
        assert post("x").status_code == 503
        monkeypatch.setattr(config, "TASK_SECRET", "s3cret")
        assert post("x").status_code == 401
        assert post("s3cret").json()["reminders"] == 1
        assert post("s3cret").json()["reminders"] == 0


def test_sitemap_lists_open_shops(client, shop):
    p = shop.product(title="Toy & Car")
    closed = Shop(client, "closedshop")
    client.put(f"/api/admin/sellers/{closed.id}/suspend", json={"suspended": True}, headers=ADMIN)
    r = client.get("/api/sitemap.xml", headers={"X-Site-Host": "nowsell.online"})
    urls = re.findall("<loc>(.*?)</loc>", r.text)
    assert "https://nowsell.online/privacy" in urls and "https://nowsell.online/toyshop" in urls
    assert f"https://nowsell.online/api/shop/toyshop/p/toy-car-{p['id']}" in urls and not any("closed" in u for u in urls)


def test_shop_page_shares_the_website_address(client, shop, monkeypatch):
    """Even when it was opened on the backend's own address."""
    monkeypatch.setattr(config, "PUBLIC_SITE_URL", "https://nowsell.online")
    page = client.get("/api/shop/toyshop").text
    assert 'const SHOP_URL = "https://nowsell.online/toyshop";' in page
    assert shop.order((shop.product(), 1))["track_url"].startswith("https://nowsell.online/api/track/")
