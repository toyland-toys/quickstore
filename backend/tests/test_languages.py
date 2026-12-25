"""Languages: the label files, the sheet round trip, and what sellers and buyers see."""
import csv
import io
import json

import pytest
from fastapi.testclient import TestClient
from mongomock_motor import AsyncMongoMockClient

import server
from labels import build

ADMIN = {"X-Admin-PIN": "0000"}


@pytest.fixture
def client():
    server.client = AsyncMongoMockClient()
    server.db = server.client[f"languages_{id(object())}"]
    return TestClient(server.app)


def admin(client, method, path, body=None):
    return client.request(method, f"/api/admin{path}", json=body, headers=ADMIN)


def sheet(client, language=None):
    url = admin(client, "POST", "/exports", {"kind": "labels", "language": language}).json()["url"]
    return list(csv.DictReader(io.StringIO(client.get(url).text.lstrip("\ufeff"))))


def to_csv(rows):
    out = io.StringIO()
    w = csv.DictWriter(out, ["Where", "English", "Translation", "Note"])
    w.writeheader()
    w.writerows(rows)
    return out.getvalue()


def upload(client, code, text, dry=False):
    return admin(client, "POST", f"/languages/{code}/upload", {"csv": text, "dry_run": dry})


def gujarati(client, **words):
    assert admin(client, "POST", "/languages", {"code": "GU", "name": "ગુજરાતી"}).status_code == 200
    rows = [{"English": k, "Translation": v} for k, v in words.items()]
    assert upload(client, "gu", to_csv(rows)).status_code == 200
    assert admin(client, "PUT", "/languages/gu", {"enabled": True}).status_code == 200


@pytest.fixture
def shop(client):
    h = {"Authorization": f"Bearer {client.post('/api/auth/verify-otp', json={'mobile_number': '+917300000001', 'code': '123456'}).json()['token']}"}
    client.post("/api/handles/claim", json={"handle": "kites"}, headers=h)
    return lambda **b: client.put("/api/me/shop", json=b, headers=h)


def test_label_files_are_current():
    """If this fails, run: python backend/labels/build.py"""
    assert json.loads((build.HERE / "labels.json").read_text("utf-8")) == build.labels()
    assert json.loads((build.REPO / "frontend/src/i18n/hi.json").read_text("utf-8")) == build.app_hindi()


def test_hindi_is_complete_and_keeps_its_marks():
    text = to_csv([{"English": k, "Translation": v} for k, v in server.languages.HINDI.items()])
    read = server.languages.read_sheet(text)
    assert read["problems"] == [] and read["unknown"] == 0
    assert set(read["words"]) == set(server.languages.ALL)


def test_the_sheet_comes_back_unchanged(client):
    blank = sheet(client)
    assert len(blank) == len(server.languages.ALL) and not any(r["Translation"] for r in blank)
    assert {r["Where"] for r in blank} == {"App", "Shop", "App and shop"}
    admin(client, "POST", "/languages", {"code": "gu", "name": "ગુજરાતી"})
    r = upload(client, "gu", to_csv([{**row, "Translation": row["English"]} for row in blank])).json()
    assert r["problems"] == [] and r["unknown"] == 0 and r["ready"] == len(blank)
    assert r["language"]["app_done"] == r["language"]["app_total"] and r["language"]["shop_done"] == r["language"]["shop_total"]
    assert all(row["Translation"] == row["English"] for row in sheet(client, "gu"))


def test_problems_are_reported_and_skipped(client):
    admin(client, "POST", "/languages", {"code": "gu", "name": "G"})
    text = to_csv([
        {"English": "Orders", "Translation": "ઓર્ડર"}, {"English": "{0} in stock", "Translation": "no mark"},
        {"English": "Home", "Translation": "????"}, {"English": "Not a label", "Translation": "x"}, {"English": "Store", "Translation": ""},
        {"English": "You’ve already reviewed  this product", "Translation": "y"}])
    r = upload(client, "gu", text, dry=True).json()
    assert (r["ready"], r["unknown"], r["blank"], [p["row"] for p in r["problems"]]) == (2, 1, 1, [3, 4])
    assert r["language"]["app_done"] == 0
    for bad in ("", "a,b\n1,2", "English,Translation\nHome,\n"):
        assert upload(client, "gu", bad).status_code == 400


