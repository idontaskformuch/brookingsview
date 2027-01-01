# qa/ -- automatic QA of the live sites

Spec: `.claude/spec-qa-automation.md`. Phases Q0-Q1.

| Pass | What | Assets |
|---|---|---|
| A | every sitemap URL, desktop light: status, console, literals, H1/title, leak | images/fonts/media blocked |
| B | ~10 key pages x desktop/mobile x light/dark: axe (WCAG A/AA), images, empty sections, client-fill, stale alerts, past events | images only in the 2 light combos |
| C | /today, /events, / with the browser clock at 07:00 / 19:00 / 23:30 town time | blocked |
| links | links outside the sitemap + external links, a third a day Monday-Wednesday, once a week each; never the sites in `web/never-read-hosts.json`, and a site that answers 403 is not asked again (`web.refused-host`); the parks' registration site (apm.activecommunities.com): 20 at random on Mondays (`--links on`, `web/links.mjs`) | - |

Measured 2026-10-21 (requests that really hit the sites, links off): Brookings 1 335, Moreno 1 579, Broomfield 1 118 per run
= ~4 000/day (was ~8 000 with Q0). The link days add a third of ~400-2 100 internal + ~400 external per town (Chicago: see `.claude/state.md`, 30 Dec 2026).

    python -m qa.export_blocklist                      # town_guard terms -> qa/out/blocklist.json
    node qa/web/run.mjs --town brookings_sd --limit 8  # local smoke (needs site/ npm ci; Edge/Chrome/Chromium)
    python -m qa.report --in qa/out/brookings_sd.json  # report-only unless QA_REPORT_ONLY=0

Registry: `checks.json` (id, severity, `born_from`). Waivers: `known-issues.json` (with expiry).
Rule: every manually found defect gets a registry row + a regression fixture (see CLAUDE.md).

## Keeping QA out of visitor statistics

| Where visitors are counted | What QA does | Verified |
|---|---|---|
| GA4 (`BaseLayout.astro`, loads for everyone unless consent = declined) | `bv_cookie_consent={"choice":"declined"}` is written before any page script runs, so the snippet never loads; `googletagmanager`/`google-analytics`/`doubleclick`/`googlesyndication`/`cloudflareinsights` are also aborted in the network layer | Local run 2026-10-21: 0 attempts (a `qa.tracking` finding would appear if any script ignored the consent gate) |
| AdSense (Moreno only, loads only after "Accept") | never accepts + hosts aborted | same |
| Worker `ai-crawler-log` (DB) | logs only named AI/search bots by UA; `ViewMediaQA` matches none | by reading `server/ai-crawler-log.ts` |
| Cloudflare server-side analytics (zone / Workers request counts) | **Cannot be turned off from our side**: Cloudflare counts every request to the edge. QA sends its own UA `ViewMediaQA/1.0 (+<site>/contact)` and an `x-qa-bypass` header, and writes `requests_total` (pages + subresources + link checks) into every run summary so the baseline can be subtracted | Whether the Cloudflare dashboard on this plan can filter on User-Agent or request header is NOT verified -- check Analytics -> Traffic -> Add filter (and Security -> Analytics, which lists User-Agent). If neither works, subtract `requests_total` (measured 2026-10-21 after the Q1 load cut: 1 100-1 600 per town per run, ~4 000/day in total; every run prints the per-pass counts) |

`QA_BYPASS_TOKEN` (Actions secret) is sent only to the site's own origin, never to third parties. The Cloudflare
WAF rule that lets this header through is `vm-qa-skip` (skip the rest of the custom rules when `x-qa-bypass` equals
the token) on every city zone since 13 Dec 2026, managed by `scripts/cf_baseline.py` (infra/cloudflare/baseline.json),
which reads the value from `.env` at run time; no IP ranges. The Actions secret and the local `.env` must hold the same
value; after a rotation, re-run `python -m scripts.cf_baseline --apply --zone <zone>` for each city zone.
