"""Sales reports, CSV downloads and bulk product upload for sellers."""

from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

import jwt as pyjwt
from fastapi import Depends, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field, ValidationError

import commerce
import server as core
from server import api, current_user, gen_id, now_iso

MAX_REPORT_DAYS = 366


def _day(value: str) -> date:
    try:
        return datetime.strptime(value, "%Y-%m-%d").date()
    except ValueError:
        raise HTTPException(400, "Write dates as YYYY-MM-DD")


@api.get("/reports/sales")
async def sales_report(date_from: str, date_to: str, tz_offset: int = 330, user=Depends(current_user)):
    """`tz_offset` is minutes ahead of UTC, so a day is the seller's own day.
    Sales count orders the seller accepted; pending and cancelled are separate."""
    start, end = _day(date_from), _day(date_to)
    if end < start:
        raise HTTPException(400, "The end date is before the start date")
    if (end - start).days >= MAX_REPORT_DAYS:
        raise HTTPException(400, "Choose up to one year")
    zone = timezone(timedelta(minutes=max(-840, min(840, tz_offset))))
    since = datetime(start.year, start.month, start.day, tzinfo=zone).astimezone(timezone.utc)
    until = datetime(end.year, end.month, end.day, tzinfo=zone).astimezone(timezone.utc) + timedelta(days=1)
    days: Dict[str, Dict[str, Any]] = {}
    for i in range((end - start).days + 1):
        day = (start + timedelta(days=i)).isoformat()
        days[day] = {"date": day, "orders": 0, "sales": 0.0}
    by_status = {status: 0 for status in ("Pending", "Accepted", "Shipped", "Delivered", "Cancelled")}
    products: Dict[str, Dict[str, Any]] = {}
    sales = paid = 0.0
    count = 0
    buyers = set()
    query = {"seller_id": user["id"], "created_at": {"$gte": since.isoformat(), "$lt": until.isoformat()}}
    async for o in core.db.orders.find(query, {"_id": 0}):
        by_status[o["status"]] = by_status.get(o["status"], 0) + 1
        if o["status"] in ("Pending", "Cancelled"):
            continue
        count += 1
        sales += o["total"]
        paid += o["total"] if o.get("payment_status") == "paid" else 0
        buyers.add(o["buyer_mobile"])
        day = days[datetime.fromisoformat(o["created_at"]).astimezone(zone).date().isoformat()]
        day["orders"] += 1
        day["sales"] = commerce.round_money(day["sales"] + o["total"])
        for it in o["items"]:
            p = products.setdefault(it["product_id"], {"title": it["title"], "quantity": 0, "sales": 0.0})
            p["quantity"] += it["quantity"]
            p["sales"] = commerce.round_money(p["sales"] + it["price_at_purchase"] * it["quantity"])
    views = 0
    async for v in core.db.shop_views.find(
        {"seller_id": user["id"], "day": {"$gte": start.isoformat(), "$lte": end.isoformat()}}, {"_id": 0, "count": 1}
    ):
        views += v["count"]
    return {
        "sales": commerce.round_money(sales), "orders": count,
        "average_order": commerce.round_money(sales / count) if count else 0,
        "paid": commerce.round_money(paid), "unpaid": commerce.round_money(sales - paid),
        "buyers": len(buyers), "views": views, "by_status": by_status, "days": list(days.values()),
        "top_products": sorted(products.values(), key=lambda p: -p["sales"])[:10],
    }


# ---------- Downloads ----------
# A phone's browser can't send the app's sign-in, so a download is a link that
# carries its own short-lived permission. The "aud" claim keeps it from being
# usable as a sign-in token, and the other way round.
EXPORT_TTL = timedelta(minutes=5)


def export_url(request: Request, claims: Dict[str, Any]) -> str:
    token = pyjwt.encode(
        {**claims, "aud": "export", "exp": datetime.now(timezone.utc) + EXPORT_TTL}, core.JWT_SECRET, algorithm="HS256"
    )
    return f"{core._public_base(request)}/api/export/{token}"


class ExportIn(BaseModel):
    kind: str  # "orders" | "products"
    date_from: Optional[str] = None
    date_to: Optional[str] = None


@api.post("/exports")
async def create_export(body: ExportIn, request: Request, user=Depends(current_user)):
    if body.kind not in ("orders", "products"):
        raise HTTPException(400, "Unknown download")
    for value in (body.date_from, body.date_to):
        if value:
            _day(value)
    return {"url": export_url(request, {
        "kind": body.kind, "seller_id": user["id"], "date_from": body.date_from, "date_to": body.date_to,
    })}


async def _orders_csv(claims: Dict[str, Any]) -> str:
    import orders

    query = orders.order_query(claims["seller_id"], date_from=claims.get("date_from"), date_to=claims.get("date_to"))
    rows: List[List[Any]] = []
    async for o in core.db.orders.find(query, {"_id": 0}).sort("created_at", -1):
        core.sign_order(o)
        placed = datetime.fromisoformat(o["created_at"]).astimezone(commerce.IST).strftime("%Y-%m-%d %H:%M")
        items = "; ".join(
            f"{it['quantity']} x {it['title']}" + (f" ({commerce.options_label(it['options'])})" if it.get("options") else "")
            for it in o["items"]
        )
        rows.append([
            o["order_no"], placed, o["status"], o["buyer_name"], o["buyer_mobile"], o["buyer_address"], items,
            o["subtotal"], o.get("discount") or 0, o.get("delivery_fee") or 0, o["total"], o.get("currency") or "INR",
            o["payment_status"], o.get("payment_ref"), (o.get("invoice") or {}).get("no"), o["channel"],
        ])
    return commerce.to_csv([
        "Order", "Placed (India time)", "Status", "Buyer", "Mobile", "Address", "Items", "Subtotal", "Discount",
        "Delivery", "Total", "Currency", "Payment", "Payment reference", "Invoice", "Placed through",
    ], rows)


