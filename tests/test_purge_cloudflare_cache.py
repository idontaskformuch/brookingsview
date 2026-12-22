"""Tests for scripts/purge_cloudflare_cache.py -- purge_everything() is the
one function worth testing directly (it's the whole logic: build the
request, decide success/failure); main()'s argparse/env-var wiring isn't,
same convention as the rest of this codebase's script tests.
"""
import re
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest

import requests

from scripts.purge_cloudflare_cache import SITE_URLS, main, purge_everything


def _mock_response(status_code: int, json_body: dict) -> MagicMock:
    resp = MagicMock()
    resp.status_code = status_code
    resp.ok = 200 <= status_code < 300
    resp.json.return_value = json_body
    return resp


@patch("scripts.purge_cloudflare_cache.requests.post")
def test_purge_everything_succeeds_on_a_real_success_response(mock_post):
    mock_post.return_value = _mock_response(200, {"success": True, "result": {"id": "abc"}})
    purge_everything("zone123", "token123")

    call = mock_post.call_args
    assert call.args[0] == "https://api.cloudflare.com/client/v4/zones/zone123/purge_cache"
    assert call.kwargs["headers"]["Authorization"] == "Bearer token123"
    assert call.kwargs["json"] == {"purge_everything": True}


@patch("scripts.purge_cloudflare_cache.requests.post")
def test_purge_everything_raises_on_http_error_status(mock_post):
    mock_post.return_value = _mock_response(403, {"success": False, "errors": [{"message": "bad token"}]})
    with pytest.raises(RuntimeError, match="403"):
        purge_everything("zone123", "token123")


@patch("scripts.purge_cloudflare_cache.requests.post")
def test_purge_everything_raises_when_cloudflare_reports_success_false_despite_200(mock_post):
    # Cloudflare's API can return HTTP 200 with success:false in the body --
    # checking only the status code would silently miss this.
    mock_post.return_value = _mock_response(200, {"success": False, "errors": [{"message": "zone not found"}]})
    with pytest.raises(RuntimeError, match="zone not found"):
        purge_everything("zone123", "token123")


@patch("scripts.purge_cloudflare_cache.requests.post")
def test_purge_everything_raises_on_a_non_json_response(mock_post):
    resp = MagicMock()
    resp.status_code = 502
    resp.ok = False
    resp.json.side_effect = ValueError("not json")
    resp.text = "<html>Bad Gateway</html>"
    mock_post.return_value = resp
    with pytest.raises(RuntimeError, match="502"):
        purge_everything("zone123", "token123")


# ---- Visible on the run page (owner 22 Dec 2026; QA ops.purge-visible). Born from manchester-deploy 51186832336: green, with this 401 inside.
REAL_401 = {"result": None, "success": False, "errors": [{"code": 10000, "message": "Authentication error"}], "messages": []}


def _main(monkeypatch, tmp_path, town, token="t0ken", zone="z0ne"):
    summary = tmp_path / "summary.md"
    monkeypatch.setenv("GITHUB_STEP_SUMMARY", str(summary))
    monkeypatch.setenv("CLOUDFLARE_CACHE_PURGE_TOKEN", token)
    monkeypatch.setenv("CLOUDFLARE_ZONE_ID", zone)
    monkeypatch.setattr("sys.argv", ["purge", "--town", town])
    return main(), summary.read_text(encoding="utf-8") if summary.exists() else ""


@pytest.mark.parametrize("town", sorted(SITE_URLS))
@patch("scripts.purge_cloudflare_cache.requests.post")
def test_a_failed_purge_is_a_warning_and_a_summary_line(mock_post, monkeypatch, tmp_path, capsys, town):
    mock_post.return_value = _mock_response(401, REAL_401)
    rc, summary = _main(monkeypatch, tmp_path, town)
    out = capsys.readouterr().out
    assert rc == 1
    (warning,) = [x for x in out.splitlines() if x.startswith("::warning")]
    assert town in warning and "HTTP 401" in warning
    assert f"town={town}: HTTP 401" in summary
    assert "t0ken" not in out + summary


@patch("scripts.purge_cloudflare_cache.requests.post")
def test_no_answer_and_a_missing_secret_are_warnings_too(mock_post, monkeypatch, tmp_path, capsys):
    mock_post.side_effect = requests.ConnectTimeout("x")
    rc, summary = _main(monkeypatch, tmp_path, "glasgow")
    assert rc == 1 and "no answer (ConnectTimeout)" in summary
    rc, summary = _main(monkeypatch, tmp_path, "glasgow", zone="")
    assert rc == 1 and "CLOUDFLARE_ZONE_ID missing" in summary
    assert capsys.readouterr().out.count("::warning") == 2


@patch("scripts.purge_cloudflare_cache.requests.post")
def test_a_good_purge_says_nothing_extra(mock_post, monkeypatch, tmp_path, capsys):
    mock_post.return_value = _mock_response(200, {"success": True})
    rc, summary = _main(monkeypatch, tmp_path, "glasgow")
    assert rc == 0 and summary == "" and "::warning" not in capsys.readouterr().out


def test_every_purge_step_uses_the_script_and_never_fails_the_deploy():
    towns = set()
    for wf in sorted((Path(__file__).resolve().parent.parent / ".github" / "workflows").glob("*.yml")):
        for step in re.split(r"\n      - ", wf.read_text(encoding="utf-8"))[1:]:
            if not step.startswith("name: Purge Cloudflare cache") and "purge_cache" not in step:
                continue
            m = re.search(r"\n        run: python -m scripts\.purge_cloudflare_cache --town (\w+)", step)
            assert m and "\n        continue-on-error: true\n" in step, wf.name
            towns.add(m.group(1))
    assert towns == set(SITE_URLS)
