"""scripts/cf_baseline.py diff logic. No network: fixtures are real fetch_state() snapshots from 13 Dec 2026 (rule 15), with the
deploy-check value redacted. Owner decisions: .claude/specs/cloudflare-baseline-c0-report.md."""
import copy
import json
from pathlib import Path

import pytest

from datetime import datetime

from scripts.cf_baseline import Change, backup_path, desired_state, diff_zone, load_cfg, redact, render

FIX = Path(__file__).parent / "fixtures" / "cf_baseline"
BASE, ZONES = load_cfg()


def state(name):
    return json.loads((FIX / f"{name}.json").read_text(encoding="utf-8"))["state"]


def zone(name, **over):
    return {**next(z for z in ZONES if z["name"] == name), **over}


def run(name, **over):
    z = zone(name, **over)
    return diff_zone(z, state(name), desired_state(BASE, z, ZONES))


def keys(changes):
    return {(c.area, c.key) for c in changes}


def converge(st, changes):
    """The state a successful apply leaves behind (what the API returns afterwards), built from the ops."""
    st = copy.deepcopy(st)
    for c in changes:
        if c.blocked or not c.op:
            continue
        op = c.op
        if "setting" in op:
            st["settings"][op["setting"]] = op["value"]
        elif "dns_create" in op:
            st["dns"].append({"id": "new", **op["dns_create"]})
        elif "dns_update" in op:
            rec = next(r for r in st["dns"] if r["id"] == op["dns_update"])
            rec.update(op["record"])
        elif "dnssec" in op:
            st["dnssec"] = "pending"
        elif "phase" in op:
            st["rules"][op["phase"]] = [dict(r, id=r.get("id", "x" + r.get("ref", ""))) for r in op["rules"]]
        elif "bot" in op:
            st["bot"] = dict(op["bot"])
    return st


@pytest.mark.parametrize("name", ["brookingsview.com", "broomfieldview.com", "glasgowloop.uk", "thechicagoview.com"])
def test_apply_then_dry_run_is_clean(name):
    """Idempotent: after the ops are applied, the only differences left are the blocked mail items."""
    z = zone(name)
    changes = run(name)
    after = diff_zone(z, converge(state(name), changes), desired_state(BASE, z, ZONES))
    assert all(c.blocked for c in after), render(z, after, None)


def test_brookings_keeps_ip_blocks_between_deploy_skip_and_country_rule():
    """Owner 13 Dec: the IP blocks stay (35 hits in 30 days). Kept rules keep their id, after the deploy skip."""
    put = next(c.op for c in run("brookingsview.com") if c.op.get("phase") == "http_request_firewall_custom")["rules"]
    assert [r.get("ref") if str(r.get("ref", "")).startswith("vm-") else r["description"] for r in put] == [
        "vm-deploy-skip", "vm-qa-skip", "Block 185.177.72.38 - curl flood", "Block ip", "vm-country-challenge"]
    assert all(r.get("id") for r in put[2:4])


def test_send_zone_mail_is_blocked_until_mail_verified():
    blocked = {c.key for c in run("brookingsview.com") if c.blocked}
    assert blocked == {"TXT brookingsview.com (SPF)", "TXT _dmarc.brookingsview.com"}
    assert not [c for c in run("brookingsview.com", mail_verified="2026-12-14") if c.blocked]


def test_unmanaged_rule_stops():
    """Brookings with one changed field: 'Block ip' no longer listed in keep_rules."""
    with pytest.raises(SystemExit, match="Block ip"):
        run("brookingsview.com", keep_rules=["Block 185.177.72.38 - curl flood"])


def test_country_sets_us_and_uk():
    # Glasgow runs vm-scanner-block since 14 Dec; its country rule is still what a rollback (edge_rule country-challenge) rebuilds.
    def country(name):
        rules = desired_state(BASE, zone(name, edge_rule="country-challenge"), ZONES)["rules"]["http_request_firewall_custom"]
        return next(r for r in rules if r["ref"] == "vm-country-challenge")["expression"]
    us, uk = country("brookingsview.com"), country("glasgowloop.co.uk")
    assert 'ip.geoip.country in {"US" "CA" "SE"}' in us
    assert 'ip.geoip.country in {"GB" "IE" "SE" "US"}' in uk and '"UK"' not in uk
    assert 'starts_with(http.request.uri.path, "/.well-known/")' in uk  # a prefix, not the exact path it was


