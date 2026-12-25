"""Pure helpers for selling: money, product options, GST invoices and CSV.

Nothing here touches the database or the request, so it can be tested on its own.
"""

from __future__ import annotations

import csv
import io
import re
from datetime import datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Dict, Iterable, List, Optional

# ---------- Money ----------
_SYMBOLS = {
    "INR": "₹", "USD": "$", "EUR": "€", "GBP": "£", "JPY": "¥", "NGN": "₦", "BDT": "৳", "PHP": "₱",
    "AUD": "A$", "CAD": "C$", "SGD": "S$",
}


def currency_code(value: Any) -> str:
    code = str(value or "").strip().upper()
    return code if re.fullmatch(r"[A-Z]{3}", code) else "INR"


def currency_symbol(value: Any) -> str:
    code = currency_code(value)
    return _SYMBOLS.get(code, f"{code} ")


def _group(digits: str, indian: bool) -> str:
    if len(digits) <= 3:
        return digits
    head, tail = digits[:-3], digits[-3:]
    size = 2 if indian else 3
    parts = []
    while head:
        parts.insert(0, head[-size:])
        head = head[:-size]
    return ",".join(parts + [tail])


def money(amount: Any, currency: Any = "INR", *, always_decimals: bool = False) -> str:
    """₹1,25,000 for rupees, $125,000 elsewhere; paise only when there are any."""
    value = to_paise(amount)
    whole, cents = divmod(abs(value), 100)
    text = _group(str(whole), currency_code(currency) == "INR")
    if cents or always_decimals:
        text += f".{cents:02d}"
    return f"{'-' if value < 0 else ''}{currency_symbol(currency)}{text}"


