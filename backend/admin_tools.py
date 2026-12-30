"""Admin panel extras: activity log, revenue, downloads, a seller's products and
orders, website settings, and automatic plan-expiry reminders."""

import hmac
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from fastapi import Depends, Header, HTTPException, Request
from pydantic import BaseModel

import commerce
import config
import entitlement
import plan_store
import plans
import reports
import server as core
from server import api, gen_id, now_iso, require_admin


def _paging(limit: int, offset: int):
    return max(1, min(limit, 200)), max(0, offset)


async def seller_or(q: str, *fields: str) -> List[Dict[str, Any]]:
    """Search terms for rows that point at a seller: the row's own fields, or
    the seller's mobile, handle or shop name."""
    contains = {"$regex": re.escape(q.strip()), "$options": "i"}
    sellers = await core.db.users.find(
        {"$or": [{"mobile_number": contains}, {"handle": contains}, {"shop.title": contains}]}, {"_id": 0, "id": 1}
    ).to_list(5000)
    return [{f: contains} for f in fields] + [{"seller_id": {"$in": [s["id"] for s in sellers]}}]


async def _seller_names(ids) -> Dict[str, str]:
    users = await core.db.users.find(
        {"id": {"$in": list(set(ids))}}, {"_id": 0, "id": 1, "mobile_number": 1, "handle": 1, "prepared": 1}
    ).to_list(None)
    return {u["id"]: f"/{u.get('handle')} (no seller yet)" if u.get("prepared") else f"/{u['handle']} ({u['mobile_number']})" if u.get("handle") else u["mobile_number"] for u in users}


# ---------- Activity log ----------
_ACTIONS = [
    (r"POST /admin/languages", "Added a language"),
    (r"POST /admin/languages/[^/]+/upload", "Uploaded a translation"),
    (r"PUT /admin/languages/.+", "Changed a language"),
    (r"DELETE /admin/languages/.+", "Deleted a language"),
    (r"POST /admin/logins", "Added an admin login"),
    (r"PUT /admin/logins/.+", "Changed an admin login"),
    (r"DELETE /admin/logins/.+", "Removed an admin login"),
    (r"PUT /admin/my-pin", "Changed their own admin PIN"),
    (r"PUT /admin/demo-login", "Turned the reviewers' demo login on or off"),
    (r"POST /admin/demo-login/reset", "Reset the demo shop"),
    (r"PUT /admin/settings", "Changed admin settings"),
    (r"PUT /admin/payment-settings", "Changed payment settings"),
    (r"PUT /admin/support-settings", "Changed support contact"),
    (r"PUT /admin/site-settings", "Changed app download links"),
    (r"POST /admin/domain-requests/[^/]+/activate", "Marked a domain live"),
    (r"POST /admin/domain-requests/[^/]+/reject", "Rejected a domain request"),
    (r"POST /admin/domain-requests/[^/]+/remove", "Removed a domain"),
    (r"POST /admin/notifications", "Sent a notification"),
    (r"DELETE /admin/notifications/.+", "Retracted a notification"),
    (r"PUT /admin/sellers/[^/]+/subscription", "Changed a seller's plan"),
    (r"POST /admin/sellers/[^/]+/extend", "Extended a seller's plan"),
    (r"PUT /admin/sellers/[^/]+/suspend", "Suspended or reactivated a seller"),
    (r"PUT /admin/sellers/[^/]+/pause", "Paused or reopened a shop"),
    (r"POST /admin/shops", "Prepared a new shop"),
    (r"POST /admin/shops/[^/]+/session", "Opened a prepared shop to edit"),
    (r"POST /admin/shops/[^/]+/transfer", "Handed a shop over to a seller"),
    (r"DELETE /admin/shops/.+", "Deleted a prepared shop"),
    (r"POST /admin/sellers/[^/]+/reset-pin", "Reset a seller's PIN"),
    (r"DELETE /admin/sellers/.+", "Deleted a seller"),
    (r"POST /admin/plans/[^/]+/reactivate", "Reactivated a plan"),
    (r"POST /admin/plans/.+", "Added a plan"),
    (r"PUT /admin/plans/.+", "Edited a plan"),
    (r"DELETE /admin/plans/.+", "Retired a plan"),
    (r"POST /admin/coupons/.+", "Added a coupon"),
    (r"PUT /admin/coupons/.+", "Edited a coupon"),
    (r"DELETE /admin/coupons/.+", "Deleted a coupon"),
    (r"POST /admin/payment-requests/[^/]+/approve", "Approved a payment"),
    (r"POST /admin/payment-requests/[^/]+/reject", "Rejected a payment"),
    (r"POST /admin/exports", "Downloaded a file"),
]
# Only these values are written down. Anything else a request contains, such as
# a PIN or a Stripe key, is logged by field name alone.
_LOGGED_VALUES = {
    "plan", "days", "suspended", "otp_provider", "order_sms_enabled", "text", "priority", "audience_type",
    "audience_plan", "name", "price_inr_year", "price_usd_year", "product_limit", "percent_off", "kind",
    "app_store_url", "play_store_url", "role", "enabled", "on", "language", "paused", "handle", "title", "mobile_number",
    "paypal_sandbox",
}


