"""scripts/activate_chicago_images.py: the owner-approved download route (19 Dec 2026): Commons API imageinfo thumburl on
Wikimedia's media host only, never Special:FilePath, never an upscaled crop.

API answer below = the real imageinfo reply for ch-a (File:Chicago City Hall (51575574600).jpg, fetched 19 Dec 2026 via
PoliteFetcher, iiurlwidth=1600), trimmed to the fields the script reads."""
from __future__ import annotations

import io
import json

import pytest
from PIL import Image

from scripts import activate_chicago_images as act

CH_A = {"title": "File:Chicago City Hall (51575574600).jpg", "w": 5184, "h": 2916}
THUMB = ("https://thumb.wikimedia.org/wikipedia/commons/thumb/2/2f/Chicago_City_Hall_%2851575574600%29.jpg/"
         "1920px-Chicago_City_Hall_%2851575574600%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail")


def api_reply(thumburl: str | None) -> str:
    info = {"size": 10678749, "width": 5184, "height": 2916, "thumbwidth": 1600, "thumbheight": 900}
    if thumburl is not None:
        info["thumburl"] = thumburl
    return json.dumps({"batchcomplete": True, "query": {"pages": [
        {"pageid": 110893168, "ns": 6, "title": CH_A["title"], "imagerepository": "local", "imageinfo": [info]}]}})


def jpeg(w: int, h: int) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (w, h), (90, 90, 90)).save(out, "JPEG")
    return out.getvalue()


def test_params_ask_the_api_for_a_resized_copy():
    p = act.imageinfo_params(CH_A)
    assert p["prop"] == "imageinfo" and p["iiurlwidth"] == "1600" and p["titles"] == CH_A["title"]
    assert "maxlag" in p


def test_thumburl_on_wikimedia_media_host_is_used_with_the_page_id():
    assert act.thumb_from(api_reply(THUMB), CH_A["title"]) == (THUMB, 110893168)


@pytest.mark.parametrize("url", [
    None,
    "https://commons.wikimedia.org/wiki/Special:FilePath/Chicago_City_Hall_(51575574600).jpg?width=1600",
    "https://example.org/1920px-Chicago_City_Hall_%2851575574600%29.jpg",
    "http://thumb.wikimedia.org/wikipedia/commons/thumb/2/2f/x.jpg/1920px-x.jpg",
])
def test_anything_else_is_refused(url):
    with pytest.raises(SystemExit):
        act.thumb_from(api_reply(url), CH_A["title"])


def test_the_script_never_builds_a_special_filepath_url():
    src = (act.ROOT / "scripts" / "activate_chicago_images.py").read_text(encoding="utf-8")
    assert "Special:FilePath/" not in src.split('"""', 2)[2]


def test_crop_of_the_1920_rendition_is_1200x800():
    img = Image.open(io.BytesIO(act.crop_to_pool(jpeg(1920, 1080))))
    assert img.size == (1200, 800)


def test_a_rendition_too_small_for_the_crop_is_refused_not_upscaled():
    with pytest.raises(ValueError):
        act.crop_to_pool(jpeg(1920, 771))  # au-c's 9418x3782 at 1920 px: the 3:2 crop would be 1156x771
