"""Paying for a plan by PayPal, the page shown after any online payment, and
what the billing screen says about a payment that isn't settled yet."""

import html
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional

from fastapi import Depends, HTTPException, Request
from fastapi.responses import HTMLResponse
from pydantic import BaseModel

import admin_tools
import plan_store
import server as core
from paypal import PayPal, PayPalError
from server import api, current_user, gen_id, now_iso

# How long to keep asking about an order the seller opened but didn't finish.
OPEN_FOR = timedelta(hours=3)


def _paypal(pay: Dict[str, Any]) -> PayPal:
    if not (pay["paypal_client_id"] and pay["paypal_secret"]):
        raise HTTPException(400, "PayPal is not configured")
    return PayPal(pay["paypal_client_id"], pay["paypal_secret"], pay["paypal_sandbox"])


def payment_page(request: Request, title: str, text: str) -> HTMLResponse:
    """Opened inside the app, it is closed with the browser's own button. On the
    website it leads back."""
    back = "<p><a href='/plans-billing'>Back to Plans &amp; Billing</a></p>" if request.query_params.get("web") \
        else "<p>Close this page to go back to NowSell.</p>"
    return HTMLResponse(
        "<!doctype html><html lang='en'><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'>"
        "<meta name='robots' content='noindex'><title>NowSell</title><style>:root{color-scheme:light dark}"
        "body{font:17px/1.5 system-ui,sans-serif;text-align:center;max-width:420px;margin:0 auto;padding:72px 24px}h1{font-size:26px}</style>"
        f"<h1>{html.escape(title)}</h1><p>{html.escape(text)}</p>{back}</html>",
        headers={"Cache-Control": "no-store"},
    )


async def price_usd(plan_key: str, coupon: Optional[str]) -> Dict[str, Any]:
    """The plan, and what a year costs in dollars after any coupon."""
    if plan_key not in await plan_store.paid_plan_keys(core.db):
        raise HTTPException(400, f"Unknown plan: {plan_key}")
    plan = await plan_store.live_plan_or_default(core.db, plan_key)
    amount, code = plan["price_usd_year"], None
    if coupon and coupon.strip():
        doc = await core._validate_coupon(coupon, plan_key)
        amount, code = core._apply_coupon_discount(amount, doc, "usd"), doc["code"]
    if amount < 1:
        raise HTTPException(400, "With this coupon there is nothing left to pay online. Contact us and we'll turn the plan on.")
    return {"plan": plan, "amount": amount, "coupon": code}


class PayPalCheckoutIn(BaseModel):
    plan: str
    coupon_code: Optional[str] = None
    web: bool = False


@api.post("/billing/paypal/checkout")
async def paypal_checkout(body: PayPalCheckoutIn, request: Request, user=Depends(current_user)):
    client = _paypal(core._payment_settings(await core.get_settings()))
    price = await price_usd(body.plan, body.coupon_code)
    ref, base = gen_id(), f"{core._public_base(request)}/api/billing/paypal"
    web = "?web=1" if body.web else ""
    try:
        order = await client.create(
            ref=ref, amount=price["amount"], name=f"NowSell {price['plan']['name']} plan (1 year)",
            return_url=f"{base}/return{web}", cancel_url=f"{base}/cancel{web}",
        )
    except PayPalError as exc:
        raise HTTPException(502, str(exc))
    await core.db.paypal_orders.insert_one({
        "id": order["id"], "ref": ref, "seller_id": user["id"], "plan": body.plan, "amount": price["amount"],
        "coupon_code": price["coupon"], "status": "open", "created_at": now_iso(),
    })
    return {"checkout_url": order["url"]}


