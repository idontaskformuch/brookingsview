"""QA/watchdog reporting: hard findings -> GitHub issues (GitHub's own notification
mail is the alert; no ALERT_WEBHOOK needed), everything else -> run summary.

One issue per fingerprint (check + town + url pattern). Pure planning (`plan_actions`)
is separated from the GitHub I/O so it can be unit-tested.

Lifecycle:
  * new hard finding            -> create issue (labels qa-auto, qa-hard)
  * known finding again         -> nothing (no mail spam) -- unless the issue had clean-run
                                   comments in a row at the end, then one "recurred" comment
  * open issue, finding absent  -> "clean run" comment; after `clean_to_close` in a row -> close

QA_REPORT_ONLY=1 (the default until the owner turns it off after baseline triage) prints
what WOULD happen and touches nothing. The scrape watchdog passes report_only=False.

Env: GITHUB_TOKEN, GITHUB_REPOSITORY (set by Actions; workflow needs `issues: write`).

CLI:  python -m qa.report --in qa/out/brookings_sd.json [--summary-file $GITHUB_STEP_SUMMARY]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import urllib.error
import urllib.request
from collections.abc import Callable
from pathlib import Path

REGISTRY = json.loads((Path(__file__).parent / "checks.json").read_text(encoding="utf-8"))["checks"]
LABEL_AUTO = "qa-auto"
# files its issue also while QA_REPORT_ONLY is on (owner 30 Dec 2026: "larma om fler än 2 av 20 är fel")
ALWAYS_FILED = "web.register-links"
CLEAN_MARK = "<!-- qa-clean -->"
RECUR_MARK = "<!-- qa-recur -->"
NEW_MARK = "<!-- qa-new -->"


def severity(check_id: str) -> str:
    return REGISTRY.get(check_id, {}).get("severity", "hard")


def url_pattern(path: str) -> str:
    """Collapse the variable tail of a URL so one broken template = one issue."""
    parts = [p for p in (path or "").split("?")[0].split("/") if p]
    return "/" + "/".join(parts[:1]) + ("/*" if len(parts) > 1 else "") if parts else "/"


def fingerprint(f: dict) -> str:
    key = f"{f['check']}|{f.get('town', '')}|{f.get('pattern') or url_pattern(f.get('path', ''))}"
    return hashlib.sha1(key.encode()).hexdigest()[:12]


def group(findings: list[dict]) -> dict[str, dict]:
    """fingerprint -> {check, town, pattern, items: [finding...]} for hard findings only."""
    out: dict[str, dict] = {}
    for f in findings:
        if severity(f["check"]) != "hard":
            continue
        fp = fingerprint(f)
        g = out.setdefault(fp, {"check": f["check"], "town": f.get("town", ""),
                                "pattern": f.get("pattern") or url_pattern(f.get("path", "")), "items": []})
        g["items"].append(f)
    return out


def fp_of_body(body: str) -> str | None:
    m = re.search(r"<!-- qa-fp:([0-9a-f]{12}) -->", body or "")
    return m.group(1) if m else None


# The owner is @-mentioned in every new issue and every "recurred" comment, so GitHub sends a "participating" notification
# (e-mail by default) even when the repo is not watched: issues #6/#7 (ops.sport-freshness, 2026-11-10) sat unread for a day.
# QA_NOTIFY overrides it; an empty value mentions nobody.
NOTIFY = os.environ.get("QA_NOTIFY", "@idontaskformuch")


def render_issue(fp: str, g: dict, run_url: str = "", clean_to_close: int = 3) -> tuple[str, str]:
    title = f"[QA] {g['check']} — {g['town'] or 'all'} {g['pattern']} ({len(g['items'])} träff)"
    lines = [f"<!-- qa-fp:{fp} -->", f"**Kontroll:** `{g['check']}`  ", f"**Stad:** {g['town'] or '-'}  ",
             f"**Vad den fångar:** {REGISTRY.get(g['check'], {}).get('what', '')}  ",
             f"**Skapades av:** {REGISTRY.get(g['check'], {}).get('born_from', '')}", ""]
    for it in g["items"][:15]:
        lines.append(f"- {it.get('url') or it.get('path') or ''} — {it.get('message', '')}")
    if len(g["items"]) > 15:
        lines.append(f"- … och {len(g['items']) - 15} till")
    if run_url:
        lines += ["", f"Körning: {run_url}"]
    # A check that closes on a condition, not on a count of clean runs, says so itself (checks.json "closes").
    after = REGISTRY.get(g["check"], {}).get("closes") or (
        "efter 1 ren körning" if clean_to_close == 1 else f"efter {clean_to_close} rena körningar i rad")
    lines += ["", f"Stängs automatiskt {after}. Waiver: `qa/known-issues.json`."]
    if NOTIFY:
        lines += ["", f"cc {NOTIFY}"]
    return title, "\n".join(lines)


def trailing_clean(comments: list[str]) -> int:
    n = 0
    for c in reversed(comments):
        if CLEAN_MARK in c:
            n += 1
        else:
            break
    return n


def plan_actions(findings: list[dict], open_issues: list[dict], clean_to_close: int = 3,
                 scope_towns: set[str] | None = None, scope_checks: Callable[[str], bool] | None = None) -> list[dict]:
    """open_issues: [{number, body, comments: [str]}] already labelled qa-auto.
    scope_towns: only auto-close issues whose body names these fingerprints' towns -- the caller
    passes the set of towns that were actually checked this run, so a run for one town never
    closes another town's issue (fingerprint bodies carry the town).
    scope_checks: the same for checks -- only issues whose check id the predicate accepts may be commented "clean" or closed. A run that does not
    produce a check's findings (qa-daily has no ops.* findings; the freshness check has no web.* findings) must never close that check's issue."""
    groups = group(findings)
    by_fp = {fp_of_body(i["body"]): i for i in open_issues if fp_of_body(i["body"])}
    actions: list[dict] = []
    for fp, g in groups.items():
        issue = by_fp.get(fp)
        if issue is None:
            title, body = render_issue(fp, g, clean_to_close=clean_to_close)
            actions.append({"op": "create", "fp": fp, "title": title, "body": body})
        elif trailing_clean(issue.get("comments", [])) > 0:
            actions.append({"op": "comment", "number": issue["number"], "body": f"{RECUR_MARK}Felet är tillbaka ({len(g['items'])} träff).{f' cc {NOTIFY}' if NOTIFY else ''}"})
        elif any(it.get("announce") for it in g["items"]):
            # A finding that lives on (a hidden /help/ row) can gain items while its issue is open: items flagged `announce`
            # are new in THIS run and get one comment; the rest of the issue is left alone.
            fresh = [it for it in g["items"] if it.get("announce")]
            lines = [f"{NEW_MARK}Nytt denna körning ({len(fresh)} träff):"]
            lines += [f"- {it.get('url') or it.get('path') or ''} — {it.get('message', '')}" for it in fresh[:15]]
            if NOTIFY:
                lines.append(f"cc {NOTIFY}")
            actions.append({"op": "comment", "number": issue["number"], "body": "\n".join(lines)})
    for fp, issue in by_fp.items():
        if fp in groups:
            continue
        town_m = re.search(r"\*\*Stad:\*\* (\S+)", issue["body"])
        town = town_m.group(1) if town_m else ""
        if scope_towns is not None and town not in scope_towns:
            continue
        check_m = re.search(r"\*\*Kontroll:\*\* `([^`]+)`", issue["body"])
        if scope_checks is not None and not scope_checks(check_m.group(1) if check_m else ""):
            continue
        n = trailing_clean(issue.get("comments", [])) + 1
        if n >= clean_to_close:
            actions.append({"op": "close", "number": issue["number"], "body": f"{CLEAN_MARK}Ren körning ({n}/{clean_to_close}) — stänger."})
        else:
            actions.append({"op": "comment", "number": issue["number"], "body": f"{CLEAN_MARK}Ren körning ({n}/{clean_to_close})."})
    return actions


# ---------------------------------------------------------------- GitHub I/O

def _gh(method: str, path: str, token: str, repo: str, payload: dict | None = None):
    req = urllib.request.Request(
        f"https://api.github.com/repos/{repo}{path}", method=method,
        data=json.dumps(payload).encode() if payload is not None else None,
        headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json",
                 "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "qa-report"})
    with urllib.request.urlopen(req, timeout=30) as r:
        body = r.read()
        return json.loads(body) if body else None


def load_open_issues(token: str, repo: str) -> list[dict]:
    issues = _gh("GET", f"/issues?state=open&labels={LABEL_AUTO}&per_page=100", token, repo) or []
    out = []
    for i in issues:
        if "pull_request" in i:
            continue
        cs = _gh("GET", f"/issues/{i['number']}/comments?per_page=100", token, repo) or []
        out.append({"number": i["number"], "body": i.get("body") or "", "comments": [c["body"] for c in cs]})
    return out


def apply_actions(actions: list[dict], token: str, repo: str, run_url: str = "") -> None:
    for a in actions:
        if a["op"] == "create":
            body = a["body"] + (f"\n\nKörning: {run_url}" if run_url else "")
            r = _gh("POST", "/issues", token, repo, {"title": a["title"], "body": body, "labels": [LABEL_AUTO, "qa-hard"]})
            print(f"  [qa-report] created #{r['number']}: {a['title']}")
        else:
            _gh("POST", f"/issues/{a['number']}/comments", token, repo, {"body": a["body"]})
            if a["op"] == "close":
                _gh("PATCH", f"/issues/{a['number']}", token, repo, {"state": "closed", "state_reason": "completed"})
            print(f"  [qa-report] #{a['number']} {a['op']}")


def tracked_by_open_issue(findings: list[dict], open_issues: list[dict]) -> dict[str, int]:
    """fingerprint -> issue number for every finding fingerprint that an open issue already tracks and that is NOT new this run:
    an issue whose latest comments are clean runs (the finding is back) or a finding with items flagged `announce` counts as new.
    Owner 2026-12-03 (3), A (scripts/check_freshness.py run_exit). Pure."""
    groups = group(findings)
    by_fp = {fp_of_body(i["body"]): i for i in open_issues if fp_of_body(i["body"])}
    out: dict[str, int] = {}
    for fp, issue in by_fp.items():
        if fp not in groups or trailing_clean(issue.get("comments", [])) > 0 or any(it.get("announce") for it in groups[fp]["items"]):
            continue
        out[fp] = issue["number"]
    return out


def report_tracked(findings: list[dict], *, scope_towns: set[str] | None = None, clean_to_close: int = 3, run_url: str = "",
                   scope_checks: Callable[[str], bool] | None = None) -> tuple[list[dict], dict[str, int] | None]:
    """report() that also says which findings an open issue already tracks (tracked_by_open_issue). Without GITHUB_TOKEN /
    GITHUB_REPOSITORY (a local run) nothing is filed and tracked is None: the caller cannot tell new from old."""
    token, repo = os.environ.get("GITHUB_TOKEN"), os.environ.get("GITHUB_REPOSITORY")
    if not (token and repo):
        return report(findings, report_only=False, scope_towns=scope_towns, clean_to_close=clean_to_close, run_url=run_url,
                      scope_checks=scope_checks), None
    open_issues = load_open_issues(token, repo)
    tracked = tracked_by_open_issue(findings, open_issues)   # before this run's actions: a new issue is never "already tracked"
    actions = plan_actions(findings, open_issues, clean_to_close, scope_towns, scope_checks)
    apply_actions(actions, token, repo, run_url)
    return actions, tracked


def report(findings: list[dict], *, report_only: bool, scope_towns: set[str] | None = None,
           clean_to_close: int = 3, run_url: str = "", scope_checks: Callable[[str], bool] | None = None) -> list[dict]:
    token, repo = os.environ.get("GITHUB_TOKEN"), os.environ.get("GITHUB_REPOSITORY")
    if report_only or not (token and repo):
        actions = plan_actions(findings, [], clean_to_close, scope_towns, scope_checks)
        why = "QA_REPORT_ONLY" if report_only else "no GITHUB_TOKEN/GITHUB_REPOSITORY"
        for a in actions:
            print(f"  [qa-report] ({why}) would {a['op']}: {a.get('title') or a.get('body')}")
        return actions
    actions = plan_actions(findings, load_open_issues(token, repo), clean_to_close, scope_towns, scope_checks)
    apply_actions(actions, token, repo, run_url)
    return actions


def summary_md(res: dict) -> str:
    by: dict[str, int] = {}
    for f in res["findings"]:
        by[f["check"]] = by.get(f["check"], 0) + 1
    rows = "\n".join(f"| `{c}` | {severity(c)} | {n} |" for c, n in sorted(by.items())) or "| (inga) | | |"
    rq = res.get("requests", {})
    per = ", ".join(f"{k} {v}" for k, v in rq.items() if v) or "-"
    return (f"### QA {res['town']}\n"
            f"Sidladdningar {res.get('loads', {})}, extra länkar {res.get('links_checked', 0)}. "
            f"Förfrågningar mot sajten: **{res['requests_total']}** ({per}). UA `{res['user_agent']}`, bypass-header: {res['bypass_header']}.\n\n"
            + (f"Länkar, del {lp['part']} av 3: {lp['internal'] + lp['external']} av {lp['of']}. Anmälningslänkar: {lp['register']} av {lp['register_of']} lästa, "
               f"{lp['register_ok']} rätt, {lp['register_wrong']} fel, {lp['register_unread']} utan svar.\n\n" if (lp := res.get("link_plan")) else "")
            + f"| kontroll | allvar | antal |\n|---|---|---|\n{rows}\n")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--in", dest="inp", required=True)
    ap.add_argument("--summary-file")
    args = ap.parse_args()
    res = json.loads(Path(args.inp).read_text(encoding="utf-8"))
    report_only = os.environ.get("QA_REPORT_ONLY", "1") != "0"
    run_url = ""
    if os.environ.get("GITHUB_RUN_ID") and os.environ.get("GITHUB_REPOSITORY"):
        run_url = f"https://github.com/{os.environ['GITHUB_REPOSITORY']}/actions/runs/{os.environ['GITHUB_RUN_ID']}"
    md = summary_md(res)
    print(md)
    if args.summary_file:
        with open(args.summary_file, "a", encoding="utf-8") as fh:
            fh.write(md + "\n")
    report([f for f in res["findings"] if f["check"] != ALWAYS_FILED], report_only=report_only, scope_towns={res["town"]}, run_url=run_url,
           scope_checks=lambda c: not c.startswith("ops.") and c != ALWAYS_FILED)  # the web QA never closes a watchdog's issue
    # Registration links: a sample once a week. Only a run that read the whole sample may close the issue; the other days say nothing about it.
    always = [f for f in res["findings"] if f["check"] == ALWAYS_FILED]
    plan = res.get("link_plan") or {}
    if always or (plan.get("register") and not plan.get("register_unread")):
        report(always, report_only=False, scope_towns={res["town"]}, clean_to_close=1, run_url=run_url, scope_checks=lambda c: c == ALWAYS_FILED)
    return 0


if __name__ == "__main__":
    sys.exit(main())
