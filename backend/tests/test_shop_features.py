"""Tests for the shop-settings and jewellery-pricing features: metal rates,
jewellery price computation, out-of-stock visibility, self-delete, and team
account access. Same in-process TestClient + mongomock-motor approach as the
other test files here -- no live server or real MongoDB needed.
"""
import asyncio

import pytest
from fastapi.testclient import TestClient
from mongomock_motor import AsyncMongoMockClient

import server


@pytest.fixture
def client():
    server.client = AsyncMongoMockClient()
    server.db = server.client[f"quicksell_shop_test_{id(object())}"]
    return TestClient(server.app)


def _signup(client, mobile):
    r = client.post("/api/auth/verify-otp", json={"mobile_number": mobile, "code": "123456"})
    assert r.status_code == 200, r.text
    return r.json()


def _auth(token):
    return {"Authorization": f"Bearer {token}"}


def _enable_types(client, headers, types):
    r = client.put("/api/me/product-types", json={"enabled_types": types}, headers=headers)
    assert r.status_code == 200, r.text


class TestMetalRates:
    def test_default_rates_are_zero(self, client):
        body = _signup(client, "+917001000001")
        r = client.get("/api/me", headers=_auth(body["token"]))
        assert r.json()["metal_rates"] == {"gold_per_gram": 0, "silver_per_gram": 0}

    def test_set_rates(self, client):
        body = _signup(client, "+917001000002")
        headers = _auth(body["token"])
        r = client.put("/api/me/metal-rates", json={"gold_per_gram": 6500, "silver_per_gram": 85}, headers=headers)
        assert r.status_code == 200, r.text
        assert r.json()["gold_per_gram"] == 6500
        assert r.json()["silver_per_gram"] == 85

    def test_rejects_negative_rate(self, client):
        body = _signup(client, "+917001000003")
        headers = _auth(body["token"])
        r = client.put("/api/me/metal-rates", json={"gold_per_gram": -1}, headers=headers)
        assert r.status_code == 400

    def test_partial_update_keeps_other_rate(self, client):
        body = _signup(client, "+917001000004")
        headers = _auth(body["token"])
        client.put("/api/me/metal-rates", json={"gold_per_gram": 6500, "silver_per_gram": 85}, headers=headers)
        r = client.put("/api/me/metal-rates", json={"gold_per_gram": 7000}, headers=headers)
        assert r.json()["gold_per_gram"] == 7000
        assert r.json()["silver_per_gram"] == 85


class TestJewelleryPricing:
    def test_jewellery_product_price_computed_from_rate(self, client):
        body = _signup(client, "+917001000005")
        headers = _auth(body["token"])
        _enable_types(client, headers, ["jewellery"])
        client.put("/api/me/metal-rates", json={"gold_per_gram": 6000}, headers=headers)
        r = client.post("/api/products", json={
            "title": "Gold ring", "product_type": "jewellery", "metal_type": "gold",
            "net_weight": 5, "gross_weight": 5.5, "making_charges": 500, "stone_charges": 200,
        }, headers=headers)
        assert r.status_code == 200, r.text
        # 5g * 6000/g + 500 + 200 = 30700
        assert r.json()["price"] == 30700

    def test_price_updates_live_when_rate_changes(self, client):
        body = _signup(client, "+917001000006")
        headers = _auth(body["token"])
        _enable_types(client, headers, ["jewellery"])
        client.put("/api/me/metal-rates", json={"silver_per_gram": 80}, headers=headers)
        created = client.post("/api/products", json={
            "title": "Silver chain", "product_type": "jewellery", "metal_type": "silver",
            "net_weight": 10, "making_charges": 100, "stone_charges": 0,
        }, headers=headers).json()
        assert created["price"] == 900  # 10*80 + 100

        client.put("/api/me/metal-rates", json={"silver_per_gram": 100}, headers=headers)
        r = client.get(f"/api/products/{created['id']}", headers=headers)
        assert r.json()["price"] == 1100  # 10*100 + 100, same product, no edit needed

    def test_default_product_price_is_as_entered(self, client):
        body = _signup(client, "+917001000007")
        headers = _auth(body["token"])
        r = client.post("/api/products", json={"title": "Plain shirt", "price": 499}, headers=headers)
        assert r.json()["price"] == 499
        assert r.json()["product_type"] == "default"

    def test_jewellery_price_reflected_on_public_storefront(self, client):
        body = _signup(client, "+917001000008")
        headers = _auth(body["token"])
        client.post("/api/handles/claim", json={"handle": "jewelshop"}, headers=headers)
        _enable_types(client, headers, ["jewellery"])
        client.put("/api/me/metal-rates", json={"gold_per_gram": 6000}, headers=headers)
        client.post("/api/products", json={
            "title": "Gold ring", "product_type": "jewellery", "metal_type": "gold",
            "net_weight": 2, "making_charges": 0, "stone_charges": 0,
        }, headers=headers)
        r = client.get("/api/storefront/jewelshop")
        assert r.json()["products"][0]["price"] == 12000


