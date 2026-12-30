"""Orders from cart to delivery: pricing, stock, discounts, the buyer's order
page, payment to the seller, invoices, reviews and new-order alerts."""

import asyncio
import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional
from urllib.parse import quote, urlencode

import httpx
import segno
from fastapi import Depends, HTTPException, Request
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field

import commerce
import config
import server as core
from server import OUT_OF_STOCK, OrderCreate, api, current_user, gen_id, now_iso

MAX_ORDER_QUANTITY = 100_000
MAX_ORDER_LINES = 200
STATUSES = ("Pending", "Accepted", "Shipped", "Delivered", "Cancelled")
CONFIRMED = ("Accepted", "Shipped", "Delivered")
ORDERS_PER_BUYER = 5
ORDERS_PER_BUYER_WINDOW = timedelta(minutes=10)


# ---------- Pricing a cart ----------
def _choose_options(product: Dict[str, Any], given: Dict[str, str]) -> Dict[str, str]:
    chosen = {}
    for option in product.get("options") or []:
        value = given.get(option["name"])
        if value not in option["values"]:
            raise HTTPException(400, f"Choose a {option['name']} for {product['title']}")
        chosen[option["name"]] = value
    return chosen


async def _find_discount(seller_id: str, code: str, subtotal: float, currency: str) -> Dict[str, Any]:
    doc = await core.db.discounts.find_one({"seller_id": seller_id, "code": code.strip().upper()}, {"_id": 0})
    if not doc or not doc["active"]:
        raise HTTPException(400, "That discount code isn't valid")
    if doc.get("expires_on") and datetime.now(commerce.IST).date().isoformat() > doc["expires_on"]:
        raise HTTPException(400, "That discount code has expired")
    if doc.get("max_uses") is not None and doc["used_count"] >= doc["max_uses"]:
        raise HTTPException(400, "That discount code has been fully used")
    if subtotal < (doc.get("min_order") or 0):
        raise HTTPException(400, f"That code needs an order of {commerce.money(doc['min_order'], currency)} or more")
    return doc


async def _price_cart(user: Dict[str, Any], items: List[Any], code: Optional[str]) -> Dict[str, Any]:
    """Prices come from the catalog, never from the buyer's browser."""
    if not items:
        raise HTTPException(400, "Your cart is empty")
    if len(items) > MAX_ORDER_LINES:
        raise HTTPException(400, f"An order can have up to {MAX_ORDER_LINES} lines")
    shop = user.get("shop") or {}
    currency = commerce.currency_code(shop.get("currency"))
    products: Dict[str, Dict[str, Any]] = {}
    lines: Dict[Any, Dict[str, Any]] = {}
    totals: Dict[str, int] = {}
    for it in items:
        if it.quantity < 1:
            raise HTTPException(400, "Quantity must be at least 1")
        if it.product_id not in products:
            p = await core.db.products.find_one({"id": it.product_id, "seller_id": user["id"]}, {"_id": 0})
            if not p:
                raise HTTPException(400, "An item in your cart is no longer sold. Refresh the page and try again.")
            products[it.product_id] = core.sign_product(p, user.get("metal_rates"))
        p = products[it.product_id]
        chosen = _choose_options(p, it.options)
        key = (p["id"], tuple(sorted(chosen.items())))
        totals[p["id"]] = totals.get(p["id"], 0) + it.quantity
        if key in lines:
            lines[key]["quantity"] += it.quantity
            continue
        lines[key] = {
            "product_id": p["id"], "title": p["title"], "options": chosen, "quantity": it.quantity,
            "price_at_purchase": commerce.round_money(p["price"]), "image_url": (p.get("image_urls") or [None])[0],
            "gst_rate": p["gst_rate"] if p.get("gst_rate") is not None else shop.get("default_gst_rate") or 0,
            "hsn_code": p.get("hsn_code"),
        }
    # Minimums and stock apply to the product, so 6 red + 6 blue meets a minimum of 12.
    for pid, quantity in totals.items():
        p = products[pid]
        if p.get("status") == OUT_OF_STOCK:
            raise HTTPException(400, f"{p['title']} is out of stock")
        minimum = max(1, p.get("min_quantity") or 1)
        if quantity < minimum:
            raise HTTPException(400, f"The minimum order for {p['title']} is {minimum}")
        if quantity > MAX_ORDER_QUANTITY:
            raise HTTPException(400, f"Contact the seller to order more than {MAX_ORDER_QUANTITY} of {p['title']}")
        stock = p.get("stock_qty")
        if stock is not None and quantity > stock:
            raise HTTPException(400, f"Only {stock} of {p['title']} left" if stock else f"{p['title']} is out of stock")
    subtotal = commerce.round_money(sum(line["price_at_purchase"] * line["quantity"] for line in lines.values()))
    discount, applied = 0.0, None
    if code and code.strip():
        applied = await _find_discount(user["id"], code, subtotal, currency)
        discount = applied["value"] if applied["kind"] == "fixed" else subtotal * applied["value"] / 100
        discount = commerce.round_money(min(discount, subtotal))
    after = commerce.round_money(subtotal - discount)
    fee = shop.get("delivery_fee") or 0
    free_above = shop.get("free_delivery_above")
    delivery = 0.0 if not fee or (free_above and after >= free_above) else commerce.round_money(fee)
    return {
        "items": list(lines.values()), "subtotal": subtotal, "discount": discount,
        "discount_code": applied["code"] if applied else None, "discount_id": applied["id"] if applied else None,
        "delivery_fee": delivery, "total": commerce.round_money(after + delivery), "currency": currency,
    }