async def describe_action(request: Request) -> Dict[str, Any]:
    """Built before the action runs, while a seller about to be deleted still exists."""
    path = request.url.path.removeprefix("/api")
    call = f"{request.method} {path}"
    label = next((text for pattern, text in _ACTIONS if re.fullmatch(pattern, call)), call)
    params = request.path_params
    target = params.get("key") or params.get("code") or ""
    seller_id = params.get("seller_id")
    if params.get("login_id"):
        target = (await core.db.admin_logins.find_one({"id": params["login_id"]}, {"_id": 0, "name": 1}) or {}).get("name", "")
    if params.get("request_id"):
        name = "domain_requests" if "domain" in path else "payment_requests"
        row = await core.db[name].find_one({"id": params["request_id"]}, {"_id": 0}) or {}
        seller_id = row.get("seller_id")
        target = row.get("domain") or row.get("utr_ref") or ""
    if seller_id:
        target = " · ".join(filter(None, [(await _seller_names([seller_id])).get(seller_id), target]))
    try:
        body = await request.json()
    except Exception:
        body = {}
    details = []
    for field, value in (body if isinstance(body, dict) else {}).items():
        if value is None or value is False and field.startswith("clear_") or value == [] or field in ("confirm_mobile_number", "current_pin"):
            continue
        name = field.replace("_", " ")
        details.append(f"{name}: {str(value)[:120]}" if field in _LOGGED_VALUES else f"{name} changed")
    forwarded = (request.headers.get("x-forwarded-for") or "").split(",")[0].strip()
    return {
        "id": gen_id(), "at": now_iso(), "action": label, "target": target, "details": "; ".join(details),
        "ip": forwarded or (request.client.host if request.client else ""),
        "device": (request.headers.get("user-agent") or "")[:160],
    }


@api.get("/admin/activity")
async def list_activity(q: Optional[str] = None, limit: int = 50, offset: int = 0, s=Depends(require_admin)):
    query: Dict[str, Any] = {}
    if q and q.strip():
        contains = {"$regex": re.escape(q.strip()), "$options": "i"}
        query["$or"] = [{"action": contains}, {"target": contains}, {"details": contains}, {"ip": contains}, {"by": contains}]
    limit, offset = _paging(limit, offset)
    total = await core.db.admin_activity.count_documents(query)
    items = await core.db.admin_activity.find(query, {"_id": 0}).sort("at", -1).skip(offset).limit(limit).to_list(limit)
    return {"total": total, "items": items}


# ---------- A seller's products and orders ----------
async def _seller_or_404(seller_id: str) -> Dict[str, Any]:
    user = await core.db.users.find_one({"id": seller_id}, {"_id": 0})
    if not user:
        raise HTTPException(404, "Seller not found")
    return user


@api.get("/admin/sellers/{seller_id}/products")
async def seller_products(seller_id: str, q: Optional[str] = None, limit: int = 50, offset: int = 0, s=Depends(require_admin)):
    user = await _seller_or_404(seller_id)
    query: Dict[str, Any] = {"seller_id": seller_id}
    if q and q.strip():
        contains = {"$regex": re.escape(q.strip()), "$options": "i"}
        query["$or"] = [{"title": contains}, {"description": contains}]
    limit, offset = _paging(limit, offset)
    total = await core.db.products.count_documents(query)
    items = await core.db.products.find(query, {"_id": 0}).sort("created_at", -1).skip(offset).limit(limit).to_list(limit)
    return {
        "total": total, "items": [core.sign_product(p, user.get("metal_rates")) for p in items],
        "currency": commerce.currency_code((user.get("shop") or {}).get("currency")),
    }


