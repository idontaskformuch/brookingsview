"""Cloudflare baseline: compare (dry run, default) or apply infra/cloudflare/{baseline,zones}.json per zone.

  python -m scripts.cf_baseline                       # dry run, every zone, read token. exit 0 = no drift, 3 = drift
  python -m scripts.cf_baseline --zone glasgowloop.uk # dry run, one zone
  python -m scripts.cf_baseline --apply --zone glasgowloop.uk   # needs CLOUDFLARE_API_TOKEN_EDIT

Owner decisions 13 Dec 2026: .claude/specs/cloudflare-baseline-c0-report.md (bottom). Apply is zone by zone, after the owner
has reviewed the dry-run diff. Tokens and the header secrets (SECRETS: DEPLOY_CHECK_SECRET, QA_BYPASS_TOKEN) are read from the
environment or .env and never printed: the diff and the backup show <NAME>.
Exit codes: dry run 0 = no drift, 3 = drift; apply 0 = only blocked items left, 1 = verify failed.

Ownership: rules are owned by ref (vm-*). An existing rule without a vm-* ref must be listed in the zone's keep_rules (kept, in
place) or remove_rules (dropped); any other one stops the script. DNS: only the records named here (SPF at the apex, _dmarc,
null MX, the proxied redirect A records) are created or changed, never deleted. Out of scope: Workers custom domains and
workers.dev (wrangler), Email Routing, zone creation.

Order per zone (apply): settings -> DNS -> DNSSEC -> custom rules -> rate limit -> redirect -> bot settings -> verify.
Stops at the first error, no retry. Before the first write: a snapshot to .claude/backups/<date>_cf_baseline_<zone>.json.
"""
from __future__ import annotations

import argparse
import copy
import json
import os
import re
import sys
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CFG = ROOT / "infra" / "cloudflare"
API = "https://api.cloudflare.com/client/v4"
# env name -> the request header a vm-*-skip rule compares with it (owner 13 Dec: deploy check, then QA bypass).
# Each placeholder in baseline.json is "<NAME>".
SECRETS = {"DEPLOY_CHECK_SECRET": "x-bv-deploy-check", "QA_BYPASS_TOKEN": "x-qa-bypass"}
PHASES = ("http_request_firewall_custom", "http_ratelimit", "http_request_dynamic_redirect")
RULE_FIELDS = ("description", "expression", "action", "action_parameters", "enabled", "ratelimit")


# ----------------------------------------------------------------------------------------------------------------- env / http
def env_value(name: str) -> str | None:
    if os.environ.get(name):
        return os.environ[name]
    p = ROOT / ".env"
    if p.exists():
        for line in p.read_text(encoding="utf-8").splitlines():
            if line.startswith(name + "="):
                return line.split("=", 1)[1].strip().strip('"').strip("'") or None
    return None


class ApiError(RuntimeError):
    pass


