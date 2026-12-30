"""Shops the NowSell team fills in before a seller has joined, and the pause
switch that hides any shop.

A prepared shop is an ordinary account with `prepared: True` and no owner: its
mobile_number is a placeholder nobody can sign in with. Admins work in it with a
short-lived token of their own. Handing it over gives it a real number, or moves
everything into the account the seller already has.

Until then it can be looked at but not ordered from, and search engines are
asked to leave it out: nobody has agreed yet to sell what it shows.
"""

import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional

import jwt as pyjwt
from fastapi import Depends, HTTPException
from pydantic import BaseModel, Field
from pymongo.errors import DuplicateKeyError

import entitlement
import plan_store
import plans
import server as core
from server import api, gen_id, now_iso, require_admin

SESSION_TTL = timedelta(hours=12)

# Things that belong to the seller, or that would still work for the admin
# after the shop is handed over.
_NOT_YET = re.compile(r"(?:team|billing|domain-requests|push-tokens)(?:/.*)?|auth/set-pin")


def make_token(shop: Dict[str, Any], who: Dict[str, Any]) -> str:
    return pyjwt.encode({
        "sub": shop["id"], "sv": shop.get("session_version") or 0,
        "adm": {"id": who["id"], "v": who.get("version")},
        "exp": datetime.now(timezone.utc) + SESSION_TTL,
    }, core.JWT_SECRET, algorithm="HS256")


async def check_session(user: Dict[str, Any], claims: Dict[str, Any], method: str, path: str) -> None:
    """Only an admin's token opens a prepared shop, and it opens nothing else."""
    who = claims.get("adm")
    if not who and not user.get("prepared"):
        return
    if not who or not user.get("prepared"):
        raise HTTPException(401, "This shop now belongs to its seller.")
    if who["id"]:  # the owner has no login to look up
        login = await core.db.admin_logins.find_one({"id": who["id"], "version": who["v"]}, {"_id": 0, "role": 1})
        if not login or login["role"] != "admin":
            raise HTTPException(401, "Your admin login was changed or removed. Sign in again.")
    path = path.removeprefix("/api/")
    if _NOT_YET.fullmatch(path) or f"{method} {path}" == "DELETE me":
        raise HTTPException(403, "The seller can do this once the shop is handed over.")


async def _shop_or_404(seller_id: str) -> Dict[str, Any]:
    shop = await core.db.users.find_one({"id": seller_id, "prepared": True}, {"_id": 0})
    if not shop:
        raise HTTPException(404, "This shop was already handed over or deleted")
    return shop


async def _summary(shop: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "id": shop["id"], "handle": shop.get("handle") or shop.get("moving_handle"),
        "title": (shop.get("shop") or {}).get("title") or "",
        "products": await core.db.products.count_documents({"seller_id": shop["id"]}),
        "paused": bool(shop.get("shop_paused")), "created_at": shop["created_at"],
    }


@api.get("/admin/shops")
async def list_shops(q: Optional[str] = None, limit: int = 50, offset: int = 0, s=Depends(require_admin)):
    query: Dict[str, Any] = {"prepared": True}
    if q and q.strip():
        contains = {"$regex": re.escape(q.strip()), "$options": "i"}
        query["$or"] = [{"handle": contains}, {"shop.title": contains}]
    limit = max(1, min(limit, 200))
    total = await core.db.users.count_documents(query)
    rows = await core.db.users.find(query, {"_id": 0}).sort("created_at", -1).skip(max(0, offset)).limit(limit).to_list(limit)
    return {"total": total, "items": [await _summary(r) for r in rows]}


class NewShop(BaseModel):
    handle: str = Field(max_length=40)
    title: str = Field("", max_length=120)


