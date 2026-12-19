"""Activate APPROVED Chicago photos (owner approves ids; data/chicago_image_candidates.json, approved = the date).

Same shape as scripts/activate_glasgow_images.py, but every download goes through PoliteFetcher (CLAUDE.md rule 13, owner
2026-11-19: no other fetch path). Route approved by the owner 19 Dec: the Commons API (action=query, prop=imageinfo,
iiurlwidth=N, N wide enough that the 3:2 crop is at least 1200x800) gives a resized copy's thumburl on Wikimedia's media host
(thumb.wikimedia.org / upload.wikimedia.org); that URL, and only that URL, is downloaded. Never Special:FilePath (Commons
robots.txt disallows it for us). Serial requests with a pause between files (Wikimedia UA policy + API etiquette). The copy is
center-cropped to 3:2 (never upscaled) and saved as a 1200x800 JPEG under site/public/assets/images/{this-week|categories}/.
The pool entries (photographer, licence, link to the Commons page) go into site/src/config/chicago-images.ts.

    python -m scripts.activate_chicago_images --ids "ch-a, ev-c"            # dry run
    python -m scripts.activate_chicago_images --ids "ch-a, ev-c" --apply    # download, write files, edit config

Refuses an id without an approved date. Idempotent per id: an entry whose Commons page is already in the config is skipped.
"""
from __future__ import annotations

import argparse
import io
import json
import math
import re
import time
from pathlib import Path
from urllib.parse import urlsplit

from PIL import Image

from scrapers.polite_fetch import PoliteFetcher, Refused

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data" / "chicago_image_candidates.json"
PUBLIC = ROOT / "site" / "public" / "assets" / "images"
TS = ROOT / "site" / "src" / "config" / "chicago-images.ts"
TOWN = "chicago_il"
W, H = 1200, 800
COMMONS_OFFSET = 1_000_000_000  # same offset as Glasgow: keeps Commons-sourced ids apart from Pexels photo ids
FOLDER = {"season": "this-week", "category": "categories"}
ARRAY = {"season": "CHICAGO_THIS_WEEK_IMAGES", "category": "CHICAGO_CATEGORY_IMAGES"}
MEDIA_HOSTS = ("thumb.wikimedia.org", "upload.wikimedia.org")
PAUSE_S = 3.0  # between files, on top of PoliteFetcher's per-host gap
MAX_IMAGE_BYTES = 6_000_000


def ids_from(arg: str) -> list[str]:
    return [x.strip().lower() for x in re.split(r"[,\s]+", arg) if x.strip()]


def ts_string(value: str) -> str:
    return "'" + value.replace("\\", "\\\\").replace("'", "\\'") + "'"


def credit(c: dict) -> str:
    return f"Photo by {c['creator']}, {c['licence']}, via Wikimedia Commons"


def render_width(c: dict) -> int:
    """Smallest width whose 3:2 crop is at least W x H, never above the original."""
    need = max(W, math.ceil(H * c["w"] / c["h"]))
    return min(c["w"], max(1600, need))


