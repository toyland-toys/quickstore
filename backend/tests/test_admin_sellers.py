"""Admin seller-management tests: listing, detail, plan override, and the
cascading delete used to free up a mobile number for re-testing.

Same in-process approach as test_subscriptions.py (TestClient + mongomock-motor,
no live server or real MongoDB needed).
"""
import asyncio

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