def test_a_second_upload_adds_to_the_first(client):
    gujarati(client, Orders="ઓર્ડર", Home="x")
    upload(client, "gu", "English;Translation\nHome;હોમ\nOrders;\n")
    words = client.get("/api/languages/gu").json()["strings"]
    assert words == {"Orders": "ઓર્ડર", "Home": "હોમ"}


@pytest.mark.parametrize("code,name", [("hi", "x"), ("ur", "اردو"), ("gujarati language", "x"), ("gu", " ")])
def test_bad_languages(client, code, name):
    assert admin(client, "POST", "/languages", {"code": code, "name": name}).status_code in (400, 422)


def test_only_enabled_languages_are_offered(client):
    admin(client, "POST", "/languages", {"code": "gu", "name": "G"})
    assert admin(client, "PUT", "/languages/gu", {"enabled": True}).status_code == 400  # nothing translated
    assert [x["code"] for x in client.get("/api/languages").json()] == ["en", "hi"]
    assert client.get("/api/languages/gu").status_code == 404
    upload(client, "gu", "English,Translation\nHome,હોમ\n")
    admin(client, "PUT", "/languages/gu", {"enabled": True})
    assert [x["code"] for x in client.get("/api/languages").json()] == ["en", "hi", "gu"]
    assert admin(client, "PUT", "/languages/en", {"enabled": False}).status_code == 400
    admin(client, "PUT", "/languages/hi", {"enabled": False})
    assert "hi" not in [x["code"] for x in client.get("/api/languages").json()]


def test_an_upload_can_correct_the_hindi(client):
    before = client.get("/api/languages/hi").json()
    upload(client, "hi", "English,Translation\nHome,घर\n")
    after = client.get("/api/languages/hi").json()
    assert after["strings"] == {**before["strings"], "Home": "घर"} and after["version"] != before["version"]


def test_shop_language_and_buyer_choice(client, shop):
    gujarati(client, **{"Place order": "ઓર્ડર કરો <b>"})
    page = lambda lang=None: client.get("/api/shop/kites", headers={"Cookie": f"qs_lang={lang}"} if lang else {}).text
    assert 'id="lang"' not in page() and "Place order" in page("gu")
    assert shop(language="xx").status_code == 400
    assert shop(language="hi", buyer_languages=["gu", "gu"]).status_code == 200
    assert '<html lang="hi"' in page() and "ऑर्डर करें" in page() and 'id="lang"' in page()
    text = page("gu")
    assert '<html lang="gu"' in text and "ઓર્ડર કરો &lt;b&gt;" in text and "Search products" in text  # untranslated stays English
    assert '<html lang="hi"' in page("en")  # not offered by this seller
    admin(client, "DELETE", "/languages/gu")
    admin(client, "PUT", "/languages/hi", {"enabled": False})
    assert '<html lang="en"' in page("gu")


def test_order_page_uses_the_shop_language(client, shop):
    shop(language="hi")
    h = {"Authorization": f"Bearer {client.post('/api/auth/verify-otp', json={'mobile_number': '+917300000001', 'code': '123456'}).json()['token']}"}
    p = client.post("/api/products", json={"title": "Kite", "price": 5}, headers=h).json()
    o = client.post("/api/storefront/kites/orders", json={"buyer_name": "A", "buyer_mobile": "+919800000000", "buyer_address": "x", "items": [{"product_id": p["id"], "quantity": 1}]}).json()
    assert "ऑर्डर #1001" in client.get(o["track_path"]).text


def test_needs_an_admin(client):
    assert client.get("/api/admin/languages").status_code == 401
    admin(client, "POST", "/logins", {"name": "Ravi", "pin": "246810", "role": "support"})
    token = client.post("/api/admin/login", json={"name": "Ravi", "pin": "246810"}).json()["token"]
    assert client.get("/api/admin/languages", headers={"X-Admin-Token": token}).status_code == 403