class TestOutOfStockVisibility:
    def test_hidden_when_toggle_on(self, client):
        body = _signup(client, "+917001000009")
        headers = _auth(body["token"])
        client.post("/api/handles/claim", json={"handle": "stockshop"}, headers=headers)
        client.post("/api/products", json={"title": "In stock", "price": 10, "status": "Available"}, headers=headers)
        client.post("/api/products", json={"title": "Out", "price": 10, "status": "Out of stock"}, headers=headers)

        r = client.get("/api/storefront/stockshop")
        assert len(r.json()["products"]) == 2  # default: visible

        client.put("/api/me/shop", json={"hide_out_of_stock": True}, headers=headers)
        r = client.get("/api/storefront/stockshop")
        titles = [p["title"] for p in r.json()["products"]]
        assert titles == ["In stock"]


class TestSelfDelete:
    def test_requires_matching_mobile(self, client):
        body = _signup(client, "+917001000010")
        headers = _auth(body["token"])
        r = client.request("DELETE", "/api/me", json={"confirm_mobile_number": "+910000000000"}, headers=headers)
        assert r.status_code == 400

    def test_deletes_account_and_frees_mobile(self, client):
        mobile = "+917001000011"
        body = _signup(client, mobile)
        headers = _auth(body["token"])
        r = client.request("DELETE", "/api/me", json={"confirm_mobile_number": mobile}, headers=headers)
        assert r.status_code == 200, r.text

        fresh = client.post("/api/auth/verify-otp", json={"mobile_number": mobile, "code": "123456"})
        assert fresh.json()["is_new"] is True


class TestTeamAccess:
    def test_invite_and_redeem_logs_into_same_account(self, client):
        body = _signup(client, "+917001000012")
        seller_id = body["user"]["id"]
        headers = _auth(body["token"])

        invite = client.post("/api/team/invite", headers=headers).json()
        assert invite["expires_in_seconds"] == 300

        r = client.post("/api/team/redeem", json={"token": invite["token"]})
        assert r.status_code == 200, r.text
        assert r.json()["user"]["id"] == seller_id
        # The redeemed token is a real, independent login for the same account.
        new_token = r.json()["token"]
        me = client.get("/api/me", headers=_auth(new_token))
        assert me.json()["id"] == seller_id

    def test_invite_is_single_use(self, client):
        body = _signup(client, "+917001000013")
        headers = _auth(body["token"])
        invite = client.post("/api/team/invite", headers=headers).json()
        client.post("/api/team/redeem", json={"token": invite["token"]})
        r = client.post("/api/team/redeem", json={"token": invite["token"]})
        assert r.status_code == 400

    def test_expired_invite_rejected(self, client):
        from datetime import datetime, timedelta, timezone
        body = _signup(client, "+917001000014")
        headers = _auth(body["token"])
        invite = client.post("/api/team/invite", headers=headers).json()
        loop = asyncio.get_event_loop()
        loop.run_until_complete(
            server.db.team_invites.update_one(
                {"token": invite["token"]},
                {"$set": {"expires_at": (datetime.now(timezone.utc) - timedelta(seconds=1)).isoformat()}},
            )
        )
        r = client.post("/api/team/redeem", json={"token": invite["token"]})
        assert r.status_code == 400

    def test_unknown_token_rejected(self, client):
        r = client.post("/api/team/redeem", json={"token": "bogus-token"})
        assert r.status_code == 404


