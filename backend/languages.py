"""Languages: which exist, their translations, and the shop pages' words.

A language is a list of English labels and their translations, uploaded as a
CSV in Admin > Languages. Anything untranslated shows in English. English and
Hindi come with the product; an upload can still correct the Hindi.
See translations/README.md for how the sheet is used.
"""

import csv
import io
import json
import re
from functools import lru_cache
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from fastapi import Depends, HTTPException, Request
from pydantic import BaseModel, Field

import commerce
import reports
import server as core
from server import api, now_iso, require_admin

LABELS_DIR = Path(__file__).parent / "labels"
LABELS: Dict[str, List[str]] = json.loads((LABELS_DIR / "labels.json").read_text("utf-8"))
APP, SHOP = set(LABELS["app"]), set(LABELS["shop"])
ALL = sorted(APP | SHOP)
BUILT_IN = {"en": "English", "hi": "हिन्दी"}
HINDI: Dict[str, str] = json.loads((LABELS_DIR / "hi.json").read_text("utf-8"))
# The screens and shop pages aren't laid out for right-to-left reading yet.
RIGHT_TO_LEFT = {"ar", "arc", "ckb", "dv", "fa", "he", "ks", "ps", "sd", "ug", "ur", "yi"}
MAX_LANGUAGES = 60


@lru_cache(maxsize=128)
def _parse(text: str) -> Dict[str, str]:
    return json.loads(text)


def _words(doc: Optional[Dict[str, Any]], code: str) -> Dict[str, str]:
    # Kept as one JSON string: labels contain dots, which MongoDB doesn't want in field names.
    own = _parse(doc["strings"]) if doc and doc.get("strings") else {}
    return {**HINDI, **own} if code == "hi" else own


async def _docs() -> Dict[str, Dict[str, Any]]:
    return {d["code"]: d for d in await core.db.languages.find({}, {"_id": 0}).to_list(MAX_LANGUAGES)}


async def available() -> List[Dict[str, str]]:
    """Languages people can choose now. `version` changes with every edit, so
    the app knows when to download again."""
    docs = await _docs()
    out = [{"code": c, "name": n, "version": (docs.get(c) or {}).get("updated_at") or "built-in"}
           for c, n in BUILT_IN.items() if (docs.get(c) or {}).get("enabled", True)]
    out += [{"code": d["code"], "name": d["name"], "version": d["updated_at"]}
            for d in sorted(docs.values(), key=lambda d: d.get("name", "")) if d["code"] not in BUILT_IN and d["enabled"]]
    return out


@api.get("/languages")
async def list_languages():
    return await available()


@api.get("/languages/{code}")
async def language_words(code: str):
    found = next((x for x in await available() if x["code"] == code), None)
    if not found:
        raise HTTPException(404, "That language isn't available")
    words = _words(await core.db.languages.find_one({"code": code}, {"_id": 0}), code)
    return {**found, "strings": {k: v for k, v in words.items() if k in APP}}


# ---------- Shop pages ----------
def _translator(words: Dict[str, str]) -> Callable[..., str]:
    def t(text: str, *args: Any) -> str:
        return re.sub(r"\{(\d)\}", lambda m: str(args[int(m[1])]) if int(m[1]) < len(args) else m[0], words.get(text) or text)
    return t


async def check_shop_choice(update: Dict[str, Any]) -> None:
    codes = {x["code"] for x in await available()}
    chosen = [update.get("language")] + list(update.get("buyer_languages") or [])
    if any(c and c not in codes for c in chosen):
        raise HTTPException(400, "That language isn't available")
    if update.get("buyer_languages"):
        update["buyer_languages"] = list(dict.fromkeys(update["buyer_languages"]))