class Client:
    def __init__(self, token: str):
        self._token = token

    def call(self, method: str, path: str, body=None, ok404: bool = False):
        req = urllib.request.Request(API + path, method=method, data=None if body is None else json.dumps(body).encode(),
                                     headers={"Authorization": f"Bearer {self._token}", "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                js = json.loads(r.read() or b"{}")
        except urllib.error.HTTPError as e:
            if e.code == 404 and ok404:
                return None
            try:
                errs = json.loads(e.read() or b"{}").get("errors")
            except ValueError:
                errs = None
            raise ApiError(f"{method} {path}: HTTP {e.code} {errs}") from None
        if not js.get("success", True):
            raise ApiError(f"{method} {path}: {js.get('errors')}")
        return js.get("result")


# ----------------------------------------------------------------------------------------------------------------- state
def fetch_state(cl: Client, zone_id: str) -> dict:
    settings = {s["id"]: s.get("value") for s in cl.call("GET", f"/zones/{zone_id}/settings")}
    dns = cl.call("GET", f"/zones/{zone_id}/dns_records?per_page=500")
    rules = {}
    for ph in PHASES:
        rs = cl.call("GET", f"/zones/{zone_id}/rulesets/phases/{ph}/entrypoint", ok404=True)
        rules[ph] = (rs or {}).get("rules", [])
    return {
        "settings": settings,
        "dnssec": (cl.call("GET", f"/zones/{zone_id}/dnssec") or {}).get("status"),
        "dns": [{k: r.get(k) for k in ("id", "type", "name", "content", "priority", "proxied", "ttl", "meta")} for r in dns],
        "rules": rules,
        "bot": {k: v for k, v in (cl.call("GET", f"/zones/{zone_id}/bot_management") or {}).items()
                if k in ("fight_mode", "enable_js")},
    }


def redact(obj, secrets: dict | None):
    """No header secret leaves the process: neither the values from env nor any literal one in a live rule."""
    s = json.dumps(obj)
    for name, header in SECRETS.items():
        s = re.sub(r'(' + re.escape(header) + r'\\"\]\[0\] eq \\")[^\\"]*', r"\1" + f"<{name}>", s)
    for name, value in (secrets or {}).items():
        if value:
            s = s.replace(value, f"<{name}>")
    return json.loads(s)


def subst(obj, secrets: dict | None):
    """Placeholders -> values, for the names that are known."""
    s = json.dumps(obj)
    for name, value in (secrets or {}).items():
        if value:
            s = s.replace(f"<{name}>", json.dumps(value)[1:-1])
    return json.loads(s)


def unknown_secrets(obj, secrets: dict | None) -> set[str]:
    s = json.dumps(obj)
    return {n for n in SECRETS if f"<{n}>" in s and not (secrets or {}).get(n)}


# ----------------------------------------------------------------------------------------------------------------- desired
def _fill(tpl: dict, ref: str, subs: dict) -> dict:
    r = copy.deepcopy({k: v for k, v in tpl.items() if k != "phase"})
    s = json.dumps(r)
    for k, v in subs.items():
        s = s.replace(f"<{k}>", json.dumps(v)[1:-1])
    r = json.loads(s)
    r["ref"] = ref
    r.setdefault("enabled", True)
    return r


def country_subs(base: dict, zone: dict) -> dict:
    q = lambda xs: " ".join(f'"{x}"' for x in xs)  # noqa: E731
    ai = base["ai_exemption"]
    ai_expr = f'(http.user_agent contains "{ai["ua_contains"]}" and ip.src in {{{" ".join(ai["ips"])}}})'
    return {"COUNTRIES": q(zone["allowed_countries"]), "AI_EXEMPT": ai_expr,
            "EXACT_PATHS": q(base["country_challenge_exact_paths"] + zone.get("extra_exempt_paths", []))}


def resend_records(zone: dict) -> list[dict]:
    """The contact form's sending domain (Resend, the pattern of the three US zones: DKIM at resend._domainkey.<apex>, bounce MX + SPF
    at send.<apex>; Chicago C2, owner 17 Dec). zones.json "resend": {"region": ..., "dkim": <the p=... value Resend shows> | null}.
    The apex MX/SPF are untouched: Resend needs no apex MX, so a null-MX zone keeps it. dkim null = the record is shown but blocked
    (_blocked) until the value from the Resend dashboard is in zones.json; it is per domain and never guessed."""
    rs = zone.get("resend")
    if not rs:
        return []
    name, sub = zone["name"], f"send.{zone['name']}"
    dkim = rs.get("dkim")
    return [
        {"type": "MX", "name": sub, "content": f"feedback-smtp.{rs['region']}.amazonses.com", "priority": 10, "proxied": False, "ttl": 1},
        {"type": "TXT", "name": sub, "content": "v=spf1 include:amazonses.com ~all", "proxied": False, "ttl": 1},
        {"type": "TXT", "name": f"resend._domainkey.{name}", "content": dkim or "<DKIM value from the Resend dashboard>", "proxied": False,
         "ttl": 1, **({} if dkim else {"_blocked": "zones.json resend.dkim not set: add the domain in Resend, copy its DKIM value there"})},
    ]


GSC_PREFIX = "google-site-verification="


def gsc_records(zone: dict) -> list[dict]:
    """Search Console domain property (Chicago, owner 18 Dec): one apex TXT google-site-verification=<token>. zones.json
    "gsc_verification": the value Search Console shows (with or without the prefix) | null = shown but blocked until it is there.
    Key absent = no record. Never deleted here: an older verification TXT at the apex stays (Search Console accepts several)."""
    if "gsc_verification" not in zone:
        return []
    v = (zone["gsc_verification"] or "").strip().strip('"')
    if v and not v.startswith(GSC_PREFIX):
        v = GSC_PREFIX + v
    return [{"type": "TXT", "name": zone["name"], "content": v or GSC_PREFIX + "<value from Search Console>", "proxied": False,
             "ttl": 1, **({} if v else {"_blocked": "zones.json gsc_verification not set: add the domain property in Search Console, "
                                                  "copy its TXT value there"})}]


def desired_state(base: dict, zone: dict, all_zones: list[dict]) -> dict:
    role, name = zone["role"], zone["name"]
    s = base["settings"]
    settings = {**s["tls"], **s["always_https"], **s["hsts"]}
    if role != "other":
        settings.update(s["site"])
    rules: dict[str, list] = {ph: [] for ph in PHASES}
    T = base["rules"]

    def add(ref, **subs):
        rules[T[ref]["phase"]].append(_fill(T[ref], ref, {"ZONE": name, **subs}))

    dns = []
    ip = base["redirect_target_ip"]
    if role == "primary":
        add("vm-deploy-skip")
        add("vm-qa-skip")
        # edge_rule (owner 2026-12-14): scanner-block replaces the country challenge (Glasgow first); default country-challenge.
        # allowed_countries stays in zones.json so a rollback is one edit (edge_rule back to country-challenge) + apply.
        edge = zone.get("edge_rule", "country-challenge")
        if edge not in ("country-challenge", "scanner-block"):
            raise SystemExit(f"{name}: edge_rule {edge!r} is neither country-challenge nor scanner-block. Stopping.")
        if edge == "scanner-block":
            add("vm-scanner-block")
        else:
            add("vm-country-challenge", **{k: v for k, v in country_subs(base, zone).items()})
        add("vm-post-ratelimit")
        if zone.get("www") == "redirect":
            add("vm-www-redirect")
            dns.append({"type": "A", "name": f"www.{name}", "content": ip, "proxied": True})
    elif role == "alias":
        primary = next(z for z in all_zones if z["name"] == zone["alias_of"])
        add("vm-alias-redirect", PRIMARY=primary["name"])
        dns += [{"type": "A", "name": n, "content": ip, "proxied": True} for n in (name, f"www.{name}")]
    dns += resend_records(zone)
    dns += gsc_records(zone)
    mail = None if zone.get("mail", "untouched") == "untouched" else dict(base["mail"][zone["mail"]], kind=zone["mail"])
    return {"settings": settings, "dnssec": base["dnssec"], "dns": dns, "mail": mail,
            "rules": rules if role in ("primary", "alias") else None,
            "bot": base["bot_management"] if role != "other" else None}


# ----------------------------------------------------------------------------------------------------------------- diff
@dataclass
class Change:
    area: str                 # setting | dns | dnssec | rules:<phase> | bot
    key: str
    current: object
    desired: object
    op: dict = field(default_factory=dict)   # what apply sends
    blocked: str | None = None               # shown, never applied
    note: str | None = None


def _unquote(s: str | None) -> str:
    s = (s or "").strip()
    return s[1:-1] if len(s) >= 2 and s[0] == s[-1] == '"' else s


def _norm_expr(e: str | None) -> str:
    return re.sub(r"\s+", " ", (e or "").strip())


def _rule_view(r: dict) -> dict:
    v = {k: r.get(k) for k in RULE_FIELDS if r.get(k) is not None}
    if "expression" in v:
        v["expression"] = _norm_expr(v["expression"])
    if "ratelimit" in v:
        v["ratelimit"] = {k: v["ratelimit"].get(k) for k in ("characteristics", "period", "requests_per_period", "mitigation_timeout")}
    v.setdefault("enabled", True)
    return v


def diff_rules(phase: str, current: list[dict], desired: list[dict], zone: dict,
               secrets: dict | None = None) -> tuple[list[Change], list[dict] | None]:
    """Returns (changes, full rule list to PUT or None when nothing differs). With a rule's secret known, the live header
    value must equal it (a stale value is drift); without it, the value cannot be compared and both sides are redacted."""
    owned_refs = {r["ref"] for r in desired}
    keep, remove = set(zone.get("keep_rules", [])), set(zone.get("remove_rules", []))
    changes, kept = [], []
    cur_owned = {r.get("ref"): r for r in current if str(r.get("ref", "")).startswith("vm-")}
    for r in current:
        ref, d = str(r.get("ref", "")), r.get("description", "")
        if ref.startswith("vm-"):
            if ref not in owned_refs:
                changes.append(Change(f"rules:{phase}", ref, _rule_view(r), None, note="vm-* rule no longer in the baseline"))
            continue
        if d in keep:
            kept.append(r)
        elif d in remove:
            changes.append(Change(f"rules:{phase}", f'remove "{d}"', _rule_view(r), None))
        else:
            raise SystemExit(f"{zone['name']} {phase}: unmanaged rule {d!r} (id {r.get('id')}) is in neither keep_rules nor "
                             f"remove_rules in zones.json. Stopping.")
    for r in desired:
        cur = cur_owned.get(r["ref"])
        if cur is None:
            changes.append(Change(f"rules:{phase}", f"add {r['ref']}", None, _rule_view(r)))
        elif (_rule_view(redact(cur, None)) != _rule_view(r) if unknown_secrets(r, secrets)
              else _rule_view(cur) != _rule_view(subst(r, secrets))):
            changes.append(Change(f"rules:{phase}", f"update {r['ref']}", _rule_view(cur), _rule_view(r)))
    # order: the header skips first (deploy check, QA bypass), then kept rules in their current order, then the other owned rules
    skips = ("vm-deploy-skip", "vm-qa-skip")
    first = [r for ref in skips for r in desired if r["ref"] == ref]
    target = first + kept + [r for r in desired if r["ref"] not in skips]
    cur_order = [r.get("ref") if str(r.get("ref", "")).startswith("vm-") else r.get("id") for r in current
                 if str(r.get("ref", "")).startswith("vm-") or r.get("description") in keep]
    tgt_order = [r["ref"] if "ref" in r and str(r["ref"]).startswith("vm-") else r.get("id") for r in target]
    if not changes and cur_order != tgt_order:
        changes.append(Change(f"rules:{phase}", "order", cur_order, tgt_order))
    if not changes:
        return [], None
    put = []
    for r in target:
        if str(r.get("ref", "")).startswith("vm-"):
            body = {k: v for k, v in r.items() if k in RULE_FIELDS + ("ref", "logging")}
            if r["ref"] in cur_owned:
                body["id"] = cur_owned[r["ref"]]["id"]
        else:  # kept as is
            body = {k: v for k, v in r.items() if k in RULE_FIELDS + ("id", "ref", "logging")}
        put.append(body)
    return changes, put


def _apex_txt(dns, zone, prefix):
    return [r for r in dns if r["type"] == "TXT" and r["name"] == zone and r["content"].strip('"').startswith(prefix)]


def diff_zone(zone: dict, state: dict, want: dict, secrets: dict | None = None) -> list[Change]:
    name, ch = zone["name"], []
    for k, v in want["settings"].items():
        cur = state["settings"].get(k)
        if k == "security_header":
            cur_h = (cur or {}).get("strict_transport_security", {})
            want_h = v["strict_transport_security"]
            if {kk: cur_h.get(kk) for kk in want_h} != want_h:
                ch.append(Change("setting", k, {"strict_transport_security": {kk: cur_h.get(kk) for kk in want_h}}, v,
                                 op={"setting": k, "value": v}))
        elif cur != v:
            ch.append(Change("setting", k, cur, v, op={"setting": k, "value": v}))
    if want["dnssec"] and state["dnssec"] not in ("active", "pending") :
        ch.append(Change("dnssec", "status", state["dnssec"], "active", op={"dnssec": "active"}))
    dns = state["dns"]
    for d in want["dns"]:
        d = dict(d)
        pre_blocked = d.pop("_blocked", None)
        same = [r for r in dns if r["name"] == d["name"]]
        # TXT content comes back quoted from records made in the dashboard ("v=spf1 ..."), unquoted from the API (Resend, 17 Dec)
        hit = [r for r in same if r["type"] == d["type"] and _unquote(r["content"]) == _unquote(d["content"])]
        if hit:
            if bool(hit[0].get("proxied")) != bool(d["proxied"]):
                ch.append(Change("dns", f"{d['type']} {d['name']}", hit[0], d, op={"dns_update": hit[0]["id"], "record": d}))
            continue
        # only an address record clashes with an address record; a TXT next to a Workers custom domain's AAAA is fine (GSC, 18 Dec)
        clash = [r for r in same if r["type"] in ("A", "AAAA", "CNAME")] if d["type"] in ("A", "AAAA", "CNAME") else []
        note, blocked = None, pre_blocked
        if any((r.get("meta") or {}).get("read_only") for r in clash):
            # 13 Dec, glasgowloop.uk: POST answered 81062 "A DNS record managed by Workers already exists on that host".
            blocked = "a Workers custom domain owns this name: detach it first (dashboard), then re-run"
        if clash:
            note = ("existing " + ", ".join(f"{r['type']} {r['content']}" + (" (read-only: Workers custom domain)"
                    if (r.get("meta") or {}).get("read_only") else "") for r in clash)
                    + " on this name; the Worker custom domain must be detached (dashboard/wrangler) after the redirect is live")
        ch.append(Change("dns", f"{d['type']} {d['name']}", [f"{r['type']} {r['content']}" for r in clash] or None, d,
                         op={"dns_create": d}, note=note, blocked=blocked))
    m = want["mail"]
    if m:
        blocked = None
        if m["kind"] == "send" and not zone.get("mail_verified"):
            blocked = "mail_verified not set: send one contact-form test and check spf/dkim/dmarc=pass first"
        spf = _apex_txt(dns, name, "v=spf1")
        if len(spf) > 1:
            raise SystemExit(f"{name}: {len(spf)} SPF records at the apex. Stopping.")
        if not spf:
            ch.append(Change("dns", f"TXT {name} (SPF)", None, m["spf"], blocked=blocked,
                             op={"dns_create": {"type": "TXT", "name": name, "content": m["spf"], "ttl": 1}}))
        elif spf[0]["content"].strip('"') != m["spf"]:
            ch.append(Change("dns", f"TXT {name} (SPF)", spf[0]["content"], m["spf"], blocked=blocked,
                             op={"dns_update": spf[0]["id"], "record": {"type": "TXT", "name": name, "content": m["spf"], "ttl": 1}}))
        dm = [r for r in dns if r["type"] == "TXT" and r["name"] == f"_dmarc.{name}"]
        if len(dm) > 1:
            raise SystemExit(f"{name}: {len(dm)} DMARC records. Stopping.")
        rec = {"type": "TXT", "name": f"_dmarc.{name}", "content": m["dmarc"], "ttl": 1}
        if not dm:
            ch.append(Change("dns", f"TXT _dmarc.{name}", None, m["dmarc"], op={"dns_create": rec}, blocked=blocked))
        elif dm[0]["content"].strip('"') != m["dmarc"]:
            ch.append(Change("dns", f"TXT _dmarc.{name}", dm[0]["content"], m["dmarc"], op={"dns_update": dm[0]["id"], "record": rec},
                             blocked=blocked))
        mx = [r for r in dns if r["type"] == "MX" and r["name"] == name]
        if m["null_mx"]:
            if any(r["content"] not in (".", "") for r in mx):
                raise SystemExit(f"{name}: mail=none but the zone has MX {[r['content'] for r in mx]}. Stopping.")
            if not mx:
                ch.append(Change("dns", f"MX {name} (null MX)", None, "0 .",
                                 op={"dns_create": {"type": "MX", "name": name, "content": ".", "priority": 0, "ttl": 1}}))
    if want["rules"] is not None:
        for ph in PHASES:
            c, put = diff_rules(ph, state["rules"][ph], want["rules"][ph], zone, secrets)
            if put is not None:
                c[0].op = {"phase": ph, "rules": put}
            ch += c
    if want["bot"] and state["bot"] != want["bot"]:
        ch.append(Change("bot", "bot_management", state["bot"], want["bot"], op={"bot": want["bot"]}))
    return ch


# ----------------------------------------------------------------------------------------------------------------- output
def _fmt(v) -> str:
    return json.dumps(v, ensure_ascii=False) if not isinstance(v, str) else v


def render(zone: dict, changes: list[Change], secrets: dict | None) -> str:
    out = [f"=== {zone['name']} ({zone['role']}{', alias of ' + zone['alias_of'] if zone.get('alias_of') else ''}, "
           f"mail={zone.get('mail')}): {len(changes)} change(s)"]
    for c in changes:
        c2 = redact({"current": c.current, "desired": c.desired}, secrets)
        tag = " [BLOCKED: " + c.blocked + "]" if c.blocked else ""
        out.append(f"  {c.area} :: {c.key}{tag}")
        if c.current is not None:
            out.append(f"    - {_fmt(c2['current'])}")
        if c.desired is not None:
            out.append(f"    + {_fmt(c2['desired'])}")
        if c.note:
            out.append(f"    note: {c.note}")
    return "\n".join(out)


# ----------------------------------------------------------------------------------------------------------------- apply
def apply_zone(cl: Client, zone_id: str, zone: dict, changes: list[Change], secrets: dict | None) -> None:
    order = {"setting": 0, "dns": 1, "dnssec": 2, "rules:http_request_firewall_custom": 3, "rules:http_ratelimit": 4,
             "rules:http_request_dynamic_redirect": 5, "bot": 6}
    for c in sorted((c for c in changes if c.op and not c.blocked), key=lambda c: order[c.area]):
        op = c.op
        if "setting" in op:
            cl.call("PATCH", f"/zones/{zone_id}/settings/{op['setting']}", {"value": op["value"]})
        elif "dns_create" in op:
            cl.call("POST", f"/zones/{zone_id}/dns_records", op["dns_create"])
        elif "dns_update" in op:
            cl.call("PATCH", f"/zones/{zone_id}/dns_records/{op['dns_update']}", op["record"])
        elif "dnssec" in op:
            cl.call("PATCH", f"/zones/{zone_id}/dnssec", {"status": "active"})
        elif "phase" in op:
            rules = op["rules"]
            missing = unknown_secrets(rules, secrets)
            if missing:
                raise SystemExit(f"{', '.join(sorted(missing))} not set (env or .env). Stopping before the rules.")
            rules = subst(rules, secrets)
            cl.call("PUT", f"/zones/{zone_id}/rulesets/phases/{op['phase']}/entrypoint", {"rules": rules})
        elif "bot" in op:
            cl.call("PUT", f"/zones/{zone_id}/bot_management", op["bot"])
        print(f"  applied: {c.area} :: {c.key}")


def backup_path(zone_name: str, now: datetime) -> Path:
    """Time in the name: a second apply the same day must not overwrite the first snapshot (13 Dec, glasgowloop.uk)."""
    return ROOT / ".claude" / "backups" / f"{now.strftime('%Y-%m-%d_%H%M%S')}_cf_baseline_{zone_name}.json"


def load_cfg():
    base = json.loads((CFG / "baseline.json").read_text(encoding="utf-8"))
    zones = json.loads((CFG / "zones.json").read_text(encoding="utf-8"))["zones"]
    return base, zones


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--zone", action="append", help="zone name (repeatable); default every zone in zones.json")
    ap.add_argument("--apply", action="store_true", help="write; needs CLOUDFLARE_API_TOKEN_EDIT and exactly one --zone")
    a = ap.parse_args(argv)
    base, zones = load_cfg()
    pick = [z for z in zones if not a.zone or z["name"] in a.zone]
    if a.zone and len(pick) != len(a.zone):
        raise SystemExit(f"unknown zone(s): {set(a.zone) - {z['name'] for z in pick}}")
    if a.apply and len(pick) != 1:
        raise SystemExit("--apply takes exactly one --zone (owner: zone by zone).")
    token = env_value("CLOUDFLARE_API_TOKEN_EDIT" if a.apply else "CLOUDFLARE_API_TOKEN_READ")
    if not token:
        raise SystemExit("token missing")
    secrets = {name: env_value(name) for name in SECRETS}
    cl = Client(token)
    ids = {z["name"]: z["id"] for z in cl.call("GET", "/zones?per_page=50")}
    drift = 0
    for z in pick:
        state = fetch_state(cl, ids[z["name"]])
        changes = diff_zone(z, state, desired_state(base, z, zones), secrets)
        print(render(z, changes, secrets))
        drift += len(changes)
        if a.apply and changes:
            snap = backup_path(z["name"], datetime.now())
            snap.write_text(json.dumps(redact(state, secrets), indent=1, ensure_ascii=False), encoding="utf-8")
            print(f"  backup: {snap.relative_to(ROOT)}")
            apply_zone(cl, ids[z["name"]], z, changes, secrets)
            after = diff_zone(z, fetch_state(cl, ids[z["name"]]), desired_state(base, z, zones), secrets)
            left = [c for c in after if not c.blocked]
            print(render(z, after, secrets).replace("===", "=== AFTER", 1))
            if left:
                print(f"  VERIFY FAILED: {len(left)} change(s) still differ")
                return 1
    if a.apply:
        return 0  # verified: what is left (if anything) is blocked on purpose and printed above
    return 3 if drift else 0


if __name__ == "__main__":
    sys.exit(main())
