from fastapi import FastAPI, APIRouter, HTTPException, Depends, Header, Request
from fastapi.responses import Response, StreamingResponse, HTMLResponse, JSONResponse
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from fastapi.templating import Jinja2Templates
from starlette.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
import asyncio
import base64
from collections import OrderedDict
import html
import json
import re
import secrets
import uuid
import logging
import bcrypt
import jwt as pyjwt
from pathlib import Path
from pydantic import BaseModel, Field
from typing import List, Optional, Dict, Any
from datetime import datetime, timezone, timedelta

import config
import storage as storage_mod
import plans
import entitlement
import product_types
import apple_iap
import google_play
import payments
import plan_store
import commerce

ROOT_DIR = config.ROOT_DIR

# Configuration lives in config.py and comes entirely from the environment.
# See backend/.env.example for the full list.
MONGO_URL = config.MONGO_URL
DB_NAME = config.DB_NAME
JWT_SECRET = config.JWT_SECRET
JWT_EXP_DAYS = config.JWT_EXP_DAYS
DEV_OTP_CODE = config.DEV_OTP_CODE
BACKEND_PUBLIC_URL = config.BACKEND_PUBLIC_URL

client = AsyncIOMotorClient(MONGO_URL)
db = client[DB_NAME]

app = FastAPI(title="QuickSell Seller API")
api = APIRouter(prefix="/api")
templates = Jinja2Templates(directory=str(ROOT_DIR / "templates"))
templates.env.filters["money"] = commerce.money

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
logger = logging.getLogger("quicksell")

# ---------- Storage ----------
def get_storage() -> storage_mod.Storage:
    """The configured object store: local disk or any S3-compatible service."""
    return storage_mod.get_storage()

def build_public_url(key: str) -> str:
    """Stable, cacheable, never-expiring URL for an image.

    Always points at this API's own /api/images proxy, so the bucket can stay
    private and the URL stored in the database never goes stale. When
    BACKEND_PUBLIC_URL is unset the URL is root-relative, which is what you want
    if the frontend is served from this same origin.
    """
    from urllib.parse import quote

    # safe="/" keeps slashes literal, so URLs are byte-identical to the ones
    # already stored in existing databases. Keys are sanitised on the way in, so
    # there is normally nothing to escape anyway.
    encoded = quote(key, safe="/")
    if BACKEND_PUBLIC_URL:
        return f"{BACKEND_PUBLIC_URL}/api/images?key={encoded}"
    return f"/api/images?key={encoded}"

# Recognises a direct object-store URL for any S3-compatible provider, e.g.
#   https://s3.us-east-005.backblazeb2.com/quicksell/sellers/<id>/<file>
#   https://<bucket>.s3.<region>.amazonaws.com/sellers/<id>/<file>
#   https://<account>.r2.cloudflarestorage.com/<bucket>/sellers/...
# Legacy rows may hold one of these, with or without a presigned query string.
_DIRECT_URL_RE = re.compile(r"^https?://[^/]+/(?:[^/]+/)*?(sellers/[^?]+)")

# Shops share an origin with the seller app and the admin panel, so anything a
# seller types that lands in a URL or a stylesheet must be unable to run script.
_SAFE_URL_RE = re.compile(r"""^(?:https?://|/api/images\?key=)[^\s"'<>`\\]+$""", re.IGNORECASE)
_HEX_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{3,8}$")
_SHOP_IMAGE_FIELDS = ("logo_url", "banner_url", "header_image_url")
_SHOP_LINK_FIELDS = ("maps_url", "facebook_url", "instagram_url", "youtube_url", "twitter_url")

def _safe_url(value: Any) -> str:
    return value if isinstance(value, str) and _SAFE_URL_RE.match(value) else ""

def _safe_image_url(value: Any) -> str:
    return _safe_url(_proxy_url_for(value))

def _proxy_url_for(value: str) -> str:
    """Normalise any stored image value to the stable proxy URL.

    Handles values already in proxy form, bare storage keys, and legacy direct
    object-store URLs from any provider. Idempotent.
    """
    if not isinstance(value, str) or not value:
        return value
    # Already a proxy URL
    if "/api/images?key=" in value:
        return value
    # A bare storage key
    if value.startswith("sellers/"):
        return build_public_url(value.split("?", 1)[0])
    # Legacy direct object-store URL (possibly presigned)
    match = _DIRECT_URL_RE.match(value)
    if match:
        return build_public_url(match.group(1))
    # Something else entirely (an external image URL, say) — leave it alone.
    return value

def normalize_image_urls(urls: List[str]) -> List[str]:
    return [safe for safe in (_safe_image_url(u) for u in urls) if safe]

def compute_jewellery_price(product: Dict[str, Any], metal_rates: Dict[str, Any]) -> float:
    """Gold/silver jewellery is priced off the seller's current per-gram rate,
    not a price fixed at creation time -- rates move daily, so a stored price
    would go stale the moment the seller updates them. Making and stone
    charges are flat add-ons on top of the metal's own value."""
    metal_type = product.get("metal_type")
    rate = (metal_rates or {}).get(f"{metal_type}_per_gram") or 0
    net_weight = product.get("net_weight") or 0
    making = product.get("making_charges") or 0
    stone = product.get("stone_charges") or 0
    return round(net_weight * rate + making + stone, 2)