def crop_to_pool(raw: bytes) -> bytes:
    img = Image.open(io.BytesIO(raw)).convert("RGB")
    w, h = img.size
    if w / h > W / H:
        nw = round(h * W / H)
        img = img.crop(((w - nw) // 2, 0, (w - nw) // 2 + nw, h))
    else:
        nh = round(w * H / W)
        img = img.crop((0, (h - nh) // 2, w, (h - nh) // 2 + nh))
    if img.size[0] < W or img.size[1] < H:
        raise ValueError(f"3:2 crop {img.size[0]}x{img.size[1]} is below {W}x{H}: would upscale")
    img = img.resize((W, H), Image.LANCZOS)
    out = io.BytesIO()
    img.save(out, "JPEG", quality=82, optimize=True, progressive=True)
    return out.getvalue()


def entry_line(kind: str, entry_id: str, rel: str, c: dict, pageid: int | None) -> str:
    common = f"path: {ts_string(rel)}, alt: {ts_string(c['alt'])}, width: {W}, height: {H}, attributionText: {ts_string(credit(c))}, attributionUrl: {ts_string(c['page'])}"
    if kind == "category":
        return f"  {{ category: '{c['name']}', {common} }},"
    return f"  {{ id: {ts_string(entry_id)}, {common}, seasons: ['{c['name']}'], town_ids: ['{TOWN}'], sourcePhotoId: {pageid} }},"


def imageinfo_params(c: dict) -> dict:
    return {"action": "query", "format": "json", "formatversion": "2", "maxlag": "5", "prop": "imageinfo", "iiprop": "url|size",
            "iiurlwidth": str(render_width(c)), "titles": c["title"]}


def thumb_from(api_text: str, title: str) -> tuple[str, int]:
    """(thumburl, pageid) from an imageinfo answer; SystemExit unless the URL is on Wikimedia's media host."""
    page = json.loads(api_text)["query"]["pages"][0]
    info = (page.get("imageinfo") or [{}])[0]
    url = info.get("thumburl")
    if not url or urlsplit(url).scheme != "https" or urlsplit(url).hostname not in MEDIA_HOSTS:
        raise SystemExit(f"{title}: no thumburl on {MEDIA_HOSTS} in the API answer ({url!r}); nothing written for it")
    return url, int(page["pageid"])


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--ids", required=True)
    ap.add_argument("--apply", action="store_true")
    args = ap.parse_args()
    by_id = {c["id"]: c for c in json.loads(DATA.read_text(encoding="utf-8"))["candidates"]}
    wanted = ids_from(args.ids)
    unknown = [i for i in wanted if i not in by_id]
    if unknown:
        raise SystemExit(f"unknown ids: {unknown}")
    unapproved = [i for i in wanted if not by_id[i].get("approved")]
    if unapproved:
        raise SystemExit(f"not approved by the owner (no approved date in {DATA.name}): {unapproved}")

    text = TS.read_text(encoding="utf-8")
    fetcher = PoliteFetcher("register", TOWN)
    lines: dict[str, list[str]] = {"season": [], "category": []}
    for cid in wanted:
        c = by_id[cid]
        kind = c["kind"]
        if f"attributionUrl: {ts_string(c['page'])}" in text:
            print(f"{cid}: already active, skipped")
            continue
        prefix = f"{TOWN}-{c['name']}"
        taken = len(re.findall(rf"/{re.escape(prefix)}-\d+\.jpg", text)) + sum(1 for l in lines[kind] if f"/{prefix}-" in l)
        entry_id = f"{prefix}-{taken + 1:02d}"
        rel = f"/assets/images/{FOLDER[kind]}/{entry_id}.jpg"
        print(f"{cid} -> {kind} '{c['name']}' as {entry_id} ({credit(c)}), rendition {render_width(c)} px")
        pageid = None
        if args.apply:
            api = fetcher.get("https://commons.wikimedia.org/w/api.php", params=imageinfo_params(c))
            if isinstance(api, Refused) or api.status != 200:
                raise SystemExit(f"{cid}: imageinfo refused ({getattr(api, 'reason', getattr(api, 'status', None))}); nothing written for it")
            url, page_id = thumb_from(api.text, c["title"])
            got = fetcher.get(url, max_bytes=MAX_IMAGE_BYTES)
            if isinstance(got, Refused) or got.status != 200 or got.cut:
                raise SystemExit(f"{cid}: download refused or cut ({getattr(got, 'reason', getattr(got, 'status', None))}); nothing written for it")
            dest = PUBLIC / FOLDER[kind] / f"{entry_id}.jpg"
            dest.parent.mkdir(parents=True, exist_ok=True)
            try:
                dest.write_bytes(crop_to_pool(got.body))
            except ValueError as e:
                raise SystemExit(f"{cid}: {e}; nothing written for it")
            if kind == "season":
                pageid = page_id + COMMONS_OFFSET
            time.sleep(PAUSE_S)
        lines[kind].append(entry_line(kind, entry_id, rel, c, pageid))

    if not args.apply:
        print("dry run: nothing written")
        return
    for kind, array in ARRAY.items():
        if lines[kind]:
            start = text.index(f"export const {array}")
            end = text.index("\n];", start)
            text = text[:end] + "\n" + "\n".join(lines[kind]) + text[end:]
    TS.write_text(text, encoding="utf-8")
    print(f"activated {len(lines['season'])} season and {len(lines['category'])} category photos")


if __name__ == "__main__":
    main()