def test_glasgow_scanner_block_replaces_country_challenge_us_unchanged():
    # Owner 2026-12-14: Glasgow only; the three US zones keep vm-country-challenge.
    def refs(name, **over):
        return [r["ref"] for r in desired_state(BASE, zone(name, **over), ZONES)["rules"]["http_request_firewall_custom"]]
    assert refs("glasgowloop.co.uk") == ["vm-deploy-skip", "vm-qa-skip", "vm-scanner-block"]
    for us in ("brookingsview.com", "broomfieldview.com", "morenovalleyview.com"):
        assert "vm-country-challenge" in refs(us) and "vm-scanner-block" not in refs(us), us
    rule = next(r for r in desired_state(BASE, zone("glasgowloop.co.uk"), ZONES)["rules"]["http_request_firewall_custom"]
                if r["ref"] == "vm-scanner-block")
    assert rule["action"] == "block"
    assert rule["expression"].startswith('(not starts_with(http.request.uri.path, "/cdn-cgi/") and (')
    assert 'not starts_with(http.request.uri.path, "/.well-known/")' in rule["expression"]
    # 14 Dec: the API refused contains(f, "x") with "unknown identifier" (code 20127): contains is an operator, f contains "x".
    assert "contains(" not in rule["expression"]
    assert 'lower(http.request.uri.path) contains ".env"' in rule["expression"]
    with pytest.raises(SystemExit):
        refs("glasgowloop.co.uk", edge_rule="scanner")


def test_alias_gets_redirect_null_mail_and_notes_the_worker_custom_domain():
    ch = {c.key: c for c in run("glasgowloop.uk")}
    assert "add vm-alias-redirect" in ch
    assert ch["A glasgowloop.uk"].note and "read-only" in ch["A glasgowloop.uk"].note
    # 13 Dec apply: the API refuses an A record next to a Workers custom domain (81062) -> blocked, never sent
    assert ch["A glasgowloop.uk"].blocked and ch["A www.glasgowloop.uk"].blocked
    assert ch["MX glasgowloop.uk (null MX)"].op["dns_create"] == {"type": "MX", "name": "glasgowloop.uk", "content": ".",
                                                                   "priority": 0, "ttl": 1}
    assert "rules:http_request_firewall_custom" not in {c.area for c in ch.values()}


def test_other_role_touches_only_tls_hsts_dnssec_https():
    z = {"name": "thechicagoview.com", "role": "other", "mail": "untouched"}
    ch = diff_zone(z, state("thechicagoview.com"), desired_state(BASE, z, ZONES))
    assert {c.key for c in ch} <= {"ssl", "min_tls_version", "tls_1_3", "always_use_https", "security_header", "status"}


def test_deploy_check_value_never_printed():
    st = state("broomfieldview.com")
    st["rules"]["http_request_firewall_custom"][0]["expression"] = st["rules"]["http_request_firewall_custom"][0][
        "expression"].replace("<DEPLOY_CHECK_SECRET>", "s3cretValue123")
    assert "s3cretValue123" not in json.dumps(redact(st, None))
    out = render(zone("broomfieldview.com"), [Change("x", "y", "a s3cretValue123 qaTok999", None)],
                 {"DEPLOY_CHECK_SECRET": "s3cretValue123", "QA_BYPASS_TOKEN": "qaTok999"})
    assert "s3cretValue123" not in out and "qaTok999" not in out
    live_qa = {"expression": 'http.request.headers["x-qa-bypass"][0] eq "qaTok999"'}
    assert "qaTok999" not in json.dumps(redact(live_qa, None))


def test_qa_skip_on_city_zones_only():
    """Owner 13 Dec: QA bypass like the deploy skip, on every city zone; parked/alias/other zones get no custom rules."""
    for name in ("glasgowloop.co.uk", "brookingsview.com", "broomfieldview.com", "morenovalleyview.com", "thechicagoview.com"):
        refs = [r["ref"] for r in desired_state(BASE, zone(name), ZONES)["rules"]["http_request_firewall_custom"]]
        assert refs[:2] == ["vm-deploy-skip", "vm-qa-skip"], name
    qa = BASE["rules"]["vm-qa-skip"]
    assert qa["expression"] == '(http.request.headers["x-qa-bypass"][0] eq "<QA_BYPASS_TOKEN>")'
    assert desired_state(BASE, zone("glasgowloop.uk"), ZONES)["rules"]["http_request_firewall_custom"] == []


