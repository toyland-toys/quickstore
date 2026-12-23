"""Admin-managed subscription plan catalogue.

Billing is UPI/Stripe-driven for now (see payments.py), not Apple/Google IAP
-- so unlike a typical "informational price next to a store price" setup,
the pricing and limits here are what the app actually enforces and
displays. Plans live in db.subscription_plans so an admin can add, edit, or
retire one from the dashboard without a redeploy or touching code.

plans.py's PLANS dict is only the seed data: a brand-new deployment with an
empty collection gets seeded from it once. If a user's subscription points
at a plan key that was later removed from the catalogue, live_plan_or_default
still resolves it via plans.py's static fallback rather than crashing --
the same safety net apple_iap.py/google_play.py's code paths (currently
unused, kept for when IAP is wired back in) rely on.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

import plans as default_plans

COLLECTION = "subscription_plans"


def _seed_docs() -> List[Dict[str, Any]]:
    docs = []
    for key, plan in default_plans.PLANS.items():
        doc = dict(plan)
        doc["key"] = key
        doc["is_free"] = key == default_plans.FREE
        doc["active"] = True
        docs.append(doc)
    return docs


async def ensure_seeded(db) -> None:
    """Populates the catalogue from plans.py's defaults the first time it's
    touched. Safe to call on every read -- a no-op once anything exists."""
    if await db[COLLECTION].count_documents({}) == 0:
        await db[COLLECTION].insert_many([d.copy() for d in _seed_docs()])


async def catalogue(db, *, include_inactive: bool = False) -> Dict[str, Dict[str, Any]]:
    await ensure_seeded(db)
    query = {} if include_inactive else {"active": True}
    docs = await db[COLLECTION].find(query, {"_id": 0}).to_list(500)
    return {d["key"]: d for d in docs}


async def get_plan(db, key: str) -> Optional[Dict[str, Any]]:
    await ensure_seeded(db)
    return await db[COLLECTION].find_one({"key": key}, {"_id": 0})


async def live_plan_or_default(db, key: str) -> Dict[str, Any]:
    return await get_plan(db, key) or default_plans.get_plan(key)


async def paid_plan_keys(db, *, include_inactive: bool = False) -> List[str]:
    cat = await catalogue(db, include_inactive=include_inactive)
    return [key for key, plan in cat.items() if not plan.get("is_free")]