def to_paise(amount: Any) -> int:
    return int((Decimal(str(amount or 0)) * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def round_money(amount: Any) -> float:
    return to_paise(amount) / 100


# ---------- Product options (size, colour, ...) ----------
MAX_OPTIONS = 3
MAX_OPTION_VALUES = 40


def clean_options(raw: Iterable[Any]) -> List[Dict[str, Any]]:
    """Normalises what the seller typed. Raises ValueError with a message the
    seller can act on."""
    out: List[Dict[str, Any]] = []
    for option in raw or []:
        name = str(option.get("name") or "").strip()
        values = list(dict.fromkeys(str(v).strip() for v in option.get("values") or [] if str(v).strip()))
        if not name and not values:
            continue
        if not name:
            raise ValueError("Give each choice a name, such as Size or Color")
        if not values:
            raise ValueError(f"Add at least one value for {name}")
        if len(name) > 30 or any(len(v) > 40 for v in values):
            raise ValueError("Choice names can be up to 30 characters and values up to 40")
        if len(values) > MAX_OPTION_VALUES:
            raise ValueError(f"{name} can have up to {MAX_OPTION_VALUES} values")
        if name.lower() in (o["name"].lower() for o in out):
            raise ValueError(f"{name} is listed twice")
        out.append({"name": name, "values": values})
    if len(out) > MAX_OPTIONS:
        raise ValueError(f"A product can have up to {MAX_OPTIONS} choices")
    return out


def options_label(chosen: Optional[Dict[str, str]]) -> str:
    return ", ".join(f"{k}: {v}" for k, v in (chosen or {}).items())


# ---------- GST ----------
GST_STATES: Dict[str, str] = {
    "01": "Jammu and Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh",
    "05": "Uttarakhand", "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh",
    "10": "Bihar", "11": "Sikkim", "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur",
    "15": "Mizoram", "16": "Tripura", "17": "Meghalaya", "18": "Assam", "19": "West Bengal",
    "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh", "24": "Gujarat",
    "26": "Dadra and Nagar Haveli and Daman and Diu", "27": "Maharashtra", "29": "Karnataka",
    "30": "Goa", "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry",
    "35": "Andaman and Nicobar Islands", "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh",
}
GSTIN_RE = re.compile(r"^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$")

IST = timezone(timedelta(hours=5, minutes=30))


def valid_gstin(value: str) -> bool:
    return bool(GSTIN_RE.match(value)) and value[:2] in GST_STATES


def financial_year(at: Optional[datetime] = None) -> str:
    """India's April-March year, e.g. "26-27"."""
    local = (at or datetime.now(timezone.utc)).astimezone(IST)
    start = local.year if local.month >= 4 else local.year - 1
    return f"{start % 100:02d}-{(start + 1) % 100:02d}"


def _spread(total: int, weights: List[int]) -> List[int]:
    """Splits `total` paise in proportion to `weights`, losing nothing to rounding."""
    base = sum(weights)
    if not weights:
        return []
    if not base:
        return [total] + [0] * (len(weights) - 1)
    shares, used, running = [], 0, 0
    for w in weights:
        running += w
        upto = total * running // base
        shares.append(upto - used)
        used = upto
    return shares


def build_invoice(order: Dict[str, Any], *, seller_state: Optional[str]) -> Dict[str, Any]:
    """Works out taxable value and GST for each line. Prices already include GST.
    The discount and the delivery fee are shared across the lines by value."""
    items = order["items"]
    gross = [to_paise(it["price_at_purchase"]) * it["quantity"] for it in items]
    discount = _spread(to_paise(order.get("discount")), gross)
    delivery = _spread(to_paise(order.get("delivery_fee")), gross)
    buyer_state = order.get("buyer_state") or seller_state
    interstate = bool(seller_state and buyer_state != seller_state)
    lines, taxable_total, tax_total = [], 0, 0
    by_rate: Dict[float, Dict[str, int]] = {}
    for i, it in enumerate(items):
        amount = gross[i] - discount[i] + delivery[i]
        rate = float(it.get("gst_rate") or 0) if seller_state else 0.0
        taxable = int((Decimal(amount) * 100 / (100 + Decimal(str(rate)))).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
        tax = amount - taxable
        taxable_total += taxable
        tax_total += tax
        bucket = by_rate.setdefault(rate, {"taxable": 0, "tax": 0})
        bucket["taxable"] += taxable
        bucket["tax"] += tax
        lines.append({
            "title": it["title"], "options": options_label(it.get("options")), "hsn_code": it.get("hsn_code") or "",
            "quantity": it["quantity"], "price": it["price_at_purchase"], "discount": discount[i] / 100,
            "delivery": delivery[i] / 100, "gst_rate": rate, "taxable": taxable / 100, "tax": tax / 100,
            "amount": amount / 100,
        })
    taxes = []
    for rate, bucket in sorted(by_rate.items()):
        if not bucket["tax"]:
            continue
        if interstate:
            taxes.append({"label": f"IGST {rate:g}%", "amount": bucket["tax"] / 100})
        else:
            half = bucket["tax"] // 2
            taxes.append({"label": f"CGST {rate / 2:g}%", "amount": half / 100})
            taxes.append({"label": f"SGST {rate / 2:g}%", "amount": (bucket["tax"] - half) / 100})
    return {
        "lines": lines, "taxes": taxes, "taxable": taxable_total / 100, "tax": tax_total / 100,
        "total": (taxable_total + tax_total) / 100, "interstate": interstate,
        "place_of_supply": f"{GST_STATES[buyer_state]} ({buyer_state})" if buyer_state in GST_STATES else "",
    }


# ---------- CSV ----------
def _csv_cell(value: Any) -> Any:
    """A cell starting with one of these is run as a formula by Excel, so text
    from sellers and buyers is quoted out of it. Phone numbers keep their +."""
    if isinstance(value, str) and value[:1] in ("=", "+", "-", "@", "\t", "\r"):
        if not re.fullmatch(r"\+?[\d\s().-]+", value) or value[:1] == "-":
            return "'" + value
    return "" if value is None else value


def to_csv(header: List[str], rows: Iterable[Iterable[Any]]) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(header)
    for row in rows:
        writer.writerow([_csv_cell(v) for v in row])
    # The BOM is what makes Excel read ₹ and Hindi text correctly.
    return "\ufeff" + buf.getvalue()


IMPORT_COLUMNS = [
    "title", "description", "price", "compare_at_price", "min_quantity", "stock_qty", "group",
    "options", "gst_rate", "hsn_code", "image_urls",
]
IMPORT_EXAMPLE = [
    "Wooden tractor", "Hand-made, safe paint", "250", "300", "12", "480", "Toys",
    "Size=Small|Large; Color=Red|Blue", "12", "9503", "",
]
MAX_IMPORT_ROWS = 1000


def _number(row: Dict[str, str], key: str, label: str) -> Optional[float]:
    raw = re.sub(r"[₹$€£,\s]", "", row.get(key) or "")
    if not raw:
        return None
    try:
        value = float(raw)
    except ValueError:
        raise ValueError(f"{label} is not a number")
    if not 0 <= value < 1e12:
        raise ValueError(f"{label} must be 0 or more")
    return value


def _whole(row: Dict[str, str], key: str, label: str) -> Optional[int]:
    value = _number(row, key, label)
    if value is not None and value != int(value):
        raise ValueError(f"{label} must be a whole number")
    return None if value is None else int(value)


def _parse_options(raw: str) -> List[Dict[str, Any]]:
    out = []
    for part in (raw or "").split(";"):
        if not part.strip():
            continue
        name, sep, values = part.partition("=")
        if not sep:
            raise ValueError("options should look like Size=S|M|L; Color=Red|Blue")
        out.append({"name": name, "values": values.split("|")})
    return clean_options(out)


def parse_product_csv(text: str) -> List[Dict[str, Any]]:
    """Returns one {row, error} or {row, product, group} per data row."""
    text = text.lstrip("\ufeff")
    if not text.strip():
        raise ValueError("The file is empty")
    first = text.splitlines()[0]
    delimiter = max(",;\t", key=first.count)
    reader = csv.DictReader(io.StringIO(text), delimiter=delimiter)
    reader.fieldnames = [re.sub(r"[\s-]+", "_", (h or "").strip().lower()) for h in reader.fieldnames or []]
    missing = [c for c in ("title", "price") if c not in reader.fieldnames]
    if missing:
        raise ValueError(f"The first row must name the columns. Missing: {', '.join(missing)}")
    results: List[Dict[str, Any]] = []
    for row in reader:
        row = {k: (v if isinstance(v, str) else "") for k, v in row.items() if k}
        if not any(v.strip() for v in row.values()):
            continue
        if len(results) >= MAX_IMPORT_ROWS:
            raise ValueError(f"Upload up to {MAX_IMPORT_ROWS} products at a time")
        entry: Dict[str, Any] = {"row": reader.line_num, "title": (row.get("title") or "").strip()}
        try:
            if not entry["title"]:
                raise ValueError("title is missing")
            price = _number(row, "price", "price")
            if price is None:
                raise ValueError("price is missing")
            minimum = _whole(row, "min_quantity", "min_quantity")
            if minimum == 0:
                raise ValueError("min_quantity must be 1 or more")
            gst = _number(row, "gst_rate", "gst_rate")
            if gst is not None and gst > 100:
                raise ValueError("gst_rate must be 100 or less")
            entry["group"] = (row.get("group") or "").strip()
            entry["product"] = {
                "title": entry["title"], "description": (row.get("description") or "").strip(), "price": price,
                "compare_at_price": _number(row, "compare_at_price", "compare_at_price"),
                "min_quantity": minimum or 1, "stock_qty": _whole(row, "stock_qty", "stock_qty"),
                "options": _parse_options(row.get("options") or ""), "gst_rate": gst,
                "hsn_code": (row.get("hsn_code") or "").strip() or None,
                "image_urls": [u.strip() for u in (row.get("image_urls") or "").split("|") if u.strip()][:5],
            }
        except ValueError as exc:
            entry["error"] = str(exc)
        results.append(entry)
    if not results:
        raise ValueError("There are no products below the first row")
    return results
