"""Config-driven runner.

Läser configs/<town>.json, kör varje AKTIVERAD datakälla i tur och ordning:
  fetch → save_snapshot → parse → dedup-upsert → logga scrape_run.

Ingen ort-specifik logik här — allt kommer från configen. Ny ort = ny config.

Körning:
    python -m scrapers.runner --config configs/brookings_sd.json
    python -m scrapers.runner --config configs/brookings_sd.json --only weather weather_alerts
"""
from __future__ import annotations

import argparse
import importlib
import json
import os
import sys
import traceback
from datetime import datetime, timezone
from pathlib import Path

# gör paketimport möjlig oavsett var scriptet körs ifrån
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from db import db  # noqa: E402
from scrapers.base_parser import BaseParser, StubParser  # noqa: E402
from scrapers.alerts import send_alert  # noqa: E402
from scrapers.alert_state import reconcile  # noqa: E402

# ---------------------------------------------------------------------------
# Registry: mappar config-fältet "type" (eller "parser") → parser-klass.
# Håll denna som enda ställe där nya källor kopplas in.
# ---------------------------------------------------------------------------
REGISTRY: dict[str, str] = {
    # verifierade / dokumenterade API:er (byggda på riktigt)
    "noaa":            "scrapers.parsers.noaa:NoaaParser",
    "nws":             "scrapers.parsers.nws_alerts:NwsAlertsParser",
    "met_office_warnings": "scrapers.parsers.met_office_warnings_v1:MetOfficeWarningsParser",
    "met_office_datahub": "scrapers.parsers.met_office_site_specific_v1:MetOfficeSiteSpecificParser",
    "legistar":        "scrapers.parsers.legistar_v1:LegistarParser",
    "escribe":         "scrapers.parsers.escribe_v1:EscribeParser",
    "agendalink":      "scrapers.parsers.agendalink_v1:AgendaLinkParser",
    "coins":           "scrapers.parsers.glasgow_coins_v1:GlasgowCoinsParser",
    "jobs":            "scrapers.parsers.jobs_v1:JobsParser",
    "rivco_assessor":  "scrapers.parsers.rivco_property_sales_v1:PropertySalesParser",
    # Local sports (SDSU Jackrabbits and later programs) run through sports/runner.py into sport_events, not through this registry.
    "pro_sports":      "scrapers.parsers.regional_sports_v1:RegionalSportsParser",
    "school_alerts":   "scrapers.parsers.school_alerts_v1:SchoolAlertsParser",
    "sdsu_events":     "scrapers.parsers.sdsu_events_v1:SdsuEventsParser",
    "traffic":         "scrapers.parsers.traffic_v1:TrafficParser",
    "cdot":            "scrapers.parsers.cdot_v1:CdotParser",
    "vail_news":       "scrapers.parsers.vail_news_v1:VailNewsParser",
    "usda":            "scrapers.parsers.usda:UsdaParser",
    "alert_center_restrictions": "scrapers.parsers.alert_center_restrictions:AlertCenterRestrictionsParser",
    "capital_projects": "scrapers.parsers.capital_projects:CapitalProjectsParser",
    # stubbar (väntar på Stage 0-verifiering av källstruktur)
    "smartgov":        "scrapers.parsers.smartgov_v1:SmartGovParser",
    "civicengage_agenda_center": "scrapers.parsers.civicengage_pdf_v1:CivicEngageParser",
    "chicago_elms":    "scrapers.parsers.chicago_elms_v1:ChicagoElmsParser",
    "cta_alerts":      "scrapers.parsers.cta_alerts_v1:CtaAlertsParser",
    "sd_dot_511":      "scrapers.parsers.sd511:SD511Parser",
    "county_alerts":   "scrapers.parsers.county_alerts:CountyAlertsParser",
    "events":          "scrapers.parsers.events:EventsParser",
}

