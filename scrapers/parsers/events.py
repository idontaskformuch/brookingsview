"""Lokala evenemang — kombinerar flera oberoende delkällor till "This Week in Brookings".

Varje delkälla i configens events.sources hanteras oberoende av de andra: en trasig
eller ej färdigbyggd delkälla ska aldrig blockera de som fungerar. Delkällor har ett
"kind"-fält som styr hur de hanteras:

  - "ical":        riktig iCal/ICS-feed, hämtas och parsas med `icalendar` (RFC 5545).
                    Fetch/parse-logiken bor i scrapers/event_sources.py (source
                    registry, Fas 3 del 1) -- lägg en NY kind där, inte här, när
                    fler källtyper (WebTrac, m.fl.) läggs till.
  - "blocked":      källan är medvetet AVSTÄNGD av policyskäl (t.ex. robots.txt nekar
                    åtkomst) -- loggas tydligt, körs aldrig, skrapas ALDRIG ändå.
  - "unconfirmed":  strukturen är inte verifierad än (Stage 0 ofullständig) -- loggas
                    och hoppas över tills en riktig feed-URL är bekräftad.

"blocked" och "unconfirmed" är inga riktiga hämtningsbara kinds -- de är inerta
markörer som kollas HÄR, innan registret ens konsulteras (se event_sources.py:s
egen kommentar om detta). En okänd kind (varken registrerad eller en av dessa två
markörer) hoppas också över, samma sätt som idag.

Detta är den viktigaste återbesöks-motorn tillsammans med sdsu_athletics (se PLAN.md).

STATUS 2026-07-17:
  - library (LibCal, brookingslibrary.libcal.com): BEKRÄFTAD, byggd, redo att testas.
  - city_parks_rec: POLICYBLOCKERAD -- cityofbrookings-sd.gov/robots.txt nekar
    automatiserad åtkomst till calendar.aspx. Skrapa aldrig, oavsett User-Agent-trick.
    Rätt väg: be staden om RSS/iCal/API när ni ändå kontaktar dem om SmartGov.
  - sdsu_events: overifierad. Sidans URL (sdstate.edu/events) är sannolikt en
    Localist/Concept3D-kalender med ett eget ICS-exportflöde, men det flödet är inte
    hittat/bekräftat än. Kräver samma researcha-i-browser-steg som library fick.
"""
from __future__ import annotations

import os

from scrapers.base_parser import BaseParser, FetchResult
from scrapers.event_sources import EMPTY_BODY_PREFIX, EVENT_SOURCE_KINDS, EmptyBody, occurrence_url
from scrapers.user_agent import user_agent

_INERT_KINDS = {
    "blocked": "policyblockerad (robots.txt) -- skrapas aldrig",
    "unconfirmed": "overifierad källa -- hoppar över (Stage 0 ofullständig)",
}