async def shop_context(request: Request, shop: Dict[str, Any]) -> Dict[str, Any]:
    """The seller picks the shop's language and which others buyers may switch
    to; a buyer's pick is kept in a cookie."""
    main, others = shop.get("language") or "en", shop.get("buyer_languages") or []
    names = {"en": "English"}
    if main != "en" or others:
        names = {x["code"]: x["name"] for x in await available()}
    main = main if main in names else next(iter(names), "en")
    offered = [c for c in dict.fromkeys([main, *others]) if c in names]
    picked = request.cookies.get("qs_lang")
    lang = picked if picked in offered else main
    words: Dict[str, str] = {}
    if lang != "en":
        words = _words(await core.db.languages.find_one({"code": lang}, {"_id": 0}), lang)
    words = {k: v for k, v in words.items() if k in SHOP}
    return {
        "lang": lang, "t": _translator(words), "words": words,
        "languages": [{"code": c, "name": names[c]} for c in offered] if len(offered) > 1 else [],
    }


# ---------- The label sheet ----------
HEADER = ["Where", "English", "Translation", "Note"]


def _sheet(words: Dict[str, str]) -> str:
    rows = []
    for text in ALL:
        where = "App and shop" if text in APP and text in SHOP else "App" if text in APP else "Shop"
        marks = re.findall(r"\{\d\}", text)
        note = f"Keep {' and '.join(dict.fromkeys(marks))}. A name, number or amount goes there." if marks else ""
        rows.append([where, text, words.get(text, ""), note])
    return commerce.to_csv(HEADER, rows)


async def _sheet_export(claims: Dict[str, Any]) -> str:
    code = claims.get("language")
    return _sheet(_words(await core.db.languages.find_one({"code": code}, {"_id": 0}), code) if code else {})


reports.EXPORTS["labels"] = _sheet_export


def _key(text: str) -> str:
    # Curly quotes and doubled spaces are what spreadsheets tend to change.
    return re.sub(r"\s+", " ", text.replace("’", "'").replace("‘", "'").replace("“", '"').replace("”", '"')).strip()


_BY_KEY = {_key(text): text for text in ALL}


def _uncell(text: str) -> str:
    """Takes off the apostrophe the download adds in front of a leading + or -."""
    return text[1:] if re.match(r"'[=+\-@]", text) else text


def read_sheet(text: str) -> Dict[str, Any]:
    text = text.lstrip("\ufeff")
    if not text.strip():
        raise HTTPException(400, "The file is empty")
    first = text.splitlines()[0]
    reader = csv.DictReader(io.StringIO(text), delimiter=max(",;\t", key=first.count))
    fields = {(f or "").strip().lower(): f for f in reader.fieldnames or []}
    if "english" not in fields or "translation" not in fields:
        raise HTTPException(400, "The first row must have the columns English and Translation. Start from the label sheet.")
    words: Dict[str, str] = {}
    problems, unknown, blank = [], 0, 0
    for row in reader:
        english = _uncell((row.get(fields["english"]) or "").strip())
        translation = _uncell((row.get(fields["translation"]) or "").strip())
        if not english:
            continue
        label = _BY_KEY.get(_key(english))
        if not label:
            unknown += 1
            continue
        if not translation:
            blank += 1
            continue
        error = None
        if sorted(re.findall(r"\{\d\}", translation)) != sorted(re.findall(r"\{\d\}", label)):
            error = f"must keep {' and '.join(re.findall(r'{[0-9]}', label)) or 'no { } marks'}"
        elif "\ufffd" in translation or re.search(r"\?{3,}", translation):
            error = "the letters were lost. Save the sheet as CSV UTF-8"
        elif len(translation) > 1000:
            error = "is too long"
        if error:
            problems.append({"row": reader.line_num, "english": label, "error": error})
        else:
            words[label] = translation
    if not words and not problems:
        raise HTTPException(400, "No translations found. Fill in the Translation column first.")
    return {"words": words, "problems": problems, "unknown": unknown, "blank": blank}