# vissa källor anger provider/typ på olika sätt; normalisera.
# source_key är den yttre nyckeln i data_sources (t.ex. "county_alerts", "events") --
# provas som SISTA fallback, eftersom flera REGISTRY-nycklar råkar vara namngivna
# efter source_key snarare än efter type/provider/parser-fältens faktiska värden
# (upptäckt 2026-07-17: "events" har type="multi", "county_alerts" har
# type="html_scrape" -- ingetdera matchar REGISTRY-nyckeln på fältvärde).
def _resolve_key(source_cfg: dict, source_key: str | None = None) -> str | None:
    for candidate in (source_cfg.get("provider"),
                      source_cfg.get("type"),
                      source_cfg.get("parser")):
        if candidate and candidate in REGISTRY:
            return candidate
    # weather-blocket har type="api", provider="noaa"
    if source_cfg.get("type") == "api" and source_cfg.get("provider") in REGISTRY:
        return source_cfg["provider"]
    if source_key and source_key in REGISTRY:
        return source_key
    return None


def _load_parser(dotted: str, cfg: dict, source_cfg: dict) -> BaseParser:
    module_path, class_name = dotted.split(":")
    module = importlib.import_module(module_path)
    klass = getattr(module, class_name)
    return klass(cfg, source_cfg)


