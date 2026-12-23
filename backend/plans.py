"""The subscription plan catalogue.

One source of truth for what each plan includes, consulted both by the
enforcement checks in server.py and by the /api/billing/plans endpoint the
app's Plans & Billing screen reads from. Prices are informational only (what
the app displays); the actual charged price lives in App Store Connect /
Google Play Console, since mobile billing is the only purchase path -- see
config.py's Subscriptions section.

Store product IDs follow one convention so a purchased product can be mapped
back to a plan without a separate config table: the plan key must appear as
one underscore-separated segment, e.g. "quicksell_standard_annual",
"quicksell_business_annual", "quicksell_enterprise_annual" on both Apple and
Google. Create them with exactly these IDs in App Store Connect / Play
Console (order/prefix/suffix around the segment don't matter, only that the
segment itself is present and unambiguous).
"""

from __future__ import annotations

from typing import Any, Dict, Optional

import config

FREE = "free"
STANDARD = "standard"
BUSINESS = "business"
ENTERPRISE = "enterprise"

PAID_PLANS = (STANDARD, BUSINESS, ENTERPRISE)

# product_limit=None means unlimited. price_inr_month is the per-month figure
# shown to the seller; billing itself is always the annual total (no monthly
# subscription product exists), shown alongside it in the UI.
#
# price_usd_month/price_usd_year are simple, round-number USD equivalents --
# not a currency conversion of the INR price -- used only by the optional
# Stripe checkout for international sellers (see payments.py). UPI payments
# always use the INR figures, since UPI only exists in India.
PLANS: Dict[str, Dict[str, Any]] = {
    FREE: {
        "name": "Free Trial",
        "product_limit": None,
        "duration_days": config.FREE_TRIAL_DAYS,
        "price_inr_month": 0,
        "price_inr_year": 0,
        "price_usd_month": 0,
        "price_usd_year": 0,
        "extras": [],
    },
    STANDARD: {
        "name": "Standard",
        "product_limit": 100,
        "duration_days": None,
        "price_inr_month": 299,
        "price_inr_year": 299 * 12,
        "price_usd_month": 4,
        "price_usd_year": 4 * 12,
        "extras": [],
    },
    BUSINESS: {
        "name": "Business",
        "product_limit": 500,
        "duration_days": None,
        "price_inr_month": 490,
        "price_inr_year": 490 * 12,
        "price_usd_month": 7,
        "price_usd_year": 7 * 12,
        # Limited analytics: see ANALYTICS_VISITOR_LIMIT in server.py.
        "extras": ["visitor_analytics"],
    },
    ENTERPRISE: {
        "name": "Enterprise",
        "product_limit": 2000,
        "duration_days": None,
        "price_inr_month": 1190,
        "price_inr_year": 1190 * 12,
        "price_usd_month": 15,
        "price_usd_year": 15 * 12,
        "extras": ["visitor_analytics", "custom_domain", "priority_support"],
    },
}


def get_plan(plan_key: str) -> Dict[str, Any]:
    return PLANS.get(plan_key, PLANS[FREE])


def product_limit_for(plan_key: str) -> Optional[int]:
    return get_plan(plan_key)["product_limit"]


def has_extra(plan_key: str, extra: str) -> bool:
    return extra in get_plan(plan_key)["extras"]


def plan_from_store_product_id(product_id: str) -> Optional[str]:
    """Map a purchased Apple/Google product ID back to a plan key, by looking
    for the plan key as one of its underscore-separated segments."""
    segments = (product_id or "").lower().split("_")
    for key in PAID_PLANS:
        if key in segments:
            return key
    return None


def catalogue() -> Dict[str, Any]:
    """Public shape served by GET /api/billing/plans."""
    return {key: plan for key, plan in PLANS.items()}
