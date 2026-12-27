"""Small copies of photos, and the catalog list reading only what it returns."""
import io

import pytest
from fastapi.testclient import TestClient
from mongomock_motor import AsyncMongoMockClient
from PIL import Image

import server


@pytest.fixture
def client(monkeypatch):
    server.client = AsyncMongoMockClient()
    server.db = server.client[f"speed_{id(object())}"]
    server._thumbs.clear()
    opened = []

    class Store:
        def open(self, key):
            opened.append(key)
            if "missing" in key:
                raise server.storage_mod.NotFound(key)
            if "broken" in key:
                return io.BytesIO(b"not a picture"), "image/jpeg", 13
            out = io.BytesIO()
            Image.effect_noise((1280, 960), 60).convert("RGB").save(out, "JPEG", quality=82)
            return io.BytesIO(out.getvalue()), "image/jpeg", len(out.getvalue())
    monkeypatch.setattr(server, "get_storage", lambda: Store())
    c = TestClient(server.app)
    c.opened = opened
    return c


def test_small_copy(client):
    full = client.get("/api/images?key=sellers/a/x.jpg")
    small = client.get("/api/images?key=sellers/a/x.jpg&w=200")
    assert small.headers["content-type"] == "image/webp" and "immutable" in small.headers["cache-control"]
    assert Image.open(io.BytesIO(small.content)).size == (200, 150) and len(small.content) * 10 < len(full.content)
    client.get("/api/images?key=sellers/a/x.jpg&w=200")
    assert len(client.opened) == 2  # the second one came from memory


def test_other_widths_and_bad_files_send_the_original(client):
    assert client.get("/api/images?key=sellers/a/x.jpg&w=9999").headers["content-type"] == "image/jpeg"
    assert client.get("/api/images?key=sellers/a/broken.jpg&w=200").content == b"not a picture"
    assert client.get("/api/images?key=sellers/a/missing.jpg&w=200").status_code == 404
    assert client.get("/api/images?key=../secret&w=200").status_code == 400


def test_catalog_pages(client):
    h = {"Authorization": f"Bearer {client.post('/api/auth/verify-otp', json={'mobile_number': '+917400000001', 'code': '123456'}).json()['token']}"}
    for i in range(7):
        client.post("/api/products", json={"title": f"P{i}", "price": i}, headers=h)
    get = lambda q: client.get(f"/api/products?{q}", headers=h).json()
    page = get("limit=3&offset=3")
    assert page["total"] == 7 and [p["title"] for p in page["items"]] == ["P3", "P2", "P1"]
    assert get("min_price=5")["total"] == 2 and len(get("min_price=2&limit=1&offset=1")["items"]) == 1