async def _open_shop(handle: str) -> Dict[str, Any]:
    user = await core.db.users.find_one({"handle": handle.lower()}, {"_id": 0})
    if not user:
        raise HTTPException(404, "Store not found")
    if not core._storefront_open(user):
        raise HTTPException(503, "This store is temporarily unavailable")
    return user


class QuoteIn(BaseModel):
    items: List[core.OrderItemIn]
    discount_code: Optional[str] = None


@api.post("/storefront/{handle}/quote")
async def quote_cart(handle: str, body: QuoteIn):
    priced = await _price_cart(await _open_shop(handle), body.items, body.discount_code)
    return {k: priced[k] for k in ("subtotal", "discount", "discount_code", "delivery_fee", "total", "currency")}


async def _next_number(seller_id: str, name: str) -> int:
    doc = await core.db.counters.find_one_and_update(
        {"seller_id": seller_id, "name": name}, {"$inc": {"value": 1}}, upsert=True, return_document=True
    )
    return doc["value"]


async def _reserve_discount(discount_id: str) -> bool:
    doc = await core.db.discounts.find_one({"id": discount_id}, {"_id": 0, "max_uses": 1})
    query: Dict[str, Any] = {"id": discount_id}
    if doc and doc.get("max_uses") is not None:
        query["used_count"] = {"$lt": doc["max_uses"]}
    return (await core.db.discounts.update_one(query, {"$inc": {"used_count": 1}})).matched_count == 1