async def settle(row: Dict[str, Any]) -> str:
    """Takes an approved payment and grants its plan, once. Returns the order's
    state: open, pending (PayPal is holding it), paid, failed or review."""
    if row["status"] not in ("open", "pending"):
        return row["status"]
    # Never take money for an account that has gone.
    if not await core.db.users.find_one({"id": row["seller_id"]}, {"_id": 0, "id": 1}):
        return row["status"]
    client = _paypal(core._payment_settings(await core.get_settings()))
    order = await client.get(row["id"])
    if order["status"] == "APPROVED":
        order = await client.capture(row["id"])
    unit = (order.get("purchase_units") or [{}])[0]
    capture = ((unit.get("payments") or {}).get("captures") or [None])[0]
    if not capture:
        state = "failed" if order["status"] == "VOIDED" else "open"
    elif capture["status"] == "COMPLETED":
        got = capture["amount"]
        if got["currency_code"] != "USD" or abs(float(got["value"]) - row["amount"]) > 0.001 or unit.get("custom_id") != row["ref"]:
            core.logger.error("paypal order %s doesn't match what was asked for", row["id"])
            state = "review"
        else:
            ref = f"paypal-{row['id']}"
            granted = await core._grant_paid_year(row["seller_id"], plan=row["plan"], source="paypal", payment_ref=ref)
            await admin_tools.record_payment(
                ref=ref, seller_id=row["seller_id"], plan=row["plan"], source="paypal", amount=row["amount"], currency="USD",
            )
            if granted and row.get("coupon_code"):
                await core._redeem_coupon(row["coupon_code"])
            state = "paid"
    else:
        state = "pending" if capture["status"] == "PENDING" else "failed"
    if state != row["status"]:
        await core.db.paypal_orders.update_one({"id": row["id"]}, {"$set": {"status": state, "updated_at": now_iso()}})
    return state


@api.get("/billing/paypal/return", response_class=HTMLResponse)
async def paypal_return(request: Request, token: str = ""):
    """PayPal sends the seller here after they approve. `token` is its order id;
    knowing one only lets you ask PayPal about it again."""
    row = await core.db.paypal_orders.find_one({"id": token}, {"_id": 0}) if re.fullmatch(r"[A-Z0-9]{6,40}", token) else None
    if not row:
        return payment_page(request, "Payment not found", "If you paid, contact us and we'll look into it.")
    try:
        state = await settle(row)
    except (PayPalError, HTTPException):
        core.logger.exception("paypal order %s could not be settled", token)
        state = "pending"
    title, text = {
        "paid": ("Payment received", "Your plan is active."),
        "pending": ("PayPal is checking your payment", "Your plan turns on as soon as PayPal confirms it."),
        "review": ("We're checking your payment", "Contact us if your plan isn't active within a day."),
    }.get(state, ("Payment not completed", "You can try again from Plans & Billing."))
    return payment_page(request, title, text)


@api.get("/billing/paypal/cancel", response_class=HTMLResponse)
async def paypal_cancel(request: Request):
    return payment_page(request, "Payment cancelled", "No charge was made.")


async def settle_for(seller_id: str) -> None:
    """Catches a payment whose return page never opened, or that PayPal held."""
    since = (datetime.now(timezone.utc) - OPEN_FOR).isoformat()
    rows = await core.db.paypal_orders.find(
        {"seller_id": seller_id, "$or": [{"status": "pending"}, {"status": "open", "created_at": {"$gte": since}}]}, {"_id": 0}
    ).sort("created_at", -1).to_list(3)
    for row in rows:
        try:
            await settle(row)
        except (PayPalError, HTTPException) as exc:
            core.logger.warning("paypal order %s not settled yet: %r", row["id"], exc)


async def unsettled(user: Dict[str, Any]) -> Optional[Dict[str, str]]:
    """The payment the seller is waiting on, for the billing screen."""
    held = await core.db.paypal_orders.find_one({"seller_id": user["id"], "status": {"$in": ["pending", "review"]}}, {"_id": 0})
    if held:
        return {"method": "paypal", "plan": held["plan"], "state": "pending"}
    last = await core.db.payment_requests.find({"seller_id": user["id"]}, {"_id": 0}).sort("created_at", -1).to_list(1)
    if last and last[0]["status"] == "pending":
        return {"method": "upi", "plan": last[0]["plan"], "state": "pending"}
    changed = (user.get("subscription") or {}).get("updated_at") or ""
    if last and last[0]["status"] == "rejected" and (last[0].get("reviewed_at") or "") > changed:
        return {"method": "upi", "plan": last[0]["plan"], "state": "rejected"}
    return None
