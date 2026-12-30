"""Pausing a shop, and shops the team fills in before handing them to a seller."""
import asyncio
import uuid

import pytest
from fastapi.testclient import TestClient
from mongomock_motor import AsyncMongoMockClient

import server

A = {"x-admin-pin": "0000"}
CSV = "title,price,group\nTractor,250,Toys\nRings,99,Puzzles\n"
ORDER = {"buyer_name": "Asha", "buyer_mobile": "+919800000001", "buyer_address": "4 Park St"}


@pytest.fixture
def client():
    server.client = AsyncMongoMockClient()
    server.db = server.client[f"prepared_{uuid.uuid4().hex}"]
    return TestClient(server.app)


def run(coro):
    return asyncio.new_event_loop().run_until_complete(coro)


def ok(r):
    assert r.status_code == 200, r.text
    return r.json()


def signup(c, mobile, handle=None):
    body = ok(c.post("/api/auth/verify-otp", json={"mobile_number": mobile, "code": "123456"}))
    h = {"Authorization": f"Bearer {body['token']}"}
    if handle:
        ok(c.post("/api/handles/claim", json={"handle": handle}, headers=h))
    return body["user"]["id"], h


def prepare(c, handle="sharma"):
    shop = ok(c.post("/api/admin/shops", json={"handle": handle, "title": "Sharma Toys"}, headers=A))
    h = {"Authorization": "Bearer " + ok(c.post(f"/api/admin/shops/{shop['id']}/session", headers=A))["token"]}
    assert ok(c.post("/api/products/import", json={"csv": CSV, "dry_run": False}, headers=h))["added"] == 2
    ok(c.put("/api/me/shop", json={"address": "12 Market Road", "bg_color": "#2D4F8E"}, headers=h))
    return shop["id"], h


def show(c, shop_id, paused=False):
    ok(c.put(f"/api/admin/sellers/{shop_id}/pause", json={"paused": paused}, headers=A))


class TestPause:
    def test_hides_the_shop_but_not_the_app(self, client):
        sid, h = signup(client, "+919100000001", "zee")
        p = ok(client.post("/api/products", json={"title": "Car", "price": 10}, headers=h))
        show(client, sid, paused=True)
        assert client.get("/api/shop/zee").status_code == 503
        assert "renew" not in client.get("/api/shop/zee").text
        assert client.get(f"/api/shop/zee/p/car-{p['id']}").status_code == 503
        assert client.get("/api/storefront/zee").status_code == 503
        body = {**ORDER, "items": [{"product_id": p["id"], "quantity": 1}]}
        assert client.post("/api/storefront/zee/orders", json=body).status_code == 503
        assert client.post("/api/storefront/zee/visitors", json={"name": "x"}).status_code == 503
        assert "/zee" not in client.get("/api/sitemap.xml").text
        assert ok(client.get("/api/me", headers=h))["shop_paused"] is True
        assert ok(client.get("/api/products", headers=h))["total"] == 1
        found = ok(client.get("/api/admin/sellers?paused=1", headers=A))
        assert [s["shop_paused"] for s in found["sellers"]] == [True]
        show(client, sid)
        assert client.get("/api/shop/zee").status_code == 200
        ok(client.post("/api/storefront/zee/orders", json=body))

    def test_support_logins_cannot(self, client):
        sid, _ = signup(client, "+919100000001", "zee")
        ok(client.post("/api/admin/logins", json={"name": "Sam", "pin": "123456", "role": "support"}, headers=A))
        t = {"x-admin-token": ok(client.post("/api/admin/login", json={"name": "Sam", "pin": "123456"}))["token"]}
        assert client.put(f"/api/admin/sellers/{sid}/pause", json={"paused": True}, headers=t).status_code == 403
        for method, path in (("GET", ""), ("POST", ""), ("POST", "/x/session"), ("POST", "/x/transfer"), ("DELETE", "/x")):
            assert client.request(method, f"/api/admin/shops{path}", headers=t, json={}).status_code == 403
        assert client.get("/api/admin/shops").status_code == 401