@api.post("/admin/shops")
async def add_shop(body: NewShop, s=Depends(require_admin)):
    """Hidden to begin with, so nobody sees it half filled."""
    handle = core.clean_handle(body.handle)
    shop_id = gen_id()
    doc = {
        "id": shop_id, "prepared": True, "shop_paused": True, "mobile_number": f"prepared:{shop_id}", "pin_hash": None,
        "handle": handle, "shop": core.new_shop(title=body.title.strip() or handle),
        "subscription": {**entitlement.new_free_trial_subscription(), "period_end": None}, "created_at": now_iso(),
    }
    try:
        if await core.db.users.find_one({"handle": handle}, {"_id": 0, "id": 1}):
            raise HTTPException(409, "Handle taken")
        await core.db.users.insert_one(dict(doc))
    except DuplicateKeyError:
        raise HTTPException(409, "Handle taken")
    return await _summary(doc)


@api.post("/admin/shops/{seller_id}/session")
async def open_shop(seller_id: str, s=Depends(require_admin)):
    """A sign-in for filling this shop in, from the app or the upload script."""
    shop = await _shop_or_404(seller_id)
    return {"token": make_token(shop, s["_admin"]), "handle": shop.get("handle")}


@api.delete("/admin/shops/{seller_id}")
async def delete_shop(seller_id: str, s=Depends(require_admin)):
    await core._delete_seller_account(await _shop_or_404(seller_id))
    return {"ok": True}


class PauseIn(BaseModel):
    paused: bool


@api.put("/admin/sellers/{seller_id}/pause")
async def pause_shop(seller_id: str, body: PauseIn, s=Depends(require_admin)):
    """Hides the shop from buyers and nothing else: unlike suspending, the
    seller can still use the app."""
    res = await core.db.users.update_one({"id": seller_id}, {"$set": {"shop_paused": body.paused}})
    if not res.matched_count:
        raise HTTPException(404, "Seller not found")
    return {"ok": True, "shop_paused": body.paused}


# ---------- Handing over ----------
def _clean_mobile(raw: str) -> str:
    mobile = re.sub(r"[\s().-]", "", raw)
    if re.fullmatch(r"[6-9]\d{9}", mobile):
        mobile = "+91" + mobile
    if not re.fullmatch(r"\+\d{8,15}", mobile):
        raise HTTPException(400, "Enter the seller's mobile number with its country code, such as +919876543210")
    return mobile


async def _receiver(mobile: str) -> Optional[Dict[str, Any]]:
    user = await core.db.users.find_one({"mobile_number": mobile}, {"_id": 0})
    if user and user.get("is_suspended"):
        raise HTTPException(400, "This seller's account is suspended. Reactivate it first.")
    return user


@api.get("/admin/shops/{seller_id}/transfer")
async def check_transfer(seller_id: str, mobile_number: str, s=Depends(require_admin)):
    """What handing over to this number would do, to show before doing it."""
    shop = await _shop_or_404(seller_id)
    mobile = _clean_mobile(mobile_number)
    summary = await _summary(shop)
    out = {"mobile_number": mobile, "handle": summary["handle"], "products": summary["products"], "account": None}
    seller = await _receiver(mobile)
    if seller:
        status = await core._status_for(seller)
        has = await core.db.products.count_documents({"seller_id": seller["id"]})
        out["account"] = {
            "handle": seller.get("handle"), "title": (seller.get("shop") or {}).get("title") or "", "products": has,
            "plan_name": status["plan_name"], "plan_active": status["active"], "product_limit": status["product_limit"],
            "over_limit": status["product_limit"] is not None and has + summary["products"] > status["product_limit"],
        }
    return out


class TransferIn(BaseModel):
    mobile_number: str
    replace_handle: bool = False  # the seller already has a different shop link, and gives it up


@api.post("/admin/shops/{seller_id}/transfer")
async def transfer_shop(seller_id: str, body: TransferIn, s=Depends(require_admin)):
    shop = await _shop_or_404(seller_id)
    mobile = _clean_mobile(body.mobile_number)
    seller = await _receiver(mobile)
    handle = shop.get("handle") or shop.get("moving_handle")
    if shop.get("moving_to") and shop["moving_to"] != mobile:
        raise HTTPException(409, f"This shop is part way through being handed over to {shop['moving_to']}. Finish that first.")
    if seller:
        if seller.get("handle") not in (None, handle) and not body.replace_handle:
            raise HTTPException(409, f"This seller already has the shop link /{seller['handle']}. It would be replaced.")
        await _move_into(shop, seller, handle)
    else:
        await _give_number(shop, mobile)
    core.logger.info("prepared shop %s handed over", seller_id)
    return {"ok": True, "handle": handle, "mobile_number": mobile}