@api.get("/admin/sellers/{seller_id}/orders")
async def seller_orders(
    seller_id: str, q: Optional[str] = None, status: Optional[str] = None, limit: int = 50, offset: int = 0,
    s=Depends(require_admin),
):
    import orders

    await _seller_or_404(seller_id)
    query = orders.order_query(seller_id, q=q, status=status)
    limit, offset = _paging(limit, offset)
    total = await core.db.orders.count_documents(query)
    items = await core.db.orders.find(query, {"_id": 0, "track_token": 0}).sort("created_at", -1).skip(offset).limit(limit).to_list(limit)
    return {"total": total, "items": [core.sign_order(o) for o in items]}


# ---------- Revenue ----------
async def record_payment(
    *, ref: str, seller_id: str, plan: str, source: str, amount: float, currency: str, at: Optional[str] = None
) -> None:
    """One row per payment received, kept even if the seller is later deleted."""
    seller = (await _seller_names([seller_id])).get(seller_id) or "Deleted seller"
    await core.db.payments.update_one({"ref": ref}, {"$setOnInsert": {
        "id": gen_id(), "ref": ref, "seller_id": seller_id, "seller": seller, "plan": plan, "source": source,
        "amount": commerce.round_money(amount), "currency": currency.upper(), "at": at or now_iso(),
    }}, upsert=True)


async def record_upi_payment(req: Dict[str, Any]) -> None:
    await record_payment(
        ref=f"upi-{req['id']}", seller_id=req["seller_id"], plan=req["plan"], source="upi",
        amount=req["amount_inr"], currency="INR", at=req.get("reviewed_at") or req["created_at"],
    )


async def _backfill_upi_payments() -> None:
    """UPI payments approved before this record existed."""
    if (await core.get_settings()).get("payments_backfilled"):
        return
    async for req in core.db.payment_requests.find({"status": "approved"}, {"_id": 0}):
        await record_upi_payment(req)
    await core.db.settings.update_one({"id": "global"}, {"$set": {"payments_backfilled": True}})


@api.get("/admin/revenue")
async def revenue(q: Optional[str] = None, limit: int = 50, offset: int = 0, s=Depends(require_admin)):
    """Money actually received. Currencies are never added together. Refunds
    made in Stripe or by UPI aren't subtracted."""
    await _backfill_upi_payments()
    totals: Dict[str, Dict[str, Any]] = {}
    months: Dict[str, Dict[str, float]] = {}
    async for p in core.db.payments.find({}, {"_id": 0}):
        month = datetime.fromisoformat(p["at"]).astimezone(commerce.IST).strftime("%Y-%m")
        row = totals.setdefault(p["currency"], {"currency": p["currency"], "amount": 0.0, "payments": 0})
        row["amount"] = commerce.round_money(row["amount"] + p["amount"])
        row["payments"] += 1
        bucket = months.setdefault(month, {})
        bucket[p["currency"]] = commerce.round_money(bucket.get(p["currency"], 0) + p["amount"])
    query: Dict[str, Any] = {}
    if q and q.strip():
        contains = {"$regex": re.escape(q.strip()), "$options": "i"}
        query["$or"] = [{"seller": contains}, {"plan": contains}, {"ref": contains}, {"source": contains}]
    limit, offset = _paging(limit, offset)
    items = await core.db.payments.find(query, {"_id": 0}).sort("at", -1).skip(offset).limit(limit).to_list(limit)
    return {
        "totals": sorted(totals.values(), key=lambda t: t["currency"]),
        "months": [{"month": m, "amounts": months[m]} for m in sorted(months, reverse=True)][:24],
        "total": await core.db.payments.count_documents(query), "items": items,
    }


# ---------- Downloads ----------
def _ist(value: Optional[str]) -> str:
    return datetime.fromisoformat(value).astimezone(commerce.IST).strftime("%Y-%m-%d %H:%M") if value else ""