def test_earlywatt_gets_no_mail_records_vertoq_untouched():
    """Owner 13 Dec (late): earlywatt.com null MX + SPF -all + DMARC reject; vertoq.net email as is."""
    assert desired_state(BASE, zone("earlywatt.com"), ZONES)["mail"]["null_mx"] is True
    assert desired_state(BASE, zone("vertoq.net"), ZONES)["mail"] is None


def test_live_deploy_check_value_compared_to_the_secret():
    """13 Dec Glasgow apply: the live rule holds the real value, the template the placeholder -> a false 'update' after apply."""
    z = zone("brookingsview.com", mail_verified="x")
    want = desired_state(BASE, z, ZONES)
    st = converge(state("brookingsview.com"), diff_zone(z, state("brookingsview.com"), want))
    rule = next(r for r in st["rules"]["http_request_firewall_custom"] if r.get("ref") == "vm-deploy-skip")
    rule["expression"] = rule["expression"].replace("<DEPLOY_CHECK_SECRET>", "newValue")
    qa = next(r for r in st["rules"]["http_request_firewall_custom"] if r.get("ref") == "vm-qa-skip")
    qa["expression"] = qa["expression"].replace("<QA_BYPASS_TOKEN>", "qaValue")
    assert diff_zone(z, st, want, {"DEPLOY_CHECK_SECRET": "newValue", "QA_BYPASS_TOKEN": "qaValue"}) == []
    assert diff_zone(z, st, want, None) == []  # values unknown: not comparable, not drift
    assert [c.key for c in diff_zone(z, st, want, {"DEPLOY_CHECK_SECRET": "rotatedAgain", "QA_BYPASS_TOKEN": "qaValue"})] == [
        "update vm-deploy-skip"]
    assert [c.key for c in diff_zone(z, st, want, {"DEPLOY_CHECK_SECRET": "newValue", "QA_BYPASS_TOKEN": "otherQa"})] == [
        "update vm-qa-skip"]


def test_two_applies_the_same_day_keep_both_backups():
    """13 Dec: the second glasgowloop.uk apply overwrote the first snapshot (name had only the date)."""
    a = backup_path("glasgowloop.uk", datetime(2026, 12, 13, 20, 31, 5))
    b = backup_path("glasgowloop.uk", datetime(2026, 12, 13, 21, 44, 0))
    assert a != b and a.name.startswith("2026-12-13_203105_")


def test_resend_records_dkim_blocked_until_set():
    """The resend block (Chicago C2 pattern, 17 Dec): MX + SPF at send., DKIM at resend._domainkey (blocked until its value from the
    Resend dashboard is in zones.json). The apex null MX stays. Tested on Chicago's zone with the block added back."""
    ch = {c.key: c for c in run("thechicagoview.com", resend={"region": "eu-west-1", "dkim": None})}
    mx = ch["MX send.thechicagoview.com"]
    assert mx.op["dns_create"]["content"] == "feedback-smtp.eu-west-1.amazonses.com" and mx.op["dns_create"]["priority"] == 10
    assert not mx.blocked
    assert ch["TXT send.thechicagoview.com"].op["dns_create"]["content"] == "v=spf1 include:amazonses.com ~all"
    dk = ch["TXT resend._domainkey.thechicagoview.com"]
    assert dk.blocked and "_blocked" not in dk.op["dns_create"]
    # the apex keeps the null MX (the fixture is the 13 Dec snapshot from before the apply that created it)
    assert [k for k in ch if k.startswith("MX thechicagoview.com")] == ["MX thechicagoview.com (null MX)"]
    done = run("thechicagoview.com", resend={"region": "eu-west-1", "dkim": "p=REALVALUE"})
    assert not next(c for c in done if c.key == "TXT resend._domainkey.thechicagoview.com").blocked


def test_chicago_has_no_resend_records_after_18_dec():
    """Owner 18 Dec: Chicago sends from the shared verified sender; send.thechicagoview.com MX+TXT deleted. The zone must not
    recreate them (before: zones.json still had the resend block and --apply would have put both back)."""
    assert "resend" not in zone("thechicagoview.com")
    assert not [c.key for c in run("thechicagoview.com") if "send." in c.key or "resend." in c.key]


