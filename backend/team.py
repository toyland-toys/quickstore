"""Team access: people the owner lets into their account, each with their own
sign-in that can be taken away. What each role may do is enforced in
server.current_user."""

import secrets
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import Depends, HTTPException
from pydantic import BaseModel, Field

import server as core
from server import api, current_user, gen_id, now_iso

TEAM_INVITE_TTL_SECONDS = 300
ROLES = ("manager", "staff")
MAX_MEMBERS = 50


class TeamInviteIn(BaseModel):
    name: str = Field("Team member", max_length=60)
    role: str = "manager"


@api.get("/team")
async def list_team(user=Depends(current_user)):
    return await core.db.team_members.find(
        {"seller_id": user["id"], "removed_at": None}, {"_id": 0, "pin_hash": 0, "seller_id": 0}
    ).sort("created_at", 1).to_list(MAX_MEMBERS)


@api.post("/team/invite")
async def create_team_invite(body: Optional[TeamInviteIn] = None, user=Depends(current_user)):
    body = body or TeamInviteIn()
    if body.role not in ROLES:
        raise HTTPException(400, "Choose Manager or Staff")
    if await core.db.team_members.count_documents({"seller_id": user["id"], "removed_at": None}) >= MAX_MEMBERS:
        raise HTTPException(400, f"You can have up to {MAX_MEMBERS} team members")
    token = secrets.token_urlsafe(32)
    expires_at = datetime.now(timezone.utc) + timedelta(seconds=TEAM_INVITE_TTL_SECONDS)
    await core.db.team_invites.insert_one({
        "token": token, "seller_id": user["id"], "name": body.name.strip() or "Team member", "role": body.role,
        "expires_at": expires_at.isoformat(), "used": False, "created_at": now_iso(),
    })
    return {"token": token, "expires_in_seconds": TEAM_INVITE_TTL_SECONDS, "expires_at": expires_at.isoformat()}


class TeamRedeem(BaseModel):
    token: str


@api.post("/team/redeem")
async def redeem_team_invite(body: TeamRedeem):
    invite = await core.db.team_invites.find_one({"token": body.token}, {"_id": 0})
    if not invite:
        raise HTTPException(404, "This link is invalid.")
    if invite["used"]:
        raise HTTPException(400, "This link has already been used.")
    if datetime.now(timezone.utc) > datetime.fromisoformat(invite["expires_at"]):
        raise HTTPException(400, "This link has expired.")
    user = await core.db.users.find_one({"id": invite["seller_id"]}, {"_id": 0})
    if not user:
        raise HTTPException(404, "This account no longer exists.")
    claimed = await core.db.team_invites.update_one({"token": body.token, "used": False}, {"$set": {"used": True}})
    if not claimed.matched_count:
        raise HTTPException(400, "This link has already been used.")
    member = {
        "id": gen_id(), "seller_id": user["id"], "name": invite.get("name") or "Team member",
        "role": invite.get("role") or "manager", "pin_hash": None, "created_at": now_iso(),
        "last_seen_at": now_iso(), "removed_at": None,
    }
    await core.db.team_members.insert_one(dict(member))
    return {
        "token": core.make_token(user, member["id"]),
        "user": {
            "id": user["id"], "mobile_number": user["mobile_number"], "handle": user.get("handle"),
            "shop": core.sign_shop(user.get("shop", {})), "role": member["role"],
        },
    }


class TeamRoleIn(BaseModel):
    role: str


@api.put("/team/{member_id}")
async def change_role(member_id: str, body: TeamRoleIn, user=Depends(current_user)):
    if body.role not in ROLES:
        raise HTTPException(400, "Choose Manager or Staff")
    res = await core.db.team_members.update_one(
        {"id": member_id, "seller_id": user["id"], "removed_at": None}, {"$set": {"role": body.role}}
    )
    if not res.matched_count:
        raise HTTPException(404, "Team member not found")
    return {"ok": True}


@api.delete("/team/{member_id}")
async def remove_member(member_id: str, user=Depends(current_user)):
    """Takes effect on their next request: current_user looks the member up every time."""
    res = await core.db.team_members.update_one(
        {"id": member_id, "seller_id": user["id"], "removed_at": None}, {"$set": {"removed_at": now_iso()}}
    )
    if not res.matched_count:
        raise HTTPException(404, "Team member not found")
    await core.db.push_tokens.delete_many({"seller_id": user["id"], "member_id": member_id})
    return {"ok": True}


@api.post("/team/sign-out-others")
async def sign_out_others(user=Depends(current_user)):
    """Ends every other session, including links shared before team members had
    their own sign-in, and hands this device a fresh token."""
    user["session_version"] = (user.get("session_version") or 0) + 1
    await core.db.users.update_one({"id": user["id"]}, {"$set": {"session_version": user["session_version"]}})
    await core.db.team_members.update_many(
        {"seller_id": user["id"], "removed_at": None}, {"$set": {"removed_at": now_iso()}}
    )
    await core.db.team_invites.update_many({"seller_id": user["id"]}, {"$set": {"used": True}})
    await core.db.push_tokens.delete_many({"seller_id": user["id"]})
    return {"token": core.make_token(user)}