async def _sellers_csv(_claims) -> str:
    catalogue = await plan_store.catalogue(core.db, include_inactive=True)
    rows = []
    async for u in core.db.users.find(core.REAL_SELLERS, {"_id": 0}).sort("created_at", -1):
        row = core._seller_summary(u, catalogue)
        sub = row["subscription"]
        rows.append([
            row["shop_title"], row["handle"], row["mobile_number"], (u.get("shop") or {}).get("email"),
            sub["plan_name"], "Yes" if sub["active"] else "No", _ist(sub["period_end"]),
            "Yes" if row["is_suspended"] else "No", "Yes" if row["shop_paused"] else "No", u.get("custom_domain"), _ist(row["created_at"]), _ist(u.get("last_seen_at")),
        ])
    return commerce.to_csv(["Shop", "Handle", "Mobile", "Email", "Plan", "Active", "Plan ends", "Suspended", "Paused", "Domain", "Joined", "Last opened app"], rows)


async def _revenue_csv(_claims) -> str:
    await _backfill_upi_payments()
    rows = [[_ist(p["at"]), p["seller"], p["plan"], p["amount"], p["currency"], p["source"], p["ref"]]
            async for p in core.db.payments.find({}, {"_id": 0}).sort("at", -1)]
    return commerce.to_csv(["Received (India time)", "Seller", "Plan", "Amount", "Currency", "Method", "Reference"], rows)


async def _payment_requests_csv(_claims) -> str:
    reqs = await core.db.payment_requests.find({}, {"_id": 0}).sort("created_at", -1).to_list(None)
    names = await _seller_names(r["seller_id"] for r in reqs)
    return commerce.to_csv(
        ["Sent (India time)", "Seller", "Plan", "Amount INR", "UPI reference", "Coupon", "Status", "Reviewed"],
        [[_ist(r["created_at"]), names.get(r["seller_id"], "Deleted seller"), r["plan"], r["amount_inr"], r["utr_ref"],
          r.get("coupon_code"), r["status"], _ist(r.get("reviewed_at"))] for r in reqs],
    )


async def _domains_csv(_claims) -> str:
    reqs = await core.db.domain_requests.find({}, {"_id": 0}).sort("created_at", -1).to_list(None)
    names = await _seller_names(r["seller_id"] for r in reqs)
    return commerce.to_csv(
        ["Requested (India time)", "Seller", "Domain", "Status", "Note", "Admin notes"],
        [[_ist(r["created_at"]), names.get(r["seller_id"], "Deleted seller"), r["domain"], r["status"], r.get("note"),
          r.get("admin_notes")] for r in reqs],
    )


async def _activity_csv(_claims) -> str:
    return commerce.to_csv(
        ["When (India time)", "Who", "Action", "Target", "Details", "IP address", "Device"],
        [[_ist(a["at"]), a.get("by"), a["action"], a["target"], a["details"], a["ip"], a["device"]]
         async for a in core.db.admin_activity.find({}, {"_id": 0}).sort("at", -1)],
    )


_ADMIN_EXPORTS = {
    "sellers": _sellers_csv, "revenue": _revenue_csv, "payment-requests": _payment_requests_csv,
    "domains": _domains_csv, "activity": _activity_csv,
}
reports.EXPORTS.update(_ADMIN_EXPORTS)


class AdminExportIn(BaseModel):
    kind: str
    language: Optional[str] = None  # for "labels": fills in what is translated so far


@api.post("/admin/exports")
async def create_admin_export(body: AdminExportIn, request: Request, s=Depends(require_admin)):
    if body.kind not in _ADMIN_EXPORTS and body.kind != "labels":
        raise HTTPException(400, "Unknown download")
    return {"url": reports.export_url(request, {"kind": body.kind, "language": body.language})}


# ---------- Website settings ----------
class SiteSettingsIn(BaseModel):
    app_store_url: Optional[str] = None
    play_store_url: Optional[str] = None


def _site_settings(settings: Dict[str, Any]) -> Dict[str, Any]:
    return {k: settings.get(k) or None for k in ("app_store_url", "play_store_url")}


@api.get("/admin/site-settings")
async def get_site_settings(s=Depends(require_admin)):
    return _site_settings(await core.get_settings())