@api.post("/storefront/{handle}/orders")
async def create_buyer_order(handle: str, body: OrderCreate, request: Request):
    user = await _open_shop(handle)
    if user.get("prepared"):
        raise HTTPException(403, "This shop isn't taking orders yet")
    whatsapp = body.channel == "whatsapp"
    name, address, note = body.buyer_name.strip(), body.buyer_address.strip(), body.note.strip()
    mobile = re.sub(r"[\s().-]", "", body.buyer_mobile)
    if not name or (not address and not whatsapp):
        raise HTTPException(400, "Please enter your name and delivery address")
    if len(name) > 120 or len(address) > 1000 or len(note) > 1000:
        raise HTTPException(400, "Your name, address or note is too long")
    if not re.match(r"^\+?\d{7,15}$", mobile):
        raise HTTPException(400, "Please enter a valid mobile number")
    if body.buyer_state and body.buyer_state not in commerce.GST_STATES:
        raise HTTPException(400, "Choose your state from the list")
    since = (datetime.now(timezone.utc) - ORDERS_PER_BUYER_WINDOW).isoformat()
    recent = await core.db.orders.count_documents(
        {"seller_id": user["id"], "buyer_mobile": mobile, "created_at": {"$gte": since}}
    )
    if recent >= ORDERS_PER_BUYER:
        raise HTTPException(429, "You've placed several orders in the last few minutes. Contact the seller to add more.")
    priced = await _price_cart(user, body.items, body.discount_code)
    if priced["discount_id"] and not await _reserve_discount(priced["discount_id"]):
        raise HTTPException(400, "That discount code has been fully used")
    at = now_iso()
    order = {
        "id": gen_id(), "seller_id": user["id"],
        "order_no": 1000 + await _next_number(user["id"], "order"),
        "track_token": secrets.token_urlsafe(18),
        "channel": "whatsapp" if whatsapp else "web",
        "buyer_name": name, "buyer_mobile": mobile, "buyer_address": address,
        "buyer_state": body.buyer_state, "note": note,
        **priced,
        "status": "Pending", "status_history": [{"status": "Pending", "at": at, "note": ""}],
        "stock_taken": False, "payment_status": "unpaid", "payment_ref": None,
        "created_at": at, "updated_at": at,
    }
    await core.db.orders.insert_one(order.copy())
    await _alert_new_order(user, order)
    return {**order, "track_path": f"/api/track/{order['track_token']}",
            "track_url": f"{core._public_base(request)}/api/track/{order['track_token']}"}


# ---------- New-order alerts ----------
EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send"
SMS_ALERT_GAP = timedelta(minutes=10)


async def send_push(seller_id: str, title: str, text: str, order_id: Optional[str] = None) -> None:
    """`order_id` is what the app opens when the notification is tapped."""
    tokens = [t["token"] for t in await core.db.push_tokens.find({"seller_id": seller_id}, {"_id": 0}).to_list(50)]
    if not tokens:
        return
    # High priority wakes an Android phone that's asleep.
    message = {"title": title, "body": text, "sound": "default", "channelId": "orders", "priority": "high",
               "data": {"order_id": order_id} if order_id else {}}
    messages = [{"to": t, **message} for t in tokens]
    async with httpx.AsyncClient(timeout=4) as http:
        response = await http.post(EXPO_PUSH_URL, json=messages)
    for token, ticket in zip(tokens, response.json().get("data") or []):
        if (ticket.get("details") or {}).get("error") == "DeviceNotRegistered":
            await core.db.push_tokens.delete_one({"token": token})


async def _sms_new_order(user: Dict[str, Any], text: str) -> None:
    settings = await core.get_settings()
    if not settings.get("order_sms_enabled") or not config.TWILIO_CONFIGURED:
        return
    cutoff = (datetime.now(timezone.utc) - SMS_ALERT_GAP).isoformat()
    claimed = await core.db.users.update_one(
        {"id": user["id"], "$or": [{"last_order_sms_at": {"$exists": False}}, {"last_order_sms_at": {"$lt": cutoff}}]},
        {"$set": {"last_order_sms_at": now_iso()}},
    )
    if claimed.matched_count:
        await asyncio.to_thread(core.send_sms, user["mobile_number"], text)


async def _alert_new_order(user: Dict[str, Any], order: Dict[str, Any]) -> None:
    """Sent before answering the buyer, because Cloud Run stops giving a request
    CPU once it has responded. An alert that fails never fails the order."""
    amount = commerce.money(order["total"], order["currency"])
    text = f"{order['buyer_name'][:60]} ordered {amount}. Open NowSell to accept it."
    results = await asyncio.gather(
        asyncio.wait_for(send_push(user["id"], f"New order #{order['order_no']}", text, order["id"]), 5),
        asyncio.wait_for(_sms_new_order(user, f"New order #{order['order_no']}: {text}"), 5),
        return_exceptions=True,
    )
    for result in results:
        if isinstance(result, Exception):
            core.logger.warning("new order alert failed: %r", result)


class PushTokenIn(BaseModel):
    token: str = Field(max_length=200)