class EventsParser(BaseParser):
    table = "events"
    platform = "multi_events"
    # 2026-10-02, item D3: content_hash (see event_sources.py's
    # _parse_ical(), the only producer of 'events' rows today) is now keyed
    # on (source, uid) alone, a stable per-occurrence identity -- not
    # starts_at/title, which a source CAN legitimately change for the same
    # event (a real, live example: an organizer correcting a meetup's date
    # on GrowthZone between two scrapes produced two rows for the same
    # event instead of one corrected one). Without update_columns, a
    # corrected re-scrape would still hash-match the OLD row and then do
    # nothing, silently keeping the stale starts_at forever -- these are
    # exactly the fields a correction could touch. conflict_columns declared
    # explicitly (matches content_hash's own default target already) for
    # the same clarity reason agendalink_v1.py/escribe_v1.py both do.
    conflict_columns = ("town_id", "content_hash")
    update_columns = ["title", "starts_at", "ends_at", "venue", "url", "raw_data"]

    def _headers(self) -> dict:
        return {"User-Agent": user_agent(self.town_id)}

    def fetch(self) -> FetchResult:
        sources = self.source_cfg.get("sources", [])
        blobs: dict[str, bytes] = {}
        empty: list[str] = []

        for src in sources:
            name = src.get("name")
            kind = src.get("kind")

            paused = src.get("paused")
            if paused:  # owner 2026-11-24: no request at all (not even robots.txt) while we wait for permission; staleness.py skips it too
                print(f"    [events:{name}] pausad sedan {paused.get('since')}: {paused.get('reason')} -- ingen hämtning")
                continue

            if kind in _INERT_KINDS:
                print(f"    [events:{name}] {_INERT_KINDS[kind]}")
                continue

            source_kind = EVENT_SOURCE_KINDS.get(kind)
            if source_kind is None:
                print(f"    [events:{name}] okänd kind='{kind}' -- hoppar över")
                continue

            try:
                blob = source_kind.fetch(src, self._headers())
            except EmptyBody as exc:  # already printed; recorded on the run for ops.ical-empty
                empty.append(name)
                if exc.fallback:  # the JSON-LD page read instead (jsonld_fallback_url): its rows, the feed still counts as empty
                    blobs[name] = exc.fallback
                continue
            except Exception as exc:  # noqa: BLE001 — en trasig delkälla ska inte fälla de andra
                print(f"    [events:{name}] fel vid hämtning: {exc}")
                continue
            if blob is None:
                continue
            blobs[name] = blob

        self._blobs = blobs
        # snapshot: alla källors råa svar konkatenerade med tydliga separatorer
        combined = b"\n--EVENTSOURCE--\n".join(
            name.encode() + b"\n" + blob for name, blob in blobs.items()
        )
        # docs_attempted stays 0: an empty feed must not turn the run 'degraded' (scrape-liveness counts only 'ok'); the text is the signal.
        return FetchResult(raw=combined, content_type="text/calendar",
                           url="multi:events", http_code=200,
                           docs_last_error=f"{EMPTY_BODY_PREFIX}{', '.join(empty)}" if empty else None)

    def parse(self, fetched: FetchResult) -> list[dict]:
        blobs = getattr(self, "_blobs", None)
        if blobs is None:
            blobs = {}
            for chunk in fetched.raw.split(b"\n--EVENTSOURCE--\n"):
                if not chunk.strip():
                    continue
                name, _, blob = chunk.partition(b"\n")
                blobs[name.decode()] = blob

        sources_by_name = {src.get("name"): src for src in self.source_cfg.get("sources", [])}

        out: list[dict] = []
        for name, blob in blobs.items():
            kind = sources_by_name.get(name, {}).get("kind")
            source_kind = EVENT_SOURCE_KINDS.get(kind)
            if source_kind is None:
                # Kan bara hända om self._blobs saknas (t.ex. återuppspelning
                # från en sparad snapshot i ett annat process) och configen
                # samtidigt har ändrats sedan snapshotten togs -- samma
                # "hoppa över okänt" som fetch() gör.
                print(f"    [events:{name}] okänd/ändrad kind vid parse -- hoppar över")
                continue
            out.extend(source_kind.parse(name, blob, self.cfg["timezone"]))
        return out

    def before_upsert(self, conn, records: list[dict]) -> list[dict]:
        """One identity per event for a source with jsonld_fallback_url (owner 2026-12-01): the feed's rows are keyed on the feed's uid,
        the page's on "jsonld:<url>#<day>". A record whose (url, local day) already has a stored row with ANOTHER identity takes that
        row's content_hash and uid (its own uid kept as page_uid / feed_uid), so the page never adds a second row for a feed event and the
        feed, once back, updates the page's row instead of adding one. A record whose own hash is already stored for that key is left
        as it is (the source's older duplicates are not merged here)."""
        from datetime import date, datetime, timedelta
        from zoneinfo import ZoneInfo
        names = {s.get("name") for s in self.source_cfg.get("sources", []) if s.get("jsonld_fallback_url")}
        tz = ZoneInfo(self.cfg["timezone"])

        def local_day(value) -> date:
            if isinstance(value, date) and not isinstance(value, datetime):
                return value
            dt = value if isinstance(value, datetime) else datetime.fromisoformat(str(value))
            return dt.astimezone(tz).date()

        for name in names:
            mine = [r for r in records if r.get("source") == name and r.get("url") and r.get("starts_at")]
            if not mine:
                continue
            days = [local_day(r["starts_at"]) for r in mine]
            rows = conn.execute(
                "SELECT url, starts_at, content_hash, raw_data->>'uid' FROM events WHERE town_id = %s AND source = %s "
                "AND url IS NOT NULL AND starts_at >= %s AND starts_at < %s ORDER BY id",
                (self.town_id, name, min(days) - timedelta(days=1), max(days) + timedelta(days=2)),
            ).fetchall()
            stored: dict[tuple, list[tuple[str, str]]] = {}
            for url, starts, chash, uid in rows:
                if starts is not None:
                    stored.setdefault((occurrence_url(url), local_day(starts)), []).append((chash, uid))
            for r in mine:
                key = (occurrence_url(r["url"]), local_day(r["starts_at"]))
                have = stored.get(key)
                if not have or r["content_hash"] in {h for h, _ in have}:
                    continue
                chash, uid = have[0]
                own = r["raw_data"].get("uid")
                r["raw_data"] = {**r["raw_data"], "uid": uid, ("page_uid" if r["raw_data"].get("via") == "jsonld" else "feed_uid"): own}
                r["content_hash"] = chash
        self._listed = {}
        for r in records:
            self._listed.setdefault(r.get("source"), set()).add(r["content_hash"])
        return records

    def after_upsert(self, conn) -> None:
        """"Gone from source" removal (scrapers/events_gone.py, owner 2026-12-18) for each source READ this run whose kind declares
        listed_from (its reply is the complete list from that day). A source that was paused, failed or not fetched is never touched."""
        from scrapers.events_gone import remove_gone
        sources_by_name = {src.get("name"): src for src in self.source_cfg.get("sources", [])}
        listed = getattr(self, "_listed", {})
        for name, blob in getattr(self, "_blobs", {}).items():
            kind = EVENT_SOURCE_KINDS.get(sources_by_name.get(name, {}).get("kind"))
            if kind is None or kind.listed_from is None:
                continue
            with conn.transaction():
                plan = remove_gone(conn, self.town_id, name, listed.get(name, set()), kind.listed_from(blob), self.cfg["timezone"])
            for warning in plan.warnings:
                print(f"    [events:{name}] VARNING: {warning}")
            if plan.remove:
                print(f"    [events:{name}] {len(plan.remove)} borta ur källan, borttagna: "
                      + "; ".join(f"{i} {t}" for i, t in zip(plan.remove, plan.removed_titles)))
