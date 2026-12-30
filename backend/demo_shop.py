"""A demo shop with its own sign-in, for app store reviewers.

They can't receive a code on a seller's phone, and test mode would open every
account to anyone. So one made-up number has a fixed code that the owner turns
on for a review and off again. The code opens this shop and nothing else.

The shop is put back to how it started on request, or if a reviewer deletes it.
Its products are invented and their pictures were made for it (demo/).
"""

import asyncio
import json
import secrets
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List

from fastapi import Depends, HTTPException
from pydantic import BaseModel

import entitlement
import server as core
from server import api, gen_id, now_iso, require_admin

# No Indian mobile number starts with 0, so this can never be a real person's.
MOBILE = "+910000000001"
HANDLE = "demo-toy-shop"
FOLDER = Path(__file__).parent / "demo"
MAX_TRIES, LOCK = 10, timedelta(minutes=10)


async def check_code(code: str) -> None:
    """Raises unless the login is on and the code is right."""
    demo = (await core.get_settings()).get("demo_login") or {}
    if not demo.get("on"):
        raise HTTPException(400, "No code requested for this number. Request a new one.")
    if (demo.get("locked_until") or "") > now_iso():
        raise HTTPException(429, "Too many wrong codes. Try again in 10 minutes.")
    if not secrets.compare_digest(code.encode(), demo["code"].encode()):
        tries = demo.get("tries", 0) + 1
        locked = (datetime.now(timezone.utc) + LOCK).isoformat() if tries >= MAX_TRIES else None
        await core.db.settings.update_one({"id": "global"}, {"$set": {
            "demo_login.tries": 0 if locked else tries, "demo_login.locked_until": locked,
        }})
        raise HTTPException(400, "Invalid OTP")
    if demo.get("tries"):
        await core.db.settings.update_one({"id": "global"}, {"$set": {"demo_login.tries": 0}})


async def _photo(seller_id: str, name: str) -> str:
    key = f"sellers/{seller_id}/{gen_id()}-{name}.jpg"
    await asyncio.to_thread(core.get_storage().write, key, (FOLDER / f"{name}.jpg").read_bytes(), "image/jpeg")
    return core.build_public_url(key)


async def build() -> Dict[str, Any]:
    """Makes the shop from demo/shop.json, replacing one that is there."""
    db, data = core.db, json.loads((FOLDER / "shop.json").read_text("utf-8"))
    old = await db.users.find_one({"mobile_number": MOBILE}, {"_id": 0})
    if old:
        await core._delete_seller_account(old)
    sid, now = gen_id(), datetime.now(timezone.utc)
    ago = lambda **k: (now - timedelta(**k)).isoformat()  # noqa: E731
    names = list(dict.fromkeys(n for p in data["products"] for n in p["photos"])) + ["header"]
    photos = dict(zip(names, await asyncio.gather(*(_photo(sid, n) for n in names))))
    user = {
        "id": sid, "demo": True, "mobile_number": MOBILE, "handle": HANDLE, "pin_hash": None, "created_at": now_iso(),
        "shop": {**core.new_shop(), **data["shop"], "header_image_url": photos["header"]},
        "subscription": {**entitlement.new_free_trial_subscription(), "plan": "business", "period_end": None},
    }
    groups = {name: {"id": gen_id(), "seller_id": sid, "name": name, "created_at": ago(minutes=60 - i)}
              for i, name in enumerate(data["groups"])}
    products: List[Dict[str, Any]] = []
    for i, p in enumerate(data["products"]):
        fields = {k: v for k, v in p.items() if k not in ("photos", "group")}
        body = core.ProductIn(**fields, group_id=groups[p["group"]]["id"], image_urls=[photos[n] for n in p["photos"]])
        products.append({**core._prepare_product_doc(body, user), "id": gen_id(), "seller_id": sid,
                         "created_at": ago(minutes=i), "updated_at": ago(minutes=i)})
    orders = []
    for n, o in enumerate(data["orders"], 1):
        at = ago(hours=o["hours_ago"])
        items = [{
            "product_id": products[i]["id"], "title": products[i]["title"], "price_at_purchase": products[i]["price"], "quantity": q,
            "image_url": products[i]["image_urls"][0], "options": {},
        } for i, q in o["items"]]
        total = float(sum(x["price_at_purchase"] * x["quantity"] for x in items))
        orders.append({
            "id": gen_id(), "seller_id": sid, "order_no": 1000 + n, "track_token": secrets.token_urlsafe(18), "channel": "web",
            "buyer_name": o["name"], "buyer_mobile": o["mobile"], "buyer_address": o["address"], "buyer_state": None, "note": "",
            "items": items, "subtotal": total, "discount": 0.0, "discount_code": None, "discount_id": None, "delivery_fee": 0.0,
            "total": total, "currency": "INR", "status": o["status"], "status_history": [{"status": "Pending", "at": at, "note": ""}],
            "stock_taken": o["status"] != "Pending", "payment_status": "unpaid", "payment_ref": None, "created_at": at, "updated_at": at,
        })
    await db.users.insert_one(dict(user))
    await db.groups.insert_many([dict(g) for g in groups.values()])
    await db.products.insert_many([dict(p) for p in products])
    await db.orders.insert_many(orders)
    await db.counters.insert_one({"seller_id": sid, "name": "order", "value": len(orders)})
    return user


async def sign_in() -> Dict[str, Any]:
    """The shop to open. Each reviewer chooses their own PIN, not the last one's."""
    user = await core.db.users.find_one({"mobile_number": MOBILE}, {"_id": 0}) or await build()
    await core.db.users.update_one({"id": user["id"]}, {"$set": {"pin_hash": None}})
    return {**user, "pin_hash": None}


# ---------- Admin ----------
async def _view() -> Dict[str, Any]:
    demo = (await core.get_settings()).get("demo_login") or {}
    ready = await core.db.users.find_one({"mobile_number": MOBILE}, {"_id": 0, "id": 1})
    return {"on": bool(demo.get("on")), "mobile_number": MOBILE, "code": demo.get("code") if demo.get("on") else None,
            "handle": HANDLE, "ready": bool(ready)}


@api.get("/admin/demo-login")
async def demo_login(s=Depends(require_admin)):
    return await _view()


class DemoLoginIn(BaseModel):
    on: bool


@api.put("/admin/demo-login")
async def change_demo_login(body: DemoLoginIn, s=Depends(require_admin)):
    """Turning it on makes a new code. Turning it off also signs everyone out of it."""
    if body.on:
        if not await core.db.users.find_one({"mobile_number": MOBILE}, {"_id": 0, "id": 1}):
            await build()
        code = f"{secrets.randbelow(900_000) + 100_000}"
        await core.db.settings.update_one({"id": "global"}, {"$set": {"demo_login": {"on": True, "code": code}}})
    else:
        await core.db.settings.update_one({"id": "global"}, {"$set": {"demo_login": {"on": False}}})
        await core.db.users.update_one({"mobile_number": MOBILE}, {"$inc": {"session_version": 1}})
    return await _view()


@api.post("/admin/demo-login/reset")
async def reset_demo_shop(s=Depends(require_admin)):
    await build()
    return await _view()
