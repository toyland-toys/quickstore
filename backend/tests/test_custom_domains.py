"""Tests for custom domain mapping requests (Enterprise feature): a seller
requests their own domain, an admin sees it in the dashboard, and
activates/rejects/removes it. Mapping the DNS/Cloud Run side is manual (see
server.py's comment on the "Custom domain requests" section) -- this only
covers the request/approval workflow. Same in-process TestClient +
mongomock-motor approach as the other test files here.
"""
import pytest
from fastapi.testclient import TestClient
from mongomock_motor import AsyncMongoMockClient

import server


@pytest.fixture
def client():
    server.client = AsyncMongoMockClient()
    server.db = server.client[f"quicksell_domains_test_{id(object())}"]
    return TestClient(server.app)


def _signup(client, mobile):
    r = client.post("/api/auth/verify-otp", json={"mobile_number": mobile, "code": "123456"})
    assert r.status_code == 200, r.text
    return r.json()


def _auth(token):
    return {"Authorization": f"Bearer {token}"}


def _admin_headers():
    return {"x-admin-pin": "0000"}


def _make_enterprise(client, seller_id):
    r = client.put(f"/api/admin/sellers/{seller_id}/subscription", json={"plan": "enterprise"}, headers=_admin_headers())
    assert r.status_code == 200, r.text