@api.post("/push-tokens")
async def register_push_token(body: PushTokenIn, user=Depends(current_user)):
    if not re.fullmatch(r"Expo(?:nent)?PushToken\[[\w-]+\]", body.token):
        raise HTTPException(400, "Not an Expo push token")
    member = user["_member"]
    # One device follows one account: signing in elsewhere moves the token.
    await core.db.push_tokens.update_one(
        {"token": body.token},
        {"$set": {"seller_id": user["id"], "member_id": member["id"] if member else None, "updated_at": now_iso()}},
        upsert=True,
    )
    return {"ok": True}


@api.post("/push-tokens/remove")
async def remove_push_token(body: PushTokenIn, user=Depends(current_user)):
    await core.db.push_tokens.delete_one({"token": body.token, "seller_id": user["id"]})
    return {"ok": True}


# ---------- Seller: orders ----------
def order_query(
    seller_id: str, *, q: Optional[str] = None, status: Optional[str] = None, min_total: Optional[float] = None,
    max_total: Optional[float] = None, date_from: Optional[str] = None, date_to: Optional[str] = None,
    payment: Optional[str] = None,
) -> Dict[str, Any]:
    query: Dict[str, Any] = {"seller_id": seller_id}
    if status:
        query["status"] = status
    if payment:
        query["payment_status"] = {"$in": ["unpaid", None]} if payment == "unpaid" else payment
    if min_total is not None or max_total is not None:
        query["total"] = {k: v for k, v in (("$gte", min_total), ("$lte", max_total)) if v is not None}
    if date_from or date_to:
        query["created_at"] = {
            k: v for k, v in (("$gte", date_from), ("$lte", f"{date_to}T23:59:59.999999" if date_to else None)) if v
        }
    text = (q or "").strip()
    if text:
        contains = {"$regex": re.escape(text), "$options": "i"}
        query["$or"] = [{"buyer_name": contains}, {"items.title": contains}, {"payment_ref": contains}]
        digits = re.sub(r"[\s#().-]", "", text)
        if re.fullmatch(r"\+?\d{1,15}", digits):
            query["$or"].append({"buyer_mobile": {"$regex": re.escape(digits)}})
            query["$or"].append({"order_no": int(digits)})
    return query


@api.get("/orders")
async def list_orders(
    user=Depends(current_user), q: Optional[str] = None, status: Optional[str] = None,
    min_total: Optional[float] = None, max_total: Optional[float] = None, date_from: Optional[str] = None,
    date_to: Optional[str] = None, payment: Optional[str] = None, limit: int = 50, offset: int = 0,
):
    """`q` matches the buyer's name or mobile, a product, the order number or
    the payment reference. Dates are YYYY-MM-DD and date_to is inclusive."""
    query = order_query(
        user["id"], q=q, status=status, min_total=min_total, max_total=max_total,
        date_from=date_from, date_to=date_to, payment=payment,
    )
    limit = max(1, min(limit, 200))
    total = await core.db.orders.count_documents(query)
    items = await core.db.orders.find(query, {"_id": 0}).sort("created_at", -1).skip(max(0, offset)).limit(limit).to_list(limit)
    return {"total": total, "items": [core.sign_order(o) for o in items]}


@api.get("/orders/summary")
async def orders_summary(user=Depends(current_user)):
    """Polled by the app for the Orders badge and the new-order banner."""
    pending = await core.db.orders.count_documents({"seller_id": user["id"], "status": "Pending"})
    latest = await core.db.orders.find_one(
        {"seller_id": user["id"]}, {"_id": 0, "id": 1, "order_no": 1, "buyer_name": 1, "total": 1, "created_at": 1},
        sort=[("created_at", -1)],
    )
    return {"pending": pending, "latest": latest}


async def _seller_order(user: Dict[str, Any], oid: str) -> Dict[str, Any]:
    order = await core.db.orders.find_one({"id": oid, "seller_id": user["id"]}, {"_id": 0})
    if not order:
        raise HTTPException(404, "Order not found")
    return core.sign_order(order)


def _with_links(order: Dict[str, Any], request: Request) -> Dict[str, Any]:
    token = order.get("track_token")
    base = f"{core._public_base(request)}/api/track/{token}" if token else None
    return {**order, "track_url": base, "invoice_url": f"{base}/invoice" if base and order.get("invoice") else None}


