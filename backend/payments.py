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

The `stripe` package is only imported inside the functions that need it, the
same way server.py only imports `twilio` once that provider is actually
selected -- so a deployment that never configures Stripe doesn't need the
package installed at all.
"""

from __future__ import annotations

from typing import Any, Dict, Optional
from urllib.parse import quote

import config


def upi_payment_details(*, amount_inr: int, note: str) -> Dict[str, Any]:
    """What the UPI payment screen needs: the VPA/payee/amount to display,
    plus a upi:// deep link that opens directly in any UPI app on the
    seller's phone with the amount pre-filled."""
    if not config.UPI_VPA:
        raise ValueError("UPI_VPA is not configured")
    upi_link = (
        f"upi://pay?pa={quote(config.UPI_VPA)}&pn={quote(config.UPI_PAYEE_NAME)}"
        f"&am={amount_inr}&cu=INR&tn={quote(note)}"
    )
    return {
        "vpa": config.UPI_VPA,
        "payee_name": config.UPI_PAYEE_NAME,
        "amount_inr": amount_inr,
        "upi_link": upi_link,
    }


def create_checkout_session(
    *, plan: str, plan_name: str, price_usd_year: float, seller_id: str, success_url: str, cancel_url: str,
    coupon_code: Optional[str] = None,
) -> str:
    """Creates a Stripe Checkout Session for one year of a plan (already
    coupon-discounted by the caller, if a coupon was given) and returns its
    hosted URL. metadata carries plan/seller_id/coupon_code so the webhook
    can grant the right plan -- and redeem the coupon -- without a separate
    lookup table."""
    if not config.STRIPE_CONFIGURED:
        raise ValueError("STRIPE_SECRET_KEY is not configured")
    import stripe

    stripe.api_key = config.STRIPE_SECRET_KEY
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


def verify_webhook(*, payload: bytes, sig_header: str) -> Dict[str, Any]:
    """Verifies a Stripe webhook's signature and returns the decoded event.
    Raises on a bad/missing signature -- callers must not process the
    payload without calling this first."""
    if not config.STRIPE_CONFIGURED or not config.STRIPE_WEBHOOK_SECRET:
        raise ValueError("Stripe webhook is not configured")
    import stripe

    event = stripe.Webhook.construct_event(payload, sig_header, config.STRIPE_WEBHOOK_SECRET)
    return event