class TestCustomDomainRequests:
    def test_requires_enterprise_plan(self, client):
        body = _signup(client, "+917008000001")
        r = client.post("/api/domain-requests", json={"domain": "www.zeetoys.com"}, headers=_auth(body["token"]))
        assert r.status_code == 402

    def test_create_request_normalizes_the_domain(self, client):
        body = _signup(client, "+917008000002")
        _make_enterprise(client, body["user"]["id"])
        r = client.post(
            "/api/domain-requests", json={"domain": "HTTPS://WWW.ZeeToys.com/"}, headers=_auth(body["token"])
        )
        assert r.status_code == 200, r.text
        assert r.json()["domain"] == "www.zeetoys.com"
        assert r.json()["status"] == "pending"

    def test_invalid_domain_rejected(self, client):
        body = _signup(client, "+917008000003")
        _make_enterprise(client, body["user"]["id"])
        r = client.post("/api/domain-requests", json={"domain": "not a domain"}, headers=_auth(body["token"]))
        assert r.status_code == 400

    def test_only_one_open_request_per_seller(self, client):
        body = _signup(client, "+917008000004")
        _make_enterprise(client, body["user"]["id"])
        headers = _auth(body["token"])
        client.post("/api/domain-requests", json={"domain": "www.zeetoys.com"}, headers=headers)
        r = client.post("/api/domain-requests", json={"domain": "shop.other.com"}, headers=headers)
        assert r.status_code == 400

    def test_admin_sees_request_with_seller_info(self, client):
        body = _signup(client, "+917008000005")
        _make_enterprise(client, body["user"]["id"])
        client.post("/api/domain-requests", json={"domain": "www.zeetoys.com"}, headers=_auth(body["token"]))
        r = client.get("/api/admin/domain-requests", params={"status": "pending"}, headers=_admin_headers())
        assert r.status_code == 200
        assert r.json()["total"] == 1
        assert r.json()["items"][0]["seller_mobile_number"] == "+917008000005"

    def test_activate_sets_custom_domain_on_seller(self, client):
        body = _signup(client, "+917008000006")
        _make_enterprise(client, body["user"]["id"])
        headers = _auth(body["token"])
        req_id = client.post("/api/domain-requests", json={"domain": "www.zeetoys.com"}, headers=headers).json()["id"]

        r = client.post(f"/api/admin/domain-requests/{req_id}/activate", json={"admin_notes": "mapped"}, headers=_admin_headers())
        assert r.status_code == 200, r.text

        me = client.get("/api/me", headers=headers).json()
        assert me["custom_domain"] == "www.zeetoys.com"

        # can't activate again
        r = client.post(f"/api/admin/domain-requests/{req_id}/activate", json={}, headers=_admin_headers())
        assert r.status_code == 400

    def test_cannot_claim_a_domain_already_active_for_another_seller(self, client):
        body1 = _signup(client, "+917008000007")
        _make_enterprise(client, body1["user"]["id"])
        req_id = client.post(
            "/api/domain-requests", json={"domain": "www.zeetoys.com"}, headers=_auth(body1["token"])
        ).json()["id"]
        client.post(f"/api/admin/domain-requests/{req_id}/activate", json={}, headers=_admin_headers())

        body2 = _signup(client, "+917008000008")
        _make_enterprise(client, body2["user"]["id"])
        r = client.post("/api/domain-requests", json={"domain": "www.zeetoys.com"}, headers=_auth(body2["token"]))
        assert r.status_code == 400

    def test_remove_clears_custom_domain(self, client):
        body = _signup(client, "+917008000009")
        _make_enterprise(client, body["user"]["id"])
        headers = _auth(body["token"])
        req_id = client.post("/api/domain-requests", json={"domain": "www.zeetoys.com"}, headers=headers).json()["id"]
        client.post(f"/api/admin/domain-requests/{req_id}/activate", json={}, headers=_admin_headers())

        r = client.post(f"/api/admin/domain-requests/{req_id}/remove", json={}, headers=_admin_headers())
        assert r.status_code == 200, r.text
        me = client.get("/api/me", headers=headers).json()
        assert me["custom_domain"] is None

        # can't remove again
        r = client.post(f"/api/admin/domain-requests/{req_id}/remove", json={}, headers=_admin_headers())
        assert r.status_code == 400

    def test_removing_lets_seller_request_again(self, client):
        body = _signup(client, "+917008000010")
        _make_enterprise(client, body["user"]["id"])
        headers = _auth(body["token"])
        req_id = client.post("/api/domain-requests", json={"domain": "www.zeetoys.com"}, headers=headers).json()["id"]
        client.post(f"/api/admin/domain-requests/{req_id}/activate", json={}, headers=_admin_headers())
        client.post(f"/api/admin/domain-requests/{req_id}/remove", json={}, headers=_admin_headers())

        r = client.post("/api/domain-requests", json={"domain": "shop.other.com"}, headers=headers)
        assert r.status_code == 200, r.text

    def test_seller_can_cancel_a_pending_request(self, client):
        body = _signup(client, "+917008000011")
        _make_enterprise(client, body["user"]["id"])
        headers = _auth(body["token"])
        req_id = client.post("/api/domain-requests", json={"domain": "www.zeetoys.com"}, headers=headers).json()["id"]

        r = client.delete(f"/api/domain-requests/{req_id}", headers=headers)
        assert r.status_code == 200, r.text
        mine = client.get("/api/domain-requests/mine", headers=headers).json()
        assert mine[0]["status"] == "removed"

        # free to request again right away
        r = client.post("/api/domain-requests", json={"domain": "www.zeetoys.com"}, headers=headers)
        assert r.status_code == 200

    def test_seller_cannot_cancel_an_active_request(self, client):
        body = _signup(client, "+917008000012")
        _make_enterprise(client, body["user"]["id"])
        headers = _auth(body["token"])
        req_id = client.post("/api/domain-requests", json={"domain": "www.zeetoys.com"}, headers=headers).json()["id"]
        client.post(f"/api/admin/domain-requests/{req_id}/activate", json={}, headers=_admin_headers())

        r = client.delete(f"/api/domain-requests/{req_id}", headers=headers)
        assert r.status_code == 404

    def test_admin_reject_records_notes(self, client):
        body = _signup(client, "+917008000013")
        _make_enterprise(client, body["user"]["id"])
        headers = _auth(body["token"])
        req_id = client.post("/api/domain-requests", json={"domain": "www.zeetoys.com"}, headers=headers).json()["id"]

        r = client.post(
            f"/api/admin/domain-requests/{req_id}/reject", json={"admin_notes": "domain ownership unverified"}, headers=_admin_headers()
        )
        assert r.status_code == 200, r.text
        row = client.get("/api/admin/domain-requests", headers=_admin_headers()).json()["items"][0]
        assert row["status"] == "rejected"
        assert row["admin_notes"] == "domain ownership unverified"

        # seller is free to try again
        r = client.post("/api/domain-requests", json={"domain": "www.zeetoys.com"}, headers=headers)
        assert r.status_code == 200
