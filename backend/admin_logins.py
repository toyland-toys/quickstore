"""Separate logins for the admin panel. The shared admin PIN is the owner's
login; everyone else gets a name, a PIN and a role that the owner can change
or take away. What each role may do is checked in server.require_admin."""

import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional

import jwt as pyjwt
from fastapi import Depends, HTTPException
from pydantic import BaseModel, Field

import config
import server as core
from server import api, gen_id, hash_pin, now_iso, require_admin, verify_pin_hash

ROLES = ("admin", "support")
SESSION_TTL = timedelta(hours=12)
MAX_LOGINS = 50
OWNER = {"id": None, "name": "Owner", "role": "owner"}

# Where money goes, who gets in, and what can't be undone stay with the owner.
_OWNER_ONLY = re.compile(r"/admin/(?:logins(?:/.*)?|payment-settings)|(?:PUT) /admin/settings|DELETE /admin/sellers/.+")
_SUPPORT_ALLOWED = re.compile(
    r"GET /admin/(?:stats|plans|sellers|sellers/[^/]+|sellers/[^/]+/(?:products|orders)|domain-requests)"
    r"|POST /admin/(?:sellers/[^/]+/reset-pin|domain-requests/[^/]+/(?:activate|reject|remove))"
    r"|PUT /admin/my-pin"
)


def check_access(role: str, method: str, path: str) -> None:
    path = path.removeprefix("/api").rstrip("/")
    call = f"{method} {path}"
    if role == "owner":
        return
    if _OWNER_ONLY.fullmatch(path) or _OWNER_ONLY.fullmatch(call):
        raise HTTPException(403, "Only the owner can do this.")
    if role != "admin" and not _SUPPORT_ALLOWED.fullmatch(call):
        raise HTTPException(403, "Your login doesn't cover this. Ask the owner.")


def _token(login: Dict[str, Any]) -> str:
    return pyjwt.encode({
        "sub": login["id"], "v": login["version"], "aud": "admin",
        "exp": datetime.now(timezone.utc) + SESSION_TTL,
    }, core.JWT_SECRET, algorithm="HS256")


async def from_token(token: str) -> Dict[str, Any]:
    """Looked up every time, so removing someone or changing their PIN or role
    takes effect on their next tap."""
    try:
        claims = pyjwt.decode(token, core.JWT_SECRET, algorithms=["HS256"], audience="admin")
    except Exception:
        raise HTTPException(401, "Your admin session has ended. Sign in again.")
    login = await core.db.admin_logins.find_one({"id": claims["sub"], "version": claims["v"]}, {"_id": 0})
    if not login:
        raise HTTPException(401, "Your admin login was changed or removed. Sign in again.")
    return login


async def check_pin(name: str, pin: str) -> Dict[str, Any]:
    """Each login locks on its own, so nobody can lock the others out."""
    login = await core.db.admin_logins.find_one({"key": name.strip().lower()}, {"_id": 0})
    wrong = HTTPException(401, "Wrong name or PIN")
    if not login:
        verify_pin_hash(pin, (await core.get_settings())["admin_pin_hash"])  # takes as long as a real check
        raise wrong
    if login.get("locked_until") and login["locked_until"] > now_iso():
        raise HTTPException(429, "Too many attempts. Try again in a few minutes.")
    if not verify_pin_hash(pin, login["pin_hash"]):
        after = await core.db.admin_logins.find_one_and_update(
            {"id": login["id"]}, {"$inc": {"fail_count": 1}}, return_document=True
        )
        if after and after["fail_count"] >= config.ADMIN_LOGIN_MAX_ATTEMPTS:
            until = datetime.now(timezone.utc) + timedelta(seconds=config.ADMIN_LOGIN_LOCKOUT_SECONDS)
            await core.db.admin_logins.update_one(
                {"id": login["id"]}, {"$set": {"fail_count": 0, "locked_until": until.isoformat()}}
            )
        raise wrong
    await core.db.admin_logins.update_one(
        {"id": login["id"]}, {"$set": {"fail_count": 0, "locked_until": None, "last_login_at": now_iso()}}
    )
    return login


class AdminLoginIn(BaseModel):
    pin: str
    name: Optional[str] = None  # empty for the owner


