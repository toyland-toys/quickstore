"""Subscription entitlement: deriving "is this seller allowed to use the app
right now" from the subscription sub-document stored on their user record.

Expiry is computed lazily on every check (comparing period_end to now), not by
a background job -- there is nothing to schedule, and it can never go stale.
Apple/Google webhooks (see apple_iap.py / google_play.py) only ever update the
stored fields (plan, status, period_end); this module is the only place that
turns those fields into a yes/no answer.
"""

from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional

import plans

# Subscription status values stored on the user document.
ACTIVE = "active"
CANCELLED = "cancelled"
GRACE_PERIOD = "grace_period"
EXPIRED = "expired"


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def new_free_trial_subscription(duration_days: Optional[int] = None) -> Dict[str, Any]:
    """The subscription sub-document a brand-new user is enrolled with.

    `duration_days` lets the caller pass the admin-editable free plan's
    current trial length (see plan_store.py); omitting it falls back to
    plans.py's built-in default."""
    if duration_days is None:
        duration_days = plans.get_plan(plans.FREE)["duration_days"]
    period_end = datetime.now(timezone.utc) + timedelta(days=duration_days)
    return {
        "plan": plans.FREE,
        "status": ACTIVE,
        "period_end": period_end.isoformat(),
        "source": None,          # "apple" | "google", set once a purchase is verified
        "product_id": None,      # the store product ID purchased
        "store_ref": None,       # Apple originalTransactionId / Google purchaseToken
        "auto_renew": None,
        "updated_at": now_iso(),
    }


def _period_end(sub: Dict[str, Any]) -> Optional[datetime]:
    raw = sub.get("period_end")
    if not raw:
        return None
    return datetime.fromisoformat(raw)


def compute_status(user: Dict[str, Any], plan: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """The live entitlement for a user: active plan, whether it's usable right
    now, and how many days are left (free trial only -- paid plans don't show
    a countdown, renewal is store-managed).

    `plan` lets a caller pass the seller's admin-editable plan dict (see
    plan_store.py) so product_limit/extras/plan_name reflect any changes an
    admin made after the plan catalogue was last static. Omitting it falls
    back to plans.py's built-in defaults, for callers with no DB handle."""
    sub = user.get("subscription") or new_free_trial_subscription()
    plan_key = sub.get("plan", plans.FREE)
    if plan is None:
        plan = plans.get_plan(plan_key)

    period_end = _period_end(sub)
    now = datetime.now(timezone.utc)
    lapsed = bool(period_end and now >= period_end)
    stored_status = sub.get("status", ACTIVE)
    active = stored_status in (ACTIVE, GRACE_PERIOD) and not lapsed

    days_left = None
    if plan_key == plans.FREE and period_end:
        remaining_seconds = (period_end - now).total_seconds()
        days_left = max(0, math.ceil(remaining_seconds / 86400))

    return {
        "plan": plan_key,
        "plan_name": plan["name"],
        "status": stored_status,
        "active": active,
        "period_end": sub.get("period_end"),
        "days_left": days_left,
        "product_limit": plan["product_limit"],
        "extras": plan["extras"],
        "source": sub.get("source"),
    }


def is_active(user: Dict[str, Any]) -> bool:
    return compute_status(user)["active"]