# ---------- Admin ----------
def _view(code: str, name: str, doc: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    words = _words(doc, code)
    done = (lambda labels: len(labels) if code == "en" else sum(1 for x in labels if x in words))
    return {
        "code": code, "name": name, "built_in": code in BUILT_IN, "enabled": (doc or {}).get("enabled", True),
        "app_done": done(APP), "app_total": len(APP), "shop_done": done(SHOP), "shop_total": len(SHOP),
        "updated_at": (doc or {}).get("updated_at"),
    }


async def _one(code: str) -> Dict[str, Any]:
    doc = await core.db.languages.find_one({"code": code}, {"_id": 0})
    if not doc and code not in BUILT_IN:
        raise HTTPException(404, "Language not found")
    return _view(code, BUILT_IN.get(code) or doc["name"], doc)


@api.get("/admin/languages")
async def admin_languages(s=Depends(require_admin)):
    docs = await _docs()
    return [_view(c, n, docs.get(c)) for c, n in BUILT_IN.items()] + [
        _view(d["code"], d["name"], d) for d in sorted(docs.values(), key=lambda d: d.get("name", "")) if d["code"] not in BUILT_IN
    ]


class LanguageIn(BaseModel):
    code: str = Field(max_length=12)
    name: str = Field(max_length=40)


@api.post("/admin/languages")
async def add_language(body: LanguageIn, s=Depends(require_admin)):
    code, name = body.code.strip().lower(), body.name.strip()
    if not re.fullmatch(r"[a-z]{2,3}(-[a-z0-9]{2,8})?", code):
        raise HTTPException(400, "Use the language's two-letter code, such as gu for Gujarati or ta for Tamil")
    if code.split("-")[0] in RIGHT_TO_LEFT:
        raise HTTPException(400, "Right-to-left languages, such as Arabic and Urdu, need layout work first")
    if not name:
        raise HTTPException(400, "Enter the language's name")
    if code in BUILT_IN or await core.db.languages.find_one({"code": code}):
        raise HTTPException(400, "That language is already in the list")
    if await core.db.languages.count_documents({}) >= MAX_LANGUAGES:
        raise HTTPException(400, f"You can have up to {MAX_LANGUAGES} languages")
    await core.db.languages.insert_one(
        {"code": code, "name": name, "strings": "{}", "enabled": False, "created_at": now_iso(), "updated_at": now_iso()}
    )
    return await _one(code)


class LanguageChange(BaseModel):
    name: Optional[str] = Field(None, max_length=40)
    enabled: Optional[bool] = None


@api.put("/admin/languages/{code}")
async def change_language(code: str, body: LanguageChange, s=Depends(require_admin)):
    now = await _one(code)
    update: Dict[str, Any] = {"updated_at": now_iso()}
    if body.enabled is not None:
        if code == "en":
            raise HTTPException(400, "English is always on, because untranslated words show in it")
        if body.enabled and not now["app_done"] + now["shop_done"]:
            raise HTTPException(400, "Upload a translated sheet before turning this on")
        update["enabled"] = body.enabled
    if body.name is not None and code not in BUILT_IN:
        if not body.name.strip():
            raise HTTPException(400, "Enter the language's name")
        update["name"] = body.name.strip()
    await core.db.languages.update_one({"code": code}, {"$set": update}, upsert=code in BUILT_IN)
    return await _one(code)


@api.delete("/admin/languages/{code}")
async def delete_language(code: str, s=Depends(require_admin)):
    if code in BUILT_IN:
        raise HTTPException(400, "This language comes with NowSell. Turn it off instead.")
    if not (await core.db.languages.delete_one({"code": code})).deleted_count:
        raise HTTPException(404, "Language not found")
    return {"ok": True}


class SheetIn(BaseModel):
    csv: str = Field(max_length=2_000_000)
    dry_run: bool = True


@api.post("/admin/languages/{code}/upload")
async def upload_sheet(code: str, body: SheetIn, s=Depends(require_admin)):
    """Adds to what's there: a row left empty keeps its present translation,
    and a row with a problem is skipped and reported."""
    await _one(code)
    if code == "en":
        raise HTTPException(400, "English is the original text. Choose another language.")
    sheet = read_sheet(body.csv)
    result = {"ready": len(sheet["words"]), "problems": sheet["problems"], "blank": sheet["blank"], "unknown": sheet["unknown"]}
    if not body.dry_run and sheet["words"]:
        doc = await core.db.languages.find_one({"code": code}, {"_id": 0})
        own = {**(_parse(doc["strings"]) if doc and doc.get("strings") else {}), **sheet["words"]}
        await core.db.languages.update_one(
            {"code": code}, {"$set": {"strings": json.dumps(own, ensure_ascii=False), "updated_at": now_iso()}}, upsert=code in BUILT_IN
        )
    return {**result, "language": await _one(code)}