class TestPreparing:
    def test_starts_hidden_then_shows_as_a_preview(self, client):
        sid, _ = prepare(client)
        assert client.get("/api/shop/sharma").status_code == 404
        show(client, sid)
        page = client.get("/api/shop/sharma")
        assert page.status_code == 200 and "Tractor" in page.text and "Preview only" in page.text and "noindex" in page.text
        assert "/sharma" not in client.get("/api/sitemap.xml").text
        store = ok(client.get("/api/storefront/sharma"))
        assert store["seller"]["mobile_number"] == ""
        r = client.post("/api/storefront/sharma/orders", json={**ORDER, "items": [{"product_id": store["products"][0]["id"], "quantity": 1}]})
        assert r.status_code == 403
        ok(client.post("/api/storefront/sharma/visitors", json={"name": "Asha", "mobile": "98"}))
        assert run(server.db.visitors.count_documents({})) == 0

    def test_many_shops_each_with_its_own_link(self, client):
        prepare(client, "one-shop"), prepare(client, "two-shop")
        assert ok(client.get("/api/admin/shops", headers=A))["total"] == 2
        assert ok(client.get("/api/admin/shops?q=two", headers=A))["items"][0]["products"] == 2
        signup(client, "+919100000001", "zee")
        for taken in ("one-shop", "zee", "admin-shops", "No Spaces"):
            assert client.post("/api/admin/shops", json={"handle": taken}, headers=A).status_code in (400, 409)
        assert ok(client.get("/api/handles/check?handle=one-shop"))["available"] is False

    def test_nobody_can_sign_in_to_one(self, client):
        sid, _ = prepare(client)
        for path, extra in (("request-otp", {}), ("verify-otp", {"code": "123456"})):
            assert client.post(f"/api/auth/{path}", json={"mobile_number": f"prepared:{sid}", **extra}).status_code == 400

    def test_not_counted_as_a_seller(self, client):
        prepare(client), signup(client, "+919100000001", "zee")
        stats = ok(client.get("/api/admin/stats", headers=A))
        assert (stats["total_sellers"], stats["prepared_shops"], stats["sellers_with_handle"]) == (1, 1, 1)
        assert sum(stats["sellers_by_plan"].values()) == 1
        assert ok(client.get("/api/admin/sellers", headers=A))["total"] == 1

    def test_what_belongs_to_the_seller_is_off(self, client):
        _, h = prepare(client)
        assert ok(client.get("/api/me", headers=h))["role"] == "manager"
        for method, path, body in (
            ("POST", "team/invite", {}), ("DELETE", "me", {"confirm_mobile_number": ""}), ("POST", "auth/set-pin", {"pin": "1234"}),
            ("POST", "push-tokens", {"token": "ExpoPushToken[abc]"}), ("GET", "billing/me", None), ("PUT", "me/shop", {"upi_id": "me@okaxis"}),
        ):
            assert client.request(method, f"/api/{path}", json=body, headers=h).status_code == 403, path

    def test_ends_with_the_admins_login(self, client):
        sid, _ = prepare(client)
        login = ok(client.post("/api/admin/logins", json={"name": "Ravi", "pin": "123456", "role": "admin"}, headers=A))
        t = {"x-admin-token": ok(client.post("/api/admin/login", json={"name": "Ravi", "pin": "123456"}))["token"]}
        h = {"Authorization": "Bearer " + ok(client.post(f"/api/admin/shops/{sid}/session", headers=t))["token"]}
        ok(client.get("/api/me", headers=h))
        ok(client.delete(f"/api/admin/logins/{login['id']}", headers=A))
        assert client.get("/api/me", headers=h).status_code == 401

    def test_only_prepared_shops_open_this_way(self, client):
        sid, _ = signup(client, "+919100000001", "zee")
        assert client.post(f"/api/admin/shops/{sid}/session", headers=A).status_code == 404
        assert client.delete(f"/api/admin/shops/{sid}", headers=A).status_code == 404
        assert client.post(f"/api/admin/shops/{sid}/transfer", json={"mobile_number": "9100000002"}, headers=A).status_code == 404

    def test_delete_frees_the_link(self, client):
        sid, _ = prepare(client)
        ok(client.delete(f"/api/admin/shops/{sid}", headers=A))
        assert ok(client.get("/api/handles/check?handle=sharma"))["available"] is True
        assert run(server.db.products.count_documents({})) == 0


