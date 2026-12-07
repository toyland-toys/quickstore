"""Verifying a Google Play purchase via the Play Developer API.

Unlike Apple's StoreKit2 transactions, a Google purchase token proves nothing
by itself -- it's an opaque reference the app receives from Play Billing, and
the only way to know what it's actually worth is to ask Google. So this talks
to the real API, not a local signature check.

Only usable once GOOGLE_PLAY_SERVICE_ACCOUNT_JSON / GOOGLE_PLAY_PACKAGE_NAME
are set (config.GOOGLE_PLAY_CONFIGURED) -- see SUBSCRIPTIONS.md for how to
create that service account in Play Console.
"""

from __future__ import annotations

import json
import time
from typing import Any, Dict

import httpx

import config

_SCOPE = "https://www.googleapis.com/auth/androidpublisher"
_TOKEN_URL = "https://oauth2.googleapis.com/token"

_cached_token: Dict[str, Any] = {"value": None, "expires_at": 0}


def _service_account_jwt_assertion() -> str:
    """A self-signed JWT asserting the service account, exchanged below for an
    OAuth access token -- the standard Google server-to-server auth flow."""
    import jwt as pyjwt  # already a dependency (session tokens)

    info = json.loads(config.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON)
    now = int(time.time())
    claims = {
        "iss": info["client_email"],
        "scope": _SCOPE,
        "aud": _TOKEN_URL,
        "iat": now,
        "exp": now + 3600,
    }
    return pyjwt.encode(claims, info["private_key"], algorithm="RS256")


def _access_token() -> str:
    if _cached_token["value"] and _cached_token["expires_at"] > time.time() + 30:
        return _cached_token["value"]
    assertion = _service_account_jwt_assertion()
    resp = httpx.post(
        _TOKEN_URL,
        data={"grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer", "assertion": assertion},
        timeout=10,
    )
    resp.raise_for_status()
    body = resp.json()
    _cached_token["value"] = body["access_token"]
    _cached_token["expires_at"] = time.time() + body.get("expires_in", 3600)
    return _cached_token["value"]


def fetch_subscription(purchase_token: str) -> Dict[str, Any]:
    """Calls purchases.subscriptionsv2.get and returns Google's own record of
    this purchase: which product, whether it's active, and when it expires.

    Raises on any HTTP error -- caller should treat that as "could not verify,
    do not grant the plan."
    """
    if not config.GOOGLE_PLAY_CONFIGURED:
        raise ValueError("Google Play is not configured (GOOGLE_PLAY_PACKAGE_NAME / GOOGLE_PLAY_SERVICE_ACCOUNT_JSON)")

    url = (
        "https://androidpublisher.googleapis.com/androidpublisher/v3/applications/"
        f"{config.GOOGLE_PLAY_PACKAGE_NAME}/purchases/subscriptionsv2/tokens/{purchase_token}"
    )
    resp = httpx.get(url, headers={"Authorization": f"Bearer {_access_token()}"}, timeout=10)
    resp.raise_for_status()
    return resp.json()


def extract_subscription_info(subscription_v2: Dict[str, Any]) -> Dict[str, Any]:
    """Pull the fields we store out of a subscriptionsv2 response.

    A subscription can have multiple line items (e.g. mid-cycle plan change);
    we take the first, which is Google's own convention for "the current one."
    """
    state = subscription_v2.get("subscriptionState", "")
    line_items = subscription_v2.get("lineItems") or []
    line = line_items[0] if line_items else {}
    return {
        "product_id": line.get("productId"),
        "expiry_time": line.get("expiryTime"),  # RFC3339 string
        "state": state,  # e.g. SUBSCRIPTION_STATE_ACTIVE, _CANCELED, _EXPIRED, _ON_HOLD
        "linked_purchase_token": subscription_v2.get("linkedPurchaseToken"),
    }
