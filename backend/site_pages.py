"""What the public website reads from the backend: contact details, app links
and the sitemap."""

from xml.sax.saxutils import escape

from fastapi import Request
from fastapi.responses import Response

import admin_tools
import server as core
from server import api

PAGES = ("", "faq", "help", "privacy", "terms")
MAX_SITEMAP_URLS = 45_000  # Google's limit is 50,000 per file


@api.get("/site")
async def site_info():
    settings = await core.get_settings()
    support = core._support_settings(settings)
    return {
        **admin_tools._site_settings(settings),
        "support_email": support["email"] or None, "support_whatsapp": support["whatsapp_number"] or None,
    }


@api.get("/sitemap.xml")
async def sitemap(request: Request):
    """The website, every open shop and its products."""
    base = core._public_base(request)
    urls = [f"{base}/{page}" for page in PAGES]
    async for user in core.db.users.find({"handle": {"$type": "string"}, **core.REAL_SELLERS}, {"_id": 0}):
        if len(urls) >= MAX_SITEMAP_URLS:
            break
        if not core._storefront_open(user):
            continue
        urls.append(core._shop_url(request, user["handle"]))
        hide = (user.get("shop") or {}).get("hide_out_of_stock")
        async for p in core.db.products.find({"seller_id": user["id"]}, {"_id": 0, "id": 1, "title": 1, "status": 1}):
            if not (hide and p.get("status") == core.OUT_OF_STOCK):
                urls.append(f"{base}/api{core.product_share_path(user['handle'], p)}")
    body = "".join(f"<url><loc>{escape(u)}</loc></url>" for u in urls[:MAX_SITEMAP_URLS])
    return Response(
        f'<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{body}</urlset>',
        media_type="application/xml", headers={"Cache-Control": "public, max-age=3600"},
    )
