"""The app store reviewers' demo login, and deleting an account from the web."""
import asyncio
import uuid

import pytest
from fastapi.testclient import TestClient
from mongomock_motor import AsyncMongoMockClient

import config
import server
import storage

A = {"x-admin-pin": "0000"}
demo_shop = server.demo_shop  # modules must load through server
DEMO = demo_shop.MOBILE


@pytest.fixture
def client(tmp_path, monkeypatch):
    server.client = AsyncMongoMockClient()
    server.db = server.client[f"demo_{uuid.uuid4().hex}"]
    monkeypatch.setattr(config, "MEDIA_ROOT", tmp_path)
    storage.reset_storage()
    yield TestClient(server.app)
    storage.reset_storage()


def run(coro):
    return asyncio.new_event_loop().run_until_complete(coro)


def ok(r):
    assert r.status_code == 200, r.text
    return r.json()


def turn(c, on):
    return ok(c.put("/api/admin/demo-login", json={"on": on}, headers=A))


def sign_in(c, code, mobile=DEMO):
    return c.post("/api/auth/verify-otp", json={"mobile_number": mobile, "code": code})


def auth(r):
    return {"Authorization": f"Bearer {ok(r)['token']}"}


class TestDemoLogin:
    def test_off_until_the_owner_turns_it_on(self, client):
        assert ok(client.get("/api/admin/demo-login", headers=A)) == {
            "on": False, "mobile_number": DEMO, "code": None, "handle": "demo-toy-shop", "ready": False}
        assert sign_in(client, "123456").status_code == 400  # not even with the test code
        assert ok(client.post("/api/auth/request-otp", json={"mobile_number": DEMO})) == {"ok": True, "dev_mode": False}

    def test_opens_a_filled_shop(self, client):
        code = turn(client, True)["code"]
        assert sign_in(client, "123456").status_code == 400 or code == "123456"
        h = auth(sign_in(client, code))
        me = ok(client.get("/api/me", headers=h))
        assert (me["handle"], me["has_pin"], me["role"]) == ("demo-toy-shop", False, "owner")
        assert me["subscription"]["active"] and me["subscription"]["period_end"] is None
        products = ok(client.get("/api/products", headers=h))
        assert products["total"] == 12
        for p in products["items"]:
            assert p["image_urls"] and all(client.get(u).status_code == 200 for u in p["image_urls"])
        assert ok(client.get("/api/orders", headers=h))["total"] == 3
        page = client.get("/api/shop/demo-toy-shop")
        assert page.status_code == 200 and "Rainbow stacking rings" in page.text and "noindex" in page.text
        assert "demo-toy-shop" not in client.get("/api/sitemap.xml").text
        p = next(p for p in products["items"] if p["status"] == "Available" and not p["options"] and p["min_quantity"] == 1)
        order = ok(client.post("/api/storefront/demo-toy-shop/orders", json={
            "buyer_name": "R", "buyer_mobile": "+919800000001", "buyer_address": "x", "items": [{"product_id": p["id"], "quantity": 1}]}))
        assert order["order_no"] == 1004
        assert client.put(f"/api/orders/{order['id']}/status", json={"status": "Accepted"}, headers=h).status_code == 200

    def test_the_code_opens_nothing_else(self, client):
        sign_in(client, "123456", "+919100000001")
        code = turn(client, True)["code"]
        assert code == "123456" or sign_in(client, code, "+919100000001").status_code == 400

    def test_next_reviewer_is_not_asked_for_the_last_ones_pin(self, client):
        code = turn(client, True)["code"]
        h = auth(sign_in(client, code))
        ok(client.post("/api/auth/set-pin", json={"pin": "4321"}, headers=h))
        assert ok(sign_in(client, code))["user"]["has_pin"] is False

    def test_turning_off_signs_out_and_changes_the_code(self, client):
        code = turn(client, True)["code"]
        h = auth(sign_in(client, code))
        turn(client, False)
        assert client.get("/api/me", headers=h).status_code == 401
        assert sign_in(client, code).status_code == 400

    def test_wrong_codes_lock_it(self, client):
        code = turn(client, True)["code"]
        wrong = "000000"
        for _ in range(demo_shop.MAX_TRIES):
            assert sign_in(client, wrong).status_code == 400
        assert sign_in(client, code).status_code == 429

    def test_comes_back_after_being_deleted_and_can_be_reset(self, client):
        code = turn(client, True)["code"]
        h = auth(sign_in(client, code))
        ok(client.request("DELETE", "/api/me", json={"confirm_mobile_number": DEMO}, headers=h))
        h = auth(sign_in(client, code))
        items = ok(client.get("/api/products", headers=h))["items"]
        ok(client.delete(f"/api/products/{items[0]['id']}", headers=h))
        ok(client.post("/api/admin/demo-login/reset", headers=A))
        assert ok(client.get("/api/products", headers=auth(sign_in(client, code))))["total"] == 12

    def test_not_counted_and_not_for_support(self, client):
        turn(client, True)
        assert ok(client.get("/api/admin/stats", headers=A))["total_sellers"] == 0
        ok(client.post("/api/admin/logins", json={"name": "Sam", "pin": "123456", "role": "support"}, headers=A))
        t = {"x-admin-token": ok(client.post("/api/admin/login", json={"name": "Sam", "pin": "123456"}))["token"]}
        assert client.get("/api/admin/demo-login", headers=t).status_code == 403
        assert client.get("/api/admin/demo-login").status_code == 401


class TestDeletingFromTheWeb:
    def seller(self, c, mobile="+919100000001"):
        h = auth(sign_in(c, "123456", mobile))
        ok(c.post("/api/products", json={"title": "Car", "price": 10}, headers=h))
        return h

    def delete(self, c, code="123456", mobile="+919100000001"):
        return c.post("/api/account/delete", json={"mobile_number": mobile, "code": code})

    def test_deletes_everything_with_the_right_code_only(self, client):
        h = self.seller(client)
        assert self.delete(client, "999999").status_code == 400
        assert ok(client.get("/api/products", headers=h))["total"] == 1
        ok(self.delete(client, mobile="+91 91000 00001"))
        assert client.get("/api/me", headers=h).status_code == 401
        assert run(server.db.products.count_documents({})) == 0

    def test_makes_no_account_for_an_unknown_number(self, client):
        assert self.delete(client).status_code == 404
        assert run(server.db.users.count_documents({})) == 0

    def test_refused_while_everyone_has_the_test_code(self, client, monkeypatch):
        self.seller(client)
        monkeypatch.setattr(config, "IS_PRODUCTION", True)
        assert self.delete(client).status_code == 503
        assert run(server.db.users.count_documents({})) == 1

    def test_a_real_code_works_once(self, client, monkeypatch):
        self.seller(client)
        run(server.get_settings())
        run(server.db.settings.update_one({"id": "global"}, {"$set": {"otp_provider": "twilio"}}))
        sent = []
        monkeypatch.setattr(server, "send_otp_sms", lambda mobile, code: sent.append(code))
        ok(client.post("/api/auth/request-otp", json={"mobile_number": "+919100000001"}))
        assert self.delete(client, "123456").status_code == 400 or sent[0] == "123456"
        ok(self.delete(client, sent[0]))
        assert self.delete(client, sent[0]).status_code == 400

    def test_suspended_accounts_ask_us(self, client):
        self.seller(client)
        run(server.db.users.update_one({}, {"$set": {"is_suspended": True}}))
        assert self.delete(client).status_code == 403