@api.get("/orders/{oid}")
async def get_order(oid: str, request: Request, user=Depends(current_user)):
    return _with_links(await _seller_order(user, oid), request)


async def _take_stock(order: Dict[str, Any]) -> None:
    """Counts the order's items out of stock, all or nothing."""
    wanted: Dict[str, int] = {}
    for it in order["items"]:
        wanted[it["product_id"]] = wanted.get(it["product_id"], 0) + it["quantity"]
    taken: Dict[str, int] = {}
    for pid, quantity in wanted.items():
        p = await core.db.products.find_one({"id": pid}, {"_id": 0, "stock_qty": 1, "title": 1})
        if not p or p.get("stock_qty") is None:
            continue
        res = await core.db.products.update_one(
            {"id": pid, "stock_qty": {"$gte": quantity}}, {"$inc": {"stock_qty": -quantity}}
        )
        if not res.matched_count:
            await _return_stock(taken)
            raise HTTPException(
                400, f"You have {p['stock_qty']} of {p['title']} in stock and this order needs {quantity}. "
                "Update the stock or cancel the order.",
            )
        taken[pid] = quantity
        await core.db.products.update_one({"id": pid, "stock_qty": 0}, {"$set": {"status": OUT_OF_STOCK}})
    await core.db.orders.update_one({"id": order["id"]}, {"$set": {"stock_taken": taken or False}})


async def _return_stock(taken: Dict[str, int]) -> None:
    for pid, quantity in taken.items():
        was_empty = await core.db.products.update_one(
            {"id": pid, "stock_qty": 0, "status": OUT_OF_STOCK},
            {"$inc": {"stock_qty": quantity}, "$set": {"status": "Available"}},
        )
        if not was_empty.matched_count:
            await core.db.products.update_one({"id": pid, "stock_qty": {"$ne": None}}, {"$inc": {"stock_qty": quantity}})


async def _issue_invoice(user: Dict[str, Any], order: Dict[str, Any]) -> None:
    """Freezes the seller's details with the number, so an invoice already
    sent never changes when the shop does."""
    if order.get("invoice") or not order.get("track_token"):
        return
    shop = user.get("shop") or {}
    year = commerce.financial_year()
    sequence = await _next_number(user["id"], f"invoice-{year}")
    invoice = {
        "no": f"{shop.get('invoice_prefix') or 'INV'}/{year}/{sequence:04d}",
        "date": datetime.now(commerce.IST).date().isoformat(),
        "seller": {
            "name": shop.get("legal_name") or shop.get("title") or user.get("handle") or "",
            "address": shop.get("address") or "", "gstin": shop.get("gstin") or "",
            "mobile": shop.get("mobile_primary") or user["mobile_number"], "email": shop.get("email") or "",
        },
    }
    await core.db.orders.update_one({"id": order["id"], "invoice": {"$exists": False}}, {"$set": {"invoice": invoice}})


# What each status may change to. Cancelled can only be reopened, and Delivered
# only stepped back, so a mis-tap is fixable but history still makes sense.
_NEXT = {
    "Pending": {"Accepted", "Shipped", "Delivered", "Cancelled"},
    "Accepted": {"Pending", "Shipped", "Delivered", "Cancelled"},
    "Shipped": {"Accepted", "Delivered", "Cancelled"},
    "Delivered": {"Shipped"},
    "Cancelled": {"Pending"},
}


class OrderStatusIn(BaseModel):
    status: str
    note: str = Field("", max_length=300)  # shown to the buyer, e.g. a courier tracking number


