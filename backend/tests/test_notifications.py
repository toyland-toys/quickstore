"""Tests for admin broadcast notifications: sending to all/plan/selected
sellers, per-seller read/dismiss tracking, the critical-banner dismiss
behavior, and admin's send history with read counts. Same in-process
TestClient + mongomock-motor approach as the other test files here.
"""
import pytest
from fastapi.testclient import TestClient
from mongomock_motor import AsyncMongoMockClient

import server


@pytest.fixture
def client():
    server.client = AsyncMongoMockClient()
    server.db = server.client[f"quicksell_notifications_test_{id(object())}"]
    return TestClient(server.app)


def _signup(client, mobile):
    r = client.post("/api/auth/verify-otp", json={"mobile_number": mobile, "code": "123456"})
    assert r.status_code == 200, r.text
    return r.json()


def _auth(token):
    return {"Authorization": f"Bearer {token}"}


def _admin_headers():
    return {"x-admin-pin": "0000"}


class TestNotifications:
    def test_broadcast_to_all_reaches_every_seller(self, client):
        s1 = _signup(client, "+917010000001")
        s2 = _signup(client, "+917010000002")
        r = client.post(
            "/api/admin/notifications", json={"text": "Maintenance tonight", "priority": "standard", "audience_type": "all"},
            headers=_admin_headers(),
        )
        assert r.status_code == 200, r.text
        assert r.json()["recipient_count"] == 2

        for s in (s1, s2):
            r = client.get("/api/notifications", headers=_auth(s["token"]))
            assert r.json()["unread_count"] == 1
            assert r.json()["notifications"][0]["read"] is False

    def test_mark_all_read_clears_unread_count(self, client):
        s1 = _signup(client, "+917010000003")
        client.post("/api/admin/notifications", json={"text": "Hi", "priority": "standard", "audience_type": "all"}, headers=_admin_headers())
        headers = _auth(s1["token"])
        client.post("/api/notifications/mark-all-read", headers=headers)
        r = client.get("/api/notifications", headers=headers)
        assert r.json()["unread_count"] == 0
        assert r.json()["notifications"][0]["read"] is True

    def test_plan_targeted_notification_only_reaches_that_plan(self, client):
        free_seller = _signup(client, "+917010000004")
        std_seller = _signup(client, "+917010000005")
        client.put(f"/api/admin/sellers/{std_seller['user']['id']}/subscription", json={"plan": "standard"}, headers=_admin_headers())

        r = client.post(
            "/api/admin/notifications",
            json={"text": "Standard plan price change", "priority": "critical", "audience_type": "plan", "audience_plan": "standard"},
            headers=_admin_headers(),
        )
        assert r.status_code == 200, r.text
        assert r.json()["recipient_count"] == 1

        r = client.get("/api/notifications", headers=_auth(free_seller["token"]))
        assert r.json()["unread_count"] == 0
        r = client.get("/api/notifications", headers=_auth(std_seller["token"]))
        assert r.json()["unread_count"] == 1
        assert r.json()["notifications"][0]["priority"] == "critical"

    def test_sellers_targeted_notification_only_reaches_selected_ones(self, client):
        s1 = _signup(client, "+917010000006")
        s2 = _signup(client, "+917010000007")
        client.post(
            "/api/admin/notifications",
            json={"text": "Just for you", "priority": "standard", "audience_type": "sellers", "audience_seller_ids": [s1["user"]["id"]]},
            headers=_admin_headers(),
        )
        r1 = client.get("/api/notifications", headers=_auth(s1["token"]))
        r2 = client.get("/api/notifications", headers=_auth(s2["token"]))
        assert r1.json()["unread_count"] == 1
        assert r2.json()["unread_count"] == 0

    def test_dismiss_marks_read_and_sets_dismissed(self, client):
        s1 = _signup(client, "+917010000008")
        r = client.post("/api/admin/notifications", json={"text": "Critical note", "priority": "critical", "audience_type": "all"}, headers=_admin_headers())
        notif_id = r.json()["id"]
        headers = _auth(s1["token"])

        r = client.post(f"/api/notifications/{notif_id}/dismiss", headers=headers)
        assert r.status_code == 200
        n = client.get("/api/notifications", headers=headers).json()["notifications"][0]
        assert n["dismissed"] is True
        assert n["read"] is True

    def test_admin_history_shows_read_counts(self, client):
        s1 = _signup(client, "+917010000009")
        s2 = _signup(client, "+917010000010")
        r = client.post("/api/admin/notifications", json={"text": "Note", "priority": "standard", "audience_type": "all"}, headers=_admin_headers())
        notif_id = r.json()["id"]
        client.post("/api/notifications/mark-all-read", headers=_auth(s1["token"]))

        r = client.get("/api/admin/notifications", headers=_admin_headers())
        row = next(n for n in r.json()["items"] if n["id"] == notif_id)
        assert row["read_count"] == 1
        assert row["recipient_count"] == 2

    def test_retract_hides_it_from_sellers_going_forward(self, client):
        s1 = _signup(client, "+917010000011")
        r = client.post("/api/admin/notifications", json={"text": "Oops typo", "priority": "standard", "audience_type": "all"}, headers=_admin_headers())
        notif_id = r.json()["id"]

        r = client.delete(f"/api/admin/notifications/{notif_id}", headers=_admin_headers())
        assert r.status_code == 200

        r = client.get("/api/notifications", headers=_auth(s1["token"]))
        assert r.json()["unread_count"] == 0
        assert len(r.json()["notifications"]) == 0

    def test_validation_errors(self, client):
        r = client.post("/api/admin/notifications", json={"text": "", "priority": "standard", "audience_type": "all"}, headers=_admin_headers())
        assert r.status_code == 400
        r = client.post("/api/admin/notifications", json={"text": "x", "priority": "urgent", "audience_type": "all"}, headers=_admin_headers())
        assert r.status_code == 400
        r = client.post("/api/admin/notifications", json={"text": "x", "priority": "standard", "audience_type": "plan"}, headers=_admin_headers())
        assert r.status_code == 400
        r = client.post(
            "/api/admin/notifications",
            json={"text": "x", "priority": "standard", "audience_type": "sellers", "audience_seller_ids": []},
            headers=_admin_headers(),
        )
        assert r.status_code == 400

    def test_non_admin_cannot_send(self, client):
        r = client.post(
            "/api/admin/notifications", json={"text": "x", "priority": "standard", "audience_type": "all"},
            headers={"x-admin-pin": "9999"},
        )
        assert r.status_code == 401