def run_source(conn, cfg: dict, source_key: str, source_cfg: dict, open_keys: set[str] | None = None) -> None:
    town_id = cfg["town_id"]
    reg_key = _resolve_key(source_cfg, source_key)
    if not reg_key:
        print(f"  [{source_key}] ingen parser registrerad — hoppar över")
        run_id = db.start_run(conn, town_id, source_key)
        db.finish_run(conn, run_id, status="skipped")
        return

    # refresh_minutes-spärr: scrape.yml/moval-scrape.yml kör VARJE aktiverad
    # källa en gång/timme oavsett vad den här källan själv anger -- utan
    # spärren skulle en nyckelbegränsad betal-/kvot-API (t.ex. Adzuna, ~33
    # anrop/dag på gratisnivån) tömmas på några timmar. Ofarligt att hoppa
    # över tyst (inget scrape_run-rad, ingen konsekvens för
    # consecutive_failures) -- det här är ett rutinmässigt "inte dags än",
    # inte ett fel. Källor utan refresh_minutes körs som förut, varje gång.
    # run_at_utc_hours-spärr (Fas 5 källa 2, ägaren 2026-11-20: kapitalprojekten högst en gång per dygn, i 11:00 UTC-körningen):
    # cron-dispatchern startar broomfield-scrape 11:00 och 23:00 UTC på minuten, så källan körs bara i de listade timmarna.
    # Tyst, utan scrape_run-rad, precis som refresh_minutes nedan.
    run_hours = source_cfg.get("run_at_utc_hours")
    if run_hours and datetime.now(timezone.utc).hour not in run_hours:
        print(f"  [{source_key}] hoppar över -- körs bara {run_hours} UTC")
        return

    refresh_minutes = source_cfg.get("refresh_minutes")
    if refresh_minutes:
        last = db.last_run_at(conn, town_id, source_key)
        if last is not None:
            elapsed = (datetime.now(timezone.utc) - last).total_seconds() / 60
            if elapsed < refresh_minutes:
                print(f"  [{source_key}] hoppar över -- kördes för {elapsed:.0f} min sedan "
                      f"(refresh_minutes={refresh_minutes})")
                return

    parser = _load_parser(REGISTRY[reg_key], cfg, source_cfg)
    parser.source_key = source_key
    run_id = db.start_run(conn, town_id, source_key)

    # stubbar loggas som 'stub' och avslutas tyst
    if isinstance(parser, StubParser):
        print(f"  [{source_key}] STUB — {parser.todo}")
        db.finish_run(conn, run_id, status="stub")
        return

    try:
        fetched = parser.fetch()
        snapshot_id = None
        if fetched.raw:
            snapshot_id = db.save_snapshot(
                conn, town_id, source_key, fetched.url, fetched.raw, fetched.content_type
            )
        # The raw fetch this run's rows come from (traffic incident versions keep it, Phase 1A).
        parser.snapshot_id = snapshot_id
        records = parser.parse(fetched)
        # Optional per-parser step before the rows are written (events: one identity per event across a feed and its JSON-LD fallback).
        prepare = getattr(parser, "before_upsert", None)
        if prepare is not None:
            records = prepare(conn, records)
        new = db.upsert_records(conn, parser.table, town_id, records, snapshot_id,
                                 conflict_columns=parser.conflict_columns,
                                 update_columns=parser.update_columns,
                                 dedup_check_columns=parser.dedup_check_columns,
                                 merge_raw_data=parser.merge_raw_data,
                                 identity_key=parser.identity_key,
                                 jsonb_columns=parser.jsonb_columns)
        # Optional per-parser step after the rows are written (alert_center_restrictions: the 72 h unknown alert). The parser's
        # own hook must not raise; it runs inside this try so a bug in it still shows as a failed run.
        after = getattr(parser, "after_upsert", None)
        if after is not None:
            after(conn)
        # En källa vars huvudhämtning lyckades men vars PER-DOKUMENT-hämtningar
        # (agenda/minutes/action summary m.fl., se FetchResult-fältens
        # docstring) alla misslyckades ska inte se ut som 'ok' -- det var
        # exakt den bugg som gjorde Moreno Valleys Cloudflare-blockerade
        # minutes/action-summary-hämtningar osynliga i scrape_runs i 7+
        # veckor (se .claude/state.md, round 5 punkt 3).
        status = "ok"
        if fetched.docs_attempted > 0 and fetched.docs_failed >= fetched.docs_attempted:
            status = "degraded"
        db.finish_run(conn, run_id, status=status, http_code=fetched.http_code,
                      items_found=len(records), items_new=new,
                      docs_attempted=fetched.docs_attempted,
                      docs_failed=fetched.docs_failed,
                      docs_last_error=fetched.docs_last_error)
        print(f"  [{source_key}] {status} — {len(records)} poster, {new} nya"
              + (f" ({fetched.docs_failed}/{fetched.docs_attempted} dokument misslyckades)"
                 if fetched.docs_attempted else ""))
    except FileNotFoundError as exc:
        # Källor som rivco_property_sales_v1.py kräver en MÄNSKLIGT nedladdad
        # lokal fil (robots.txt blockerar AI-agenter från själva sajten, se
        # den parserns moduldocstring) -- filen läggs aldrig i git (för stor,
        # se .gitignore), så den finns per definition ALDRIG i en CI-runners
        # checkout. Det är väntat, inte ett driftfel: skriv som 'skipped',
        # inte 'error', så det inte räknas mot consecutive_failures/alerting
        # -- annars mejlar/webhookar ALERT_WEBHOOK om samma "fel" varje vecka
        # för evigt (upptäckt 2026-08-27: property_sales/moreno_valley_ca
        # hade felat i minst 10 körningar i rad, redan över alert-tröskeln).
        db.finish_run(conn, run_id, status="skipped", error=str(exc))
        print(f"  [{source_key}] hoppar över -- {exc}")
    except Exception as exc:  # noqa: BLE001
        err = f"{exc.__class__.__name__}: {exc}"
        db.finish_run(conn, run_id, status="error", error=err)
        fails = db.consecutive_failures(conn, town_id, source_key)
        print(f"  [{source_key}] FEL ({fails} i rad): {err}", file=sys.stderr)
        traceback.print_exc()
        # alerting: samma källa har failat upprepat -> ett larm, en påminnelse per dygn (alert_state), inte ett per körning
        if fails >= int(os.environ.get("ALERT_AFTER_FAILURES", "3")):
            report_failure(conn, town_id, source_key, fails, err)
        return
    resolve_alerts(conn, town_id, [source_key], open_keys)  # a finished, non-error run: an open failure alert for this source is over


