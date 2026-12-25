"""Tests for pagination and advanced filtering on the Catalog (products)
and Orders screens, plus pagination on the admin list endpoints that back
growing queues (payment requests, domain requests, notifications). Same
in-process TestClient + mongomock-motor approach as the other test files
here.
"""
import itertools

import pytest
from fastapi.testclient import TestClient
from mongomock_motor import AsyncMongoMockClient

import server


# One buyer can only place a few orders in ten minutes, so each gets their own number.
_mobiles = itertools.count(9000000000)


@pytest.fixture
def client():
    server.client = AsyncMongoMockClient()
    server.db = server.client[f"quicksell_pagination_test_{id(object())}"]
    return TestClient(server.app)


def _signup(client, mobile):
    r = client.post("/api/auth/verify-otp", json={"mobile_number": mobile, "code": "123456"})
    assert r.status_code == 200, r.text
    return r.json()


def _auth(token):
    return {"Authorization": f"Bearer {token}"}


def _admin_headers():
    return {"x-admin-pin": "0000"}


class TestProductsPagination:
    def test_default_page_size_and_total(self, client):
        body = _signup(client, "+917011000001")
        headers = _auth(body["token"])
        for i in range(55):
            client.post("/api/products", json={"title": f"Product {i}", "price": 100 + i}, headers=headers)

        r = client.get("/api/products", headers=headers)
        assert r.status_code == 200
        assert r.json()["total"] == 55
        assert len(r.json()["items"]) == 50  # default page size

        r = client.get("/api/products", params={"limit": 50, "offset": 50}, headers=headers)
        assert len(r.json()["items"]) == 5

    def test_filter_by_price_range(self, client):
        body = _signup(client, "+917011000002")
        headers = _auth(body["token"])
        client.post("/api/products", json={"title": "Cheap", "price": 50}, headers=headers)
        client.post("/api/products", json={"title": "Mid", "price": 500}, headers=headers)
        client.post("/api/products", json={"title": "Expensive", "price": 5000}, headers=headers)

        r = client.get("/api/products", params={"min_price": 100, "max_price": 1000}, headers=headers)
        assert r.status_code == 200
        titles = [p["title"] for p in r.json()["items"]]
        assert titles == ["Mid"]

    def test_filter_by_stock_status(self, client):
        body = _signup(client, "+917011000003")
        headers = _auth(body["token"])
        client.post("/api/products", json={"title": "In stock", "price": 10, "status": "Available"}, headers=headers)
        client.post("/api/products", json={"title": "Out", "price": 10, "status": "Out of stock"}, headers=headers)

        r = client.get("/api/products", params={"status": "Out of stock"}, headers=headers)
        assert r.json()["total"] == 1
        assert r.json()["items"][0]["title"] == "Out"

    def test_price_filter_uses_live_jewellery_price_not_stored_price(self, client):
        body = _signup(client, "+917011000004")
        headers = _auth(body["token"])
        client.put("/api/me/product-types", json={"enabled_types": ["jewellery"]}, headers=headers)
        client.put("/api/me/metal-rates", json={"gold_per_gram": 6000, "silver_per_gram": 80}, headers=headers)
        client.post("/api/products", json={
            "title": "Gold Ring", "price": 0, "product_type": "jewellery",
            "metal_type": "gold", "net_weight": 2, "making_charges": 500, "stone_charges": 0,
        }, headers=headers)
        # live price = 2*6000 + 500 = 12500
        r = client.get("/api/products", params={"min_price": 12000, "max_price": 13000}, headers=headers)
        assert r.json()["total"] == 1
        r = client.get("/api/products", params={"min_price": 0, "max_price": 100}, headers=headers)
        assert r.json()["total"] == 0

    def test_combines_group_search_and_pagination(self, client):
        body = _signup(client, "+917011000005")
        headers = _auth(body["token"])
        group = client.post("/api/groups", json={"name": "Toys"}, headers=headers).json()
        client.post("/api/products", json={"title": "Toy Car", "price": 100, "group_id": group["id"]}, headers=headers)
        client.post("/api/products", json={"title": "Toy Gun", "price": 100, "group_id": group["id"]}, headers=headers)
        client.post("/api/products", json={"title": "Other", "price": 100}, headers=headers)

        r = client.get("/api/products", params={"group_id": group["id"], "q": "Toy"}, headers=headers)
        assert r.json()["total"] == 2