@api.put("/orders/{oid}/status")
async def update_order_status(oid: str, body: OrderStatusIn, request: Request, user=Depends(current_user)):
    if body.status not in STATUSES:
        raise HTTPException(400, "Invalid status")
    order = await _seller_order(user, oid)
    before = order["status"]
    if body.status == before:
        return {"ok": True, "order": _with_links(order, request)}
    if body.status not in _NEXT[before]:
        raise HTTPException(400, f"A {before.lower()} order can't be changed to {body.status.lower()}")
    entry = {"status": body.status, "at": now_iso(), "note": body.note.strip()}
    if user["_member"]:
        entry["by"] = user["_member"]["name"]
    # Claimed on the old status, so two people tapping at once can't both apply it.
    claimed = await core.db.orders.update_one(
        {"id": oid, "status": before},
        {"$set": {"status": body.status, "updated_at": entry["at"]}, "$push": {"status_history": entry}},
    )
    if not claimed.matched_count:
        raise HTTPException(409, "Someone else just updated this order. Refresh to see it.")
    if body.status in CONFIRMED:
        if before not in CONFIRMED:
            try:
                await _take_stock(order)
            except HTTPException:
                await core.db.orders.update_one(
                    {"id": oid}, {"$set": {"status": before, "status_history": order["status_history"]}}
                )
                raise
        await _issue_invoice(user, order)
    elif order.get("stock_taken"):
        await core.db.orders.update_one({"id": oid}, {"$set": {"stock_taken": False}})
        await _return_stock(order["stock_taken"])
    if order.get("discount_id") and "Cancelled" in (before, body.status):
        step = -1 if body.status == "Cancelled" else 1
        await core.db.discounts.update_one({"id": order["discount_id"]}, {"$inc": {"used_count": step}})
    return {"ok": True, "order": _with_links(await _seller_order(user, oid), request)}


class OrderPaymentIn(BaseModel):
    paid: bool


@api.put("/orders/{oid}/payment")
async def update_order_payment(oid: str, body: OrderPaymentIn, request: Request, user=Depends(current_user)):
    order = await _seller_order(user, oid)
    status = "paid" if body.paid else "unpaid"
    await core.db.orders.update_one(
        {"id": order["id"]},
        {"$set": {"payment_status": status, "paid_at": now_iso() if body.paid else None, "updated_at": now_iso()}},
    )
    return {"ok": True, "order": _with_links(await _seller_order(user, oid), request)}


# ---------- Buyer: order page ----------
async def _tracked(token: str) -> Dict[str, Any]:
    order = await core.db.orders.find_one({"track_token": token}, {"_id": 0}) if len(token) >= 20 else None
    user = await core.db.users.find_one({"id": order["seller_id"]}, {"_id": 0}) if order else None
    if not user:
        raise HTTPException(404, "Order not found")
    return {"order": core.sign_order(order), "user": user, "shop": core.sign_shop(dict(user.get("shop") or {}))}


_NOT_FOUND = HTMLResponse("<h1>Order not found</h1><p>Check the link, or ask the seller to send it again.</p>", 404)


def _upi_payment(order: Dict[str, Any], shop: Dict[str, Any]) -> Optional[Dict[str, str]]:
    if not shop.get("upi_id") or order.get("currency", "INR") != "INR" or order["total"] <= 0:
        return None
    if order["payment_status"] == "paid" or order["status"] == "Cancelled":
        return None
    name = shop.get("upi_name") or shop.get("title") or ""
    link = "upi://pay?" + urlencode({
        "pa": shop["upi_id"], "pn": name, "am": f"{order['total']:.2f}", "cu": "INR",
        "tn": f"Order {order['order_no']}",
    }, quote_via=quote, safe="@")
    return {"link": link, "id": shop["upi_id"], "name": name, "qr": segno.make(link, error="m").svg_data_uri(scale=5, border=2)}


def _times(order: Dict[str, Any]) -> List[Dict[str, Any]]:
    out = []
    for entry in order["status_history"]:
        at = datetime.fromisoformat(entry["at"])
        out.append({"status": entry["status"], "at": at.isoformat(), "note": entry.get("note") or ""})
    return out


@api.get("/track/{token}", response_class=HTMLResponse)
async def track_order(token: str, request: Request):
    try:
        found = await _tracked(token)
    except HTTPException:
        return _NOT_FOUND
    order, shop, user = found["order"], found["shop"], found["user"]
    reviewed = {
        r["product_id"]: r["rating"]
        for r in await core.db.reviews.find({"order_id": order["id"]}, {"_id": 0}).to_list(MAX_ORDER_LINES)
    }
    to_review = {it["product_id"]: it["title"] for it in order["items"]} if order["status"] == "Delivered" else {}
    return core._render_page("track.html", {
        "request": request, **await core.languages.shop_context(request, shop), "order": order, "shop": shop, "handle": user.get("handle"), "token": token,
        "shop_url": core._shop_url(request, user["handle"]) if user.get("handle") else None,
        "history": _times(order), "upi": _upi_payment(order, shop), "options_label": commerce.options_label,
        "to_review": {k: v for k, v in to_review.items() if k not in reviewed}, "reviewed": bool(reviewed),
    })


