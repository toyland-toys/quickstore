"""Separate admin logins: who gets in, what each role can do, and removal."""
import pytest
from fastapi.testclient import TestClient
from mongomock_motor import AsyncMongoMockClient

import server

OWNER = {"X-Admin-PIN": "0000"}


@pytest.fixture
def client():
    server.client = AsyncMongoMockClient()
    server.db = server.client[f"logins_{id(object())}"]
    return TestClient(server.app)


@pytest.fixture
def seller(client):
    return client.post("/api/auth/verify-otp", json={"mobile_number": "+917200000001", "code": "123456"}).json()["user"]["id"]


def add(client, name="Ravi", pin="246810", role="support", headers=OWNER):
    return client.post("/api/admin/logins", json={"name": name, "pin": pin, "role": role}, headers=headers)


def sign_in(client, name="Ravi", pin="246810"):
    return client.post("/api/admin/login", json={"name": name, "pin": pin})


def session(client, **login):
    assert add(client, **login).status_code == 200
    return {"X-Admin-Token": sign_in(client, login.get("name", "Ravi")).json()["token"]}


def test_owner_pin_works_as_before(client):
    r = client.post("/api/admin/login", json={"pin": "0000"}).json()
    assert r["role"] == "owner" and r["token"] is None
    assert client.get("/api/admin/stats", headers=OWNER).status_code == 200


def test_sign_in_ignores_case_and_hides_secrets(client):
    r = add(client)
    assert r.json()["name"] == "Ravi" and "pin" not in r.text and "version" not in r.text
    assert sign_in(client, " ravi ").json()["role"] == "support"
    assert "pin" not in client.get("/api/admin/logins", headers=OWNER).text
    assert sign_in(client, "Ravi", "0000").status_code == 401
    assert sign_in(client, "Nobody").json() == sign_in(client, "Ravi", "111111").json()


@pytest.mark.parametrize("bad", [{"name": " "}, {"name": "Owner"}, {"pin": "12345"}, {"pin": "abcdef"}, {"role": "owner"}])
def test_bad_logins_are_refused(client, bad):
    assert add(client, **bad).status_code == 400


def test_names_are_unique(client):
    add(client)
    assert add(client, name="RAVI").status_code == 400


def test_support_role(client, seller):
    h = session(client, role="support")
    call = lambda m, p, b=None: client.request(m, f"/api/admin{p}", json=b, headers=h).status_code
    for path in ("/stats", "/sellers", f"/sellers/{seller}", f"/sellers/{seller}/orders", f"/sellers/{seller}/products", "/domain-requests"):
        assert call("GET", path) == 200, path
    assert call("POST", f"/sellers/{seller}/reset-pin") == 200
    assert "estimated_mrr_inr" not in client.get("/api/admin/stats", headers=h).json()
    denied = [("GET", "/payment-requests"), ("GET", "/revenue"), ("GET", "/activity"), ("GET", "/payment-settings"), ("GET", "/logins"),
              ("GET", "/coupons"), ("PUT", f"/sellers/{seller}/subscription", {"plan": "standard"}), ("POST", f"/sellers/{seller}/extend", {"days": 9}),
              ("PUT", f"/sellers/{seller}/suspend", {"suspended": True}), ("DELETE", f"/sellers/{seller}", {"confirm_mobile_number": "+917200000001"}),
              ("POST", "/exports", {"kind": "sellers"}), ("PUT", "/settings", {"admin_pin": "999999"}),
              ("POST", "/notifications", {"text": "x", "priority": "standard", "audience_type": "all"})]
    for item in denied:
        assert call(*item) == 403, item


def test_admin_role(client, seller):
    h = session(client, role="admin")
    call = lambda m, p, b=None: client.request(m, f"/api/admin{p}", json=b, headers=h).status_code
    for path in ("/revenue", "/activity", "/payment-requests", "/coupons", "/settings", "/support-settings"):
        assert call("GET", path) == 200, path
    assert call("PUT", f"/sellers/{seller}/suspend", {"suspended": False}) == 200
    for item in [("GET", "/logins"), ("POST", "/logins", {"name": "Eve", "pin": "123456", "role": "admin"}), ("PUT", "/settings", {"admin_pin": "999999"}),
                 ("GET", "/payment-settings"), ("PUT", "/payment-settings", {"upi_vpa": "thief@ok"}), ("PUT", "/payment-settings/", {"upi_vpa": "thief@ok"}),
                 ("DELETE", f"/sellers/{seller}", {"confirm_mobile_number": "+917200000001"})]:
        assert call(*item) == 403, item
    assert client.get("/api/admin/stats", headers=OWNER).status_code == 200


def test_changes_apply_to_open_sessions(client):
    h = session(client, role="admin")
    login = client.get("/api/admin/logins", headers=OWNER).json()[0]
    change = lambda **b: client.put(f"/api/admin/logins/{login['id']}", json=b, headers=OWNER)
    change(role="support")
    assert client.get("/api/admin/revenue", headers=h).status_code == 403
    change(pin="135791")
    assert client.get("/api/admin/stats", headers=h).status_code == 401
    h = {"X-Admin-Token": sign_in(client, pin="135791").json()["token"]}
    assert client.get("/api/admin/stats", headers=h).status_code == 200
    client.delete(f"/api/admin/logins/{login['id']}", headers=OWNER)
    assert client.get("/api/admin/stats", headers=h).status_code == 401
    assert sign_in(client, pin="135791").status_code == 401


def test_own_pin_change(client):
    h = session(client)
    put = lambda cur: client.put("/api/admin/my-pin", json={"current_pin": cur, "pin": "777777"}, headers=h)
    assert put("000000").status_code == 400
    new = {"X-Admin-Token": put("246810").json()["token"]}
    assert client.get("/api/admin/stats", headers=new).status_code == 200
    assert client.get("/api/admin/stats", headers=h).status_code == 401
    assert sign_in(client, pin="777777").status_code == 200


def test_lockout_is_per_person(client):
    add(client)
    add(client, name="Meena")
    codes = [sign_in(client, pin="000000").status_code for _ in range(6)]
    assert codes == [401] * 5 + [429] and sign_in(client).status_code == 429
    assert sign_in(client, "Meena").status_code == 200
    assert client.get("/api/admin/stats", headers=OWNER).status_code == 200


def test_activity_names_the_person(client, seller):
    h = session(client, role="admin")
    client.put(f"/api/admin/sellers/{seller}/suspend", json={"suspended": True}, headers=h)
    r = client.get("/api/admin/activity", headers=OWNER)
    rows = r.json()["items"]
    assert [(x["by"], x["action"]) for x in rows] == [("Ravi", "Suspended or reactivated a seller"), ("Owner", "Added an admin login")]
    assert "246810" not in r.text and "name: Ravi" in rows[1]["details"]
    assert client.get("/api/admin/activity?q=ravi", headers=OWNER).json()["total"] == 2


def test_other_tokens_do_not_open_the_panel(client):
    body = client.post("/api/auth/verify-otp", json={"mobile_number": "+917200000002", "code": "123456"}).json()
    assert client.get("/api/admin/stats", headers={"X-Admin-Token": body["token"]}).status_code == 401
    h = session(client)
    assert client.get("/api/me", headers={"Authorization": f"Bearer {h['X-Admin-Token']}"}).status_code == 401