class TestOrdersPagination:
    def _seed_order(self, client, headers, handle, title, price, buyer="Buyer"):
        p = client.post("/api/products", json={"title": title, "price": price}, headers=headers).json()
        r = client.post(f"/api/storefront/{handle}/orders", json={
            "buyer_name": buyer, "buyer_mobile": f"+91{next(_mobiles)}", "buyer_address": "Addr",
            "items": [{"product_id": p["id"], "quantity": 1}],
        })
        assert r.status_code == 200, r.text
        return r.json()

    def test_default_page_size_and_total(self, client):
        body = _signup(client, "+917011000010")
        headers = _auth(body["token"])
        client.post("/api/handles/claim", json={"handle": "pagetestshop1"}, headers=headers)
        for i in range(12):
            self._seed_order(client, headers, "pagetestshop1", f"Item {i}", 50)

        r = client.get("/api/orders", params={"limit": 5}, headers=headers)
        assert r.status_code == 200
        assert r.json()["total"] == 12
        assert len(r.json()["items"]) == 5

    def test_filter_by_total_range(self, client):
        body = _signup(client, "+917011000011")
        headers = _auth(body["token"])
        client.post("/api/handles/claim", json={"handle": "pagetestshop2"}, headers=headers)
        self._seed_order(client, headers, "pagetestshop2", "Cheap item", 20)
        self._seed_order(client, headers, "pagetestshop2", "Pricey item", 2000)

        r = client.get("/api/orders", params={"min_total": 100}, headers=headers)
        assert r.json()["total"] == 1
        assert r.json()["items"][0]["items"][0]["title"] == "Pricey item"

    def test_filter_by_date_range(self, client, monkeypatch):
        import server as srv
        body = _signup(client, "+917011000012")
        headers = _auth(body["token"])
        client.post("/api/handles/claim", json={"handle": "pagetestshop3"}, headers=headers)
        self._seed_order(client, headers, "pagetestshop3", "Old order", 30)

        from datetime import datetime, timezone
        today = datetime.now(timezone.utc).date().isoformat()

        r = client.get("/api/orders", params={"date_from": today, "date_to": today}, headers=headers)
        assert r.json()["total"] == 1

        r = client.get("/api/orders", params={"date_from": "2099-01-01"}, headers=headers)
        assert r.json()["total"] == 0

    def test_combines_status_and_pagination(self, client):
        body = _signup(client, "+917011000013")
        headers = _auth(body["token"])
        client.post("/api/handles/claim", json={"handle": "pagetestshop4"}, headers=headers)
        o1 = self._seed_order(client, headers, "pagetestshop4", "A", 10)
        self._seed_order(client, headers, "pagetestshop4", "B", 10)
        client.put(f"/api/orders/{o1['id']}/status", json={"status": "Accepted"}, headers=headers)

        r = client.get("/api/orders", params={"status": "Pending"}, headers=headers)
        assert r.json()["total"] == 1


class TestAdminListsPagination:
    def test_payment_requests_pagination(self, client):
        for i in range(3):
            body = _signup(client, f"+91701200000{i}")
            client.post("/api/billing/upi/request", json={"plan": "standard", "utr_ref": f"UTR{i}"}, headers=_auth(body["token"]))
        r = client.get("/api/admin/payment-requests", params={"limit": 2}, headers=_admin_headers())
        assert r.status_code == 200
        assert r.json()["total"] == 3
        assert len(r.json()["items"]) == 2

    def test_domain_requests_pagination(self, client):
        for i in range(3):
            body = _signup(client, f"+91701300000{i}")
            client.put(f"/api/admin/sellers/{body['user']['id']}/subscription", json={"plan": "enterprise"}, headers=_admin_headers())
            client.post("/api/domain-requests", json={"domain": f"shop{i}.example.com"}, headers=_auth(body["token"]))
        r = client.get("/api/admin/domain-requests", params={"limit": 2}, headers=_admin_headers())
        assert r.status_code == 200
        assert r.json()["total"] == 3
        assert len(r.json()["items"]) == 2

    def test_notifications_pagination(self, client):
        for i in range(3):
            client.post("/api/admin/notifications", json={"text": f"Note {i}", "priority": "standard", "audience_type": "all"}, headers=_admin_headers())
        r = client.get("/api/admin/notifications", params={"limit": 2}, headers=_admin_headers())
        assert r.status_code == 200
        assert r.json()["total"] == 3
        assert len(r.json()["items"]) == 2

    def test_sellers_pagination(self, client):
        for i in range(3):
            _signup(client, f"+91701400000{i}")
        r = client.get("/api/admin/sellers", params={"limit": 2}, headers=_admin_headers())
        assert r.status_code == 200
        assert r.json()["total"] == 3
        assert len(r.json()["sellers"]) == 2