@api.put("/admin/site-settings")
async def update_site_settings(body: SiteSettingsIn, s=Depends(require_admin)):
    hosts = {"app_store_url": "https://apps.apple.com/", "play_store_url": "https://play.google.com/"}
    update = {k: (v or "").strip() for k, v in body.dict(exclude_unset=True).items()}
    for field, value in update.items():
        if value and (not value.startswith(hosts[field]) or not core._safe_url(value)):
            raise HTTPException(400, f"That link should start with {hosts[field]}")
    if update:
        await core.db.settings.update_one({"id": "global"}, {"$set": update})
    return _site_settings(await core.get_settings())


# ---------- Plan expiry reminders ----------
def _reminder_due(user: Dict[str, Any]) -> Optional[int]:
    """The reminder this seller should be seeing: 30, 7 or 1 days before the
    end, 0 once it has ended, or None."""
    sub = user.get("subscription") or {}
    if not sub.get("period_end") or sub.get("status") not in (entitlement.ACTIVE, entitlement.GRACE_PERIOD):
        return None
    left = datetime.fromisoformat(sub["period_end"]) - datetime.now(timezone.utc)
    if left <= timedelta(0):
        return 0
    # A trial is only days long, so a 30 or 7 day warning would greet every new seller.
    steps = (1, 3) if sub.get("plan", plans.FREE) == plans.FREE else (1, 7, 30)
    return next((days for days in steps if left <= timedelta(days=days)), None)


async def sync_expiry_reminder(user: Dict[str, Any]) -> Optional[str]:
    """Shows the reminder that's due and hides any that a renewal has made
    wrong. Returns the text only when it's new."""
    due = _reminder_due(user)
    end = (user.get("subscription") or {}).get("period_end")
    key = f"expiry:{user['id']}:{end}:{due}" if due is not None else None
    await core.db.notifications.update_many(
        {"audience_seller_ids": user["id"], "system_key": {"$exists": True, "$ne": key}, "active": True},
        {"$set": {"active": False}},
    )
    if key is None:
        return None
    plan = await plan_store.live_plan_or_default(core.db, user["subscription"].get("plan", plans.FREE))
    name = "free trial" if user["subscription"].get("plan", plans.FREE) == plans.FREE else f"{plan['name']} plan"
    day = datetime.fromisoformat(end).astimezone(commerce.IST).strftime("%d %b %Y").lstrip("0")
    if due == 0:
        text = f"Your {name} ended on {day} and your shop is offline. Contact us to open it again."
    else:
        text = f"Your {name} ends on {day}. Contact us to keep your shop open."
    res = await core.db.notifications.update_one({"system_key": key}, {"$setOnInsert": {
        "id": gen_id(), "text": text, "priority": "critical" if due <= 7 else "standard", "audience_type": "sellers",
        "audience_plan": None, "audience_seller_ids": [user["id"]], "active": True, "created_at": now_iso(),
        "recipient_count": 1,
    }}, upsert=True)
    return None if res.matched_count else text


@api.post("/tasks/daily")
async def daily_tasks(x_task_secret: Optional[str] = Header(None)):
    """For a scheduler, once a day. Safe to run again: each reminder goes out once."""
    import orders

    if not config.TASK_SECRET:
        raise HTTPException(503, "Set TASK_SECRET on the server to turn this on")
    if not hmac.compare_digest((x_task_secret or "").encode(), config.TASK_SECRET.encode()):
        raise HTTPException(401, "Wrong task secret")
    now = datetime.now(timezone.utc)
    # Stops at a week past the end, so the first run doesn't message long-gone sellers.
    window = {"$gte": (now - timedelta(days=7)).isoformat(), "$lte": (now + timedelta(days=30)).isoformat()}
    sent = 0
    async for user in core.db.users.find({"subscription.period_end": window, "is_suspended": {"$ne": True}}, {"_id": 0}):
        try:
            text = await sync_expiry_reminder(user)
            if text:
                sent += 1
                await orders.send_push(user["id"], "Your NowSell plan", text)
        except Exception:
            core.logger.exception("expiry reminder failed for seller %s", user["id"])
    return {"ok": True, "reminders": sent}