class BuyerPaymentIn(BaseModel):
    reference: str = Field(max_length=60)


@api.post("/track/{token}/payment")
async def buyer_paid(token: str, body: BuyerPaymentIn):
    """The buyer says they've paid. Only the seller, who can see their own bank
    account, marks the order as paid."""
    order = (await _tracked(token))["order"]
    reference = re.sub(r"\s+", "", body.reference).upper()
    if not re.fullmatch(r"[A-Z0-9-]{6,40}", reference):
        raise HTTPException(400, "Enter the UPI reference number from your payment app")
    if order["status"] == "Cancelled":
        raise HTTPException(400, "This order was cancelled. Contact the seller.")
    claimed = await core.db.orders.update_one(
        {"id": order["id"], "payment_status": {"$ne": "paid"}},
        {"$set": {"payment_status": "claimed", "payment_ref": reference, "updated_at": now_iso()}},
    )
    if not claimed.matched_count:
        raise HTTPException(400, "The seller has already marked this order as paid")
    return {"ok": True}


@api.get("/track/{token}/invoice", response_class=HTMLResponse)
async def order_invoice(token: str, request: Request):
    try:
        order = (await _tracked(token))["order"]
    except HTTPException:
        return _NOT_FOUND
    if not order.get("invoice"):
        return HTMLResponse("<h1>No invoice yet</h1><p>It's created when the seller accepts the order.</p>", 404)
    gstin = order["invoice"]["seller"]["gstin"]
    return core._render_page("invoice.html", {
        "request": request, "order": order, "invoice": order["invoice"],
        "tax": commerce.build_invoice(order, seller_state=gstin[:2] if gstin else None),
    })


# ---------- Reviews ----------
class ReviewIn(BaseModel):
    product_id: str
    rating: int = Field(ge=1, le=5)
    text: str = Field("", max_length=1000)


@api.post("/track/{token}/reviews")
async def add_review(token: str, body: ReviewIn):
    """Only someone holding a delivered order's link can review, once per product."""
    order = (await _tracked(token))["order"]
    if order["status"] != "Delivered":
        raise HTTPException(400, "You can review an order once it's delivered")
    item = next((it for it in order["items"] if it["product_id"] == body.product_id), None)
    if not item:
        raise HTTPException(400, "That product isn't in this order")
    doc = {
        "id": gen_id(), "seller_id": order["seller_id"], "product_id": body.product_id, "order_id": order["id"],
        "product_title": item["title"], "buyer_name": order["buyer_name"].split()[0], "rating": body.rating,
        "text": body.text.strip(), "hidden": False, "created_at": now_iso(),
    }
    res = await core.db.reviews.update_one(
        {"order_id": order["id"], "product_id": body.product_id}, {"$setOnInsert": doc}, upsert=True
    )
    if res.matched_count:
        raise HTTPException(400, "You've already reviewed this product")
    return {"ok": True}


async def product_ratings(seller_id: str) -> Dict[str, Dict[str, Any]]:
    out: Dict[str, List[int]] = {}
    async for r in core.db.reviews.find({"seller_id": seller_id, "hidden": False}, {"_id": 0, "product_id": 1, "rating": 1}):
        out.setdefault(r["product_id"], []).append(r["rating"])
    return {pid: {"rating": round(sum(v) / len(v), 1), "rating_count": len(v)} for pid, v in out.items()}


@api.get("/storefront/{handle}/products/{pid}/reviews")
async def public_reviews(handle: str, pid: str):
    user = await _open_shop(handle)
    return await core.db.reviews.find(
        {"seller_id": user["id"], "product_id": pid, "hidden": False},
        {"_id": 0, "buyer_name": 1, "rating": 1, "text": 1, "created_at": 1},
    ).sort("created_at", -1).to_list(50)