class TestHandingOver:
    def go(self, client, sid, mobile, **extra):
        return client.post(f"/api/admin/shops/{sid}/transfer", json={"mobile_number": mobile, **extra}, headers=A)

    def test_to_a_number_with_no_account(self, client):
        sid, h = prepare(client)
        look = ok(client.get(f"/api/admin/shops/{sid}/transfer?mobile_number=91000 00005", headers=A))
        assert (look["mobile_number"], look["account"], look["products"]) == ("+919100000005", None, 2)
        ok(self.go(client, sid, "9100000005"))
        assert client.get("/api/me", headers=h).status_code == 401  # the admin is out
        seller, s = signup(client, "+919100000005")
        me = ok(client.get("/api/me", headers=s))
        assert (me["handle"], me["role"], me["prepared"], me["has_pin"]) == ("sharma", "owner", False, False)
        assert me["subscription"]["days_left"] > 0 and me["shop"]["whatsapp_number"] == "+919100000005"
        assert me["shop"]["address"] == "12 Market Road"
        store = ok(client.get("/api/storefront/sharma"))
        ok(client.post("/api/storefront/sharma/orders", json={**ORDER, "items": [{"product_id": store["products"][0]["id"], "quantity": 1}]}))
        assert "Preview only" not in client.get("/api/shop/sharma").text
        assert ok(client.get("/api/admin/shops", headers=A))["total"] == 0
        assert self.go(client, sid, "9100000006").status_code == 404

    def test_into_an_account_that_already_has_things(self, client):
        sid, h = prepare(client)
        seller, s = signup(client, "+919100000005", "my-old-shop")
        ok(client.post("/api/auth/set-pin", json={"pin": "4321"}, headers=s))
        ok(client.put("/api/me/shop", json={"email": "me@shop.example", "address": "My own address"}, headers=s))
        toys = ok(client.post("/api/groups", json={"name": "toys"}, headers=s))["id"]
        ok(client.post("/api/products", json={"title": "Mine", "price": 5, "group_id": toys}, headers=s))
        for kind, headers in ((10, h), (20, s)):
            ok(client.post("/api/discounts", json={"code": "SAME", "kind": "percent", "value": kind}, headers=headers))
        look = ok(client.get(f"/api/admin/shops/{sid}/transfer?mobile_number=9100000005", headers=A))["account"]
        assert (look["handle"], look["products"], look["over_limit"]) == ("my-old-shop", 1, False)
        assert self.go(client, sid, "9100000005").status_code == 409
        ok(self.go(client, sid, "9100000005", replace_handle=True))

        me = ok(client.get("/api/me", headers=s))  # still signed in, same PIN
        ok(client.post("/api/auth/verify-pin", json={"pin": "4321"}, headers=s))
        shop = me["shop"]
        assert (me["id"], me["handle"]) == (seller, "sharma")
        assert (shop["title"], shop["address"], shop["email"], shop["bg_color"]) == ("Sharma Toys", "My own address", "me@shop.example", "#2D4F8E")
        products = ok(client.get("/api/products", headers=s))["items"]
        assert {p["title"] for p in products} == {"Mine", "Tractor", "Rings"}
        groups = ok(client.get("/api/groups", headers=s))
        assert sorted(g["name"] for g in groups) == ["Puzzles", "toys"]
        assert {p["group_id"] for p in products if p["title"] in ("Mine", "Tractor")} == {toys}
        assert [d["value"] for d in ok(client.get("/api/discounts", headers=s))] == [20]
        assert client.get("/api/shop/my-old-shop").status_code == 404
        assert client.get("/api/shop/sharma").status_code == 200
        assert client.get("/api/me", headers=h).status_code == 401
        assert run(server.db.users.count_documents({})) == 1

    def test_can_be_finished_after_stopping_half_way(self, client, monkeypatch):
        sid, _ = prepare(client)
        seller, s = signup(client, "+919100000005")
        real = server._delete_seller_account

        async def stop(*a, **k):
            raise RuntimeError("server stopped")
        monkeypatch.setattr(server, "_delete_seller_account", stop)
        with pytest.raises(RuntimeError):
            self.go(client, sid, "9100000005")
        monkeypatch.setattr(server, "_delete_seller_account", real)
        assert self.go(client, sid, "9100000006").status_code == 409
        ok(self.go(client, sid, "9100000005"))
        assert ok(client.get("/api/products", headers=s))["total"] == 2
        assert ok(client.get("/api/me", headers=s))["handle"] == "sharma"
        assert ok(client.get("/api/admin/shops", headers=A))["total"] == 0

    def test_refuses(self, client):
        sid, _ = prepare(client)
        seller, _ = signup(client, "+919100000005")
        ok(client.put(f"/api/admin/sellers/{seller}/suspend", json={"suspended": True}, headers=A))
        assert self.go(client, sid, "9100000005").status_code == 400
        assert self.go(client, sid, "12345").status_code == 400

    def test_is_written_down(self, client):
        sid, _ = prepare(client)
        ok(self.go(client, sid, "9100000005"))
        log = ok(client.get("/api/admin/activity", headers=A))["items"]
        assert (log[0]["action"], log[0]["target"]) == ("Handed a shop over to a seller", "/sharma (no seller yet)")
        assert "9100000005" in log[0]["details"]
