"""Collects every label that can be translated into labels.json.

Run after changing words in the app or the shop pages:

    cd frontend && node scripts/find-labels.js     # lists app words not in app.json
    python backend/labels/build.py                 # updates the label files

App labels are listed by hand in app.json, because the app looks words up by
their English text. Shop labels are read from the page templates.
"""

import json
import re
from pathlib import Path

HERE = Path(__file__).parent
REPO = HERE.parent.parent
TEMPLATES = HERE.parent / "templates"

# Shop words that aren't written out in a template: product statuses, and
# messages the server sends back to a buyer.
EXTRA_SHOP = [
    "Available", "Limited stock", "Will be available shortly", "Out of stock",
    "Something went wrong. Please try again.",
    "Choose a {0} for {1}", "That discount code isn't valid", "That discount code has expired",
    "That discount code has been fully used", "That code needs an order of {0} or more", "{0} is out of stock",
    "Contact the seller to order more than {0} of {1}", "Only {0} of {1} left",
    "An item in your cart is no longer sold. Refresh the page and try again.",
    "Please enter your name and delivery address", "Your name, address or note is too long",
    "Please enter a valid mobile number", "Choose your state from the list",
    "You've placed several orders in the last few minutes. Contact the seller to add more.",
    "This store is temporarily unavailable", "This shop isn't taking orders yet", "Enter the UPI reference number from your payment app",
    "This order was cancelled. Contact the seller.", "The seller has already marked this order as paid",
    "You've already reviewed this product",
]


def shop_labels() -> list:
    found = []
    for name in ("storefront.html", "track.html"):
        found += re.findall(r"\b[tT]\('([^']+)'", (TEMPLATES / name).read_text("utf-8"))
    return sorted(set(found) | set(EXTRA_SHOP))


def labels() -> dict:
    return {"app": sorted(json.loads((HERE / "app.json").read_text("utf-8"))), "shop": shop_labels()}


def app_hindi() -> dict:
    """The Hindi that ships inside the app, so it works before any download."""
    hindi = json.loads((HERE / "hi.json").read_text("utf-8"))
    return {k: hindi[k] for k in labels()["app"] if k in hindi}


def dump(value) -> str:
    return json.dumps(value, ensure_ascii=False, indent=1) + "\n"


if __name__ == "__main__":
    result = labels()
    (HERE / "labels.json").write_text(dump(result), "utf-8")
    (REPO / "frontend/src/i18n/hi.json").write_text(dump(app_hindi()), "utf-8")
    hindi = json.loads((HERE / "hi.json").read_text("utf-8"))
    everything = set(result["app"]) | set(result["shop"])
    print(f"{len(everything)} labels ({len(result['app'])} app, {len(result['shop'])} shop)")
    for text in sorted(everything - set(hindi)):
        print("no Hindi:", text)
