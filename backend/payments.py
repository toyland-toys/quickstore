"""Billing payment methods, used instead of Apple/Google in-app purchase for
now (see apple_iap.py / google_play.py, kept in the codebase but not wired
into the app -- IAP can be turned back on later without rebuilding this):

- UPI (India): no payment-gateway API. The seller pays a fixed VPA directly
  from any UPI app and submits the transaction reference; an admin approves
  it from the dashboard (see server.py's /admin/payment-requests routes).
- Stripe (international): fully automated via Checkout + webhook, no manual
  approval needed.

Both support an optional coupon discount, applied by the caller in server.py
(see _validate_coupon/_apply_coupon_discount there) before the amount/price
reaches these functions -- this module only ever sees the final amount.

This module takes every credential (UPI VPA, Stripe secret/webhook key) as a
parameter rather than reading config.py itself: server.py's
_payment_settings() resolves the admin-configured value (set from the
dashboard's Payment Settings screen, see /admin/payment-settings) falling
back to config.py's env vars, and passes the result in here. That keeps this
module ignorant of where a credential came from.

The `stripe` package is only imported inside the functions that need it, the
same way server.py only imports `twilio` once that provider is actually
selected -- so a deployment that never configures Stripe doesn't need the
package installed at all.
"""

from __future__ import annotations

import json
from typing import Any, Dict, Optional
from urllib.parse import quote


def upi_payment_details(*, amount_inr: int, note: str, vpa: str, payee_name: str) -> Dict[str, Any]:
    """What the UPI payment screen needs: the VPA/payee/amount to display,
    plus a upi:// deep link that opens directly in any UPI app on the
    seller's phone with the amount pre-filled."""
    if not vpa:
        raise ValueError("UPI isn't configured yet -- set a VPA in admin Payment Settings")
    upi_link = (
        f"upi://pay?pa={quote(vpa)}&pn={quote(payee_name)}"
        f"&am={amount_inr}&cu=INR&tn={quote(note)}"
    )
    import segno
    return {
        "vpa": vpa,
        "payee_name": payee_name,
        "amount_inr": amount_inr,
        "upi_link": upi_link,
        # Opens PhonePe itself, rather than whichever UPI app the phone picks.
        "phonepe_link": "phonepe://" + upi_link.removeprefix("upi://"),
        # A PNG, because the phone app can't draw an SVG.
        "qr": segno.make(upi_link, error="m").png_data_uri(scale=8, border=2),
    }


def create_checkout_session(
    *, plan: str, plan_name: str, price_usd_year: float, seller_id: str, success_url: str, cancel_url: str,
    secret_key: str, coupon_code: Optional[str] = None,
) -> str:
    """Creates a Stripe Checkout Session for one year of a plan (already
    coupon-discounted by the caller, if a coupon was given) and returns its
    hosted URL. metadata carries plan/seller_id/coupon_code so the webhook
    can grant the right plan -- and redeem the coupon -- without a separate
    lookup table."""
    if not secret_key:
        raise ValueError("Stripe isn't configured yet -- set a secret key in admin Payment Settings")
    import stripe

    stripe.api_key = secret_key
    metadata = {"plan": plan, "seller_id": seller_id}
    if coupon_code:
        metadata["coupon_code"] = coupon_code
    session = stripe.checkout.Session.create(
        mode="payment",
        payment_method_types=["card"],
        line_items=[{
            "price_data": {
                "currency": "usd",
                "product_data": {"name": f"NowSell {plan_name} plan (1 year)"},
                "unit_amount": int(round(price_usd_year * 100)),
            },
            "quantity": 1,
        }],
        metadata=metadata,
        success_url=success_url,
        cancel_url=cancel_url,
    )
    return session.url


def verify_webhook(*, payload: bytes, sig_header: str, webhook_secret: str) -> Dict[str, Any]:
    """Verifies a Stripe webhook's signature and returns the decoded event.
    Raises on a bad/missing signature -- callers must not process the
    payload without calling this first."""
    if not webhook_secret:
        raise ValueError("Stripe webhook isn't configured yet -- set a webhook secret in admin Payment Settings")
    import stripe

    stripe.Webhook.construct_event(payload, sig_header, webhook_secret)
    # Plain dicts: the SDK's own event objects stopped supporting .get().
    return json.loads(payload)
