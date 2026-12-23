"""Tests for the admin-configurable support contact (WhatsApp number +
email) shown to sellers in the app's Contact Support screen. Same
in-process TestClient + mongomock-motor approach as the other test files
here.
"""
import pytest
from fastapi.testclient import TestClient
from mongomock_motor import AsyncMongoMockClient

import server


@pytest.fixture
def client():
    server.client = AsyncMongoMockClient()
    server.db = server.client[f"quicksell_support_test_{id(object())}"]
    return TestClient(server.app)


def _signup(client, mobile):
    r = client.post("/api/auth/verify-otp", json={"mobile_number": mobile, "code": "123456"})
    assert r.status_code == 200, r.text
    return r.json()


def _auth(token):
    return {"Authorization": f"Bearer {token}"}


def _admin_headers():
    return {"x-admin-pin": "0000"}


class TestSupportContact:
    def test_defaults_to_unset(self, client):
        body = _signup(client, "+917006000001")
        r = client.get("/api/support", headers=_auth(body["token"]))
        assert r.status_code == 200
        assert r.json() == {"whatsapp_number": None, "email": None}

    def test_admin_sets_contact_and_seller_sees_it(self, client):
        r = client.put(
            "/api/admin/support-settings",
            json={"whatsapp_number": "+919876543210", "email": "support@nowsell.online"},
            headers=_admin_headers(),
        )
        assert r.status_code == 200, r.text
        assert r.json() == {"whatsapp_number": "+919876543210", "email": "support@nowsell.online"}

        body = _signup(client, "+917006000002")
        r = client.get("/api/support", headers=_auth(body["token"]))
        assert r.json() == {"whatsapp_number": "+919876543210", "email": "support@nowsell.online"}

    def test_partial_update_keeps_the_other_field(self, client):
        client.put(
            "/api/admin/support-settings",
            json={"whatsapp_number": "+919876543210", "email": "support@nowsell.online"},
            headers=_admin_headers(),
        )
        client.put("/api/admin/support-settings", json={"whatsapp_number": "+911111111111"}, headers=_admin_headers())
        r = client.get("/api/admin/support-settings", headers=_admin_headers())
        assert r.json() == {"whatsapp_number": "+911111111111", "email": "support@nowsell.online"}

    def test_invalid_whatsapp_number_rejected(self, client):
        r = client.put("/api/admin/support-settings", json={"whatsapp_number": "not-a-number"}, headers=_admin_headers())
        assert r.status_code == 400

    def test_invalid_email_rejected(self, client):
        r = client.put("/api/admin/support-settings", json={"email": "not-an-email"}, headers=_admin_headers())
        assert r.status_code == 400

    def test_clearing_a_field_with_empty_string(self, client):
        client.put(
            "/api/admin/support-settings",
            json={"whatsapp_number": "+919876543210", "email": "support@nowsell.online"},
            headers=_admin_headers(),
        )
        client.put("/api/admin/support-settings", json={"email": ""}, headers=_admin_headers())
        r = client.get("/api/admin/support-settings", headers=_admin_headers())
        assert r.json() == {"whatsapp_number": "+919876543210", "email": ""}

    def test_non_admin_cannot_set_it(self, client):
        r = client.put("/api/admin/support-settings", json={"email": "x@x.com"}, headers={"x-admin-pin": "9999"})
        assert r.status_code == 401

    def test_requires_seller_auth(self, client):
        r = client.get("/api/support")
        assert r.status_code == 401