def test_manchester_scanner_block_no_country_challenge_no_resend_null_mx():
    """Owner 22 Dec (M6): manchesterview.co.uk like Glasgow (vm-scanner-block, no country challenge), no Resend records, null MX kept."""
    want = desired_state(BASE, zone("manchesterview.co.uk"), ZONES)
    assert [r["ref"] for r in want["rules"]["http_request_firewall_custom"]] == ["vm-deploy-skip", "vm-qa-skip", "vm-scanner-block"]
    assert "ip.geoip.country" not in json.dumps(want["rules"])
    assert want["dns"] == [{"type": "A", "name": "www.manchesterview.co.uk", "content": "192.0.2.1", "proxied": True}]
    assert want["mail"]["null_mx"] is True and want["mail"]["spf"] == "v=spf1 -all"


def test_manchesterview_uk_is_a_301_alias_of_the_co_uk():
    """Owner 22 Dec: .uk and www.uk -> https://manchesterview.co.uk, path and query kept; its null MX stays."""
    want = desired_state(BASE, zone("manchesterview.uk"), ZONES)
    (rule,) = want["rules"]["http_request_dynamic_redirect"]
    assert rule["expression"] == '(http.host in {"manchesterview.uk" "www.manchesterview.uk"})'
    to = rule["action_parameters"]["from_value"]
    assert to["status_code"] == 301 and to["preserve_query_string"] is True
    assert to["target_url"]["expression"] == 'concat("https://manchesterview.co.uk", http.request.uri.path)'
    assert want["rules"]["http_request_firewall_custom"] == [] and want["mail"]["null_mx"] is True


def test_chicago_gsc_verification_txt_blocked_until_set():
    """Search Console domain property (owner 18 Dec): apex TXT google-site-verification=..., blocked until zones.json has the value;
    the value works with or without the prefix, a dashboard-quoted live copy is no change, and other zones get no record."""
    key = "TXT thechicagoview.com"
    # Owner 18 Dec: thechicagoview.com was verified automatically through Cloudflare; the zone has no gsc_verification key -> no record.
    assert "gsc_verification" not in zone("thechicagoview.com")
    assert all(c.key != key for c in run("thechicagoview.com"))
    g = next(c for c in run("thechicagoview.com", gsc_verification=None) if c.key == key)
    assert g.blocked and "_blocked" not in g.op["dns_create"]
    for v in ("google-site-verification=TOKEN123", "TOKEN123"):
        c = next(c for c in run("thechicagoview.com", gsc_verification=v) if c.key == key)
        assert not c.blocked and c.op["dns_create"]["content"] == "google-site-verification=TOKEN123"
    z = zone("thechicagoview.com", gsc_verification="TOKEN123")
    st = copy.deepcopy(state("thechicagoview.com"))
    st["dns"].append({"id": "g", "type": "TXT", "name": "thechicagoview.com", "content": '"google-site-verification=TOKEN123"', "proxied": False})
    assert key not in [c.key for c in diff_zone(z, st, desired_state(BASE, z, ZONES))]
    assert all(c.key != "TXT brookingsview.com" for c in run("brookingsview.com"))


def test_apex_txt_is_not_blocked_by_the_workers_custom_domain_aaaa():
    """18 Dec dry run: the live apex holds the Worker's read-only AAAA 100::; a TXT there is no clash (only A/AAAA/CNAME are)."""
    z = zone("thechicagoview.com", gsc_verification="TOKEN123")
    st = copy.deepcopy(state("thechicagoview.com"))
    st["dns"].append({"id": "w", "type": "AAAA", "name": "thechicagoview.com", "content": "100::", "proxied": True, "meta": {"read_only": True}})
    c = next(c for c in diff_zone(z, st, desired_state(BASE, z, ZONES)) if c.key == "TXT thechicagoview.com")
    assert not c.blocked and c.note is None and c.current is None


def test_resend_records_match_quoted_txt_as_on_the_us_zones():
    """brookingsview.com's live Resend TXT records come back quoted (dashboard-made); the same value unquoted is no change."""
    z = zone("brookingsview.com", resend={"region": "eu-west-1", "dkim": "p=ABC"})
    st = copy.deepcopy(state("brookingsview.com"))
    st["dns"] += [
        {"id": "a", "type": "MX", "name": "send.brookingsview.com", "content": "feedback-smtp.eu-west-1.amazonses.com", "priority": 10, "proxied": False},
        {"id": "b", "type": "TXT", "name": "send.brookingsview.com", "content": '"v=spf1 include:amazonses.com ~all"', "proxied": False},
        {"id": "c", "type": "TXT", "name": "resend._domainkey.brookingsview.com", "content": '"p=ABC"', "proxied": False},
    ]
    left = [c.key for c in diff_zone(z, st, desired_state(BASE, z, ZONES)) if "send." in c.key or "resend." in c.key]
    assert left == []