@api.get("/reviews")
async def list_reviews(q: Optional[str] = None, limit: int = 50, offset: int = 0, user=Depends(current_user)):
    query: Dict[str, Any] = {"seller_id": user["id"]}
    if q and q.strip():
        contains = {"$regex": re.escape(q.strip()), "$options": "i"}
        query["$or"] = [{"product_title": contains}, {"buyer_name": contains}, {"text": contains}]
    limit = max(1, min(limit, 200))
    total = await core.db.reviews.count_documents(query)
    items = await core.db.reviews.find(query, {"_id": 0}).sort("created_at", -1).skip(max(0, offset)).limit(limit).to_list(limit)
    return {"total": total, "items": items}


class ReviewVisibility(BaseModel):
    hidden: bool


@api.put("/reviews/{rid}")
async def set_review_visibility(rid: str, body: ReviewVisibility, user=Depends(current_user)):
    res = await core.db.reviews.update_one({"id": rid, "seller_id": user["id"]}, {"$set": {"hidden": body.hidden}})
    if not res.matched_count:
        raise HTTPException(404, "Review not found")
    return {"ok": True}


# ---------- Discount codes ----------
class DiscountIn(BaseModel):
    code: str
    kind: str  # "percent" | "fixed"
    value: float = Field(gt=0, le=1e7, allow_inf_nan=False)
    min_order: float = Field(0, ge=0, le=1e9, allow_inf_nan=False)
    max_uses: Optional[int] = Field(None, ge=1)
    expires_on: Optional[str] = None  # YYYY-MM-DD, the last day it works
    active: bool = True


def _clean_discount(body: DiscountIn) -> Dict[str, Any]:
    doc = body.dict()
    doc["code"] = body.code.strip().upper()
    if not re.fullmatch(r"[A-Z0-9_-]{3,20}", doc["code"]):
        raise HTTPException(400, "Codes are 3 to 20 letters or digits, such as DIWALI10")
    if body.kind not in ("percent", "fixed"):
        raise HTTPException(400, "Choose a percentage or a fixed amount")
    if body.kind == "percent" and body.value > 100:
        raise HTTPException(400, "A percentage can't be more than 100")
    if body.expires_on:
        try:
            doc["expires_on"] = datetime.strptime(body.expires_on, "%Y-%m-%d").date().isoformat()
        except ValueError:
            raise HTTPException(400, "Write the end date as YYYY-MM-DD")
    else:
        doc["expires_on"] = None
    return doc


@api.get("/discounts")
async def list_discounts(user=Depends(current_user)):
    return await core.db.discounts.find({"seller_id": user["id"]}, {"_id": 0}).sort("created_at", -1).to_list(500)


async def _save_discount(user: Dict[str, Any], body: DiscountIn, did: Optional[str]) -> Dict[str, Any]:
    doc = _clean_discount(body)
    clash = await core.db.discounts.find_one({"seller_id": user["id"], "code": doc["code"], "id": {"$ne": did}})
    if clash:
        raise HTTPException(400, f"You already have a code called {doc['code']}")
    if did:
        res = await core.db.discounts.update_one({"id": did, "seller_id": user["id"]}, {"$set": doc})
        if not res.matched_count:
            raise HTTPException(404, "Discount not found")
    else:
        did = gen_id()
        await core.db.discounts.insert_one(
            {**doc, "id": did, "seller_id": user["id"], "used_count": 0, "created_at": now_iso()}
        )
    return await core.db.discounts.find_one({"id": did}, {"_id": 0})


@api.post("/discounts")
async def create_discount(body: DiscountIn, user=Depends(current_user)):
    return await _save_discount(user, body, None)


@api.put("/discounts/{did}")
async def update_discount(did: str, body: DiscountIn, user=Depends(current_user)):
    return await _save_discount(user, body, did)


@api.delete("/discounts/{did}")
async def delete_discount(did: str, user=Depends(current_user)):
    await core.db.discounts.delete_one({"id": did, "seller_id": user["id"]})
    return {"ok": True}