def sign_product(p: Dict[str, Any], metal_rates: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    if isinstance(p, dict) and isinstance(p.get("image_urls"), list):
        p["image_urls"] = normalize_image_urls(p["image_urls"])
    if isinstance(p, dict) and p.get("product_type") == "jewellery":
        p["price"] = compute_jewellery_price(p, metal_rates or {})
    if isinstance(p, dict):
        p["attribute_display"] = product_types.display_attributes(
            p.get("product_type") or "default", p.get("attributes")
        )
        p.setdefault("stock_qty", None)
        p.setdefault("options", [])
        compare_at = p.get("compare_at_price")
        p["compare_at_price"] = compare_at if compare_at and compare_at > p.get("price", 0) else None
    return p

def sign_order(o: Dict[str, Any]) -> Dict[str, Any]:
    if isinstance(o, dict):
        # Orders placed before these fields existed.
        o.setdefault("order_no", None)
        o.setdefault("track_token", None)
        o.setdefault("channel", "web")
        o.setdefault("payment_status", "unpaid")
        o.setdefault("subtotal", o.get("total"))
        o.setdefault("status_history", [])
    if isinstance(o, dict) and isinstance(o.get("items"), list):
        for it in o["items"]:
            if isinstance(it, dict) and it.get("image_url"):
                it["image_url"] = _safe_image_url(it["image_url"])
    return o

def sign_shop(shop: Dict[str, Any]) -> Dict[str, Any]:
    if isinstance(shop, dict):
        for field in _SHOP_IMAGE_FIELDS:
            if shop.get(field):
                shop[field] = _safe_image_url(shop[field]) or None
        for field in _SHOP_LINK_FIELDS:
            if shop.get(field):
                shop[field] = _safe_url(shop[field]) or None
        if shop.get("bg_color") and not _HEX_COLOR_RE.match(shop["bg_color"]):
            shop["bg_color"] = None
    return shop

def _clean_shop_update(update: Dict[str, Any]) -> Dict[str, Any]:
    for field in _SHOP_LINK_FIELDS:
        value = (update.get(field) or "").strip()
        if not value:
            continue
        if not re.match(r"^[a-z][a-z0-9+.-]*:", value, re.IGNORECASE):
            value = f"https://{value}"
        if not _safe_url(value):
            raise HTTPException(400, f"{field.replace('_url', '').title()} link must be a web address starting with https://")
        update[field] = value
    for field in _SHOP_IMAGE_FIELDS:
        if update.get(field) and not _safe_image_url(update[field]):
            raise HTTPException(400, "That image link isn't valid. Upload the image again.")
    if update.get("bg_color") and not _HEX_COLOR_RE.match(update["bg_color"]):
        raise HTTPException(400, "Brand color must be a hex color such as #C25B4E")
    if update.get("currency"):
        code = update["currency"].strip().upper()
        if not re.fullmatch(r"[A-Z]{3}", code):
            raise HTTPException(400, "Currency must be a three-letter code such as INR or USD")
        update["currency"] = code
    if update.get("upi_id"):
        update["upi_id"] = update["upi_id"].strip()
        if not re.fullmatch(r"[A-Za-z0-9._-]{2,256}@[A-Za-z][A-Za-z0-9.-]{1,63}", update["upi_id"]):
            raise HTTPException(400, "Enter a valid UPI ID, such as yourshop@okhdfcbank")
    if update.get("gstin"):
        update["gstin"] = update["gstin"].strip().upper()
        if not commerce.valid_gstin(update["gstin"]):
            raise HTTPException(400, "That GSTIN isn't valid. It has 15 characters, such as 23ABCDE1234F1Z5")
    if update.get("invoice_prefix"):
        update["invoice_prefix"] = update["invoice_prefix"].strip().upper()
        # GST allows 16 characters for the whole number, and the year and count need 11.
        if not re.fullmatch(r"[A-Z0-9]{1,5}", update["invoice_prefix"]):
            raise HTTPException(400, "Invoice prefix can be up to 5 letters or digits")
    return update

def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()

def gen_id() -> str:
    return str(uuid.uuid4())

def hash_pin(pin: str) -> str:
    return bcrypt.hashpw(pin.encode(), bcrypt.gensalt()).decode()

def verify_pin_hash(pin: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(pin.encode(), hashed.encode())
    except Exception:
        return False

def generate_otp_code() -> str:
    return f"{secrets.randbelow(10 ** 6):06d}"

def send_sms(mobile: str, text: str) -> None:
    """Send an SMS via Twilio. Synchronous (the Twilio SDK has no async API) --
    callers in an async route must run this via asyncio.to_thread, the same
    reason get_storage().open() is, so one slow send can't stall every other
    request this single-worker process is handling concurrently."""
    from twilio.rest import Client
    from twilio.base.exceptions import TwilioRestException

    # Two ways to authenticate (see config.py): a scoped API key/secret pair,
    # preferred when present since it can be revoked independently of the
    # account's main auth token, or the auth token itself.
    if config.TWILIO_API_KEY and config.TWILIO_API_SECRET:
        client = Client(config.TWILIO_API_KEY, config.TWILIO_API_SECRET, config.TWILIO_ACCOUNT_SID)
    else:
        client = Client(config.TWILIO_ACCOUNT_SID, config.TWILIO_AUTH_TOKEN)
    kwargs: Dict[str, Any] = {"to": mobile, "body": text}
    if config.TWILIO_MESSAGING_SERVICE_SID:
        kwargs["messaging_service_sid"] = config.TWILIO_MESSAGING_SERVICE_SID
    else:
        kwargs["from_"] = config.TWILIO_FROM_NUMBER
    try:
        client.messages.create(**kwargs)
    except TwilioRestException as exc:
        logger.exception(f"twilio send failed for {mobile}")
        raise HTTPException(502, "Could not send the SMS. Please try again shortly.") from exc

def send_otp_sms(mobile: str, code: str) -> None:
    minutes = max(1, config.OTP_TTL_SECONDS // 60)
    send_sms(mobile, f"Your NowSell verification code is {code}. It expires in {minutes} minute(s).")

def make_token(user: Dict[str, Any], member_id: Optional[str] = None) -> str:
    """`sv` ties the token to the account's session version, so bumping that
    signs every device out. `mid` marks a team member's token."""
    payload = {
        "sub": user["id"],
        "sv": user.get("session_version") or 0,
        "exp": datetime.now(timezone.utc) + timedelta(days=JWT_EXP_DAYS),
        "iat": datetime.now(timezone.utc),
    }
    if member_id:
        payload["mid"] = member_id
    return pyjwt.encode(payload, JWT_SECRET, algorithm="HS256")

bearer = HTTPBearer(auto_error=False)

# What a team member may do. Money and account ownership stay with the owner;
# staff get only what's needed to handle orders and keep stock right.
_OWNER_ONLY = re.compile(r"^(?:\* /(?:team|billing|domain-requests)(?:/.*)?|DELETE /me|POST /handles/claim)$")
_STAFF_ALLOWED = re.compile(
    r"^(?:GET /(?:me|support|groups|products|products/[^/]+|orders|orders/summary|orders/[^/]+|notifications)"
    r"|POST /(?:auth/set-pin|auth/verify-pin|push-tokens|push-tokens/remove|notifications/.+)"
    r"|PUT /(?:orders/[^/]+/(?:status|payment)|products/[^/]+/stock))$"
)

def _check_member_access(role: str, method: str, path: str) -> None:
    path = path.removeprefix("/api")
    if _OWNER_ONLY.match(f"{method} {path}") or _OWNER_ONLY.match(f"* {path}"):
        raise HTTPException(403, "Only the account owner can do this.")
    if role != "manager" and not _STAFF_ALLOWED.match(f"{method} {path}"):
        raise HTTPException(403, "Your access covers orders and stock only. Ask the account owner to do this.")

# Once a plan ends the account is read-only until it's renewed. What stays open:
# signing in, paying, reading notes, downloading their orders, taking away
# someone's access, and deleting the account.
_OPEN_WITHOUT_PLAN = re.compile(
    r"GET .*|POST /(?:auth|billing|push-tokens|notifications)(?:/.*)?|POST /exports|DELETE /me"
    r"|DELETE /team/[^/]+|POST /team/sign-out-others"
)

def _check_plan(user: Dict[str, Any], method: str, path: str) -> None:
    call = f"{method} {path.removeprefix('/api')}"
    if entitlement.is_active(user) or _OPEN_WITHOUT_PLAN.fullmatch(call):
        return
    if call == "POST /handles/claim" and not user.get("handle"):
        return  # part of signing up; without it they'd never reach the billing page
    raise HTTPException(402, "Your plan has ended, so nothing can be changed. Contact us to open it again.")

async def current_user(request: Request, cred: Optional[HTTPAuthorizationCredentials] = Depends(bearer)) -> Dict[str, Any]:
    if not cred:
        raise HTTPException(401, "Missing token")
    try:
        payload = pyjwt.decode(cred.credentials, JWT_SECRET, algorithms=["HS256"])
        user_id = payload["sub"]
    except Exception:
        raise HTTPException(401, "Invalid token")
    user = await db.users.find_one({"id": user_id}, {"_id": 0})
    if not user:
        raise HTTPException(401, "User not found")
    if payload.get("sv", 0) != (user.get("session_version") or 0):
        raise HTTPException(401, "You have been signed out. Sign in again.")
    if user.get("is_suspended"):
        raise HTTPException(403, "This account has been suspended. Contact support.")
    await prepared_shops.check_session(user, payload, request.method, request.url.path)
    member_id = payload.get("mid")
    user["_member"] = None
    if member_id:
        member = await db.team_members.find_one({"id": member_id, "seller_id": user_id, "removed_at": None}, {"_id": 0})
        if not member:
            raise HTTPException(401, "Your access to this account was removed.")
        _check_member_access(member["role"], request.method, request.url.path)
        user["_member"] = member
        today = now_iso()[:10]
        if (member.get("last_seen_at") or "")[:10] != today:
            await db.team_members.update_one({"id": member_id}, {"$set": {"last_seen_at": now_iso()}})
    if "subscription" not in user:
        # One-time migration for accounts created before subscriptions existed.
        # Grandfathered in on the free tier with no expiry -- not a fresh trial,
        # which would otherwise be recomputed (and silently never persisted) on
        # every single request, since compute_status() has no DB access of its own.
        sub = entitlement.new_free_trial_subscription()
        sub["period_end"] = None
        await db.users.update_one({"id": user["id"]}, {"$set": {"subscription": sub}})
        user["subscription"] = sub
    # Once a day is enough to tell a quiet account from a dormant one.
    if not user.get("prepared") and (user.get("last_seen_at") or "")[:10] != now_iso()[:10]:
        await db.users.update_one({"id": user["id"]}, {"$set": {"last_seen_at": now_iso()}})
    _check_plan(user, request.method, request.url.path)
    return user

# ---------- Models ----------
class OtpRequest(BaseModel):
    mobile_number: str

class OtpVerify(BaseModel):
    mobile_number: str
    code: str

class PinSet(BaseModel):
    pin: str

class PinVerify(BaseModel):
    pin: str

class HandleClaim(BaseModel):
    handle: str

# Every one of this app's own top-level single-segment routes (app/*.tsx and
# app/(tabs)/*.tsx) -- a seller handle matching one of these would be
# unreachable at its pretty /{handle} URL, since the frontend's nginx config
# routes a bare single-segment path to one of these screens first and only
# falls back to the seller-storefront lookup for anything not on this list.
# Kept in sync with frontend/nginx.conf's own copy of this same list by hand.
RESERVED_HANDLES = {
    "admin", "admin-coupons", "admin-domains", "admin-notifications", "admin-payment-settings",
    "admin-payments", "admin-plans", "admin-sellers", "admin-settings", "basic-details", "change-pin",
    "custom-domain", "groups", "metal-rates", "notifications", "pay-upi", "pin-lock", "plans-billing",
    "product-types", "settings", "storefront-preview", "support", "team-access", "team-join", "visitors",
    "catalog", "orders", "store",
    "admin-activity", "admin-languages", "admin-logins", "admin-revenue", "admin-seller-data", "admin-shops", "bulk-upload", "discounts", "language",
    "reports", "reviews", "shop-payments",
    # Pages of the public website (frontend/public/*.html).
    "privacy", "terms", "faq", "help", "delete-account",
    # Never served as a shop, to avoid confusion with the site itself.
    "api", "assets", "about", "contact", "login", "nowsell", "pricing", "www",
}

class ShopCustomization(BaseModel):
    title: Optional[str] = None
    tagline: Optional[str] = None
    bg_color: Optional[str] = None
    logo_url: Optional[str] = None
    banner_url: Optional[str] = None
    whatsapp_number: Optional[str] = None
    # Contact & address (Feature 2)
    address: Optional[str] = None
    mobile_primary: Optional[str] = None
    mobile_secondary: Optional[str] = None
    landline: Optional[str] = None
    maps_url: Optional[str] = None
    # Buyer gate (Feature 4)
    gate_enabled: Optional[bool] = None
    gate_required: Optional[bool] = None
    gate_title: Optional[str] = None
    gate_subtitle: Optional[str] = None
    # Theme: "light" or "dark". A header_image_url, when set, replaces bg_color
    # as the storefront header's background entirely -- the two are mutually
    # exclusive in the UI, not layered.
    theme: Optional[str] = None
    header_image_url: Optional[str] = None
    # Basic details
    currency: Optional[str] = None  # ISO 4217-ish code shown next to prices, e.g. "INR"
    email: Optional[str] = None
    about: Optional[str] = None
    facebook_url: Optional[str] = None
    instagram_url: Optional[str] = None
    youtube_url: Optional[str] = None
    twitter_url: Optional[str] = None
    # Inventory
    hide_out_of_stock: Optional[bool] = None
    # Delivery charge added at checkout, and the order value above which it's waived
    delivery_fee: Optional[float] = Field(None, ge=0, le=1e7, allow_inf_nan=False)
    free_delivery_above: Optional[float] = Field(None, ge=0, le=1e9, allow_inf_nan=False)
    # Where buyers pay this seller directly (owner only, see update_shop)
    upi_id: Optional[str] = None
    upi_name: Optional[str] = None
    # Invoices
    gstin: Optional[str] = None
    legal_name: Optional[str] = None
    default_gst_rate: Optional[float] = Field(None, ge=0, le=100, allow_inf_nan=False)
    invoice_prefix: Optional[str] = None
    # The shop pages' language, and which others buyers can switch to
    language: Optional[str] = Field(None, max_length=12)
    buyer_languages: Optional[List[str]] = Field(None, max_length=60)

class GroupCreate(BaseModel):
    name: str

class GroupUpdate(BaseModel):
    name: str

class ProductOption(BaseModel):
    name: str
    values: List[str]

class ProductIn(BaseModel):
    title: str
    description: Optional[str] = ""
    price: float = Field(0, ge=0, allow_inf_nan=False)
    min_quantity: int = Field(1, ge=1)
    status: str = "Available"  # Available, Limited stock, Will be available shortly, Out of stock
    group_id: Optional[str] = None
    image_urls: List[str] = []
    # "default", or one of product_types.ENABLABLE_TYPES the seller has
    # turned on in Settings (see PUT /me/product-types). "jewellery" is the
    # one category with its own price computation (price is ignored on
    # input for it, always recomputed from the seller's current metal
    # rate -- see compute_jewellery_price); every other category is priced
    # normally via `price` above.
    product_type: str = "default"
    metal_type: Optional[str] = None  # 'gold' or 'silver', jewellery only
    gross_weight: Optional[float] = Field(None, ge=0, allow_inf_nan=False)  # grams, informational only (includes stones)
    net_weight: Optional[float] = Field(None, ge=0, allow_inf_nan=False)    # grams, drives the metal cost
    making_charges: Optional[float] = Field(None, ge=0, allow_inf_nan=False)
    stone_charges: Optional[float] = Field(None, ge=0, allow_inf_nan=False)
    # Category-specific descriptive fields (size, color, fabric, warranty, ...)
    # -- see product_types.py for what's valid per category. Anything not
    # recognised for this product's category is silently dropped on save.
    attributes: Dict[str, Any] = {}
    # None means stock isn't counted. Counted for the product as a whole, not
    # per size or colour.
    stock_qty: Optional[int] = Field(None, ge=0, le=100_000_000)
    options: List[ProductOption] = []  # what the buyer picks from: size, colour, ...
    compare_at_price: Optional[float] = Field(None, ge=0, allow_inf_nan=False)
    gst_rate: Optional[float] = Field(None, ge=0, le=100, allow_inf_nan=False)
    hsn_code: Optional[str] = Field(None, max_length=12)

class OrderItemIn(BaseModel):
    product_id: str
    quantity: int
    options: Dict[str, str] = {}

class OrderCreate(BaseModel):
    buyer_name: str
    buyer_mobile: str
    buyer_address: str = ""
    buyer_state: Optional[str] = None  # GST state code, decides CGST+SGST or IGST
    note: str = ""
    discount_code: Optional[str] = None
    channel: str = "web"  # "whatsapp" when the buyer finishes the order in WhatsApp
    items: List[OrderItemIn]

class PresignReq(BaseModel):
    filename: str
    content_type: str = "image/jpeg"

class AdminSettingsUpdate(BaseModel):
    otp_provider: Optional[str] = None  # 'dev' or 'twilio'
    order_sms_enabled: Optional[bool] = None  # text sellers about new orders
    admin_pin: Optional[str] = None

# ---------- Settings (admin) ----------
async def get_settings() -> Dict[str, Any]:
    s = await db.settings.find_one({"id": "global"}, {"_id": 0})
    if not s:
        s = {
            "id": "global",
            "otp_provider": "dev",
            "admin_pin_hash": hash_pin("0000"),
            "admin_login_fail_count": 0,
            "admin_locked_until": None,
            "created_at": now_iso(),
        }
        await db.settings.insert_one(s.copy())
        s.pop("_id", None)
        return s
    # One-time migration: an older version of this app stored the admin PIN in
    # plaintext. Hash it and drop the plaintext field the first time it's seen.
    if "admin_pin_hash" not in s:
        pin_hash = hash_pin(s.get("admin_pin") or "0000")
        await db.settings.update_one(
            {"id": "global"},
            {"$set": {"admin_pin_hash": pin_hash}, "$unset": {"admin_pin": ""}},
        )
        s["admin_pin_hash"] = pin_hash
        s.pop("admin_pin", None)
    s.setdefault("admin_login_fail_count", 0)
    s.setdefault("admin_locked_until", None)
    s.setdefault("upi_vpa", "")
    s.setdefault("upi_payee_name", "")
    s.setdefault("upi_qr_image_url", None)
    s.setdefault("stripe_secret_key", "")
    s.setdefault("stripe_webhook_secret", "")
    s.setdefault("support_whatsapp_number", "")
    s.setdefault("support_email", "")
    return s

def _support_settings(settings: Dict[str, Any]) -> Dict[str, Any]:
    """Admin-configured support contact (see /admin/support-settings),
    falling back to config.py's env vars."""
    return {
        "whatsapp_number": settings.get("support_whatsapp_number") or config.SUPPORT_WHATSAPP_NUMBER,
        "email": settings.get("support_email") or config.SUPPORT_EMAIL,
    }

def _payment_settings(settings: Dict[str, Any]) -> Dict[str, Any]:
    """Admin-configured payment settings (set from the dashboard -- see
    /admin/payment-settings below), falling back to config.py's env vars so
    an existing env-var-only deployment keeps working untouched."""
    return {
        "upi_vpa": settings.get("upi_vpa") or config.UPI_VPA,
        "upi_payee_name": settings.get("upi_payee_name") or config.UPI_PAYEE_NAME,
        "upi_qr_image_url": settings.get("upi_qr_image_url"),
        "stripe_secret_key": settings.get("stripe_secret_key") or config.STRIPE_SECRET_KEY,
        "stripe_webhook_secret": settings.get("stripe_webhook_secret") or config.STRIPE_WEBHOOK_SECRET,
        "paypal_client_id": settings.get("paypal_client_id") or "",
        "paypal_secret": settings.get("paypal_secret") or "",
        "paypal_sandbox": bool(settings.get("paypal_sandbox")),
    }

def new_shop(title: str = "", whatsapp_number: str = "") -> Dict[str, Any]:
    return {
        "title": title, "tagline": "", "bg_color": "#C25B4E", "logo_url": None, "banner_url": None,
        "whatsapp_number": whatsapp_number,
    }

# ---------- Auth ----------
@api.get("/")
async def root():
    return {"service": "QuickSell Seller API", "ok": True}

@api.post("/auth/request-otp")
async def request_otp(body: OtpRequest):
    settings = await get_settings()
    mobile = body.mobile_number.strip()
    if not re.match(r"^\+?\d{7,15}$", mobile):
        raise HTTPException(400, "Invalid mobile number")
    if mobile == demo_shop.MOBILE:  # has a fixed code (demo_shop.py), and there is no phone to text
        return {"ok": True, "dev_mode": False}
    if settings["otp_provider"] == "dev":
        return {"ok": True, "dev_mode": True, "dev_code": DEV_OTP_CODE}

    existing = await db.otp_codes.find_one({"mobile_number": mobile}, {"_id": 0})
    if existing:
        elapsed = (datetime.now(timezone.utc) - datetime.fromisoformat(existing["last_sent_at"])).total_seconds()
        if elapsed < config.OTP_RESEND_COOLDOWN_SECONDS:
            wait = int(config.OTP_RESEND_COOLDOWN_SECONDS - elapsed)
            raise HTTPException(429, f"Please wait {wait}s before requesting another code.")

    code = generate_otp_code()
    await db.otp_codes.update_one(
        {"mobile_number": mobile},
        {"$set": {
            "mobile_number": mobile,
            "code_hash": hash_pin(code),
            "expires_at": (datetime.now(timezone.utc) + timedelta(seconds=config.OTP_TTL_SECONDS)).isoformat(),
            "attempts": 0,
            "last_sent_at": now_iso(),
        }},
        upsert=True,
    )
    await asyncio.to_thread(send_otp_sms, mobile, code)
    return {"ok": True, "dev_mode": False}

async def check_otp(mobile: str, code: str) -> None:
    """Raises unless this is the code sent to this number. A code works once."""
    if not re.match(r"^\+?\d{7,15}$", mobile):
        raise HTTPException(400, "Invalid mobile number")
    if mobile == demo_shop.MOBILE:
        await demo_shop.check_code(code)
        return
    if (await get_settings())["otp_provider"] == "dev":
        if code != DEV_OTP_CODE:
            raise HTTPException(400, "Invalid OTP")
        return
    record = await db.otp_codes.find_one({"mobile_number": mobile}, {"_id": 0})
    if not record:
        raise HTTPException(400, "No code requested for this number. Request a new one.")
    if datetime.now(timezone.utc) > datetime.fromisoformat(record["expires_at"]):
        await db.otp_codes.delete_one({"mobile_number": mobile})
        raise HTTPException(400, "Code expired. Request a new one.")
    if record.get("attempts", 0) >= config.OTP_MAX_ATTEMPTS:
        await db.otp_codes.delete_one({"mobile_number": mobile})
        raise HTTPException(400, "Too many wrong attempts. Request a new code.")
    if not verify_pin_hash(code, record["code_hash"]):
        await db.otp_codes.update_one({"mobile_number": mobile}, {"$inc": {"attempts": 1}})
        raise HTTPException(400, "Invalid OTP")
    await db.otp_codes.delete_one({"mobile_number": mobile})

@api.post("/auth/verify-otp")
async def verify_otp(body: OtpVerify):
    mobile = body.mobile_number.strip()
    await check_otp(mobile, body.code)
    if mobile == demo_shop.MOBILE:
        user = await demo_shop.sign_in()
    else:
        user = await db.users.find_one({"mobile_number": mobile}, {"_id": 0})
    is_new = False
    if not user:
        user = {
            "id": gen_id(),
            "mobile_number": mobile,
            "pin_hash": None,
            "handle": None,
            "shop": new_shop(whatsapp_number=mobile),
            "subscription": entitlement.new_free_trial_subscription(
                (await plan_store.live_plan_or_default(db, plans.FREE)).get("duration_days")
            ),
            "created_at": now_iso(),
        }
        await db.users.insert_one(user.copy())
        is_new = True
        user.pop("_id", None)

    token = make_token(user)
    return {
        "token": token,
        "is_new": is_new,
        "user": {
            "id": user["id"],
            "mobile_number": user["mobile_number"],
            "handle": user.get("handle"),
            "has_pin": bool(user.get("pin_hash")),
            "shop": user.get("shop", {}),
            "subscription": await _status_for(user),
        },
    }

@api.post("/auth/set-pin")
async def set_pin(body: PinSet, user=Depends(current_user)):
    if not re.match(r"^\d{4}$", body.pin):
        raise HTTPException(400, "PIN must be 4 digits")
    # A team member's PIN is their own: it never touches the owner's.
    if user["_member"]:
        await db.team_members.update_one({"id": user["_member"]["id"]}, {"$set": {"pin_hash": hash_pin(body.pin)}})
    else:
        await db.users.update_one({"id": user["id"]}, {"$set": {"pin_hash": hash_pin(body.pin)}})
    return {"ok": True}

@api.post("/auth/verify-pin")
async def verify_pin(body: PinVerify, user=Depends(current_user)):
    pin_hash = (user["_member"] or user).get("pin_hash")
    if not pin_hash:
        raise HTTPException(400, "PIN not set")
    if not verify_pin_hash(body.pin, pin_hash):
        raise HTTPException(401, "Wrong PIN")
    return {"ok": True}

# ---------- Handle ----------
@api.get("/handles/check")
async def check_handle(handle: str):
    h = handle.strip().lower()
    if not re.match(r"^[a-z0-9][a-z0-9_-]{2,29}$", h):
        return {"available": False, "reason": "Use 3-30 chars: lowercase letters, digits, _ or -"}
    if h in RESERVED_HANDLES:
        return {"available": False, "reason": "This handle is reserved"}
    exists = await db.users.find_one({"handle": h}, {"_id": 0, "id": 1})
    return {"available": not exists, "handle": h}

def clean_handle(raw: str) -> str:
    h = raw.strip().lower()
    if not re.match(r"^[a-z0-9][a-z0-9_-]{2,29}$", h):
        raise HTTPException(400, "Invalid handle")
    if h in RESERVED_HANDLES:
        raise HTTPException(400, "This handle is reserved")
    return h

@api.post("/handles/claim")
async def claim_handle(body: HandleClaim, user=Depends(current_user)):
    h = clean_handle(body.handle)
    exists = await db.users.find_one({"handle": h, "id": {"$ne": user["id"]}}, {"_id": 0})
    if exists:
        raise HTTPException(409, "Handle taken")
    await db.users.update_one({"id": user["id"]}, {"$set": {"handle": h, "shop.title": user.get("shop", {}).get("title") or h}})
    return {"ok": True, "handle": h}

# ---------- Me ----------
@api.get("/me")
async def me(user=Depends(current_user)):
    return {
        "id": user["id"],
        "mobile_number": "" if user.get("prepared") else user["mobile_number"],
        "handle": user.get("handle"),
        "has_pin": bool((user["_member"] or user).get("pin_hash")),
        # An admin filling in a prepared shop gets a manager's screens: the rest is the seller's.
        "role": user["_member"]["role"] if user["_member"] else "manager" if user.get("prepared") else "owner",
        "prepared": bool(user.get("prepared")),
        "shop_paused": bool(user.get("shop_paused")),
        "member_name": user["_member"]["name"] if user["_member"] else None,
        "shop": sign_shop(user.get("shop", {})),
        "subscription": await _status_for(user),
        "metal_rates": user.get("metal_rates") or {"gold_per_gram": 0, "silver_per_gram": 0},
        "enabled_product_types": product_types.available_types_for(user.get("enabled_product_types")),
        "custom_domain": user.get("custom_domain"),
    }

@api.get("/support")
async def support_contact(user=Depends(current_user)):
    """The admin-configured support contact (see /admin/support-settings),
    for the app's Contact Support screen -- a WhatsApp deep link with a
    predefined message as the primary option, email as the backup."""
    contact = _support_settings(await get_settings())
    return {
        "whatsapp_number": contact["whatsapp_number"] or None,
        "email": contact["email"] or None,
    }

# ---------- Notifications (admin broadcasts to sellers) ----------
# An admin message to one seller, a plan's worth of sellers, or everyone --
# e.g. a planned maintenance window, a billing issue, a new feature. Two
# collections: `notifications` (the message + who it's for) and
# `notification_reads` (per-seller read/dismiss state, created lazily the
# first time a seller sees or dismisses one -- no row needed for a seller
# who's never looked). Priority "critical" additionally shows as a banner
# at the top of the app until the seller dismisses it; "standard" only ever
# shows inside the Notifications screen.

def _notification_audience_query(user: Dict[str, Any]) -> Dict[str, Any]:
    plan_key = (user.get("subscription") or {}).get("plan", plans.FREE)
    return {
        "active": True,
        "$or": [
            {"audience_type": "all"},
            {"audience_type": "plan", "audience_plan": plan_key},
            {"audience_type": "sellers", "audience_seller_ids": user["id"]},
        ],
    }

@api.get("/notifications")
async def list_my_notifications(user=Depends(current_user)):
    await admin_tools.sync_expiry_reminder(user)
    notifications = await db.notifications.find(
        _notification_audience_query(user), {"_id": 0}
    ).sort("created_at", -1).to_list(200)
    ids = [n["id"] for n in notifications]
    reads = await db.notification_reads.find(
        {"seller_id": user["id"], "notification_id": {"$in": ids}}, {"_id": 0}
    ).to_list(len(ids))
    read_by_id = {r["notification_id"]: r for r in reads}
    unread_count = 0
    for n in notifications:
        r = read_by_id.get(n["id"])
        n["read"] = bool(r and r.get("read_at"))
        n["dismissed"] = bool(r and r.get("dismissed_at"))
        if not n["read"]:
            unread_count += 1
        n["about_plan"] = bool(n.get("system_key"))
        for field in ("audience_type", "audience_plan", "audience_seller_ids", "active", "system_key", "period_end"):
            n.pop(field, None)
    return {"unread_count": unread_count, "notifications": notifications}

@api.post("/notifications/mark-all-read")
async def mark_all_notifications_read(user=Depends(current_user)):
    ids = [n["id"] for n in await db.notifications.find(
        _notification_audience_query(user), {"_id": 0, "id": 1}
    ).to_list(200)]
    for notification_id in ids:
        await db.notification_reads.update_one(
            {"notification_id": notification_id, "seller_id": user["id"]},
            {"$set": {"read_at": now_iso()}, "$setOnInsert": {"dismissed_at": None}},
            upsert=True,
        )
    return {"ok": True}

@api.post("/notifications/{notification_id}/dismiss")
async def dismiss_notification(notification_id: str, user=Depends(current_user)):
    """Closes a critical notification's home-screen banner. It stays visible
    (marked read) in the Notifications screen -- dismiss only hides the
    banner, permanently, for this seller."""
    await db.notification_reads.update_one(
        {"notification_id": notification_id, "seller_id": user["id"]},
        {"$set": {"dismissed_at": now_iso(), "read_at": now_iso()}},
        upsert=True,
    )
    return {"ok": True}

# ---------- Custom domain requests (Enterprise) ----------
# Mapping a seller's own domain (e.g. www.zeetoys.com) onto their storefront
# needs real DNS changes on the seller's side and a Cloud Run domain mapping
# on ours -- not something that can be automated end to end for a handful of
# Enterprise customers. This just tracks the request and its status; the
# actual DNS/Cloud Run steps are manual (see the instructions the admin
# screen shows) and, once done, an admin marks the request Active here.
#
# Note: this records which domain belongs to which seller (custom_domain on
# the user doc) but does not by itself make the storefront *respond* on that
# domain -- that needs the app to resolve a seller from the request's Host
# header, which is a separate routing change, not yet built.

_DOMAIN_RE = re.compile(r"^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$")

def _normalize_domain(raw: str) -> str:
    d = raw.strip().lower()
    d = re.sub(r"^[a-z]+://", "", d)
    d = d.split("/")[0]
    return d.rstrip(".")

class DomainRequestIn(BaseModel):
    domain: str
    note: Optional[str] = None

@api.post("/domain-requests")
async def create_domain_request(body: DomainRequestIn, user=Depends(current_user)):
    status = await _status_for(user)
    if "custom_domain" not in status["extras"]:
        raise HTTPException(402, "Custom domains are an Enterprise feature. Contact us to change your plan.")
    domain = _normalize_domain(body.domain)
    if not _DOMAIN_RE.match(domain):
        raise HTTPException(400, "Enter a valid domain, e.g. www.zeetoys.com")
    existing_open = await db.domain_requests.find_one(
        {"seller_id": user["id"], "status": {"$in": ["pending", "active"]}}, {"_id": 0}
    )
    if existing_open:
        raise HTTPException(
            400, f"You already have a {existing_open['status']} request for {existing_open['domain']}. "
            "Remove it first before requesting a different domain.",
        )
    taken = await db.domain_requests.find_one({"domain": domain, "status": "active"}, {"_id": 0})
    if taken:
        raise HTTPException(400, "This domain is already mapped to another store")
    doc = {
        "id": gen_id(),
        "seller_id": user["id"],
        "domain": domain,
        "note": (body.note or "").strip() or None,
        "status": "pending",
        "admin_notes": None,
        "created_at": now_iso(),
        "resolved_at": None,
        "removed_at": None,
    }
    await db.domain_requests.insert_one(dict(doc))
    return doc

@api.get("/domain-requests/mine")
async def my_domain_requests(user=Depends(current_user)):
    cursor = db.domain_requests.find({"seller_id": user["id"]}, {"_id": 0}).sort("created_at", -1)
    return await cursor.to_list(50)

@api.delete("/domain-requests/{request_id}")
async def cancel_domain_request(request_id: str, user=Depends(current_user)):
    """Lets a seller withdraw their own still-pending request (e.g. they
    made a typo) -- once it's active, only an admin can remove a live
    mapping (see /admin/domain-requests/{id}/remove)."""
    res = await db.domain_requests.update_one(
        {"id": request_id, "seller_id": user["id"], "status": "pending"},
        {"$set": {"status": "removed", "removed_at": now_iso()}},
    )
    if res.matched_count == 0:
        raise HTTPException(404, "No pending request found to cancel")
    return {"ok": True}

@api.put("/me/shop")
async def update_shop(body: ShopCustomization, user=Depends(current_user)):
    shop = user.get("shop", {})
    update = _clean_shop_update(body.dict(exclude_unset=True))
    await languages.check_shop_choice(update)
    if (user["_member"] or user.get("prepared")) and any(update.get(k) != shop.get(k) for k in ("upi_id", "upi_name") if k in update):
        raise HTTPException(403, "Only the account owner can change where payments go.")
    shop.update(update)
    await db.users.update_one({"id": user["id"]}, {"$set": {"shop": shop}})
    return {"ok": True, "shop": sign_shop(dict(shop))}

class MetalRatesUpdate(BaseModel):
    gold_per_gram: Optional[float] = None
    silver_per_gram: Optional[float] = None

@api.put("/me/metal-rates")
async def update_metal_rates(body: MetalRatesUpdate, user=Depends(current_user)):
    """Jewellery products never store a fixed price -- it's computed from
    whichever rate is current here every time it's read (see
    compute_jewellery_price), so updating this immediately reprices every
    jewellery product in the catalog and on the live storefront."""
    rates = user.get("metal_rates") or {}
    update = body.dict(exclude_unset=True)
    for key, value in update.items():
        if value is not None and value < 0:
            raise HTTPException(400, f"{key} must not be negative")
    rates.update({k: v for k, v in update.items() if v is not None})
    rates["updated_at"] = now_iso()
    await db.users.update_one({"id": user["id"]}, {"$set": {"metal_rates": rates}})
    return rates

@api.get("/product-types")
async def list_product_types():
    """The full catalogue -- every category and its field definitions, used
    by the Settings -> Product Types screen to offer what can be turned on,
    and by Add Product to build the right fields once a category is
    selected. Static data, no auth needed."""
    return product_types.catalogue()

class ProductTypesUpdate(BaseModel):
    enabled_types: List[str]

@api.put("/me/product-types")
async def update_product_types(body: ProductTypesUpdate, user=Depends(current_user)):
    unknown = [t for t in body.enabled_types if t not in product_types.PRODUCT_TYPES or t == product_types.DEFAULT]
    if unknown:
        raise HTTPException(400, f"Unknown product type(s): {unknown}")
    await db.users.update_one({"id": user["id"]}, {"$set": {"enabled_product_types": body.enabled_types}})
    return {"enabled_product_types": product_types.available_types_for(body.enabled_types)}

class SelfDeleteConfirm(BaseModel):
    confirm_mobile_number: str  # same cheap-guardrail pattern as the admin delete

@api.delete("/me")
async def delete_my_account(body: SelfDeleteConfirm, user=Depends(current_user)):
    """Seller-initiated account deletion -- irreversible, same cascade as the
    admin panel's delete. Requires the seller to re-type their own mobile
    number, since there's no separate confirmation step like a password."""
    if body.confirm_mobile_number.strip() != user["mobile_number"]:
        raise HTTPException(400, "confirm_mobile_number does not match your account's number")
    await _delete_seller_account(user)
    return {"ok": True}

# ---------- Groups ----------
@api.get("/groups")
async def list_groups(user=Depends(current_user)):
    cur = db.groups.find({"seller_id": user["id"]}, {"_id": 0}).sort("created_at", 1)
    return await cur.to_list(500)

@api.post("/groups")
async def create_group(body: GroupCreate, user=Depends(current_user)):
    doc = {"id": gen_id(), "seller_id": user["id"], "name": body.name.strip(), "created_at": now_iso()}
    await db.groups.insert_one(doc.copy())
    doc.pop("_id", None)
    return doc

@api.put("/groups/{group_id}")
async def update_group(group_id: str, body: GroupUpdate, user=Depends(current_user)):
    res = await db.groups.update_one({"id": group_id, "seller_id": user["id"]}, {"$set": {"name": body.name.strip()}})
    if res.matched_count == 0:
        raise HTTPException(404, "Group not found")
    return {"ok": True}

@api.delete("/groups/{group_id}")
async def delete_group(group_id: str, user=Depends(current_user)):
    await db.groups.delete_one({"id": group_id, "seller_id": user["id"]})
    await db.products.update_many({"seller_id": user["id"], "group_id": group_id}, {"$set": {"group_id": None}})
    return {"ok": True}

# ---------- Products ----------
@api.get("/products")
async def list_products(
    user=Depends(current_user), group_id: Optional[str] = None, q: Optional[str] = None,
    status: Optional[str] = None, min_price: Optional[float] = None, max_price: Optional[float] = None,
    limit: int = 50, offset: int = 0,
):
    """Paginated + filterable (group, text search, stock status, price
    range) for the Catalog screen. Price filtering happens after signing,
    not in the Mongo query -- a jewellery product's displayed price is
    computed live from the seller's current metal rates (see
    compute_jewellery_price), not the stored `price` field, so it can only
    be compared once sign_product has run."""
    query: Dict[str, Any] = {"seller_id": user["id"]}
    if group_id:
        query["group_id"] = group_id
    if q:
        query["$or"] = [
            {"title": {"$regex": re.escape(q), "$options": "i"}},
            {"description": {"$regex": re.escape(q), "$options": "i"}},
        ]
    if status:
        query["status"] = status
    cur = db.products.find(query, {"_id": 0}).sort("created_at", -1)
    rates = user.get("metal_rates") or {}
    limit = max(1, min(limit, 200))
    offset = max(0, offset)
    if min_price is None and max_price is None:
        total, items = await asyncio.gather(
            db.products.count_documents(query), cur.skip(offset).limit(limit).to_list(limit)
        )
        return {"total": total, "items": [sign_product(p, rates) for p in items]}
    items = await cur.to_list(5000)
    signed = [sign_product(p, rates) for p in items]
    if min_price is not None:
        signed = [p for p in signed if p["price"] >= min_price]
    if max_price is not None:
        signed = [p for p in signed if p["price"] <= max_price]
    total = len(signed)
    return {"total": total, "items": signed[offset:offset + limit]}

def _prepare_product_doc(body: ProductIn, user: Dict[str, Any], *, existing: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Shared by create/update: validates the product's category against
    what this seller actually has enabled (Settings -> Product Types), and
    drops any attribute key that isn't a recognised field for that
    category -- never trust client-submitted attribute keys.

    existing, when updating a product that already has this exact
    category, skips the enabled-types check -- otherwise a seller with
    products from before this feature existed (or before they'd gotten
    around to re-enabling a category in Settings) would be locked out of
    editing their own already-existing products."""
    available = product_types.available_types_for(user.get("enabled_product_types"))
    if body.product_type not in available and body.product_type != (existing or {}).get("product_type"):
        raise HTTPException(
            400,
            f"Product type {body.product_type!r} isn't enabled on this account. "
            "Turn it on in Settings -> Product Types first.",
        )
    doc = body.dict()
    doc["image_urls"] = normalize_image_urls(doc.get("image_urls") or [])
    doc["attributes"] = product_types.filter_attributes(body.product_type, doc.get("attributes"))
    try:
        doc["options"] = commerce.clean_options(doc["options"])
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    if existing is None:
        if doc["stock_qty"] == 0:
            doc["status"] = OUT_OF_STOCK
        return doc
    # The app leaves out what it didn't change, so an edit saved while an order
    # is being accepted doesn't put the old stock count back.
    for field in ("stock_qty", "options", "compare_at_price", "gst_rate", "hsn_code"):
        if field not in body.model_fields_set:
            doc.pop(field)
    if "stock_qty" in doc:
        doc["status"] = _status_for_stock(doc["stock_qty"], existing.get("stock_qty"), doc["status"])
    return doc

OUT_OF_STOCK = "Out of stock"
PRODUCT_STATUSES = ("Available", "Limited stock", "Will be available shortly", OUT_OF_STOCK)

def _status_for_stock(stock: Optional[int], previous: Optional[int], status: str) -> str:
    if stock == 0:
        return OUT_OF_STOCK
    if stock and previous == 0 and status == OUT_OF_STOCK:
        return "Available"
    return status

@api.post("/products")
async def create_product(body: ProductIn, user=Depends(current_user)):
    status = await _status_for(user)
    if not status["active"]:
        raise HTTPException(402, "Your plan has expired. Contact us to keep selling.")
    limit = status["product_limit"]
    if limit is not None:
        existing = await db.products.count_documents({"seller_id": user["id"]})
        if existing >= limit:
            raise HTTPException(
                402,
                f"Your {status['plan_name']} plan allows up to {limit} products. "
                "Contact us for a bigger plan.",
            )
    doc = _prepare_product_doc(body, user)
    doc.update({
        "id": gen_id(),
        "seller_id": user["id"],
        "created_at": now_iso(),
        "updated_at": now_iso(),
    })
    await db.products.insert_one(doc.copy())
    doc.pop("_id", None)
    return sign_product(doc, user.get("metal_rates"))

@api.get("/products/{pid}")
async def get_product(pid: str, user=Depends(current_user)):
    p = await db.products.find_one({"id": pid, "seller_id": user["id"]}, {"_id": 0})
    if not p:
        raise HTTPException(404, "Not found")
    return sign_product(p, user.get("metal_rates"))

@api.put("/products/{pid}")
async def update_product(pid: str, body: ProductIn, user=Depends(current_user)):
    existing = await db.products.find_one({"id": pid, "seller_id": user["id"]}, {"_id": 0, "product_type": 1, "stock_qty": 1})
    if not existing:
        raise HTTPException(404, "Not found")
    update = _prepare_product_doc(body, user, existing=existing)
    update["updated_at"] = now_iso()
    res = await db.products.update_one({"id": pid, "seller_id": user["id"]}, {"$set": update})
    if res.matched_count == 0:
        raise HTTPException(404, "Not found")
    p = await db.products.find_one({"id": pid}, {"_id": 0})
    return sign_product(p, user.get("metal_rates"))

class StockUpdate(BaseModel):
    stock_qty: Optional[int] = Field(None, ge=0, le=100_000_000)
    status: Optional[str] = None

@api.put("/products/{pid}/stock")
async def update_stock(pid: str, body: StockUpdate, user=Depends(current_user)):
    """Stock and availability only, so staff can keep these right without
    being able to change prices."""
    p = await db.products.find_one({"id": pid, "seller_id": user["id"]}, {"_id": 0})
    if not p:
        raise HTTPException(404, "Not found")
    if body.status is not None and body.status not in PRODUCT_STATUSES:
        raise HTTPException(400, "Invalid status")
    status = body.status or p.get("status") or "Available"
    update: Dict[str, Any] = {"updated_at": now_iso()}
    if "stock_qty" in body.model_fields_set:
        update["stock_qty"] = body.stock_qty
        status = _status_for_stock(body.stock_qty, p.get("stock_qty"), status)
    update["status"] = status
    await db.products.update_one({"id": pid, "seller_id": user["id"]}, {"$set": update})
    return sign_product({**p, **update}, user.get("metal_rates"))

@api.delete("/products/{pid}")
async def delete_product(pid: str, user=Depends(current_user)):
    await db.products.delete_one({"id": pid, "seller_id": user["id"]})
    return {"ok": True}

# ---------- Uploads (presigned PUT, backend-agnostic) ----------
_IMAGE_TYPES = {
    "image/jpeg", "image/jpg", "image/png", "image/webp", "image/gif", "image/avif", "image/heic", "image/heif",
}

@api.post("/uploads/presign")
async def presign_upload(body: PresignReq, user=Depends(current_user)):
    """Hand the client a URL it can PUT the image bytes to.

    With the S3 backend that URL points straight at the object store and the
    bytes never pass through this server. With the local backend it points back
    at PUT /api/uploads/direct below. Either way the client code is the same.
    """
    if body.content_type.lower() not in _IMAGE_TYPES:
        raise HTTPException(400, "Only image uploads are supported")
    safe_name = re.sub(r"[^A-Za-z0-9_.-]", "_", body.filename)[:80]
    key = f"sellers/{user['id']}/{gen_id()}-{safe_name}"
    try:
        url = get_storage().presign_put(key, body.content_type)
    except Exception as e:
        logger.exception("presign failed")
        raise HTTPException(500, f"Presign failed: {e}")
    return {
        "upload_url": url,
        "key": key,
        "public_url": build_public_url(key),
        "expires_in": config.UPLOAD_URL_TTL,
    }

@api.put("/uploads/direct")
async def upload_direct(request: Request, key: str, content_type: str, expires: int, signature: str):
    """Receiving end of a local-storage presigned upload.

    Authorised by the HMAC signature in the query string rather than by a bearer
    token, exactly like a presigned S3 URL: the signature covers the key, the
    content type and the expiry, so it cannot be reused for another object or
    replayed once it has expired. Unused when STORAGE_BACKEND=s3.
    """
    store = get_storage()
    if not isinstance(store, storage_mod.LocalStorage):
        raise HTTPException(404, "Direct uploads are only served by the local storage backend")
    try:
        store.verify_put_token(key, content_type, expires, signature)
    except storage_mod.StorageError as e:
        raise HTTPException(403, str(e))

    body = await request.body()
    if not body:
        raise HTTPException(400, "Empty upload")
    if len(body) > config.MAX_UPLOAD_BYTES:
        raise HTTPException(
            413, f"Upload exceeds MAX_UPLOAD_BYTES ({config.MAX_UPLOAD_BYTES} bytes)"
        )
    try:
        store.write(key, body, content_type)
    except storage_mod.StorageError as e:
        raise HTTPException(400, str(e))
    return {"ok": True, "key": key, "public_url": build_public_url(key), "size": len(body)}

@api.get("/uploads/signed-get")
async def signed_get(key: str, user=Depends(current_user)):
    try:
        return {"url": get_storage().presign_get(key, expires_in=3600)}
    except storage_mod.StorageError as e:
        raise HTTPException(400, str(e))
    except Exception as e:
        raise HTTPException(500, f"Signed get failed: {e}")

# ---- Public image proxy (stable, cacheable) ----
import io
try:
    from PIL import Image, ImageOps
    import pillow_heif
    pillow_heif.register_heif_opener()
    _HEIC_OK = True
except Exception:
    _HEIC_OK = False

def _is_heic_key(key: str) -> bool:
    k = key.lower()
    return k.endswith(".heic") or k.endswith(".heif")

# Small copies for lists. Fixed widths, so nobody can make the server resize to
# every size there is. The newest few are kept in memory; apps and browsers
# keep their own copy for a year.
THUMB_WIDTHS = (200, 400, 800)
MAX_THUMBS = 400
_thumbs: "OrderedDict[tuple, bytes]" = OrderedDict()
_thumb_slots = asyncio.Semaphore(4)

def _make_thumb(key: str, width: int) -> bytes:
    raw, _type, _length = get_storage().open(key)
    img = Image.open(io.BytesIO(raw.read()))
    img.draft("RGB", (width * 2, width * 2))  # lets a JPEG skip most of its decoding
    img = ImageOps.exif_transpose(img)
    if img.mode not in ("RGB", "RGBA"):
        img = img.convert("RGBA" if "transparency" in img.info or img.mode in ("LA", "PA") else "RGB")
    img.thumbnail((width, width * 2))
    out = io.BytesIO()
    img.save(out, format="WEBP", quality=78)
    return out.getvalue()

async def _thumb(key: str, width: int) -> Optional[bytes]:
    """None when it can't be made, and the caller sends the original instead."""
    found = _thumbs.get((key, width))
    if found:
        _thumbs.move_to_end((key, width))
        return found
    try:
        async with _thumb_slots:
            made = await asyncio.to_thread(_make_thumb, key, width)
    except storage_mod.NotFound:
        raise HTTPException(404, "Image not found")
    except Exception as exc:
        logger.warning("could not make a small copy of %s: %r", key, exc)
        return None
    _thumbs[(key, width)] = made
    while len(_thumbs) > MAX_THUMBS:
        _thumbs.popitem(last=False)
    return made

def thumb_url(url: Optional[str], width: int) -> str:
    return f"{url}&w={width}" if url and "/api/images?key=" in url and "&w=" not in url else url or ""

templates.env.filters["thumb"] = thumb_url

@api.get("/images")
async def images_proxy(key: str, w: Optional[int] = None):
    if w in THUMB_WIDTHS:
        try:
            storage_mod.validate_key(key)
        except storage_mod.StorageError:
            raise HTTPException(400, "Invalid key")
        small = await _thumb(key, w)
        if small:
            return Response(small, media_type="image/webp", headers={
                "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff",
            })
    try:
        storage_mod.validate_key(key)
    except storage_mod.StorageError:
        raise HTTPException(400, "Invalid key")
    try:
        # get_storage().open() makes a blocking network call (boto3 has no async
        # API). Run it off the event loop so one slow fetch from the storage
        # backend can't stall every other request this single-worker process is
        # handling concurrently -- that stall is what surfaces to clients as a
        # 502, since nothing else (including health checks) can be served while
        # the loop is blocked.
        raw_body, media_type, content_length = await asyncio.to_thread(get_storage().open, key)
    except storage_mod.NotFound as e:
        logger.warning(f"image proxy miss for {key}: {e}")
        raise HTTPException(404, "Image not found")
    except Exception as e:
        logger.exception("image proxy error")
        raise HTTPException(502, "Image backend unavailable")

    media_type = media_type or "image/jpeg"
    # Never serve an upload as HTML or SVG: opened directly, it would run script
    # on this origin. Browsers still render octet-stream inside an <img>.
    if media_type.split(";")[0].strip().lower() not in _IMAGE_TYPES:
        media_type = "application/octet-stream"

    cache_headers = {
        "Cache-Control": "public, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
    }

    # Transcode HEIC/HEIF to JPEG so all browsers (Chrome/FF/Edge/Android) can render.
    needs_transcode = _HEIC_OK and (
        _is_heic_key(key) or media_type.lower() in ("image/heic", "image/heif")
    )
    if needs_transcode:
        # The body is consumed to transcode, so read it all up front: if the
        # transcode fails we still have the original bytes to fall back on.
        # Blocking I/O against the storage backend, so off the event loop too.
        data = await asyncio.to_thread(raw_body.read)
        try:
            img = Image.open(io.BytesIO(data))
            if img.mode not in ("RGB", "L"):
                img = img.convert("RGB")
            # Cap dimension for sane payload size on legacy uploads.
            img.thumbnail((1600, 1600))
            out = io.BytesIO()
            img.save(out, format="JPEG", quality=82, optimize=True)
            jpeg = out.getvalue()
            return StreamingResponse(
                iter([jpeg]),
                media_type="image/jpeg",
                headers={**cache_headers, "Content-Length": str(len(jpeg))},
            )
        except Exception as e:
            logger.warning(f"HEIC transcode failed for {key}: {e}; falling back to original")
            return StreamingResponse(
                iter([data]),
                media_type=media_type,
                headers={**cache_headers, "Content-Length": str(len(data))},
            )

    if content_length:
        cache_headers["Content-Length"] = str(content_length)
    # iter_stream handles both a boto3 StreamingBody and a plain file object.
    return StreamingResponse(
        storage_mod.iter_stream(raw_body), media_type=media_type, headers=cache_headers
    )

# ---------- Public storefront (buyer) ----------
def _storefront_open(user: Dict[str, Any]) -> bool:
    """A storefront is reachable only while its seller is both entitled
    (active plan/trial) and neither suspended nor paused by an admin."""
    return not user.get("is_suspended") and not user.get("shop_paused") and entitlement.is_active(user)

def _closed_page(user: Dict[str, Any]):
    why = "Please check back later." if user.get("is_suspended") or user.get("shop_paused") \
        else "Its seller needs to renew their plan before it can reopen."
    return HTMLResponse(
        f'<meta name="robots" content="noindex"><h1>This store is temporarily unavailable</h1><p>{why}</p>', status_code=503,
    )

_UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.IGNORECASE)

def slugify(text: str) -> str:
    """"Toy Gun" -> "toy-gun". Purely cosmetic -- never the lookup key on its
    own, so it doesn't need to be unique or stored anywhere; see
    product_share_path below for why."""
    slug = re.sub(r"[^a-z0-9]+", "-", (text or "").lower()).strip("-")
    return slug[:60].strip("-") or "product"

def product_share_path(handle: str, product: Dict[str, Any]) -> str:
    """The real lookup key is always the UUID on the end -- a human-readable
    slug in front of it is nice for SEO/sharing but is never trusted for
    anything. That sidesteps the two usual problems with slug URLs: two
    products with the same title would collide on a bare slug, and editing a
    product's title would break every link already shared for it. Putting
    the UUID on the end means neither can happen -- the slug can be
    regenerated from whatever the title is right now without touching what
    actually resolves the link."""
    return f"/shop/{handle}/p/{slugify(product['title'])}-{product['id']}"

def _extract_product_id(slug_and_id: str) -> Optional[str]:
    """Reverses product_share_path: the UUID is always the last 36
    characters, whatever human-readable text precedes it. Also accepts a
    bare UUID with no slug at all, so links shared before this existed keep
    working unchanged."""
    if len(slug_and_id) < 36:
        return None
    candidate = slug_and_id[-36:]
    return candidate if _UUID_RE.match(candidate) else None

_HOST_RE = re.compile(r"^[a-z0-9.-]+(?::\d{1,5})?$", re.IGNORECASE)

def _site_host(request: Request) -> Optional[str]:
    """The website's own address, e.g. https://nowsell.online. The proxy in
    front of this API (frontend/nginx.conf) sends the backend's hostname as
    Host, so it passes the one the visitor typed separately."""
    if config.PUBLIC_SITE_URL:
        return config.PUBLIC_SITE_URL
    host = request.headers.get("x-site-host") or ""
    if not _HOST_RE.match(host):
        return None
    proto = "http" if request.headers.get("x-site-proto") == "http" else "https"
    return f"{proto}://{host}"

def _public_base(request: Request) -> str:
    return _site_host(request) or str(request.base_url).rstrip("/")

def _absolute_url(request: Request, url: Optional[str]) -> Optional[str]:
    """Link previews need a full address: WhatsApp and Facebook silently drop
    an image given as a path such as /api/images?key=..."""
    if not url:
        return None
    if url.startswith("http://") or url.startswith("https://"):
        return url
    return _public_base(request) + url

def _shop_url(request: Request, handle: str) -> str:
    site = _site_host(request)
    return f"{site}/{handle}" if site else f"{_public_base(request)}/api/shop/{handle}"

def _product_json_ld(product: Dict[str, Any], shop: Dict[str, Any], url: str, image_url: Optional[str]) -> Dict[str, Any]:
    """schema.org Product structured data -- this is what search engines
    actually use for rich results (price, image, availability in search),
    separate from the Open Graph tags above which are for link-preview cards."""
    data: Dict[str, Any] = {
        "@context": "https://schema.org/",
        "@type": "Product",
        "name": product["title"],
        "description": product.get("description") or product["title"],
        "url": url,
        "offers": {
            "@type": "Offer",
            "url": url,
            "priceCurrency": commerce.currency_code(shop.get("currency")),
            "price": f"{product['price']:.2f}",
            "availability": (
                "https://schema.org/InStock" if product.get("status") == "Available"
                else "https://schema.org/OutOfStock"
            ),
        },
    }
    if image_url:
        data["image"] = [image_url]
    if product.get("rating_count"):
        data["aggregateRating"] = {
            "@type": "AggregateRating", "ratingValue": product["rating"], "reviewCount": product["rating_count"],
        }
    return data

# Above the largest plan's product limit.
MAX_SHOP_PRODUCTS = 5000

def _public_shop(shop: Dict[str, Any]) -> Dict[str, Any]:
    return {k: v for k, v in shop.items() if k not in ("upi_id", "upi_name", "invoice_prefix")}

async def _load_storefront(handle: str):
    """Shared by the normal storefront page and the per-product share page
    below -- same seller/entitlement/product-list logic, just a different
    template context on top."""
    user = await db.users.find_one({"handle": handle.lower()}, {"_id": 0, "pin_hash": 0})
    if not user or user.get("prepared") and not _storefront_open(user):
        return None, None, None  # a hidden prepared shop looks as if it doesn't exist
    if not _storefront_open(user):
        return user, None, None
    groups = await db.groups.find({"seller_id": user["id"]}, {"_id": 0}).to_list(200)
    products = await db.products.find({"seller_id": user["id"]}, {"_id": 0}).sort("created_at", -1).to_list(MAX_SHOP_PRODUCTS)
    shop = sign_shop(dict(user.get("shop", {})))
    if shop.get("hide_out_of_stock"):
        products = [p for p in products if p.get("status") != "Out of stock"]
    products = [sign_product(p, user.get("metal_rates")) for p in products]
    return user, shop, (groups, products)

def _render_page(template: str, context: Dict[str, Any], status_code: int = 200):
    """Only scripts carrying this response's nonce may run, so markup that slips
    past escaping still can't execute."""
    nonce = secrets.token_urlsafe(16)
    response = templates.TemplateResponse(template, {**context, "csp_nonce": nonce}, status_code=status_code)
    response.headers["Content-Security-Policy"] = (
        f"script-src 'nonce-{nonce}'; object-src 'none'; base-uri 'none'"
    )
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response

_BOT_RE = re.compile(r"bot|crawl|spider|preview|facebookexternalhit|whatsapp|curl|python|monitor", re.IGNORECASE)

async def _count_view(request: Request, seller_id: str) -> None:
    if _BOT_RE.search(request.headers.get("user-agent") or "bot"):
        return
    await db.shop_views.update_one(
        {"seller_id": seller_id, "day": now_iso()[:10]}, {"$inc": {"count": 1}}, upsert=True
    )

async def _shop_context(request: Request, user: Dict[str, Any], shop: Dict[str, Any], rest) -> Dict[str, Any]:
    groups, products = rest
    await _count_view(request, user["id"])
    ratings = await orders.product_ratings(user["id"])
    for p in products:
        p.update(ratings.get(p["id"]) or {"rating": None, "rating_count": 0})
    return {
        "request": request,
        **await languages.shop_context(request, shop),
        "shop_url": _shop_url(request, user["handle"]),
        "seller": {"id": user["id"], "handle": user["handle"], "mobile_number": user["mobile_number"]},
        "preview": bool(user.get("prepared")),
        "noindex": bool(user.get("prepared") or user.get("demo")),
        "shop": shop,
        "currency": commerce.currency_code(shop.get("currency")),
        "groups": groups,
        "products": products,
        "states": commerce.GST_STATES if shop.get("gstin") else {},
        "has_discounts": bool(await db.discounts.find_one({"seller_id": user["id"], "active": True}, {"_id": 0, "id": 1})),
    }

@api.get("/shop/{handle}", response_class=HTMLResponse)
async def shop_html(handle: str, request: Request):
    user, shop, rest = await _load_storefront(handle)
    if not user:
        return HTMLResponse(f"<h1>Shop not found</h1><p>No store at /{html.escape(handle)}</p>", status_code=404)
    if not rest:
        return _closed_page(user)
    return _render_page("storefront.html", {
        **await _shop_context(request, user, shop, rest),
        "canonical_url": _shop_url(request, user["handle"]),
        "shared_product": None,
        "og_image": _absolute_url(request, shop.get("banner_url") or shop.get("logo_url")),
        "product_json_ld": None,
    })

@api.get("/shop/{handle}/p/{slug_and_id}", response_class=HTMLResponse)
async def shop_product_share(handle: str, slug_and_id: str, request: Request):
    """A dedicated, crawlable URL for sharing one product -- WhatsApp/Facebook
    read Open Graph tags from the URL itself (they don't run the page's JS),
    so a product share needs its own page with that product's own title/image,
    not just a query param on the main storefront page. Renders the same
    catalog underneath and auto-opens this product's detail view on load.

    slug_and_id is "toy-gun-<uuid>" (see product_share_path) or a bare
    "<uuid>" from a link shared before slugs existed -- either way, the UUID
    on the end is the only part that's actually looked up."""
    product_id = _extract_product_id(slug_and_id)
    if not product_id:
        return HTMLResponse("<h1>Product not found</h1>", status_code=404)
    user, shop, rest = await _load_storefront(handle)
    if not user:
        return HTMLResponse(f"<h1>Shop not found</h1><p>No store at /{html.escape(handle)}</p>", status_code=404)
    if not rest:
        return _closed_page(user)
    groups, products = rest
    shared_product = next((p for p in products if p["id"] == product_id), None)
    if not shared_product:
        return HTMLResponse("<h1>Product not found</h1>", status_code=404)
    # Always the canonical slugged form in og:url/JSON-LD, even if this
    # request came in on the old bare-UUID form -- one canonical URL per
    # product for SEO, regardless of which variant a crawler was handed.
    canonical_url = _public_base(request) + "/api" + product_share_path(handle, shared_product)
    og_image = _absolute_url(request, (shared_product.get("image_urls") or [None])[0]) \
        or _absolute_url(request, shop.get("banner_url") or shop.get("logo_url"))
    return _render_page("storefront.html", {
        **await _shop_context(request, user, shop, rest),
        "canonical_url": canonical_url,
        "shared_product": shared_product,
        "og_image": og_image,
        "product_json_ld": _product_json_ld(shared_product, shop, canonical_url, og_image),
    })

@api.get("/storefront/{handle}")
async def storefront(handle: str):
    user = await db.users.find_one({"handle": handle.lower()}, {"_id": 0, "pin_hash": 0})
    if not user:
        raise HTTPException(404, "Store not found")
    if not _storefront_open(user):
        raise HTTPException(503, "This store is temporarily unavailable")
    groups = await db.groups.find({"seller_id": user["id"]}, {"_id": 0}).to_list(200)
    products = await db.products.find({"seller_id": user["id"]}, {"_id": 0}).sort("created_at", -1).to_list(MAX_SHOP_PRODUCTS)
    shop = sign_shop(user.get("shop", {}))
    if shop.get("hide_out_of_stock"):
        products = [p for p in products if p.get("status") != "Out of stock"]
    return {
        "seller": {
            "id": user["id"],
            "handle": user["handle"],
            "shop": _public_shop(shop),
            "mobile_number": "" if user.get("prepared") else user["mobile_number"],
        },
        "groups": groups,
        "products": [sign_product(p, user.get("metal_rates")) for p in products],
    }

class VisitorIn(BaseModel):
    name: Optional[str] = ""
    mobile: Optional[str] = ""

@api.post("/storefront/{handle}/visitors")
async def record_visitor(handle: str, body: VisitorIn):
    user = await orders._open_shop(handle)
    if user.get("prepared") or not (body.name or body.mobile):
        return {"ok": True}
    doc = {
        "id": gen_id(),
        "seller_id": user["id"],
        "name": (body.name or "").strip(),
        "mobile": (body.mobile or "").strip(),
        "created_at": now_iso(),
    }
    await db.visitors.insert_one(doc.copy())
    return {"ok": True}

# Business sees a shallow history; Enterprise the full one -- same endpoint,
# same shape, just a different window, so the app doesn't need two code paths.
VISITOR_HISTORY_LIMIT = {plans.BUSINESS: 50, plans.ENTERPRISE: 500}

@api.get("/visitors")
async def list_visitors(user=Depends(current_user)):
    status = await _status_for(user)
    if "visitor_analytics" not in status["extras"]:
        raise HTTPException(
            402,
            "Visitor analytics is available on the Business and Enterprise plans. "
            "Contact us to change your plan.",
        )
    limit = VISITOR_HISTORY_LIMIT.get(status["plan"], 50)
    cur = db.visitors.find({"seller_id": user["id"]}, {"_id": 0}).sort("created_at", -1).limit(limit)
    return await cur.to_list(limit)

# ---------- Admin ----------
async def check_admin_pin(pin: Optional[str]) -> Dict[str, Any]:
    """Verify pin against the stored admin hash, with lockout after repeated
    failures. Shared by /admin/login (pin in the request body, since it's the
    very first call and the client has nowhere else to put it yet) and the two
    /admin/settings routes (pin in the X-Admin-PIN header, via require_admin
    below), so brute-forcing either path is equally rate-limited -- guarding
    only one would leave the other as an unlimited-attempts bypass."""
    s = await get_settings()
    locked_until = s.get("admin_locked_until")
    if locked_until:
        locked_dt = datetime.fromisoformat(locked_until)
        if locked_dt > datetime.now(timezone.utc):
            remaining = max(1, int((locked_dt - datetime.now(timezone.utc)).total_seconds()))
            raise HTTPException(429, f"Too many attempts. Try again in {remaining}s.")
    if not pin or not verify_pin_hash(pin, s["admin_pin_hash"]):
        fail_count = s.get("admin_login_fail_count", 0) + 1
        update: Dict[str, Any] = {"admin_login_fail_count": fail_count}
        if fail_count >= config.ADMIN_LOGIN_MAX_ATTEMPTS:
            update["admin_locked_until"] = (
                datetime.now(timezone.utc) + timedelta(seconds=config.ADMIN_LOGIN_LOCKOUT_SECONDS)
            ).isoformat()
            update["admin_login_fail_count"] = 0
            logger.warning("admin panel locked out after repeated failed PIN attempts")
        await db.settings.update_one({"id": "global"}, {"$set": update})
        raise HTTPException(401, "Wrong admin PIN")
    if s.get("admin_login_fail_count"):
        await db.settings.update_one({"id": "global"}, {"$set": {"admin_login_fail_count": 0}})
    return s

async def require_admin(
    request: Request, x_admin_pin: Optional[str] = Header(None), x_admin_token: Optional[str] = Header(None)
):
    """The owner sends the admin PIN; everyone else the token from their own
    login (admin_logins.py). Checks their role, then records any change that
    went through. A rejected action raises at the yield, so it never reaches
    the log."""
    if x_admin_token:
        who = await admin_logins.from_token(x_admin_token)
        s = await get_settings()
    else:
        s, who = await check_admin_pin(x_admin_pin), admin_logins.OWNER
    admin_logins.check_access(who["role"], request.method, request.url.path)
    s["_admin"] = who
    if request.method == "GET":
        yield s
        return
    record = {**await admin_tools.describe_action(request), "by": who["name"]}
    yield s
    await db.admin_activity.insert_one(record)

@api.get("/admin/settings")
async def get_admin_settings(s: Dict[str, Any] = Depends(require_admin)):
    return {
        "otp_provider": s["otp_provider"],
        "admin_pin_set": True,
        "order_sms_enabled": bool(s.get("order_sms_enabled")),
        "twilio_configured": config.TWILIO_CONFIGURED,
    }

@api.put("/admin/settings")
async def update_admin_settings(body: AdminSettingsUpdate, s: Dict[str, Any] = Depends(require_admin)):
    update: Dict[str, Any] = {}
    if body.otp_provider in ("dev", "twilio"):
        if body.otp_provider == "twilio" and not config.TWILIO_CONFIGURED:
            raise HTTPException(
                400,
                "Twilio isn't configured on the server. Set TWILIO_ACCOUNT_SID, "
                "either TWILIO_AUTH_TOKEN or TWILIO_API_KEY+TWILIO_API_SECRET, "
                "and either TWILIO_MESSAGING_SERVICE_SID or TWILIO_FROM_NUMBER, "
                "then try again.",
            )
        update["otp_provider"] = body.otp_provider
    if body.admin_pin:
        if not re.match(r"^\d{6,10}$", body.admin_pin):
            raise HTTPException(400, "Admin PIN must be 6-10 digits")
        update["admin_pin_hash"] = hash_pin(body.admin_pin)
    if body.order_sms_enabled is not None:
        if body.order_sms_enabled and not config.TWILIO_CONFIGURED:
            raise HTTPException(400, "Set up Twilio on the server before turning on order texts.")
        update["order_sms_enabled"] = body.order_sms_enabled
    if update:
        await db.settings.update_one({"id": "global"}, {"$set": update})
    s = await get_settings()
    return {"otp_provider": s["otp_provider"], "order_sms_enabled": bool(s.get("order_sms_enabled"))}

class AdminPaymentSettingsUpdate(BaseModel):
    upi_vpa: Optional[str] = None
    upi_payee_name: Optional[str] = None
    upi_qr_image_url: Optional[str] = None
    clear_upi_qr_image_url: bool = False
    stripe_secret_key: Optional[str] = None
    clear_stripe_secret_key: bool = False
    stripe_webhook_secret: Optional[str] = None
    clear_stripe_webhook_secret: bool = False
    paypal_client_id: Optional[str] = Field(None, max_length=200)
    paypal_secret: Optional[str] = Field(None, max_length=200)
    paypal_sandbox: bool = False  # PayPal's test site; saved together with the keys
    clear_paypal: bool = False

def _payment_settings_view(settings: Dict[str, Any]) -> Dict[str, Any]:
    """The admin-facing shape -- never echoes a Stripe secret back, only
    whether one is set and its last 4 characters, so the dashboard can show
    'configured' without displaying (or re-leaking) the full key."""
    pay = _payment_settings(settings)
    return {
        "upi_vpa": pay["upi_vpa"] or None,
        "upi_payee_name": pay["upi_payee_name"] or None,
        "upi_qr_image_url": pay["upi_qr_image_url"],
        "stripe_secret_key_set": bool(pay["stripe_secret_key"]),
        "stripe_secret_key_last4": pay["stripe_secret_key"][-4:] if pay["stripe_secret_key"] else None,
        "stripe_webhook_secret_set": bool(pay["stripe_webhook_secret"]),
        "paypal_set": bool(pay["paypal_client_id"] and pay["paypal_secret"]),
        "paypal_client_id_last4": pay["paypal_client_id"][-4:] or None,
        "paypal_sandbox": pay["paypal_sandbox"],
    }

@api.get("/admin/payment-settings")
async def admin_get_payment_settings(s: Dict[str, Any] = Depends(require_admin)):
    return _payment_settings_view(await get_settings())

@api.put("/admin/payment-settings")
async def admin_update_payment_settings(body: AdminPaymentSettingsUpdate, s: Dict[str, Any] = Depends(require_admin)):
    update: Dict[str, Any] = {}
    if body.upi_vpa is not None:
        update["upi_vpa"] = body.upi_vpa.strip()
    if body.upi_payee_name is not None:
        update["upi_payee_name"] = body.upi_payee_name.strip()
    if body.clear_upi_qr_image_url:
        update["upi_qr_image_url"] = None
    elif body.upi_qr_image_url is not None:
        update["upi_qr_image_url"] = body.upi_qr_image_url
    if body.clear_stripe_secret_key:
        update["stripe_secret_key"] = ""
    elif body.stripe_secret_key:
        if not body.stripe_secret_key.strip().startswith("sk_"):
            raise HTTPException(
                400,
                "That doesn't look like a Stripe secret key (it should start with sk_). "
                "Use the Secret key from your Stripe dashboard, not the Publishable key.",
            )
        update["stripe_secret_key"] = body.stripe_secret_key.strip()
    if body.clear_stripe_webhook_secret:
        update["stripe_webhook_secret"] = ""
    elif body.stripe_webhook_secret:
        update["stripe_webhook_secret"] = body.stripe_webhook_secret.strip()
    if body.clear_paypal:
        update.update({"paypal_client_id": "", "paypal_secret": "", "paypal_sandbox": False})
    elif body.paypal_client_id or body.paypal_secret:
        client_id, secret = (body.paypal_client_id or "").strip(), (body.paypal_secret or "").strip()
        if not client_id or not secret:
            raise HTTPException(400, "Enter both the PayPal client ID and the secret")
        try:
            await plan_payments.PayPal(client_id, secret, body.paypal_sandbox).check_keys()
        except plan_payments.PayPalError as exc:
            raise HTTPException(400, str(exc))
        update.update({"paypal_client_id": client_id, "paypal_secret": secret, "paypal_sandbox": body.paypal_sandbox})
    if update:
        await db.settings.update_one({"id": "global"}, {"$set": update})
    return _payment_settings_view(await get_settings())

class AdminSupportSettingsUpdate(BaseModel):
    whatsapp_number: Optional[str] = None  # E.164, e.g. +919876543210
    email: Optional[str] = None

@api.get("/admin/support-settings")
async def admin_get_support_settings(s: Dict[str, Any] = Depends(require_admin)):
    return _support_settings(await get_settings())

@api.put("/admin/support-settings")
async def admin_update_support_settings(body: AdminSupportSettingsUpdate, s: Dict[str, Any] = Depends(require_admin)):
    update: Dict[str, Any] = {}
    if body.whatsapp_number is not None:
        number = body.whatsapp_number.strip()
        if number and not re.match(r"^\+?\d{7,15}$", number):
            raise HTTPException(400, "WhatsApp number should be digits only, optionally starting with +")
        update["support_whatsapp_number"] = number
    if body.email is not None:
        email = body.email.strip()
        if email and not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", email):
            raise HTTPException(400, "Invalid email address")
        update["support_email"] = email
    if update:
        await db.settings.update_one({"id": "global"}, {"$set": update})
    return _support_settings(await get_settings())

@api.get("/admin/domain-requests")
async def admin_list_domain_requests(
    status: Optional[str] = None, q: Optional[str] = None, limit: int = 50, offset: int = 0,
    s: Dict[str, Any] = Depends(require_admin),
):
    query: Dict[str, Any] = {"status": status} if status else {}
    if q and q.strip():
        query["$or"] = await admin_tools.seller_or(q, "domain", "note", "admin_notes")
    limit = max(1, min(limit, 200))
    offset = max(0, offset)
    total = await db.domain_requests.count_documents(query)
    cursor = db.domain_requests.find(query, {"_id": 0}).sort("created_at", -1).skip(offset).limit(limit)
    requests = await cursor.to_list(limit)
    seller_ids = list({r["seller_id"] for r in requests})
    sellers = await db.users.find(
        {"id": {"$in": seller_ids}}, {"_id": 0, "id": 1, "mobile_number": 1, "handle": 1}
    ).to_list(len(seller_ids))
    seller_by_id = {s["id"]: s for s in sellers}
    for r in requests:
        seller = seller_by_id.get(r["seller_id"])
        r["seller_mobile_number"] = seller["mobile_number"] if seller else None
        r["seller_handle"] = seller.get("handle") if seller else None
    return {"total": total, "items": requests}

class AdminDomainRequestAction(BaseModel):
    admin_notes: Optional[str] = None

@api.post("/admin/domain-requests/{request_id}/activate")
async def admin_activate_domain_request(request_id: str, body: AdminDomainRequestAction, s: Dict[str, Any] = Depends(require_admin)):
    """Call once the DNS records are in place and `gcloud run domain-mappings
    describe` shows the mapping as Ready -- records the domain against the
    seller's account. Does not itself configure DNS or Cloud Run; see the
    admin screen's instructions for those manual steps."""
    req = await db.domain_requests.find_one({"id": request_id}, {"_id": 0})
    if not req:
        raise HTTPException(404, "Domain request not found")
    if req["status"] != "pending":
        raise HTTPException(400, f"Request is already {req['status']}")
    update: Dict[str, Any] = {"status": "active", "resolved_at": now_iso()}
    if body.admin_notes is not None:
        update["admin_notes"] = body.admin_notes.strip() or None
    await db.domain_requests.update_one({"id": request_id}, {"$set": update})
    await db.users.update_one({"id": req["seller_id"]}, {"$set": {"custom_domain": req["domain"]}})
    return {"ok": True}

@api.post("/admin/domain-requests/{request_id}/reject")
async def admin_reject_domain_request(request_id: str, body: AdminDomainRequestAction, s: Dict[str, Any] = Depends(require_admin)):
    update: Dict[str, Any] = {"status": "rejected", "resolved_at": now_iso()}
    if body.admin_notes is not None:
        update["admin_notes"] = body.admin_notes.strip() or None
    res = await db.domain_requests.update_one({"id": request_id, "status": "pending"}, {"$set": update})
    if res.matched_count == 0:
        raise HTTPException(404, "Pending domain request not found")
    return {"ok": True}

@api.post("/admin/domain-requests/{request_id}/remove")
async def admin_remove_domain_mapping(request_id: str, body: AdminDomainRequestAction, s: Dict[str, Any] = Depends(require_admin)):
    """Tears down a previously-activated mapping -- e.g. the seller cancelled,
    or the domain stopped resolving. Only clears the user's custom_domain if
    it still matches this request's domain, so removing a stale/superseded
    request never clobbers a newer active mapping."""
    req = await db.domain_requests.find_one({"id": request_id}, {"_id": 0})
    if not req:
        raise HTTPException(404, "Domain request not found")
    if req["status"] != "active":
        raise HTTPException(400, f"Only an active mapping can be removed (this one is {req['status']})")
    update: Dict[str, Any] = {"status": "removed", "removed_at": now_iso()}
    if body.admin_notes is not None:
        update["admin_notes"] = body.admin_notes.strip() or None
    await db.domain_requests.update_one({"id": request_id}, {"$set": update})
    await db.users.update_one({"id": req["seller_id"], "custom_domain": req["domain"]}, {"$set": {"custom_domain": None}})
    return {"ok": True}

class AdminNotificationIn(BaseModel):
    text: str
    priority: str  # "critical" | "standard"
    audience_type: str  # "all" | "plan" | "sellers"
    audience_plan: Optional[str] = None
    audience_seller_ids: List[str] = []

@api.post("/admin/notifications")
async def admin_send_notification(body: AdminNotificationIn, s: Dict[str, Any] = Depends(require_admin)):
    if not body.text.strip():
        raise HTTPException(400, "Message text is required")
    if body.priority not in ("critical", "standard"):
        raise HTTPException(400, "priority must be 'critical' or 'standard'")
    if body.audience_type == "plan":
        if not body.audience_plan or body.audience_plan not in await plan_store.catalogue(db, include_inactive=True):
            raise HTTPException(400, "audience_plan must be a known plan key")
        recipient_count = await db.users.count_documents({"subscription.plan": body.audience_plan, **REAL_SELLERS})
    elif body.audience_type == "sellers":
        seller_ids = list(dict.fromkeys(body.audience_seller_ids))  # dedupe, keep order
        if not seller_ids:
            raise HTTPException(400, "Select at least one seller")
        recipient_count = await db.users.count_documents({"id": {"$in": seller_ids}})
    elif body.audience_type == "all":
        seller_ids = []
        recipient_count = await db.users.count_documents(REAL_SELLERS)
    else:
        raise HTTPException(400, "audience_type must be 'all', 'plan', or 'sellers'")
    doc = {
        "id": gen_id(),
        "text": body.text.strip(),
        "priority": body.priority,
        "audience_type": body.audience_type,
        "audience_plan": body.audience_plan if body.audience_type == "plan" else None,
        "audience_seller_ids": seller_ids if body.audience_type == "sellers" else [],
        "active": True,
        "created_at": now_iso(),
        "recipient_count": recipient_count,
    }
    await db.notifications.insert_one(dict(doc))
    return doc

@api.get("/admin/notifications")
async def admin_list_notifications(
    q: Optional[str] = None, limit: int = 50, offset: int = 0, s: Dict[str, Any] = Depends(require_admin)
):
    # Automatic expiry reminders are left out: they'd bury what the team wrote.
    query: Dict[str, Any] = {"system_key": {"$exists": False}}
    if q and q.strip():
        query["text"] = {"$regex": re.escape(q.strip()), "$options": "i"}
    limit = max(1, min(limit, 200))
    offset = max(0, offset)
    total = await db.notifications.count_documents(query)
    notifications = await db.notifications.find(query, {"_id": 0}).sort("created_at", -1).skip(offset).limit(limit).to_list(limit)
    for n in notifications:
        n["read_count"] = await db.notification_reads.count_documents({"notification_id": n["id"], "read_at": {"$ne": None}})
    return {"total": total, "items": notifications}

@api.delete("/admin/notifications/{notification_id}")
async def admin_retract_notification(notification_id: str, s: Dict[str, Any] = Depends(require_admin)):
    """Stops showing this notification to anyone who hasn't already loaded
    it -- for fixing a mistaken send. It was already pushed, so this can't
    un-notify someone who's seen it; use it for typos/wrong-audience sends."""
    res = await db.notifications.update_one({"id": notification_id}, {"$set": {"active": False}})
    if res.matched_count == 0:
        raise HTTPException(404, "Notification not found")
    return {"ok": True}

# ---------- Admin: seller management ----------
def _extract_storage_key(image_url: Optional[str]) -> Optional[str]:
    """Reverse of build_public_url: pull the storage key back out of a proxy
    URL (/api/images?key=...), if that's what we're looking at."""
    if not image_url or "/api/images?key=" not in image_url:
        return None
    from urllib.parse import unquote, urlsplit, parse_qs

    qs = parse_qs(urlsplit(image_url).query)
    values = qs.get("key")
    return unquote(values[0]) if values else None

async def _delete_seller_images(seller_id: str, shop: Dict[str, Any]) -> None:
    """Best-effort: delete every image a seller owns from the configured
    storage backend. Failures are logged, not raised -- a seller record
    should still be deletable even if one stale/already-gone file 404s."""
    store = get_storage()
    keys = set()
    for field in ("logo_url", "banner_url", "header_image_url"):
        key = _extract_storage_key(shop.get(field))
        if key:
            keys.add(key)
    products = await db.products.find({"seller_id": seller_id}, {"_id": 0, "image_urls": 1}).to_list(10000)
    for p in products:
        for url in p.get("image_urls") or []:
            key = _extract_storage_key(url)
            if key:
                keys.add(key)
    for key in keys:
        try:
            await asyncio.to_thread(store.delete, key)
        except Exception:
            logger.warning(f"could not delete storage key {key} while deleting seller {seller_id}", exc_info=True)

async def _delete_seller_account(user: Dict[str, Any], images: bool = True) -> None:
    """The actual delete cascade, shared by the admin delete endpoint and the
    seller's own self-service delete: products, groups, orders, visitors,
    uploaded images, the OTP record, and the account itself. Irreversible."""
    seller_id = user["id"]
    if images:
        await _delete_seller_images(seller_id, user.get("shop") or {})
    await db.products.delete_many({"seller_id": seller_id})
    await db.groups.delete_many({"seller_id": seller_id})
    await db.orders.delete_many({"seller_id": seller_id})
    await db.visitors.delete_many({"seller_id": seller_id})
    for name in ("team_members", "team_invites", "discounts", "reviews", "push_tokens", "shop_views",
                 "counters", "notification_reads"):
        await db[name].delete_many({"seller_id": seller_id})
    await db.otp_codes.delete_one({"mobile_number": user["mobile_number"]})
    await db.users.delete_one({"id": seller_id})

# Leaves out shops the team prepared that have no seller yet (prepared_shops.py),
# and the one for app store reviewers (demo_shop.py).
REAL_SELLERS = {"prepared": {"$ne": True}, "demo": {"$ne": True}}

def _seller_summary(user: Dict[str, Any], catalogue: Dict[str, Any]) -> Dict[str, Any]:
    plan_key = (user.get("subscription") or {}).get("plan", plans.FREE)
    plan = catalogue.get(plan_key) or plans.get_plan(plan_key)
    return {
        "id": user["id"],
        "mobile_number": user["mobile_number"],
        "handle": user.get("handle"),
        "shop_title": (user.get("shop") or {}).get("title") or "",
        "created_at": user.get("created_at"),
        "subscription": entitlement.compute_status(user, plan),
        "is_suspended": bool(user.get("is_suspended")),
        "shop_paused": bool(user.get("shop_paused")),
        "has_pin": bool(user.get("pin_hash")),
        "last_seen_at": user.get("last_seen_at"),
    }

@api.get("/admin/sellers")
async def admin_list_sellers(
    q: Optional[str] = None, plan: Optional[str] = None, expiring_within_days: Optional[int] = None,
    suspended: Optional[bool] = None, paused: Optional[bool] = None,
    ended_days: Optional[int] = None, limit: int = 50, offset: int = 0, s: Dict[str, Any] = Depends(require_admin),
):
    """`plan`, `expiring_within_days`, and `suspended` back the admin
    dashboard's drill-down links (tap "Standard: 12 sellers", or "Expiring
    in 30 days: 4 sellers", and land here pre-filtered) -- plain filters on
    top of the normal search."""
    query: Dict[str, Any] = dict(REAL_SELLERS)
    if q:
        query["$or"] = [
            {"mobile_number": {"$regex": re.escape(q), "$options": "i"}},
            {"handle": {"$regex": re.escape(q), "$options": "i"}},
            {"shop.title": {"$regex": re.escape(q), "$options": "i"}},
        ]
    if plan:
        query["subscription.plan"] = plan
    if suspended is not None:
        query["is_suspended"] = suspended
    if paused is not None:
        query["shop_paused"] = paused
    if expiring_within_days is not None:
        now = datetime.now(timezone.utc)
        cutoff = (now + timedelta(days=expiring_within_days)).isoformat()
        query["subscription.status"] = {"$in": [entitlement.ACTIVE, entitlement.GRACE_PERIOD]}
        query["subscription.period_end"] = {"$ne": None, "$gte": now.isoformat(), "$lte": cutoff}
    order = ("created_at", -1)
    if ended_days is not None:  # dormant accounts: plan ended at least this long ago, longest first
        cutoff = (datetime.now(timezone.utc) - timedelta(days=max(0, ended_days))).isoformat()
        query["subscription.period_end"] = {"$ne": None, "$lte": cutoff}
        order = ("subscription.period_end", 1)
    limit = max(1, min(limit, 200))
    total = await db.users.count_documents(query)
    cur = db.users.find(query, {"_id": 0}).sort(*order).skip(max(0, offset)).limit(limit)
    sellers = await cur.to_list(limit)
    catalogue = await plan_store.catalogue(db, include_inactive=True)
    return {"total": total, "sellers": [_seller_summary(u, catalogue) for u in sellers]}

@api.get("/admin/sellers/{seller_id}")
async def admin_get_seller(seller_id: str, s: Dict[str, Any] = Depends(require_admin)):
    user = await db.users.find_one({"id": seller_id}, {"_id": 0})
    if not user:
        raise HTTPException(404, "Seller not found")
    counts = {
        "products": await db.products.count_documents({"seller_id": seller_id}),
        "groups": await db.groups.count_documents({"seller_id": seller_id}),
        "orders": await db.orders.count_documents({"seller_id": seller_id}),
        "visitors": await db.visitors.count_documents({"seller_id": seller_id}),
    }
    catalogue = await plan_store.catalogue(db, include_inactive=True)
    return {**_seller_summary(user, catalogue), "shop": sign_shop(dict(user.get("shop", {}))), "counts": counts}

class AdminPlanOverride(BaseModel):
    plan: str
    days: Optional[int] = None  # defaults to the plan's own trial length, or 365 for a paid plan

@api.put("/admin/sellers/{seller_id}/subscription")
async def admin_set_seller_subscription(
    seller_id: str, body: AdminPlanOverride, s: Dict[str, Any] = Depends(require_admin)
):
    """Manually grant/change a seller's plan -- e.g. to comp an account, or fix
    one up after a support issue. Gated by the admin PIN, not by APP_ENV: this
    is a legitimate platform-operator action, unlike POST /billing/dev/subscribe
    which is a testing shortcut disabled outright in production."""
    user = await db.users.find_one({"id": seller_id}, {"_id": 0})
    if not user:
        raise HTTPException(404, "Seller not found")
    if body.plan not in await plan_store.catalogue(db, include_inactive=True):
        raise HTTPException(400, f"Unknown plan: {body.plan}")
    plan = await plan_store.live_plan_or_default(db, body.plan)
    default_days = plan["duration_days"] if plan.get("is_free") else 365
    days = body.days if body.days is not None else default_days
    period_end_iso = (datetime.now(timezone.utc) + timedelta(days=days)).isoformat() if days else None
    await _apply_subscription(
        seller_id, plan=body.plan, source="admin", store_ref=f"admin-{gen_id()}",
        product_id=f"admin_{body.plan}", period_end_iso=period_end_iso,
    )
    updated = await db.users.find_one({"id": seller_id}, {"_id": 0})
    return await _status_for(updated)

class AdminExtendRequest(BaseModel):
    days: int  # added on top of the later of (current period_end, now) -- never shortens a period

@api.post("/admin/sellers/{seller_id}/extend")
async def admin_extend_seller(seller_id: str, body: AdminExtendRequest, s: Dict[str, Any] = Depends(require_admin)):
    """Push a seller's current plan/trial out by N days without changing which
    plan they're on -- e.g. extending a Free trial for someone still deciding,
    or comping a paid seller extra time after a support issue. Distinct from
    PUT .../subscription, which sets an absolute plan+duration; this only ever
    adds time to what they already have."""
    if body.days <= 0:
        raise HTTPException(400, "days must be positive")
    user = await db.users.find_one({"id": seller_id}, {"_id": 0})
    if not user:
        raise HTTPException(404, "Seller not found")
    sub = user.get("subscription") or entitlement.new_free_trial_subscription()
    current_end = datetime.fromisoformat(sub["period_end"]) if sub.get("period_end") else datetime.now(timezone.utc)
    base = max(current_end, datetime.now(timezone.utc))
    new_period_end = (base + timedelta(days=body.days)).isoformat()
    await db.users.update_one(
        {"id": seller_id},
        {"$set": {
            "subscription.period_end": new_period_end,
            "subscription.status": entitlement.ACTIVE,
            "subscription.updated_at": now_iso(),
        }},
    )
    updated = await db.users.find_one({"id": seller_id}, {"_id": 0})
    return await _status_for(updated)

class AdminSuspendRequest(BaseModel):
    suspended: bool

@api.put("/admin/sellers/{seller_id}/suspend")
async def admin_suspend_seller(seller_id: str, body: AdminSuspendRequest, s: Dict[str, Any] = Depends(require_admin)):
    """Blocks a seller's app access and storefront outright, independent of
    their plan/billing -- for abuse/policy issues, where you want them locked
    out immediately without touching their subscription at all. Reversible,
    unlike delete."""
    res = await db.users.update_one({"id": seller_id}, {"$set": {"is_suspended": body.suspended}})
    if res.matched_count == 0:
        raise HTTPException(404, "Seller not found")
    return {"ok": True, "is_suspended": body.suspended}

@api.post("/admin/sellers/{seller_id}/reset-pin")
async def admin_reset_seller_pin(seller_id: str, s: Dict[str, Any] = Depends(require_admin)):
    """Clears a seller's app-unlock PIN so they can set a new one. The app's
    PIN-lock screen checks for this on load and redirects straight to PIN
    setup -- no need for the seller to log out and OTP back in first."""
    res = await db.users.update_one({"id": seller_id}, {"$set": {"pin_hash": None}})
    if res.matched_count == 0:
        raise HTTPException(404, "Seller not found")
    return {"ok": True}

class AdminDeleteSellerConfirm(BaseModel):
    confirm_mobile_number: str  # must match the seller's own number -- cheap guardrail against deleting the wrong row

@api.delete("/admin/sellers/{seller_id}")
async def admin_delete_seller(seller_id: str, body: AdminDeleteSellerConfirm, s: Dict[str, Any] = Depends(require_admin)):
    """Fully removes a seller: their account, catalog, orders, visitors, and
    uploaded images, and frees up their mobile number for a fresh signup.
    Irreversible -- there is no soft-delete/undo."""
    user = await db.users.find_one({"id": seller_id}, {"_id": 0})
    if not user:
        raise HTTPException(404, "Seller not found")
    if body.confirm_mobile_number.strip() != user["mobile_number"]:
        raise HTTPException(400, "confirm_mobile_number does not match this seller's number")
    await _delete_seller_account(user)
    return {"ok": True}

@api.get("/admin/stats")
async def admin_stats(s: Dict[str, Any] = Depends(require_admin)):
    total_sellers = await db.users.count_documents(REAL_SELLERS)
    catalogue = await plan_store.catalogue(db, include_inactive=True)
    plan_counts = {}
    for key in catalogue:
        plan_counts[key] = await db.users.count_documents({"subscription.plan": key, **REAL_SELLERS})
    week_ago = (datetime.now(timezone.utc) - timedelta(days=7)).isoformat()
    # Listed-price estimate, not actual collected revenue: ignores any
    # coupon discount actually applied, any admin-comped (source="admin")
    # sellers paying nothing, and mid-cycle plan changes. Good enough for a
    # dashboard number, not for accounting.
    estimated_mrr_inr = sum(
        plan_counts[key] * plan["price_inr_month"]
        for key, plan in catalogue.items() if not plan.get("is_free")
    )
    now = datetime.now(timezone.utc)
    expiring_cutoff = (now + timedelta(days=30)).isoformat()
    expiring_within_30_days = await db.users.count_documents({
        "subscription.status": {"$in": [entitlement.ACTIVE, entitlement.GRACE_PERIOD]},
        "subscription.period_end": {"$ne": None, "$gte": now.isoformat(), "$lte": expiring_cutoff},
    })
    stats = {
        "total_sellers": total_sellers,
        "sellers_by_plan": plan_counts,
        "new_sellers_last_7_days": await db.users.count_documents({"created_at": {"$gte": week_ago}, **REAL_SELLERS}),
        "total_products": await db.products.count_documents({}),
        "total_orders": await db.orders.count_documents({}),
        "sellers_with_handle": await db.users.count_documents({"handle": {"$ne": None}, **REAL_SELLERS}),
        "suspended_sellers": await db.users.count_documents({"is_suspended": True}),
        "paused_shops": await db.users.count_documents({"shop_paused": True, **REAL_SELLERS}),
        "prepared_shops": await db.users.count_documents({"prepared": True}),
        "estimated_mrr_inr": estimated_mrr_inr,
        "expiring_within_30_days": expiring_within_30_days,
        "plan_ended": await db.users.count_documents({"subscription.period_end": {"$ne": None, "$lte": now.isoformat()}, **REAL_SELLERS}),
        "pending_payment_requests": await db.payment_requests.count_documents({"status": "pending"}),
        "pending_domain_requests": await db.domain_requests.count_documents({"status": "pending"}),
        "active_custom_domains": await db.domain_requests.count_documents({"status": "active"}),
    }
    if s["_admin"]["role"] == "support":
        for field in ("estimated_mrr_inr", "pending_payment_requests"):
            del stats[field]
    return stats

# ---------- Billing (Apple / Google Play subscriptions) ----------
# Not currently wired into the app -- UPI/Stripe (further down) are the
# active billing paths for now. Kept in the codebase so IAP can be turned
# back on later without rebuilding this verification/webhook plumbing: once
# a store product purchase comes in, the app verifies it against this
# backend (so a jailbroken/sideloaded client can't just claim a plan), and
# the store's own webhook keeps it in sync afterwards (renewals,
# cancellations, refunds) without the app needing to be open.

class AppleVerifyRequest(BaseModel):
    signed_transaction: str  # StoreKit2 Transaction.jwsRepresentation

class GoogleVerifyRequest(BaseModel):
    purchase_token: str

async def _apply_subscription(user_id: str, *, plan: str, source: str, store_ref: str, product_id: str,
                               period_end_iso: Optional[str], status: str = entitlement.ACTIVE) -> None:
    sub = {
        "plan": plan,
        "status": status,
        "period_end": period_end_iso,
        "source": source,
        "product_id": product_id,
        "store_ref": store_ref,
        "auto_renew": status == entitlement.ACTIVE,
        "updated_at": now_iso(),
    }
    await db.users.update_one({"id": user_id}, {"$set": {"subscription": sub}})

async def _grant_paid_year(user_id: str, *, plan: str, source: str, payment_ref: str) -> bool:
    """Apply one year of a paid plan for one payment, exactly once.

    Renewing the plan a seller is already on adds the year to the time they have
    left; switching plans starts a new year today. Returns False if this payment
    was already applied. The payment is recorded in the same write as the plan,
    so a retry can neither double-apply it nor lose it.
    """
    for _ in range(5):
        user = await db.users.find_one({"id": user_id}, {"_id": 0, "subscription": 1, "applied_payments": 1})
        if not user:
            raise HTTPException(404, "Seller not found")
        sub = user.get("subscription") or {}
        if payment_ref in (user.get("applied_payments") or []) or sub.get("store_ref") == payment_ref:
            return False
        now = datetime.now(timezone.utc)
        start = now
        renewing = sub.get("plan") == plan and sub.get("status") in (entitlement.ACTIVE, entitlement.GRACE_PERIOD)
        if renewing and sub.get("period_end"):
            start = max(now, datetime.fromisoformat(sub["period_end"]))
        open_ended = renewing and not sub.get("period_end")
        res = await db.users.update_one(
            {
                "id": user_id,
                "applied_payments": {"$ne": payment_ref},
                "subscription.updated_at": sub.get("updated_at"),
            },
            {
                "$set": {"subscription": {
                    "plan": plan,
                    "status": entitlement.ACTIVE,
                    "period_end": None if open_ended else (start + timedelta(days=365)).isoformat(),
                    "source": source,
                    "product_id": f"{source}_{plan}",
                    "store_ref": payment_ref,
                    "auto_renew": False,
                    "updated_at": now_iso(),
                }},
                "$push": {"applied_payments": payment_ref},
            },
        )
        if res.matched_count:
            return True
    raise HTTPException(409, "This account is being updated. Try again.")

async def _status_for(user: Dict[str, Any]) -> Dict[str, Any]:
    """entitlement.compute_status(), using the seller's plan as the admin's
    dashboard currently has it configured (price, product limit, extras) --
    see plan_store.py -- rather than plans.py's static built-in defaults."""
    plan_key = (user.get("subscription") or {}).get("plan", plans.FREE)
    status = entitlement.compute_status(user, await plan_store.live_plan_or_default(db, plan_key))
    if user.get("prepared"):  # limits start with the seller
        status["product_limit"] = None
    return status

@api.get("/billing/plans")
async def billing_plans():
    return await plan_store.catalogue(db)

@api.get("/billing/me")
async def billing_me(user=Depends(current_user)):
    await plan_payments.settle_for(user["id"])
    user = await db.users.find_one({"id": user["id"]}, {"_id": 0}) or user
    status = await _status_for(user)
    # Which way of paying to show first. The seller can switch.
    status["pays_in"] = "INR" if re.match(r"^(?:\+91)?\d{10}$", user["mobile_number"]) else "USD"
    status["unsettled"] = await plan_payments.unsettled(user)
    # Tells the app whether it's safe to offer the dev-subscribe shortcut
    # below instead of a real store purchase -- see that endpoint's docstring.
    status["dev_mode"] = not config.IS_PRODUCTION
    return status

class DevSubscribeRequest(BaseModel):
    plan: str

@api.post("/billing/dev/subscribe")
async def dev_subscribe(body: DevSubscribeRequest, user=Depends(current_user)):
    """Instantly grants a plan with no payment at all, so the Plans & Billing
    screen and its enforcement can be tested end-to-end without a real UPI/
    Stripe payment (or, if IAP is wired back in later, an App Store/Play
    purchase).

    Hard-blocked outside development: this bypasses payment entirely, so it
    must never be reachable once APP_ENV=production, however this endpoint
    might get called -- there is no "trust the client" version of this check.
    """
    if config.IS_PRODUCTION:
        raise HTTPException(403, "Not available in production")
    plan = await plan_store.live_plan_or_default(db, body.plan)
    if body.plan not in await plan_store.catalogue(db, include_inactive=True):
        raise HTTPException(400, f"Unknown plan: {body.plan}")

    duration_days = plan["duration_days"] if plan.get("is_free") else 365
    period_end_iso = (datetime.now(timezone.utc) + timedelta(days=duration_days)).isoformat()

    await _apply_subscription(
        user["id"], plan=body.plan, source="dev", store_ref=f"dev-{gen_id()}",
        product_id=f"dev_{body.plan}", period_end_iso=period_end_iso,
    )
    updated = await db.users.find_one({"id": user["id"]}, {"_id": 0})
    status = await _status_for(updated)
    status["dev_mode"] = True
    return status

@api.post("/billing/apple/verify")
async def apple_verify(body: AppleVerifyRequest, user=Depends(current_user)):
    try:
        decoded = apple_iap.decode_and_verify(body.signed_transaction)
        info = apple_iap.extract_transaction_info(decoded)
    except ValueError as exc:
        raise HTTPException(400, f"Could not verify Apple transaction: {exc}")

    plan_key = plans.plan_from_store_product_id(info["product_id"] or "")
    if not plan_key:
        raise HTTPException(400, f"Unrecognised product ID: {info['product_id']}")
    if info.get("revocation_date_ms"):
        raise HTTPException(400, "This transaction was refunded/revoked by Apple")

    period_end_iso = None
    if info.get("expires_at_ms"):
        period_end_iso = datetime.fromtimestamp(info["expires_at_ms"] / 1000, tz=timezone.utc).isoformat()

    await _apply_subscription(
        user["id"],
        plan=plan_key,
        source="apple",
        store_ref=info["original_transaction_id"],
        product_id=info["product_id"],
        period_end_iso=period_end_iso,
    )
    updated = await db.users.find_one({"id": user["id"]}, {"_id": 0})
    return entitlement.compute_status(updated)

@api.post("/billing/google/verify")
async def google_verify(body: GoogleVerifyRequest, user=Depends(current_user)):
    try:
        raw = await asyncio.to_thread(google_play.fetch_subscription, body.purchase_token)
        info = google_play.extract_subscription_info(raw)
    except Exception as exc:
        raise HTTPException(400, f"Could not verify Google Play purchase: {exc}")

    plan_key = plans.plan_from_store_product_id(info["product_id"] or "")
    if not plan_key:
        raise HTTPException(400, f"Unrecognised product ID: {info['product_id']}")
    if info["state"] not in ("SUBSCRIPTION_STATE_ACTIVE", "SUBSCRIPTION_STATE_IN_GRACE_PERIOD"):
        raise HTTPException(400, f"Subscription is not active (state: {info['state']})")

    await _apply_subscription(
        user["id"],
        plan=plan_key,
        source="google",
        store_ref=body.purchase_token,
        product_id=info["product_id"],
        period_end_iso=info.get("expiry_time"),
    )
    updated = await db.users.find_one({"id": user["id"]}, {"_id": 0})
    return entitlement.compute_status(updated)

# Apple notification types that mean the subscription is (still) usable, vs
# ones that mean it should stop being. See Apple's App Store Server
# Notifications V2 reference for the full list; anything not named here is
# logged and otherwise ignored rather than guessed at.
_APPLE_ACTIVE_NOTIFICATIONS = {"SUBSCRIBED", "DID_RENEW", "DID_CHANGE_RENEWAL_STATUS"}
_APPLE_INACTIVE_NOTIFICATIONS = {"EXPIRED", "REFUND", "REVOKE", "GRACE_PERIOD_EXPIRED"}

@api.post("/billing/apple/notifications")
async def apple_notifications(request: Request):
    """App Store Server Notifications V2 webhook. Configure this URL (ending in
    this path) in App Store Connect -> your app -> App Information -> App Store
    Server Notifications. No auth header is sent by Apple; trust comes entirely
    from the JWS signature, verified below."""
    body = await request.json()
    try:
        envelope = apple_iap.decode_and_verify(body["signedPayload"])
        transaction = apple_iap.decode_and_verify(envelope["data"]["signedTransactionInfo"])
    except (KeyError, ValueError) as exc:
        raise HTTPException(400, f"Invalid notification: {exc}")

    notification_type = envelope.get("notificationType", "")
    original_transaction_id = transaction.get("originalTransactionId")
    user = await db.users.find_one(
        {"subscription.store_ref": original_transaction_id, "subscription.source": "apple"}, {"_id": 0, "id": 1}
    )
    if not user:
        logger.warning(f"apple notification for unknown transaction {original_transaction_id}")
        return {"ok": True}

    if notification_type in _APPLE_ACTIVE_NOTIFICATIONS:
        info = apple_iap.extract_transaction_info(transaction)
        plan_key = plans.plan_from_store_product_id(info["product_id"] or "") or plans.FREE
        period_end_iso = None
        if info.get("expires_at_ms"):
            period_end_iso = datetime.fromtimestamp(info["expires_at_ms"] / 1000, tz=timezone.utc).isoformat()
        await _apply_subscription(
            user["id"], plan=plan_key, source="apple", store_ref=original_transaction_id,
            product_id=info["product_id"], period_end_iso=period_end_iso,
        )
    elif notification_type in _APPLE_INACTIVE_NOTIFICATIONS:
        await db.users.update_one(
            {"id": user["id"]}, {"$set": {"subscription.status": entitlement.EXPIRED, "subscription.updated_at": now_iso()}}
        )
    else:
        logger.info(f"apple notification {notification_type} received, no status change applied")
    return {"ok": True}

_GOOGLE_ACTIVE_STATES = {"SUBSCRIPTION_STATE_ACTIVE"}
_GOOGLE_GRACE_STATES = {"SUBSCRIPTION_STATE_IN_GRACE_PERIOD"}

@api.post("/billing/google/notifications")
async def google_notifications(request: Request):
    """Real-Time Developer Notifications webhook, delivered as a Pub/Sub push
    message. Configure a Pub/Sub topic in Play Console -> Monetization setup,
    and point its push subscription at this URL."""
    envelope = await request.json()
    try:
        message = envelope["message"]
        payload = json.loads(base64.b64decode(message["data"]))
    except (KeyError, ValueError) as exc:
        raise HTTPException(400, f"Invalid Pub/Sub envelope: {exc}")

    sub_notification = payload.get("subscriptionNotification")
    if not sub_notification:
        return {"ok": True}  # e.g. a one-time testNotification

    purchase_token = sub_notification["purchaseToken"]
    try:
        raw = await asyncio.to_thread(google_play.fetch_subscription, purchase_token)
        info = google_play.extract_subscription_info(raw)
    except Exception:
        logger.exception("could not verify Google Play notification against the Play Developer API")
        return {"ok": True}

    user = await db.users.find_one(
        {"subscription.store_ref": purchase_token, "subscription.source": "google"}, {"_id": 0, "id": 1}
    )
    if not user:
        logger.warning(f"google notification for unknown purchase token {purchase_token}")
        return {"ok": True}

    plan_key = plans.plan_from_store_product_id(info["product_id"] or "") or plans.FREE
    if info["state"] in _GOOGLE_ACTIVE_STATES:
        status = entitlement.ACTIVE
    elif info["state"] in _GOOGLE_GRACE_STATES:
        status = entitlement.GRACE_PERIOD
    else:
        status = entitlement.EXPIRED
    await _apply_subscription(
        user["id"], plan=plan_key, source="google", store_ref=purchase_token,
        product_id=info["product_id"], period_end_iso=info.get("expiry_time"), status=status,
    )
    return {"ok": True}

# ---------- Admin: plan catalogue ----------
# See plan_store.py -- plans are DB-backed and admin-editable (price, product
# limit, free-trial length, extras), and the admin can add entirely new
# plans here too. These endpoints are the only way to change them; the app
# and UPI/Stripe billing below always read the live catalogue.

class AdminPlanIn(BaseModel):
    name: str
    product_limit: Optional[int] = None
    duration_days: Optional[int] = None  # only meaningful for the free/trial plan
    price_inr_month: int = 0
    price_inr_year: int = 0
    price_usd_month: float = 0
    price_usd_year: float = 0
    extras: List[str] = []
    is_free: bool = False
    active: bool = True

@api.get("/admin/plans")
async def admin_list_plans(s: Dict[str, Any] = Depends(require_admin)):
    return await plan_store.catalogue(db, include_inactive=True)

@api.post("/admin/plans/{key}")
async def admin_create_plan(key: str, body: AdminPlanIn, s: Dict[str, Any] = Depends(require_admin)):
    key = key.strip().lower()
    if not re.fullmatch(r"[a-z][a-z0-9_]{1,29}", key):
        raise HTTPException(400, "Plan key must start with a letter and use only lowercase letters, digits, or _")
    await plan_store.ensure_seeded(db)
    if await db.subscription_plans.find_one({"key": key}):
        raise HTTPException(400, f"A plan with key {key!r} already exists")
    if body.is_free and await db.subscription_plans.find_one({"is_free": True}):
        raise HTTPException(400, "A free/trial plan already exists -- only one is allowed")
    doc = {**body.dict(), "key": key}
    await db.subscription_plans.insert_one(doc.copy())
    return doc

@api.put("/admin/plans/{key}")
async def admin_update_plan(key: str, body: AdminPlanIn, s: Dict[str, Any] = Depends(require_admin)):
    existing = await plan_store.get_plan(db, key)
    if not existing:
        raise HTTPException(404, "Plan not found")
    if body.is_free and not existing.get("is_free") and await db.subscription_plans.find_one({"is_free": True, "key": {"$ne": key}}):
        raise HTTPException(400, "A free/trial plan already exists -- only one is allowed")
    if existing.get("is_free") and not body.is_free:
        raise HTTPException(400, "The free/trial plan can't be changed to a paid plan -- create a new plan instead")
    doc = {**body.dict(), "key": key}
    await db.subscription_plans.update_one({"key": key}, {"$set": doc})
    return doc

@api.delete("/admin/plans/{key}")
async def admin_deactivate_plan(key: str, s: Dict[str, Any] = Depends(require_admin)):
    """Soft delete: stops the plan being offered for new signups/upgrades,
    but existing sellers already on it keep their current entitlement
    (plan_store.live_plan_or_default looks it up regardless of `active`), so
    deactivating never strands anyone mid-subscription. There is always
    exactly one free/trial plan, so it can't be deactivated."""
    existing = await plan_store.get_plan(db, key)
    if not existing:
        raise HTTPException(404, "Plan not found")
    if existing.get("is_free"):
        raise HTTPException(400, "The free/trial plan can't be deactivated")
    await db.subscription_plans.update_one({"key": key}, {"$set": {"active": False}})
    return {"ok": True}

@api.post("/admin/plans/{key}/reactivate")
async def admin_reactivate_plan(key: str, s: Dict[str, Any] = Depends(require_admin)):
    res = await db.subscription_plans.update_one({"key": key}, {"$set": {"active": True}})
    if res.matched_count == 0:
        raise HTTPException(404, "Plan not found")
    return {"ok": True}

# ---------- Admin: coupons ----------
# Discounts for the UPI/Stripe billing paths below. Coupons don't touch
# admin-granted plans (PUT .../subscription / extend) -- those already let
# the admin set any plan/duration directly, so a coupon there would just be
# a roundabout way to do the same thing.

class AdminCouponIn(BaseModel):
    discount_type: str  # "percent" | "fixed_inr" | "fixed_usd"
    discount_value: float
    applicable_plans: List[str] = []  # empty = valid for every paid plan
    max_redemptions: Optional[int] = None  # None = unlimited
    expires_at: Optional[str] = None  # ISO datetime; None = never
    active: bool = True

def _check_coupon_discount(body: AdminCouponIn) -> None:
    if body.discount_type not in ("percent", "fixed_inr", "fixed_usd"):
        raise HTTPException(400, "discount_type must be one of: percent, fixed_inr, fixed_usd")
    if body.discount_type == "percent" and not (0 < body.discount_value <= 100):
        raise HTTPException(400, "A percent discount must be between 0 and 100")
    if body.discount_value <= 0:
        raise HTTPException(400, "discount_value must be positive")

def _normalize_coupon_code(code: str) -> str:
    return code.strip().upper()

@api.get("/admin/coupons")
async def admin_list_coupons(s: Dict[str, Any] = Depends(require_admin)):
    return await db.coupons.find({}, {"_id": 0}).sort("created_at", -1).to_list(500)

@api.post("/admin/coupons/{code}")
async def admin_create_coupon(code: str, body: AdminCouponIn, s: Dict[str, Any] = Depends(require_admin)):
    code = _normalize_coupon_code(code)
    if not re.fullmatch(r"[A-Z0-9_-]{3,30}", code):
        raise HTTPException(400, "Coupon code must be 3-30 chars: letters, digits, _ or -")
    _check_coupon_discount(body)
    if await db.coupons.find_one({"code": code}):
        raise HTTPException(400, f"Coupon {code!r} already exists")
    doc = {**body.dict(), "code": code, "redeemed_count": 0, "created_at": now_iso()}
    await db.coupons.insert_one(doc.copy())
    return doc

@api.put("/admin/coupons/{code}")
async def admin_update_coupon(code: str, body: AdminCouponIn, s: Dict[str, Any] = Depends(require_admin)):
    code = _normalize_coupon_code(code)
    existing = await db.coupons.find_one({"code": code}, {"_id": 0})
    if not existing:
        raise HTTPException(404, "Coupon not found")
    _check_coupon_discount(body)
    doc = {**body.dict(), "code": code, "redeemed_count": existing["redeemed_count"], "created_at": existing["created_at"]}
    await db.coupons.update_one({"code": code}, {"$set": doc})
    return doc

@api.delete("/admin/coupons/{code}")
async def admin_delete_coupon(code: str, s: Dict[str, Any] = Depends(require_admin)):
    """Only removable while unused -- once redeemed at least once, deactivate
    it instead (PUT with active=false) so the discount a seller already got
    stays explainable in the coupon's own history."""
    code = _normalize_coupon_code(code)
    existing = await db.coupons.find_one({"code": code}, {"_id": 0})
    if not existing:
        raise HTTPException(404, "Coupon not found")
    if existing.get("redeemed_count", 0) > 0:
        raise HTTPException(400, "This coupon has already been redeemed -- deactivate it instead of deleting it")
    await db.coupons.delete_one({"code": code})
    return {"ok": True}

async def _validate_coupon(code: str, plan_key: str) -> Dict[str, Any]:
    coupon = await db.coupons.find_one({"code": _normalize_coupon_code(code)}, {"_id": 0})
    if not coupon or not coupon.get("active"):
        raise HTTPException(400, "Invalid or inactive coupon code")
    if coupon.get("expires_at") and datetime.now(timezone.utc) >= datetime.fromisoformat(coupon["expires_at"]):
        raise HTTPException(400, "This coupon has expired")
    if coupon.get("max_redemptions") is not None and coupon.get("redeemed_count", 0) >= coupon["max_redemptions"]:
        raise HTTPException(400, "This coupon has reached its redemption limit")
    applicable = coupon.get("applicable_plans") or []
    if applicable and plan_key not in applicable:
        raise HTTPException(400, "This coupon isn't valid for the selected plan")
    return coupon

def _apply_coupon_discount(amount: float, coupon: Dict[str, Any], currency: str) -> float:
    if coupon["discount_type"] == "percent":
        amount = amount * (1 - coupon["discount_value"] / 100)
    elif coupon["discount_type"] == f"fixed_{currency}":
        amount = amount - coupon["discount_value"]
    # A fixed discount in the other currency doesn't apply here -- treated as
    # not discounting this amount at all, rather than guessing an exchange rate.
    return max(0, round(amount, 2))

async def _redeem_coupon(code: str) -> None:
    await db.coupons.update_one({"code": _normalize_coupon_code(code)}, {"$inc": {"redeemed_count": 1}})

# ---------- Billing (alternative outside-app payment methods) ----------
# UPI (India) and Stripe (international) are the active billing paths for
# now -- see payments.py, plan_store.py, and config.py's "Alternative
# payment methods" section. Apple/Google IAP above is kept in the codebase
# but isn't wired into the app currently.

@api.get("/billing/payment-methods")
async def billing_payment_methods():
    """Tells the app which alternative payment methods are available, so it
    only offers ones that are actually configured."""
    pay = _payment_settings(await get_settings())
    return {
        "upi_available": bool(pay["upi_vpa"]), "stripe_available": bool(pay["stripe_secret_key"]),
        "paypal_available": bool(pay["paypal_client_id"] and pay["paypal_secret"]),
    }

@api.get("/billing/upi/details")
async def billing_upi_details(plan: str, coupon: Optional[str] = None, user=Depends(current_user)):
    if plan not in await plan_store.paid_plan_keys(db):
        raise HTTPException(400, f"Unknown plan: {plan}")
    plan_doc = await plan_store.live_plan_or_default(db, plan)
    amount_inr = plan_doc["price_inr_year"]
    applied_coupon = None
    if coupon:
        coupon_doc = await _validate_coupon(coupon, plan)
        amount_inr = _apply_coupon_discount(amount_inr, coupon_doc, "inr")
        applied_coupon = coupon_doc["code"]
    pay = _payment_settings(await get_settings())
    try:
        details = payments.upi_payment_details(
            amount_inr=amount_inr, note=f"NowSell {plan} {user.get('handle') or user['mobile_number']}"[:50], vpa=pay["upi_vpa"], payee_name=pay["upi_payee_name"],
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    return {
        **details, "plan": plan, "coupon_applied": applied_coupon, "original_amount_inr": plan_doc["price_inr_year"],
        "qr_image_url": pay["upi_qr_image_url"],
    }

class UpiPaymentRequestIn(BaseModel):
    plan: str
    utr_ref: str
    screenshot_url: Optional[str] = None
    coupon_code: Optional[str] = None

async def _utr_in_use(utr_ref: str, statuses: List[str], *, exclude_id: Optional[str] = None) -> bool:
    return bool(await db.payment_requests.find_one({
        "utr_ref": {"$regex": f"^{re.escape(utr_ref)}$", "$options": "i"},
        "status": {"$in": statuses},
        "id": {"$ne": exclude_id},
    }, {"_id": 0, "id": 1}))

@api.post("/billing/upi/request")
async def submit_upi_payment_request(body: UpiPaymentRequestIn, user=Depends(current_user)):
    """Records a seller's claim to have paid via UPI, for an admin to verify
    and approve from the dashboard -- there is no gateway API to confirm this
    automatically. The plan is only granted once approved (see the admin
    endpoint below), not on submission; a coupon's redemption count is only
    incremented on approval too, so a request nobody ever pays for doesn't
    consume a limited-use code."""
    if body.plan not in await plan_store.paid_plan_keys(db):
        raise HTTPException(400, f"Unknown plan: {body.plan}")
    utr_ref = re.sub(r"\s+", "", body.utr_ref).upper()
    if not utr_ref:
        raise HTTPException(400, "utr_ref is required")
    if await _utr_in_use(utr_ref, ["pending", "approved"]):
        raise HTTPException(400, "This UPI reference has already been submitted")
    if body.screenshot_url and not _safe_image_url(body.screenshot_url):
        raise HTTPException(400, "That screenshot link isn't valid. Upload it again.")
    plan_doc = await plan_store.live_plan_or_default(db, body.plan)
    amount_inr = plan_doc["price_inr_year"]
    coupon_code = None
    if body.coupon_code:
        coupon_doc = await _validate_coupon(body.coupon_code, body.plan)
        amount_inr = _apply_coupon_discount(amount_inr, coupon_doc, "inr")
        coupon_code = coupon_doc["code"]
    doc = {
        "id": gen_id(),
        "seller_id": user["id"],
        "plan": body.plan,
        "amount_inr": amount_inr,
        "coupon_code": coupon_code,
        "utr_ref": utr_ref,
        "screenshot_url": body.screenshot_url,
        "status": "pending",
        "created_at": now_iso(),
        "reviewed_at": None,
        "reviewed_by": None,
    }
    await db.payment_requests.insert_one(dict(doc))
    return doc

@api.get("/billing/upi/mine")
async def my_upi_payment_requests(user=Depends(current_user)):
    cursor = db.payment_requests.find({"seller_id": user["id"]}, {"_id": 0}).sort("created_at", -1)
    return await cursor.to_list(50)

@api.get("/admin/payment-requests")
async def admin_list_payment_requests(
    status: Optional[str] = None, q: Optional[str] = None, limit: int = 50, offset: int = 0,
    s: Dict[str, Any] = Depends(require_admin),
):
    query: Dict[str, Any] = {"status": status} if status else {}
    if q and q.strip():
        query["$or"] = await admin_tools.seller_or(q, "utr_ref", "coupon_code", "plan")
    limit = max(1, min(limit, 200))
    offset = max(0, offset)
    total = await db.payment_requests.count_documents(query)
    cursor = db.payment_requests.find(query, {"_id": 0}).sort("created_at", -1).skip(offset).limit(limit)
    requests = await cursor.to_list(limit)
    seller_ids = list({r["seller_id"] for r in requests})
    sellers = await db.users.find(
        {"id": {"$in": seller_ids}}, {"_id": 0, "id": 1, "mobile_number": 1, "handle": 1}
    ).to_list(len(seller_ids))
    seller_by_id = {s["id"]: s for s in sellers}
    for r in requests:
        seller = seller_by_id.get(r["seller_id"])
        r["seller_mobile_number"] = seller["mobile_number"] if seller else None
        r["seller_handle"] = seller.get("handle") if seller else None
        r["screenshot_url"] = _safe_image_url(r.get("screenshot_url")) or None
    return {"total": total, "items": requests}

@api.post("/admin/payment-requests/{request_id}/approve")
async def admin_approve_payment_request(request_id: str, s: Dict[str, Any] = Depends(require_admin)):
    req = await db.payment_requests.find_one({"id": request_id}, {"_id": 0})
    if not req:
        raise HTTPException(404, "Payment request not found")
    if req["status"] != "pending":
        raise HTTPException(400, f"Payment request is already {req['status']}")
    if await _utr_in_use(req["utr_ref"], ["approved"], exclude_id=request_id):
        raise HTTPException(400, "This UPI reference was already approved on another request")
    # Claimed first so two clicks, or an approve racing a reject, can't both win.
    claimed = await db.payment_requests.update_one(
        {"id": request_id, "status": "pending"},
        {"$set": {"status": "approved", "reviewed_at": now_iso(), "reviewed_by": s["_admin"]["name"]}},
    )
    if claimed.matched_count == 0:
        raise HTTPException(400, "This payment request was just reviewed")
    try:
        granted = await _grant_paid_year(
            req["seller_id"], plan=req["plan"], source="upi", payment_ref=f"upi-{request_id}",
        )
    except Exception:
        await db.payment_requests.update_one(
            {"id": request_id}, {"$set": {"status": "pending", "reviewed_at": None, "reviewed_by": None}}
        )
        raise
    if granted:
        await admin_tools.record_upi_payment({**req, "reviewed_at": now_iso()})
        if req.get("coupon_code"):
            await _redeem_coupon(req["coupon_code"])
    return {"ok": True}

@api.post("/admin/payment-requests/{request_id}/reject")
async def admin_reject_payment_request(request_id: str, s: Dict[str, Any] = Depends(require_admin)):
    res = await db.payment_requests.update_one(
        {"id": request_id, "status": "pending"},
        {"$set": {"status": "rejected", "reviewed_at": now_iso(), "reviewed_by": s["_admin"]["name"]}},
    )
    if res.matched_count == 0:
        raise HTTPException(404, "Pending payment request not found")
    return {"ok": True}

class StripeCheckoutRequest(BaseModel):
    plan: str
    coupon_code: Optional[str] = None

@api.post("/billing/stripe/checkout")
async def create_stripe_checkout(body: StripeCheckoutRequest, request: Request, user=Depends(current_user)):
    pay = _payment_settings(await get_settings())
    if not pay["stripe_secret_key"]:
        raise HTTPException(400, "Stripe is not configured")
    price = await plan_payments.price_usd(body.plan, body.coupon_code)
    base = _absolute_url(request, "/api/billing/stripe")
    try:
        checkout_url = payments.create_checkout_session(
            plan=body.plan,
            plan_name=price["plan"]["name"],
            price_usd_year=price["amount"],
            seller_id=user["id"],
            coupon_code=price["coupon"],
            secret_key=pay["stripe_secret_key"],
            success_url=f"{base}/success",
            cancel_url=f"{base}/cancel",
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    return {"checkout_url": checkout_url}

@api.get("/billing/stripe/success", response_class=HTMLResponse)
async def stripe_checkout_success():
    # Cosmetic only -- the webhook below is what actually grants the plan,
    # so this page just tells the seller to go back to the app.
    return plan_payments.payment_page("Payment received", "Your plan turns on within a minute.")

@api.get("/billing/stripe/cancel", response_class=HTMLResponse)
async def stripe_checkout_cancel():
    return plan_payments.payment_page("Payment cancelled", "No charge was made.")

@api.post("/billing/stripe/webhook")
async def stripe_webhook(request: Request, stripe_signature: Optional[str] = Header(None, alias="Stripe-Signature")):
    """Configure this URL in the Stripe dashboard's webhook settings, listening
    for checkout.session.completed. No other auth is needed; trust comes
    entirely from the signature, verified below."""
    payload = await request.body()
    pay = _payment_settings(await get_settings())
    try:
        event = payments.verify_webhook(payload=payload, sig_header=stripe_signature or "", webhook_secret=pay["stripe_webhook_secret"])
    except Exception as exc:
        raise HTTPException(400, f"Invalid Stripe webhook: {exc}")

    if event["type"] == "checkout.session.completed":
        session = event["data"]["object"]
        metadata = session.get("metadata") or {}
        plan_key = metadata.get("plan")
        seller_id = metadata.get("seller_id")
        if session.get("payment_status") == "unpaid":
            logger.info(f"stripe session {session['id']} completed without payment, ignoring")
        elif plan_key and seller_id:
            # Stripe delivers an event more than once by design.
            try:
                granted = await _grant_paid_year(
                    seller_id, plan=plan_key, source="stripe", payment_ref=session["id"],
                )
            except HTTPException as exc:
                if exc.status_code != 404:
                    raise
                logger.error(f"stripe session {session['id']} paid for a seller that no longer exists: {seller_id}")
                return {"ok": True}
            if granted:
                await admin_tools.record_payment(
                    ref=session["id"], seller_id=seller_id, plan=plan_key, source="stripe",
                    amount=(session.get("amount_total") or 0) / 100, currency=session.get("currency") or "usd",
                )
                if metadata.get("coupon_code"):
                    await _redeem_coupon(metadata["coupon_code"])
        else:
            logger.warning(f"stripe checkout.session.completed with incomplete metadata: {metadata}")
    return {"ok": True}

# ---------- Health ----------
@api.get("/health")
async def health():
    """Liveness/readiness probe: checks the database round-trips.

    Point your platform's health check at /api/health (Kubernetes, ECS, Render,
    Fly, Docker HEALTHCHECK, a load balancer — they all want one).
    """
    try:
        await db.command("ping")
    except Exception as e:
        return JSONResponse(
            status_code=503,
            content={"ok": False, "database": "unreachable", "detail": str(e)},
        )
    return {"ok": True, "database": "ok", "storage": config.STORAGE, "env": config.APP_ENV}

# ---------- Mount ----------
# These add their routes to `api`. They import this module back for the shared
# pieces above, which is why they come after everything is defined.
import orders  # noqa: E402,F401
import team  # noqa: E402,F401
import reports  # noqa: E402,F401
import admin_tools  # noqa: E402,F401
import admin_logins  # noqa: E402,F401
import site_pages  # noqa: E402,F401
import languages  # noqa: E402,F401
import prepared_shops  # noqa: E402,F401
import plan_payments  # noqa: E402,F401
import demo_shop  # noqa: E402,F401

app.include_router(api)

app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=config.CORS_ORIGINS,
    allow_methods=["*"],
    allow_headers=["*"],
)

def _mount_frontend() -> None:
    """Optionally serve the built web app from this same process.

    Set SERVE_FRONTEND=/path/to/frontend/dist (the output of `yarn build:web`) and
    one container serves both the API and the UI on one origin — the simplest
    thing to deploy. Leave it unset to host the frontend separately.
    """
    if not config.SERVE_FRONTEND:
        return
    from starlette.staticfiles import StaticFiles
    from starlette.responses import FileResponse, Response

    dist = Path(config.SERVE_FRONTEND)
    if not dist.is_dir():
        # Don't crash on import; config.validate() reports this properly at startup.
        logger.error("SERVE_FRONTEND=%s is not a directory; not serving the frontend", dist)
        return

    index = dist / "index.html"

    class SpaStaticFiles(StaticFiles):
        """StaticFiles with a single-page-app fallback.

        StaticFiles(html=True) serves index.html for a *directory*, but still
        404s on a path that does not exist on disk. The app's routes are
        client-side, so /groups or /onboarding/phone have no file behind them and
        a hard refresh or a shared link would break. Anything not found is
        therefore served index.html, and the router sorts it out in the browser.

        Genuinely missing assets still 404 rather than silently returning HTML,
        which would otherwise turn a mistyped script path into a confusing parse
        error in the console.
        """

        _ASSET_SUFFIXES = {
            ".js", ".mjs", ".css", ".map", ".json", ".png", ".jpg", ".jpeg",
            ".gif", ".svg", ".webp", ".avif", ".ico", ".ttf", ".otf", ".woff",
            ".woff2", ".wasm", ".txt", ".xml", ".webmanifest",
        }

        async def get_response(self, path: str, scope) -> Response:
            from starlette.exceptions import HTTPException as StarletteHTTPException

            try:
                response = await super().get_response(path, scope)
            except StarletteHTTPException as exc:
                # StaticFiles signals a miss by raising, not by returning a 404.
                if exc.status_code != 404:
                    raise
                response = None

            if response is not None and response.status_code != 404:
                return response

            # An unmatched /api/... path is a genuine 404, not a client route.
            # Without this, a typo'd or removed endpoint would answer 200 with
            # HTML, and every API client would report a JSON parse error instead
            # of the 404 that actually happened.
            normalised = path.replace("\\", "/").lstrip("/")
            if normalised == "api" or normalised.startswith("api/"):
                raise StarletteHTTPException(status_code=404, detail="Not Found")

            # A missing file with an asset extension is a genuine 404. Returning
            # index.html for it would turn a bad script path into a baffling
            # "Unexpected token '<'" in the console instead of a clear 404.
            if Path(path).suffix.lower() in self._ASSET_SUFFIXES:
                if response is not None:
                    return response
                raise StarletteHTTPException(status_code=404)

            # The website's own pages: /privacy is privacy.html, as in nginx.conf.
            page = dist / f"{normalised}.html"
            if re.fullmatch(r"[a-z]+", normalised) and page.is_file():
                return FileResponse(page)

            # Everything else is treated as a client-side route.
            # index.html must not be cached, or a redeploy would be invisible to
            # browsers still holding the old one.
            return FileResponse(index, headers={"Cache-Control": "no-cache"})

    app.mount("/", SpaStaticFiles(directory=str(dist), html=True), name="frontend")
    logger.info("serving frontend from %s", dist)

@app.on_event("startup")
async def on_startup():
    # Fail fast and loudly on a misconfigured environment, before taking traffic.
    config.validate()
    logger.info("config: %s", config.summary())
    get_storage()

    # Clean up legacy explicit-null handle docs that block the new partial index.
    await db.users.update_many({"handle": None}, {"$unset": {"handle": ""}})
    # Drop legacy sparse index if present, then recreate as partial-filter.
    try:
        await db.users.drop_index("handle_1")
    except Exception:
        pass
    await db.users.create_index(
        "handle",
        unique=True,
        partialFilterExpression={"handle": {"$type": "string"}},
    )
    await db.users.create_index("mobile_number", unique=True)
    await db.products.create_index([("seller_id", 1), ("created_at", -1)])
    await db.groups.create_index([("seller_id", 1)])
    await db.orders.create_index([("seller_id", 1), ("created_at", -1)])
    await db.otp_codes.create_index("mobile_number", unique=True)
    await db.orders.create_index("track_token", unique=True, partialFilterExpression={"track_token": {"$type": "string"}})
    # Unique so two simultaneous upserts can't create the same row twice.
    await db.counters.create_index([("seller_id", 1), ("name", 1)], unique=True)
    await db.shop_views.create_index([("seller_id", 1), ("day", 1)], unique=True)
    await db.reviews.create_index([("order_id", 1), ("product_id", 1)], unique=True)
    await db.reviews.create_index([("seller_id", 1), ("created_at", -1)])
    await db.push_tokens.create_index("token", unique=True)
    await db.discounts.create_index([("seller_id", 1), ("code", 1)], unique=True)
    await db.team_members.create_index("seller_id")
    await db.payments.create_index("ref", unique=True)
    await db.paypal_orders.create_index("id", unique=True)
    await db.paypal_orders.create_index("seller_id")
    await db.admin_activity.create_index([("at", -1)])
    await db.admin_logins.create_index("key", unique=True)
    await db.languages.create_index("code", unique=True)
    await db.notifications.create_index(
        "system_key", unique=True, partialFilterExpression={"system_key": {"$type": "string"}}
    )
    # One-time normalization: rewrite any legacy presigned/direct object-store URLs
    # in products to the stable proxy form so they survive future write-backs.
    async for p in db.products.find({"image_urls": {"$exists": True, "$ne": []}}, {"id": 1, "image_urls": 1}):
        urls = p.get("image_urls") or []
        cleaned = normalize_image_urls(urls)
        if cleaned != urls:
            await db.products.update_one({"id": p["id"]}, {"$set": {"image_urls": cleaned}})
    await get_settings()
    await plan_store.ensure_seeded(db)
    logger.info("Startup complete")

@app.on_event("shutdown")
async def on_shutdown():
    client.close()


# Mounted last so the /api routes above always win over the static catch-all.
_mount_frontend()
