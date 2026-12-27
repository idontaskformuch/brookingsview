#!/usr/bin/env bash
# Every build check of one town's finished dist, in one place (owner 2026-12-03 (2), point 6). Was a separate workflow step per check in
# the four deploy workflows; now scripts/build_verify.sh runs this after the build and, on red, rebuilds ONCE and runs it again.
# Runs every check (does not stop at the first red) so the log shows all of them; exit 1 if any failed.
# Usage: bash scripts/verify_dist.sh <town_id> <dist-dir>
set -u
town="$1"
dist="$2"
here="$(cd "$(dirname "$0")" && pwd)"
failed=()
check() {  # name, command...
  local name="$1"; shift
  if "$@"; then echo "[verify] ok: $name"; else echo "[verify] RED: $name"; failed+=("$name"); fi
}
warn() {  # name, command...: like check, but a failure is reported and does not make the run red (no rebuild, the deploy goes ahead)
  local name="$1"; shift
  if "$@"; then echo "[verify] ok: $name"; return; fi
  echo "[verify] WARN (not blocking): $name"
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then echo "- verify warning town=$town: $name" >> "$GITHUB_STEP_SUMMARY"; fi
}
check empty-messages node "$here/verify_no_empty_messages.mjs" "$dist"
# Every town (owner 22 Dec 2026; Glasgow only before), on the town's own date.
town_tz="$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).timezone' "$here/../configs/$town.json")"
check holiday-season node "$here/verify_holiday_season.mjs" "$dist" --tz "$town_tz"
check content-first node "$here/verify_content_first.mjs" "$dist"
# QA build.new-year-content + build.home-games (owner 23 Dec 2026, Chicago gap).
check new-year-page node "$here/verify_new_year_page.mjs" "$dist" --tz "$town_tz"
check home-games node "$here/verify_home_games.mjs" "$dist" --tz "$town_tz"
# QA build.help-zips (owner 27 Dec 2026).
check help-zips node "$here/verify_help_zips.mjs" "$dist"
# QA build.city-evenings (owner 23 Dec 2026): a big city's /tonight/, /this-weekend/, /whats-on/.
check city-evenings node "$here/verify_city_evenings.mjs" "$dist" "$town"
# QA build.event-jsonld-on-page (owner 25 Dec 2026): the Event list holds only events the page shows.
check event-jsonld-on-page node "$here/verify_event_jsonld_on_page.mjs" "$dist"
# QA build.warming-centers (owner 25 Dec 2026): what the page may never say, and that it says the city's date.
check warming-centers node "$here/verify_warming_centers.mjs" "$dist"
# QA build.weather-no-forecast (owner 22 Dec 2026): no forecast = the official links as a list.
check weather-page node "$here/verify_weather_page.mjs" "$dist"
check page-css node "$here/verify_page_css.mjs" "$dist"
# QA build.closures-page (owner 25 Dec 2026): the page the closure mornings deploy for.
check closures-page node "$here/verify_closures_page.mjs" "$dist" "$town"
check internal-notes node "$here/verify_no_internal_notes.mjs" "$dist"
# QA build.cf-web-analytics-beacon (owner 2026-12-16): Cloudflare injects the Web Analytics beacon; a hand-added one displaces it.
check no-manual-cwa-beacon node "$here/verify_no_manual_cwa_beacon.mjs" "$dist"
check election-pages node "$here/verify_election_pages.mjs" "$dist"
check town-games node "$here/verify_town_games.mjs" "$dist" "$town"
check sportmonks-town node "$here/verify_sportmonks_town.mjs" "$dist" "$town"
check sports-hub node "$here/verify_sports_hub.mjs" "$dist"
check council-lookup node "$here/verify_council_lookup.mjs" "$dist"
if [ "$town" != "glasgow" ]; then check local-images node "$here/verify_local_images.mjs" "$dist" "$town"; fi
# QA build.open-late-page (owner 22 Dec 2026): a real page or none at all, never a stub (Broomfield, from 24 Dec).
check open-late-page node "$here/verify_open_late_page.mjs" "$dist" "$town"
check stub-redirects node "$here/verify_stub_redirects.mjs" "$dist" "$town"
# QA build.sitemap-not-redirected (owner 20 Dec 2026): Chicago /facilities/ was in the sitemap and 302 -> / in the Worker.
check sitemap-not-redirected node "$here/verify_sitemap_not_redirected.mjs" "$dist" "$town"
check nav-links node "$here/verify_nav_links.mjs" "$dist" "$town"
check internal-links node "$here/verify_internal_links.mjs" "$dist"
check portal-credit node "$here/verify_portal_credit.mjs" "$dist" "$town"
check today-page node "$here/verify_today_page.mjs" "$dist" "$town"
check hours-schema node "$here/verify_hours_schema_fresh.mjs" "$dist"
check this-week-days node "$here/verify_this_week_days.mjs" "$dist"
check description-days node "$here/verify_description_days.mjs" "$dist"
check description-venue node "$here/verify_description_venue.mjs" "$dist"
check no-schedule-time node "$here/verify_no_schedule_time.mjs"
# Sitemap and noindex never disagree (SPEC Fas 5): the sitemap now follows each built page's own decision (site/src/lib/index-decision.mjs).
check sitemap-noindex-disjoint node "$here/verify_sitemap_noindex_disjoint.mjs" "$dist"
# A Ticketmaster window still at the 1000-event cap after A2's adaptive split (QA build.ticketmaster-capped). A warning during A1; blocking
# since A2 (owner 2026-12-11: "When A2 is green, switch build.ticketmaster-capped to blocking").
# QA build.no-cancelled-tickets (owner 23 Dec 2026), from the same file.
check no-cancelled-tickets node "$here/verify_no_cancelled_tickets.mjs" "$dist" "${TM_HORIZON_FILE:-}"
# QA build.new-date-label (owner 23 Dec 2026), from the same file.
check new-date-label node "$here/verify_new_date_label.mjs" "$dist" "${TM_HORIZON_FILE:-}"
check ticketmaster-capped node "$here/verify_ticketmaster_horizon.mjs" "${TM_HORIZON_FILE:-}"
if [ "${#failed[@]}" -gt 0 ]; then
  echo "[verify] ${#failed[@]} red: ${failed[*]}"
  # build_verify.sh names the failed checks in its outcome line and the alert (owner 3 dec (6), 2b)
  if [ -n "${VERIFY_FAILED_FILE:-}" ]; then echo "${failed[*]}" > "$VERIFY_FAILED_FILE"; fi
  exit 1
fi
echo "[verify] all green ($town)"