async def _products_csv(claims: Dict[str, Any]) -> str:
    """The same columns the bulk upload reads."""
    user = await core.db.users.find_one({"id": claims["seller_id"]}, {"_id": 0}) or {}
    groups = {g["id"]: g["name"] async for g in core.db.groups.find({"seller_id": claims["seller_id"]}, {"_id": 0})}
    rows = []
    async for p in core.db.products.find({"seller_id": claims["seller_id"]}, {"_id": 0}).sort("created_at", -1):
        core.sign_product(p, user.get("metal_rates"))
        rows.append([
            p["title"], p.get("description"), p["price"], p["compare_at_price"], p.get("min_quantity"), p["stock_qty"],
            groups.get(p.get("group_id")), "; ".join(f"{o['name']}={'|'.join(o['values'])}" for o in p["options"]),
            p.get("gst_rate"), p.get("hsn_code"), "|".join(p.get("image_urls") or []),
        ])
    return commerce.to_csv(commerce.IMPORT_COLUMNS, rows)


EXPORTS = {"orders": _orders_csv, "products": _products_csv}  # admin_tools adds its own


def csv_response(text: str, name: str) -> Response:
    return Response(text, media_type="text/csv; charset=utf-8", headers={
        "Content-Disposition": f'attachment; filename="{name}"', "Cache-Control": "no-store",
    })


@api.get("/export/{token}")
async def download_export(token: str):
    try:
        claims = pyjwt.decode(token, core.JWT_SECRET, algorithms=["HS256"], audience="export")
    except Exception:
        raise HTTPException(410, "This download link has expired. Go back to the app and tap download again.")
    today = datetime.now(commerce.IST).date().isoformat()
    return csv_response(await EXPORTS[claims["kind"]](claims), f"nowsell-{claims['kind']}-{today}.csv")


@api.get("/product-upload-template.csv")
async def product_template():
    return csv_response(commerce.to_csv(commerce.IMPORT_COLUMNS, [commerce.IMPORT_EXAMPLE]), "nowsell-products.csv")


# ---------- Bulk upload ----------
class ProductImportIn(BaseModel):
    csv: str = Field(max_length=2_000_000)
    dry_run: bool = True


@api.post("/products/import")
async def import_products(body: ProductImportIn, user=Depends(current_user)):
    """Checks every row and, unless it's a dry run, adds the good ones. Rows
    with a problem are reported and skipped."""
    status = await core._status_for(user)
    if not status["active"]:
        raise HTTPException(402, "Your plan has expired. Upgrade from Plans & Billing to keep selling.")
    try:
        rows = commerce.parse_product_csv(body.csv)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    docs = []
    for row in rows:
        if row.get("error"):
            continue
        given = row["product"]["image_urls"]
        try:
            doc = core._prepare_product_doc(core.ProductIn(**row["product"]), user)
        except ValidationError as exc:
            row["error"] = f"{exc.errors()[0]['loc'][0]}: {exc.errors()[0]['msg']}"
            continue
        except HTTPException as exc:
            row["error"] = exc.detail
            continue
        if len(doc["image_urls"]) != len(given):
            row["error"] = "image_urls must be web addresses starting with https://"
            continue
        docs.append((doc, row["group"]))
    limit = status["product_limit"]
    room = None if limit is None else max(0, limit - await core.db.products.count_documents({"seller_id": user["id"]}))
    result = {
        "ready": len(docs), "added": 0, "room": room,
        "errors": [{"row": r["row"], "title": r["title"], "error": r["error"]} for r in rows if r.get("error")],
        "preview": [{"title": d["title"], "price": d["price"], "group": g} for d, g in docs[:5]],
    }
    if body.dry_run or not docs:
        return result
    if room is not None and len(docs) > room:
        raise HTTPException(
            402, f"Your {status['plan_name']} plan has room for {room} more products and this file has {len(docs)}. "
            "Upgrade from Plans & Billing or upload fewer.",
        )
    groups = {g["name"].lower(): g["id"] async for g in core.db.groups.find({"seller_id": user["id"]}, {"_id": 0})}
    for i, (doc, name) in enumerate(docs):
        if name and name.lower() not in groups:
            group = {"id": gen_id(), "seller_id": user["id"], "name": name[:60], "created_at": now_iso()}
            await core.db.groups.insert_one(dict(group))
            groups[name.lower()] = group["id"]
        # A shade apart, so the shop lists them in the file's order.
        at = (datetime.now(timezone.utc) - timedelta(milliseconds=i)).isoformat()
        doc.update({
            "id": gen_id(), "seller_id": user["id"], "group_id": groups.get(name.lower()) if name else None,
            "created_at": at, "updated_at": at,
        })
    await core.db.products.insert_many([doc for doc, _ in docs])
    result["added"] = len(docs)
    return result