# Owner 2026-12-05 p3: the repeated-failure alert goes through alert_state (scrapers/alert_state.py): one "new problem", one reminder a
# day, and one "resolved" when the source runs without an error again or is turned off/paused in config. One key per source; the
# trailing "|" keeps "events" from matching "events_x" in reconcile()'s prefix scope.
def scrape_alert_key(town_id: str, source_key: str) -> str:
    return f"scrape|{town_id}|{source_key}|"


def _title(town_id: str, source_key: str) -> str:
    return f"[{town_id}] scraper {source_key}"


def report_failure(conn, town_id: str, source_key: str, fails: int, err: str) -> None:
    key = scrape_alert_key(town_id, source_key)
    msg = f"[{town_id}] scraper '{source_key}' failat {fails} ggr i rad: {err}"
    print(f"ALERT: {msg}", file=sys.stderr)
    if reconcile(conn, key, {key: msg}, title=_title(town_id, source_key)) is None:
        _alert(town_id, source_key, fails, err)  # alert_state unreachable: never lose the alert


def resolve_alerts(conn, town_id: str, source_keys: list[str], open_keys: set[str] | None = None) -> None:
    """Closes the open failure alert of each source (one "resolved" message). open_keys: the open keys read at the start of this run
    (open_alert_keys), so a source without an open alert costs no query; None = alert_state could not be read, nothing to close."""
    if open_keys is None:
        return
    for source_key in source_keys:
        key = scrape_alert_key(town_id, source_key)
        if key in open_keys:
            reconcile(conn, key, {}, title=_title(town_id, source_key))


def open_alert_keys(conn, town_id: str) -> set[str] | None:
    """The open scrape-failure keys of this town, or None when alert_state cannot be read."""
    try:
        rows = conn.execute("SELECT alert_key FROM alert_state WHERE resolved_at IS NULL AND starts_with(alert_key, %s)",
                            (f"scrape|{town_id}|",)).fetchall()
        return {r[0] for r in rows}
    except Exception as exc:  # noqa: BLE001 -- table not migrated, read-only run: no resolving this run
        print(f"[alert_state] unavailable ({exc.__class__.__name__}); open scrape alerts not checked", file=sys.stderr)
        try:
            conn.rollback()
        except Exception:  # noqa: BLE001
            pass
        return None


def source_runs(source_cfg: dict) -> bool:
    """Enabled and not paused at the top level (same rule as site/src/lib/about-sources.ts blockRuns)."""
    return bool(source_cfg.get("enabled", False)) and not source_cfg.get("paused")


def _alert(town_id: str, source_key: str, fails: int, err: str) -> None:
    """Enkelt händelsestyrt larm via scrapers.alerts.send_alert (ALERT_WEBHOOK). Bara när alert_state inte går att nå."""
    msg = f"[{town_id}] scraper '{source_key}' failat {fails} ggr i rad: {err}"
    print(f"ALERT: {msg}", file=sys.stderr)
    send_alert(msg, title=_title(town_id, source_key))


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", required=True)
    ap.add_argument("--only", nargs="*", help="kör bara dessa källnycklar")
    args = ap.parse_args()

    cfg = json.loads(Path(args.config).read_text(encoding="utf-8"))
    sources = cfg.get("data_sources", {})

    with db.get_conn() as conn:
        db.ensure_town(conn, cfg)
        print(f"Kör {cfg['display_name']} ({cfg['town_id']})")
        open_keys = open_alert_keys(conn, cfg["town_id"])
        # A source turned off or paused in config cannot be failing: close its open alert (owner 2026-12-05 p3), whatever --only says.
        stopped = [k for k, s in sources.items() if not source_runs(s)]
        if open_keys:
            resolve_alerts(conn, cfg["town_id"], stopped, open_keys)
        for source_key, source_cfg in sources.items():
            if not source_runs(source_cfg):
                if source_cfg.get("enabled", False):
                    p = source_cfg["paused"] if isinstance(source_cfg["paused"], dict) else {}
                    print(f"  [{source_key}] pausad sedan {p.get('since')} -- ingen hämtning")
                continue
            if args.only and source_key not in args.only:
                continue
            run_source(conn, cfg, source_key, source_cfg, open_keys)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