async def _give_number(shop: Dict[str, Any], mobile: str) -> None:
    """No account yet: the shop becomes one. Its trial starts today."""
    trial = await plan_store.live_plan_or_default(core.db, plans.FREE)
    try:
        done = await core.db.users.update_one({"id": shop["id"], "prepared": True}, {
            "$set": {
                "mobile_number": mobile, "shop_paused": False, "pin_hash": None, "created_at": now_iso(),
                "shop.whatsapp_number": (shop.get("shop") or {}).get("whatsapp_number") or mobile,
                "subscription": entitlement.new_free_trial_subscription(trial.get("duration_days")),
            },
            "$unset": {"prepared": "", "moving_to": ""},
            "$inc": {"session_version": 1},  # ends every admin session in it
        })
    except DuplicateKeyError:  # they signed up in this very moment
        raise HTTPException(409, "This seller has just signed up. Try again.")
    if not done.matched_count:
        raise HTTPException(404, "This shop was already handed over or deleted")


async def _move_into(shop: Dict[str, Any], seller: Dict[str, Any], handle: str) -> None:
    """Moves everything into the seller's own account, so their sign-in, PIN and
    plan stay as they are. Each step can be repeated: if the server stops half
    way, handing over to the same number again finishes the job."""
    db, old, new = core.db, shop["id"], seller["id"]
    claimed = await db.users.update_one(
        {"id": old, "prepared": True, "moving_to": {"$in": [None, seller["mobile_number"]]}},
        {"$set": {"moving_to": seller["mobile_number"], "shop_paused": True}, "$inc": {"session_version": 1}},
    )
    if not claimed.matched_count:
        raise HTTPException(409, "This shop is already being handed over")

    # Two categories with one name become one.
    theirs = {g["name"].strip().lower(): g["id"] async for g in db.groups.find({"seller_id": new}, {"_id": 0})}
    async for group in db.groups.find({"seller_id": old}, {"_id": 0}):
        same = theirs.get(group["name"].strip().lower())
        if same:
            await db.products.update_many({"group_id": group["id"]}, {"$set": {"group_id": same}})
            await db.groups.delete_one({"id": group["id"]})
        else:
            await db.groups.update_one({"id": group["id"]}, {"$set": {"seller_id": new}})
    codes = [d["code"] async for d in db.discounts.find({"seller_id": new}, {"_id": 0, "code": 1})]
    await db.discounts.update_many({"seller_id": old, "code": {"$nin": codes}}, {"$set": {"seller_id": new}})
    await db.products.update_many({"seller_id": old}, {"$set": {"seller_id": new}})

    # What the seller typed themselves wins; the prepared details fill the rest.
    mine, blank = seller.get("shop") or {}, core.new_shop()
    kept = {
        k: v for k, v in mine.items()
        if v not in (None, "", []) and v != blank.get(k) and not (k == "title" and v == seller.get("handle"))
    }
    change: Dict[str, Any] = {
        "handle": handle, "shop": {**blank, **(shop.get("shop") or {}), **kept},
        "enabled_product_types": sorted({*(seller.get("enabled_product_types") or []), *(shop.get("enabled_product_types") or [])}),
    }
    change["shop"]["whatsapp_number"] = mine.get("whatsapp_number") or seller["mobile_number"]
    if shop.get("metal_rates") and not seller.get("metal_rates"):
        change["metal_rates"] = shop["metal_rates"]
    # Two accounts can't hold one handle, so it is let go before it is given.
    await db.users.update_one({"id": old}, {"$set": {"moving_handle": handle}, "$unset": {"handle": ""}})
    await db.users.update_one({"id": new}, {"$set": change})
    # The photos stay: the products that moved still use them.
    await core._delete_seller_account(shop, images=False)