@api.post("/admin/login")
async def admin_login(body: AdminLoginIn):
    if not (body.name or "").strip():
        await core.check_admin_pin(body.pin)
        return {"ok": True, "name": OWNER["name"], "role": "owner", "token": None}
    login = await check_pin(body.name, body.pin)
    return {"ok": True, "name": login["name"], "role": login["role"], "token": _token(login)}


# ---------- Managed by the owner ----------
def _check_pin_format(pin: str) -> None:
    if not re.fullmatch(r"\d{6,10}", pin):
        raise HTTPException(400, "The PIN must be 6 to 10 digits")


def _check_role(role: str) -> None:
    if role not in ROLES:
        raise HTTPException(400, "Choose Admin or Support")


class NewLogin(BaseModel):
    name: str = Field(max_length=40)
    pin: str
    role: str


class LoginChange(BaseModel):
    pin: Optional[str] = None
    role: Optional[str] = None


_HIDDEN = {"_id": 0, "pin_hash": 0, "key": 0, "version": 0, "fail_count": 0, "locked_until": 0}


@api.get("/admin/logins")
async def list_logins(s=Depends(require_admin)):
    return await core.db.admin_logins.find({}, _HIDDEN).sort("created_at", 1).to_list(MAX_LOGINS)


@api.post("/admin/logins")
async def add_login(body: NewLogin, s=Depends(require_admin)):
    name = " ".join(body.name.split())
    if len(name) < 2 or name.lower() == "owner":
        raise HTTPException(400, "Enter the person's name")
    _check_pin_format(body.pin)
    _check_role(body.role)
    if await core.db.admin_logins.count_documents({}) >= MAX_LOGINS:
        raise HTTPException(400, f"You can have up to {MAX_LOGINS} logins")
    if await core.db.admin_logins.find_one({"key": name.lower()}):
        raise HTTPException(400, f"There is already a login called {name}")
    login = {
        "id": gen_id(), "key": name.lower(), "name": name, "role": body.role, "pin_hash": hash_pin(body.pin),
        "version": 1, "fail_count": 0, "locked_until": None, "created_at": now_iso(), "last_login_at": None,
    }
    await core.db.admin_logins.insert_one(dict(login))
    return {k: v for k, v in login.items() if k not in _HIDDEN}


@api.put("/admin/logins/{login_id}")
async def change_login(login_id: str, body: LoginChange, s=Depends(require_admin)):
    """A new PIN also unlocks the login and ends its open sessions."""
    change: Dict[str, Any] = {"$set": {}}
    if body.role is not None:
        _check_role(body.role)
        change["$set"]["role"] = body.role
    if body.pin is not None:
        _check_pin_format(body.pin)
        change["$set"].update({"pin_hash": hash_pin(body.pin), "fail_count": 0, "locked_until": None})
        change["$inc"] = {"version": 1}
    if not change["$set"]:
        raise HTTPException(400, "Nothing to change")
    if not (await core.db.admin_logins.update_one({"id": login_id}, change)).matched_count:
        raise HTTPException(404, "Login not found")
    return {"ok": True}


@api.delete("/admin/logins/{login_id}")
async def remove_login(login_id: str, s=Depends(require_admin)):
    if not (await core.db.admin_logins.delete_one({"id": login_id})).deleted_count:
        raise HTTPException(404, "Login not found")
    return {"ok": True}


class MyPin(BaseModel):
    current_pin: str
    pin: str


@api.put("/admin/my-pin")
async def change_my_pin(body: MyPin, s=Depends(require_admin)):
    me = s["_admin"]
    if me["role"] == "owner":
        raise HTTPException(400, "Change the owner PIN in Settings")
    _check_pin_format(body.pin)
    try:
        login = await check_pin(me["name"], body.current_pin)
    except HTTPException as exc:
        # The app signs out on a 401, and a typo here shouldn't do that.
        raise HTTPException(400, "Your current PIN is wrong") if exc.status_code == 401 else exc
    await core.db.admin_logins.update_one(
        {"id": login["id"]}, {"$set": {"pin_hash": hash_pin(body.pin)}, "$inc": {"version": 1}}
    )
    return {"ok": True, "token": _token({**login, "version": login["version"] + 1})}