class TestSharePages:
    def test_storefront_page_has_share_ui(self, client):
        body = _signup(client, "+917001000015")
        headers = _auth(body["token"])
        client.post("/api/handles/claim", json={"handle": "shareme"}, headers=headers)
        r = client.get("/api/shop/shareme")
        assert r.status_code == 200
        assert "share-catalog-btn" in r.text
        assert "share-ic" in r.text
        assert "<svg" in r.text  # icon is an inline SVG, not an emoji

    def test_share_icon_lives_inside_body_not_over_image(self, client):
        body = _signup(client, "+917001000019")
        headers = _auth(body["token"])
        client.post("/api/handles/claim", json={"handle": "shareme5"}, headers=headers)
        client.post("/api/products", json={"title": "X", "price": 1}, headers=headers)
        r = client.get("/api/shop/shareme5")
        html = r.text
        ph_idx = html.index('<div class="ph">')
        body_idx = html.index('<div class="body">')
        share_idx = html.index('class="share-ic"')
        assert ph_idx < body_idx < share_idx

    def test_og_image_is_absolute_even_without_backend_public_url(self, client):
        """Regression test: og:image must be a fully-qualified URL per the OG
        spec, or WhatsApp/Facebook silently drop it and show a bare link with
        no preview -- the exact bug reported. BACKEND_PUBLIC_URL is unset in
        tests, so build_public_url() emits a root-relative path; the share
        page must still turn it into an absolute URL using the request's own
        origin (see _absolute_url in server.py)."""
        body = _signup(client, "+917001000020")
        headers = _auth(body["token"])
        client.post("/api/handles/claim", json={"handle": "abshop"}, headers=headers)
        p = client.post("/api/products", json={
            "title": "Lamp", "price": 899, "image_urls": ["/api/images?key=sellers/x/lamp.jpg"],
        }, headers=headers).json()
        r = client.get(f"/api/shop/abshop/p/{p['id']}")
        assert r.status_code == 200
        og_image_line = next(line for line in r.text.splitlines() if 'property="og:image"' in line)
        assert 'content="http' in og_image_line, f"og:image is not absolute: {og_image_line}"

    def test_product_share_page_has_full_seo_metadata(self, client):
        body = _signup(client, "+917001000021")
        headers = _auth(body["token"])
        client.post("/api/handles/claim", json={"handle": "seoshop"}, headers=headers)
        p = client.post("/api/products", json={
            "title": "Fancy Lamp", "price": 899, "description": "A lovely handmade lamp.",
            "image_urls": ["/api/images?key=sellers/x/lamp.jpg"],
        }, headers=headers).json()
        r = client.get(f"/api/shop/seoshop/p/{p['id']}")
        html = r.text
        assert 'product:price:amount" content="899.00"' in html
        assert 'product:price:currency" content="INR"' in html
        assert 'product:availability" content="in stock"' in html
        assert 'application/ld+json' in html
        assert '"@type": "Product"' in html
        assert '"price": "899.00"' in html

    def test_product_share_page_has_product_specific_og_tags(self, client):
        body = _signup(client, "+917001000016")
        headers = _auth(body["token"])
        client.post("/api/handles/claim", json={"handle": "shareme2"}, headers=headers)
        p = client.post("/api/products", json={"title": "Wooden Train", "price": 350}, headers=headers).json()

        r = client.get(f"/api/shop/shareme2/p/{p['id']}")
        assert r.status_code == 200, r.text
        assert "Wooden Train - " in r.text
        assert f'const INITIAL_PRODUCT_ID = "{p["id"]}";' in r.text
        assert 'og:title" content="Wooden Train"' in r.text

    def test_product_share_page_404s_for_unknown_product(self, client):
        body = _signup(client, "+917001000017")
        headers = _auth(body["token"])
        client.post("/api/handles/claim", json={"handle": "shareme3"}, headers=headers)
        r = client.get("/api/shop/shareme3/p/does-not-exist")
        assert r.status_code == 404

    def test_product_share_page_404s_for_unknown_shop(self, client):
        r = client.get("/api/shop/no-such-shop/p/whatever")
        assert r.status_code == 404

    def test_product_share_page_respects_storefront_shutoff(self, client):
        import asyncio
        from datetime import datetime, timedelta, timezone
        body = _signup(client, "+917001000018")
        headers = _auth(body["token"])
        client.post("/api/handles/claim", json={"handle": "shareme4"}, headers=headers)
        p = client.post("/api/products", json={"title": "X", "price": 1}, headers=headers).json()
        asyncio.get_event_loop().run_until_complete(
            server.db.users.update_one(
                {"mobile_number": "+917001000018"},
                {"$set": {"subscription.period_end": (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()}},
            )
        )
        r = client.get(f"/api/shop/shareme4/p/{p['id']}")
        assert r.status_code == 503


class TestSEOSlugs:
    def test_slugify(self):
        assert server.slugify("Toy Gun") == "toy-gun"
        assert server.slugify("Toy Gun!!") == "toy-gun"
        assert server.slugify("Gold Ring 22K") == "gold-ring-22k"
        assert server.slugify("!!!") == "product"  # nothing slug-worthy left -> safe fallback
        assert server.slugify("") == "product"

    def test_slug_and_id_url_resolves(self, client):
        body = _signup(client, "+917001000022")
        headers = _auth(body["token"])
        client.post("/api/handles/claim", json={"handle": "slugshop1"}, headers=headers)
        p = client.post("/api/products", json={"title": "Toy Gun", "price": 199}, headers=headers).json()
        r = client.get(f"/api/shop/slugshop1/p/toy-gun-{p['id']}")
        assert r.status_code == 200, r.text
        assert f'const INITIAL_PRODUCT_ID = "{p["id"]}";' in r.text

    def test_bare_uuid_still_works_for_backward_compatibility(self, client):
        """Links shared before slugs existed must keep working unchanged."""
        body = _signup(client, "+917001000023")
        headers = _auth(body["token"])
        client.post("/api/handles/claim", json={"handle": "slugshop2"}, headers=headers)
        p = client.post("/api/products", json={"title": "Toy Gun", "price": 199}, headers=headers).json()
        r = client.get(f"/api/shop/slugshop2/p/{p['id']}")
        assert r.status_code == 200, r.text

    def test_slug_is_cosmetic_only_mismatched_slug_still_resolves(self, client):
        """The slug is never trusted -- only the trailing UUID is looked up,
        so a stale slug (e.g. the product was renamed after the link was
        shared) must not break the link."""
        body = _signup(client, "+917001000024")
        headers = _auth(body["token"])
        client.post("/api/handles/claim", json={"handle": "slugshop3"}, headers=headers)
        p = client.post("/api/products", json={"title": "Toy Gun", "price": 199}, headers=headers).json()
        r = client.get(f"/api/shop/slugshop3/p/completely-different-words-{p['id']}")
        assert r.status_code == 200, r.text

    def test_canonical_url_always_uses_correct_current_slug(self, client):
        body = _signup(client, "+917001000025")
        headers = _auth(body["token"])
        client.post("/api/handles/claim", json={"handle": "slugshop4"}, headers=headers)
        p = client.post("/api/products", json={"title": "Toy Gun", "price": 199}, headers=headers).json()
        # Request via the bare-UUID form; canonical should still be the slugged one.
        r = client.get(f"/api/shop/slugshop4/p/{p['id']}")
        assert f'rel="canonical" href="http://testserver/api/shop/slugshop4/p/toy-gun-{p["id"]}"' in r.text

    def test_garbage_path_404s_not_crashes(self, client):
        body = _signup(client, "+917001000026")
        headers = _auth(body["token"])
        client.post("/api/handles/claim", json={"handle": "slugshop5"}, headers=headers)
        r = client.get("/api/shop/slugshop5/p/not-a-real-id-at-all")
        assert r.status_code == 404


class TestReservedHandles:
    """A handle matching one of the app's own top-level route names (e.g.
    "settings", "team-join") would be unreachable at its pretty /{handle}
    URL -- nginx routes a bare single-segment path to the matching app
    screen first, only falling back to the storefront lookup for anything
    not on that list (see frontend/nginx.conf). A seller must never be able
    to claim one of these in the first place."""

    def test_check_handle_rejects_reserved_word(self, client):
        r = client.get("/api/handles/check", params={"handle": "settings"})
        assert r.json()["available"] is False

    def test_check_handle_allows_real_handle(self, client):
        r = client.get("/api/handles/check", params={"handle": "zeetoys"})
        assert r.json()["available"] is True

    def test_claim_handle_rejects_every_reserved_word(self, client):
        body = _signup(client, "+917001000027")
        headers = _auth(body["token"])
        for reserved in server.RESERVED_HANDLES:
            r = client.post("/api/handles/claim", json={"handle": reserved}, headers=headers)
            assert r.status_code == 400, f"{reserved} should have been rejected"

    def test_claim_handle_still_allows_normal_handle(self, client):
        body = _signup(client, "+917001000028")
        headers = _auth(body["token"])
        r = client.post("/api/handles/claim", json={"handle": "realshopname"}, headers=headers)
        assert r.status_code == 200, r.text


class TestProductTypes:
    def test_new_account_has_only_default_enabled(self, client):
        body = _signup(client, "+917001000029")
        headers = _auth(body["token"])
        assert client.get("/api/me", headers=headers).json()["enabled_product_types"] == ["default"]

    def test_creating_a_non_enabled_type_is_rejected(self, client):
        body = _signup(client, "+917001000030")
        headers = _auth(body["token"])
        r = client.post("/api/products", json={"title": "Shirt", "price": 500, "product_type": "clothing"}, headers=headers)
        assert r.status_code == 400

    def test_enabling_a_type_allows_creating_it(self, client):
        body = _signup(client, "+917001000031")
        headers = _auth(body["token"])
        _enable_types(client, headers, ["clothing"])
        r = client.post("/api/products", json={
            "title": "Shirt", "price": 500, "product_type": "clothing",
            "attributes": {"size": "M", "color": "Blue"},
        }, headers=headers)
        assert r.status_code == 200, r.text
        assert r.json()["attributes"] == {"size": "M", "color": "Blue"}

    def test_unknown_attribute_keys_are_dropped(self, client):
        body = _signup(client, "+917001000032")
        headers = _auth(body["token"])
        _enable_types(client, headers, ["clothing"])
        r = client.post("/api/products", json={
            "title": "Shirt", "price": 500, "product_type": "clothing",
            "attributes": {"size": "M", "not_a_real_field": "hack"},
        }, headers=headers)
        assert r.json()["attributes"] == {"size": "M"}

    def test_attribute_display_uses_registry_labels_in_field_order(self, client):
        body = _signup(client, "+917001000033")
        headers = _auth(body["token"])
        _enable_types(client, headers, ["clothing"])
        r = client.post("/api/products", json={
            "title": "Shirt", "price": 500, "product_type": "clothing",
            "attributes": {"color": "Blue", "size": "M"},  # deliberately out of registry order
        }, headers=headers)
        assert r.json()["attribute_display"] == [
            {"label": "Size", "value": "M"},
            {"label": "Color", "value": "Blue"},
        ]

    def test_enabling_unknown_type_rejected(self, client):
        body = _signup(client, "+917001000034")
        headers = _auth(body["token"])
        r = client.put("/api/me/product-types", json={"enabled_types": ["not_a_real_category"]}, headers=headers)
        assert r.status_code == 400

    def test_cannot_change_an_existing_product_to_a_non_enabled_type(self, client):
        """Grandfathering only protects a product's own existing type --
        switching it to some other type that's still not enabled must still
        be rejected."""
        body = _signup(client, "+917001000035")
        headers = _auth(body["token"])
        _enable_types(client, headers, ["clothing"])
        p = client.post("/api/products", json={"title": "Shirt", "price": 500, "product_type": "clothing"}, headers=headers).json()
        r = client.put(f"/api/products/{p['id']}", json={"title": "Shirt", "price": 500, "product_type": "footwear"}, headers=headers)
        assert r.status_code == 400

    def test_editing_a_products_own_existing_type_works_even_if_no_longer_enabled(self, client):
        """A product created under a type that was enabled at the time must
        stay editable even after the seller disables that type in Settings
        -- otherwise disabling a category would strand existing products."""
        body = _signup(client, "+917001000036")
        headers = _auth(body["token"])
        _enable_types(client, headers, ["clothing"])
        p = client.post("/api/products", json={"title": "Shirt", "price": 500, "product_type": "clothing"}, headers=headers).json()

        _enable_types(client, headers, [])  # seller turns clothing back off
        r = client.put(f"/api/products/{p['id']}", json={
            "title": "Shirt v2", "price": 550, "product_type": "clothing",
        }, headers=headers)
        assert r.status_code == 200, r.text
        assert r.json()["title"] == "Shirt v2"

    def test_catalogue_endpoint_lists_every_category(self, client):
        r = client.get("/api/product-types")
        assert r.status_code == 200
        body = r.json()
        for key in ("default", "jewellery", "clothing", "footwear", "electronics",
                    "toys_games", "beauty_care", "groceries_food", "home_furniture", "books_stationery"):
            assert key in body, key


def _admin_headers():
    return {"x-admin-pin": "0000"}


class TestAlternativePayments:
    """UPI (manual, India) and Stripe (automated, international) sit beside
    Apple/Google IAP, which stays the default/required mobile purchase path
    -- these only cover sellers for whom that store payment method doesn't
    work. See backend/payments.py and config.py's "Alternative payment
    methods" section."""

    def test_payment_methods_reports_what_is_configured(self, client, monkeypatch):
        import config
        monkeypatch.setattr(config, "UPI_VPA", "")
        monkeypatch.setattr(config, "STRIPE_SECRET_KEY", "")
        r = client.get("/api/billing/payment-methods")
        assert r.json() == {"upi_available": False, "stripe_available": False, "paypal_available": False, "in_app": True}

        monkeypatch.setattr(config, "UPI_VPA", "team@okaxis")
        r = client.get("/api/billing/payment-methods")
        assert r.json() == {"upi_available": True, "stripe_available": False, "paypal_available": False, "in_app": True}

    def test_upi_details_require_upi_configured(self, client, monkeypatch):
        import config
        monkeypatch.setattr(config, "UPI_VPA", "")
        body = _signup(client, "+917001000040")
        headers = _auth(body["token"])
        r = client.get("/api/billing/upi/details", params={"plan": "standard"}, headers=headers)
        assert r.status_code == 400

    def test_upi_details_give_the_annual_amount_and_a_upi_link(self, client, monkeypatch):
        import config
        monkeypatch.setattr(config, "UPI_VPA", "team@okaxis")
        body = _signup(client, "+917001000041")
        headers = _auth(body["token"])
        r = client.get("/api/billing/upi/details", params={"plan": "business"}, headers=headers)
        assert r.status_code == 200, r.text
        assert r.json()["amount_inr"] == 490 * 12
        assert r.json()["upi_link"].startswith("upi://pay?")

    def test_upi_details_rejects_free_plan(self, client, monkeypatch):
        import config
        monkeypatch.setattr(config, "UPI_VPA", "team@okaxis")
        body = _signup(client, "+917001000042")
        headers = _auth(body["token"])
        r = client.get("/api/billing/upi/details", params={"plan": "free"}, headers=headers)
        assert r.status_code == 400

    def test_upi_request_then_admin_approve_grants_the_plan(self, client):
        body = _signup(client, "+917001000043")
        headers = _auth(body["token"])
        r = client.post("/api/billing/upi/request", json={"plan": "standard", "utr_ref": "UTR001"}, headers=headers)
        assert r.status_code == 200, r.text
        req_id = r.json()["id"]
        assert r.json()["status"] == "pending"

        mine = client.get("/api/billing/upi/mine", headers=headers).json()
        assert len(mine) == 1 and mine[0]["id"] == req_id

        pending = client.get("/api/admin/payment-requests", params={"status": "pending"}, headers=_admin_headers()).json()["items"]
        assert any(p["id"] == req_id and p["seller_mobile_number"] == "+917001000043" for p in pending)

        r = client.post(f"/api/admin/payment-requests/{req_id}/approve", headers=_admin_headers())
        assert r.status_code == 200, r.text

        me = client.get("/api/billing/me", headers=headers).json()
        assert me["plan"] == "standard"
        assert me["active"] is True

        # can't approve the same request twice
        r = client.post(f"/api/admin/payment-requests/{req_id}/approve", headers=_admin_headers())
        assert r.status_code == 400

    def test_upi_request_missing_utr_ref_rejected(self, client):
        body = _signup(client, "+917001000044")
        headers = _auth(body["token"])
        r = client.post("/api/billing/upi/request", json={"plan": "standard", "utr_ref": "  "}, headers=headers)
        assert r.status_code == 400

    def test_admin_reject_marks_request_rejected_and_grants_nothing(self, client):
        body = _signup(client, "+917001000045")
        headers = _auth(body["token"])
        req_id = client.post(
            "/api/billing/upi/request", json={"plan": "enterprise", "utr_ref": "UTR002"}, headers=headers
        ).json()["id"]

        r = client.post(f"/api/admin/payment-requests/{req_id}/reject", headers=_admin_headers())
        assert r.status_code == 200, r.text

        me = client.get("/api/billing/me", headers=headers).json()
        assert me["plan"] == "free"  # unchanged

        mine = client.get("/api/billing/upi/mine", headers=headers).json()
        assert mine[0]["status"] == "rejected"

        # rejecting again (no longer pending) 404s
        r = client.post(f"/api/admin/payment-requests/{req_id}/reject", headers=_admin_headers())
        assert r.status_code == 404

    def test_stripe_checkout_requires_configuration(self, client):
        body = _signup(client, "+917001000046")
        headers = _auth(body["token"])
        r = client.post("/api/billing/stripe/checkout", json={"plan": "standard"}, headers=headers)
        assert r.status_code == 400

    def test_stripe_checkout_creates_a_session_when_configured(self, client, monkeypatch):
        import config
        import payments
        monkeypatch.setattr(config, "STRIPE_SECRET_KEY", "sk_test_123")
        monkeypatch.setattr(
            payments, "create_checkout_session",
            lambda **kwargs: "https://checkout.stripe.com/pay/cs_test_123",
        )
        body = _signup(client, "+917001000047")
        headers = _auth(body["token"])
        r = client.post("/api/billing/stripe/checkout", json={"plan": "standard"}, headers=headers)
        assert r.status_code == 200, r.text
        assert r.json()["checkout_url"] == "https://checkout.stripe.com/pay/cs_test_123"

    def test_stripe_webhook_grants_the_plan_on_checkout_completed(self, client, monkeypatch):
        import payments
        body = _signup(client, "+917001000048")
        seller_id = body["user"]["id"]

        fake_event = {
            "type": "checkout.session.completed",
            "data": {"object": {"id": "cs_test_999", "metadata": {"plan": "business", "seller_id": seller_id}}},
        }
        monkeypatch.setattr(payments, "verify_webhook", lambda **kwargs: fake_event)

        r = client.post("/api/billing/stripe/webhook", data=b"{}", headers={"Stripe-Signature": "t=1,v1=fake"})
        assert r.status_code == 200, r.text

        me = client.get("/api/billing/me", headers=_auth(body["token"])).json()
        assert me["plan"] == "business"
        assert me["active"] is True

    def test_stripe_webhook_rejects_a_bad_signature(self, client, monkeypatch):
        import payments
        def _raise(**kwargs):
            raise ValueError("bad signature")
        monkeypatch.setattr(payments, "verify_webhook", _raise)
        r = client.post("/api/billing/stripe/webhook", data=b"{}", headers={"Stripe-Signature": "bad"})
        assert r.status_code == 400
