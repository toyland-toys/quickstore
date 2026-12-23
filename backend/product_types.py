"""The product-type catalogue: what descriptive fields a seller can attach
to a product, per category.

This is account-level, not a per-product setting: a seller enables whichever
categories match what they actually sell (Settings -> Product Types), and
only then do those categories show up as options on the Add Product screen.
Every seller always has "default" (a plain product: title/price/photos,
nothing else) whether they enable anything else or not.

A category is defined as two lists of fields:
  - "variants": buyer-facing selectable attributes (size, color, ...) --
    informational/descriptive here, not a separate priced SKU per
    combination. This app prices per product, not per variant.
  - "specs": seller-facing specification/pricing-adjacent fields (fabric,
    warranty, shelf life, ...) that don't change price but are shown to
    the buyer as product detail.

Jewellery is the one category with its own price computation
(compute_jewellery_price in server.py, driven by the seller's Metal Rates
screen) -- its legacy fields (metal_type/gross_weight/net_weight/
making_charges/stone_charges) stay as dedicated ProductIn fields rather
than going through the generic "attributes" dict below, so existing
jewellery products and their price computation are untouched. The newer
jewellery variants (purity, metal color, ring size) are descriptive only
and go through the same generic "attributes" mechanism as every other
category -- they do not affect price.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

DEFAULT = "default"

# Each field: {"key", "label", "kind": "select"|"text"|"number", "options"?: [...]}
PRODUCT_TYPES: Dict[str, Dict[str, Any]] = {
    DEFAULT: {
        "name": "Default",
        "variants": [],
        "specs": [],
    },
    "jewellery": {
        "name": "Jewellery",
        "variants": [
            {"key": "metal_purity", "label": "Metal Purity", "kind": "select",
             "options": ["14K", "18K", "22K", "925 Silver"]},
            {"key": "metal_color", "label": "Metal Color", "kind": "select",
             "options": ["Yellow", "Rose", "White"]},
            {"key": "ring_size", "label": "Ring/Bangle Size", "kind": "text"},
        ],
        "specs": [],  # gross/net weight, making/stone charges are their own dedicated fields
    },
    "clothing": {
        "name": "Clothing",
        "variants": [
            {"key": "size", "label": "Size", "kind": "select",
             "options": ["XS", "S", "M", "L", "XL", "XXL"]},
            {"key": "color", "label": "Color", "kind": "text"},
            {"key": "fit", "label": "Fit", "kind": "select",
             "options": ["Slim", "Regular", "Oversized"]},
        ],
        "specs": [
            {"key": "fabric_type", "label": "Fabric Type", "kind": "text"},
            {"key": "wash_care", "label": "Wash Care", "kind": "text"},
            {"key": "pattern", "label": "Pattern", "kind": "text"},
            {"key": "sleeve_length", "label": "Sleeve Length", "kind": "text"},
        ],
    },
    "footwear": {
        "name": "Footwear",
        "variants": [
            {"key": "shoe_size", "label": "Shoe Size", "kind": "text"},
            {"key": "color", "label": "Color", "kind": "text"},
            {"key": "width", "label": "Width", "kind": "select",
             "options": ["Narrow", "Standard", "Wide"]},
        ],
        "specs": [
            {"key": "sole_material", "label": "Sole Material", "kind": "text"},
            {"key": "closure_type", "label": "Closure Type", "kind": "select",
             "options": ["Lace-up", "Slip-on"]},
            {"key": "heel_height", "label": "Heel Height", "kind": "text"},
        ],
    },
    "electronics": {
        "name": "Electronics",
        "variants": [
            {"key": "storage_capacity", "label": "Storage Capacity", "kind": "select",
             "options": ["128GB", "256GB", "512GB"]},
            {"key": "ram", "label": "RAM", "kind": "select", "options": ["8GB", "16GB"]},
            {"key": "color", "label": "Color", "kind": "text"},
            {"key": "plug_type", "label": "Plug Type", "kind": "text"},
        ],
        "specs": [
            {"key": "warranty_period", "label": "Warranty Period", "kind": "text"},
            {"key": "screen_size", "label": "Screen Size", "kind": "text"},
            {"key": "battery_capacity", "label": "Battery Capacity", "kind": "text"},
            {"key": "model_number", "label": "Model Number", "kind": "text"},
        ],
    },
    "toys_games": {
        "name": "Toys & Games",
        "variants": [
            {"key": "pack_quantity", "label": "Pack Quantity", "kind": "select",
             "options": ["Single", "Pack of 2", "Set of 5"]},
            {"key": "color_style", "label": "Color/Character Style", "kind": "text"},
        ],
        "specs": [
            {"key": "age_group", "label": "Recommended Age Group", "kind": "text"},
            {"key": "material", "label": "Material", "kind": "select",
             "options": ["Plastic", "Wood", "Other"]},
            {"key": "battery_required", "label": "Battery Required", "kind": "select",
             "options": ["Yes", "No"]},
        ],
    },
    "beauty_care": {
        "name": "Beauty & Personal Care",
        "variants": [
            {"key": "volume_weight", "label": "Volume/Weight", "kind": "text"},
            {"key": "shade", "label": "Shade/Tint", "kind": "text"},
            {"key": "skin_hair_type", "label": "Skin/Hair Type", "kind": "text"},
        ],
        "specs": [
            {"key": "fragrance", "label": "Fragrance", "kind": "text"},
            {"key": "ingredients", "label": "Ingredients", "kind": "text"},
            {"key": "expiry_shelf_life", "label": "Expiry/Shelf Life", "kind": "text"},
            {"key": "spf_rating", "label": "SPF Rating", "kind": "text"},
        ],
    },
    "groceries_food": {
        "name": "Groceries & Food",
        "variants": [
            {"key": "pack_weight", "label": "Pack Weight", "kind": "select",
             "options": ["250g", "500g", "1kg", "5kg"]},
            {"key": "pack_size", "label": "Pack Size", "kind": "select",
             "options": ["Combo", "Single"]},
            {"key": "flavor", "label": "Flavor", "kind": "text"},
        ],
        "specs": [
            {"key": "veg_nonveg", "label": "Veg/Non-Veg", "kind": "select",
             "options": ["Vegetarian", "Non-Vegetarian"]},
            {"key": "shelf_life", "label": "Shelf Life", "kind": "text"},
            {"key": "nutritional_info", "label": "Nutritional Info", "kind": "text"},
            {"key": "organic_certified", "label": "Organic Certified", "kind": "select",
             "options": ["Yes", "No"]},
        ],
    },
    "home_furniture": {
        "name": "Home & Furniture",
        "variants": [
            {"key": "dimensions", "label": "Dimensions", "kind": "select",
             "options": ["Single", "Queen", "King"]},
            {"key": "color_finish", "label": "Color/Finish", "kind": "text"},
            {"key": "material", "label": "Material", "kind": "select",
             "options": ["Teak", "Engineered Wood", "Other"]},
        ],
        "specs": [
            {"key": "assembly_required", "label": "Assembly Required", "kind": "select",
             "options": ["Yes", "No"]},
            {"key": "weight_capacity", "label": "Weight Capacity", "kind": "text"},
            {"key": "warranty", "label": "Warranty", "kind": "text"},
        ],
    },
    "books_stationery": {
        "name": "Books & Stationery",
        "variants": [
            {"key": "format", "label": "Format", "kind": "select",
             "options": ["Hardcover", "Paperback", "E-book"]},
            {"key": "pack_size", "label": "Pack Size", "kind": "text"},
            {"key": "ink_color", "label": "Ink Color", "kind": "text"},
        ],
        "specs": [
            {"key": "language", "label": "Language", "kind": "text"},
            {"key": "page_count", "label": "Page Count", "kind": "number"},
            {"key": "paper_quality_gsm", "label": "Paper Quality (GSM)", "kind": "text"},
        ],
    },
}

ENABLABLE_TYPES = [key for key in PRODUCT_TYPES if key != DEFAULT]


def catalogue() -> Dict[str, Any]:
    """Public shape served by GET /api/product-types."""
    return PRODUCT_TYPES


def fields_for(product_type: str) -> List[Dict[str, Any]]:
    entry = PRODUCT_TYPES.get(product_type)
    if not entry:
        return []
    return [*entry["variants"], *entry["specs"]]


def available_types_for(enabled_product_types: Optional[List[str]]) -> List[str]:
    """"default" is always available; anything else must be explicitly
    enabled on the seller's account (see PUT /api/me/product-types)."""
    enabled = [t for t in (enabled_product_types or []) if t in PRODUCT_TYPES]
    return [DEFAULT, *enabled]


def filter_attributes(product_type: str, attributes: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """Drop anything that isn't a known field for this product type -- never
    trust/store arbitrary client-submitted keys."""
    if not attributes:
        return {}
    known_keys = {f["key"] for f in fields_for(product_type)}
    return {k: v for k, v in attributes.items() if k in known_keys and v not in (None, "")}


def display_attributes(product_type: str, attributes: Optional[Dict[str, Any]]) -> List[Dict[str, str]]:
    """[{"label": "Size", "value": "M"}, ...] in the category's own field
    order, for the storefront to render without needing the registry itself."""
    if not attributes:
        return []
    labels = {f["key"]: f["label"] for f in fields_for(product_type)}
    out = []
    for field in fields_for(product_type):
        key = field["key"]
        if key in attributes and attributes[key] not in (None, ""):
            out.append({"label": labels[key], "value": str(attributes[key])})
    return out
