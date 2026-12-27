// Delade hjälpare för Cloudflare Pages Functions (site/functions/api/*.ts).
// `_`-prefixet gör att Cloudflare INTE routar den här filen som ett eget
// endpoint -- ren delad kod, samma konvention som Cloudflare Pages
// Functions själva definierar.
//
// VIKTIGT: detta är TypeScript som körs i Cloudflare Workers edge-runtime,
// INTE Python -- ai_pipeline/guardrails.py och format_prompt.py (som körs i
// GitHub Actions) går inte att importera härifrån. Se moduldocstringen i
// site/functions/api/comment.ts för varför moderationslogiken är egen kod
// som speglar samma FILOSOFI, inte samma import.

export interface Env {
  DATABASE_URL: string;
  ANTHROPIC_API_KEY: string;
  IP_HASH_SALT: string;
  /** Endast för lokal `wrangler pages dev` där hostname är localhost --
   *  produktionsanrop avgör alltid town_id från det riktiga hostnamnet. */
  DEV_TOWN_ID?: string;
  /** Cloudflare Turnstile's PRIVATE half (see site/server/contact.ts) --
   *  never shipped to the client, unlike the site key (which is public and
   *  lives directly in contact.astro's markup). Set per-environment via
   *  `wrangler secret put TURNSTILE_SECRET_KEY --env <brookings|moreno_valley|broomfield>`. */
  TURNSTILE_SECRET_KEY: string;
  /** Optional -- see contact.ts's own comment: a submission is durably
   *  stored in `contact_messages` regardless of whether this is set or
   *  Resend's API call succeeds, so this is a best-effort notification
   *  channel, not a dependency of the form actually working. */
  RESEND_API_KEY?: string;
  /** Where a submitted contact message gets emailed -- set per environment
   *  (`wrangler secret put CONTACT_TO_ADDRESS --env <town>`), NOT derived
   *  from siteConfig.removalEmail or guessed from the town's domain. An
   *  earlier version of this file hardcoded a TOWN_CONTACT_EMAIL map
   *  guessing `hello@<town>view.com` -- removed once it turned out this
   *  secret already existed in all three environments (set before contact.ts
   *  was even written), which the hardcoded map would have silently
   *  ignored forever. */
  CONTACT_TO_ADDRESS: string;
  /** 2026-10-02: authorizes POST /img/ticketmaster/purge (see
   *  ticketmaster-image.ts's own module comment) -- Ticketmaster's
   *  Developer Terms of Use require removing Event Content "within 24
   *  hours" of the rights holder asking, and the edge cache otherwise has
   *  no per-image purge path short of waiting out the TTL. Optional: unset
   *  means the purge endpoint always 403s, same "absent = feature off"
   *  convention as RESEND_API_KEY above. Set via `wrangler secret put
   *  TICKETMASTER_PURGE_SECRET --env <town>`, an operator-triggered action,
   *  not something CI ever calls -- unlike DEPLOY_CHECK_SECRET (a GitHub
   *  Actions env var), this is a genuine Workers secret. */
  TICKETMASTER_PURGE_SECRET?: string;
}

/** Who Resend sends a town's contact-form notification FROM, per site: a domain verified in Resend for THAT town's key, and the
 *  display name. NEVER derived from CONTACT_TO_ADDRESS's own domain. Found live 2026-08-30: CONTACT_TO_ADDRESS points at a Proton
 *  Mail inbox for at least one town, and an earlier version of contact.ts derived the send-from domain from that address's domain
 *  instead -- silently failing every send, since proton.me was never a domain anyone verified in Resend.
 *  The three US sites send from their own verified domains with their own keys. Chicago and Glasgow (owner 19 Dec 2026): their own
 *  domains are not verified; their new key may send from every verified domain, so they send from broomfieldview.com under their
 *  own site's name. Reply-To is always the visitor (contact.ts). */
export const TOWN_CONTACT_SENDER: Record<string, { domain: string; name: string }> = {
  brookings_sd: { domain: 'brookingsview.com', name: 'Contact form' },
  moreno_valley_ca: { domain: 'morenovalleyview.com', name: 'Contact form' },
  broomfield_co: { domain: 'broomfieldview.com', name: 'Contact form' },
  glasgow: { domain: 'broomfieldview.com', name: 'Glasgow Loop contact form' },
  chicago_il: { domain: 'broomfieldview.com', name: 'The Chicago View contact form' },
  // Owner 20 Dec 2026 (Manchester answers 2): same key + verified domain as Chicago and Glasgow.
  greater_manchester: { domain: 'broomfieldview.com', name: 'Manchester View contact form' },
};

/** The From header of a town's contact-form notification ("The Chicago View contact form <contact@broomfieldview.com>"). */
export function contactFrom(townId: string): string {
  const s = TOWN_CONTACT_SENDER[townId];
  return `${s.name} <contact@${s.domain}>`;
}

const TOWN_HOSTNAMES: Record<string, string> = {
  'morenovalleyview.com': 'moreno_valley_ca',
  'www.morenovalleyview.com': 'moreno_valley_ca',
  'brookingsview.com': 'brookings_sd',
  'www.brookingsview.com': 'brookings_sd',
  'broomfieldview.com': 'broomfield_co',
  'www.broomfieldview.com': 'broomfield_co',
  'glasgowloop.co.uk': 'glasgow',
  'www.glasgowloop.co.uk': 'glasgow',
  'thechicagoview.com': 'chicago_il',
  'www.thechicagoview.com': 'chicago_il',
  'manchesterview.co.uk': 'greater_manchester',
  'www.manchesterview.co.uk': 'greater_manchester',
};

/** town_id från requestens hostname. Okänt hostname (localhost,
 *  *.pages.dev-förhandsgranskning) -> devFallback i stället för att gissa. */
export function townFromHostname(url: string, devFallback?: string): string | null {
  const hostname = new URL(url).hostname;
  return TOWN_HOSTNAMES[hostname] ?? devFallback ?? null;
}

export async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** Dagens datum SOM STRÄNG i en given tidszon (YYYY-MM-DD), inte via ett
 *  JS Date-objekt -- en Workers-process kör i UTC, så en naiv
 *  new Date().toISOString() skulle klassa en röst avlagd sent på kvällen
 *  Pacific-tid till FEL kalenderdag så fort UTC redan passerat midnatt men
 *  Pacific inte gjort det än. Samma buggklass som period_ym-fixen i
 *  lib/db.ts (Fas 1) -- löst rätt från början här i stället för att
 *  upptäckas i produktion. en-CA-lokalen formaterar direkt som YYYY-MM-DD. */
export function todayInTimezone(tz: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

const TOWN_TIMEZONES: Record<string, string> = {
  moreno_valley_ca: 'America/Los_Angeles',
  brookings_sd: 'America/Chicago',
  broomfield_co: 'America/Denver',
  glasgow: 'Europe/London',
  chicago_il: 'America/Chicago',
  greater_manchester: 'Europe/London',
};

/** IANA timezone for a town_id -- unknown/undefined town_id falls back to
 *  Brookings' zone, same "never guess, pick the documented default"
 *  posture as townFromHostname's own devFallback. */
export function timezoneForTown(townId: string | null): string {
  return (townId && TOWN_TIMEZONES[townId]) ?? 'America/Chicago';
}

/** Current ISO-8601 week slug ("2026-w35") in `timeZone` -- e.g. for
 *  redirecting /this-week/ to its permanent per-week archive URL (see
 *  worker.ts). Deliberately a self-contained duplicate of site/src/lib/
 *  this-week.ts's currentWeekInfo()/isoWeekInfo() (same algorithm,
 *  proven correct by that file's own 23 unit tests) rather than an import
 *  across the Astro/Worker build boundary: this-week.ts transitively
 *  imports lib/db.ts, which calls neon(import.meta.env.DATABASE_URL) at
 *  MODULE LOAD TIME -- a Vite/Astro build-time mechanism this file's own
 *  wrangler bundle doesn't have (the Worker gets DATABASE_URL via its own
 *  `env` bindings instead, a completely different mechanism). Importing
 *  that chain here would either break the Worker's build or silently try
 *  to construct a DB client with an undefined URL at Worker cold-start.
 *  Same "duplicate a small pure function across an incompatible runtime
 *  boundary" tradeoff this codebase already makes for OUTLIER_PRICE_FLOOR/
 *  normalize_venue()/db.ts's own isoWeekSlug() (added for the exact same
 *  circular-import reason). */
/** UTC-midnight Monday (as a bare calendar date, not a real instant) of the
 *  ISO week containing `instant`, evaluated in `timeZone`. Shared by
 *  isoWeekSlugForInstant and previousIsoWeekSlug so there's one place that
 *  knows "how to find this week's Monday," not two. */
function mondayOf(instant: Date, timeZone: string): Date {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(instant);
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const localMidnight = Date.UTC(get('year'), get('month') - 1, get('day'));

  const weekday = new Date(localMidnight).getUTCDay(); // 0=Sun..6=Sat
  const daysSinceMonday = (weekday + 6) % 7;
  return new Date(localMidnight - daysSinceMonday * 86_400_000);
}

/** ISO year/week slug ("2026-w35") for the week whose Monday is `monday`
 *  (a UTC-midnight bare calendar date -- see mondayOf). Nearest-Thursday
 *  algorithm, same as this-week.ts's own isoWeekInfo(). */
function slugFromMonday(monday: Date): string {
  const thursdayAnchor = new Date(monday.getTime());
  const mondayDayNum = (thursdayAnchor.getUTCDay() + 6) % 7;
  thursdayAnchor.setUTCDate(thursdayAnchor.getUTCDate() - mondayDayNum + 3);
  const isoYear = thursdayAnchor.getUTCFullYear();
  const jan4 = new Date(Date.UTC(isoYear, 0, 4));
  const jan4DayNum = (jan4.getUTCDay() + 6) % 7;
  const week1Monday = new Date(jan4.getTime() - jan4DayNum * 86_400_000);
  const isoWeek = Math.round((thursdayAnchor.getTime() - week1Monday.getTime()) / (7 * 86_400_000)) + 1;
  return `${isoYear}-w${String(isoWeek).padStart(2, '0')}`;
}

/** Core, testable version -- takes an explicit instant instead of always
 *  reading the live clock, same split this-week.ts itself makes
 *  (weekInfoForInstant vs. currentWeekInfo) so DST/year-boundary cases can
 *  be asserted deterministically instead of faking the system clock. */
export function isoWeekSlugForInstant(instant: Date, timeZone: string): string {
  return slugFromMonday(mondayOf(instant, timeZone));
}

/** The slug for the week immediately before `slug`. Used as a fallback
 *  target (see worker.ts): the "current" week's static archive page only
 *  exists once the hourly rebuild after this week's Monday-midnight
 *  rollover has run, but the PREVIOUS week's page is always already built
 *  -- it was itself "current" (and therefore in [week].astro's
 *  getStaticPaths()) at some point during its own 7-day span, as long as
 *  the site has been building continuously. Subtracts 7 real days from
 *  the week's own Monday (not from "now"), so this is exact regardless of
 *  which timezone/DST state produced the input slug. */
export function previousIsoWeekSlug(slug: string): string | null {
  const m = /^(\d{4})-w(\d{2})$/.exec(slug);
  if (!m) return null;
  const isoYear = Number(m[1]);
  const isoWeek = Number(m[2]);
  const jan4 = new Date(Date.UTC(isoYear, 0, 4));
  const jan4DayNum = (jan4.getUTCDay() + 6) % 7;
  const week1Monday = new Date(jan4.getTime() - jan4DayNum * 86_400_000);
  const thisMonday = new Date(week1Monday.getTime() + (isoWeek - 1) * 7 * 86_400_000);
  const prevMonday = new Date(thisMonday.getTime() - 7 * 86_400_000);
  return slugFromMonday(prevMonday);
}

/** "Right now" wrapper -- see isoWeekSlugForInstant for the actual algorithm. */
export function currentIsoWeekSlug(timeZone: string): string {
  return isoWeekSlugForInstant(new Date(), timeZone);
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** AdSense remediation Phase B1 -- given a request pathname and the
 *  legacy-slug -> canonical-slug map (site/server/legacy-meeting-
 *  redirects.json, generated once by scripts/resolve_duplicate_meeting_
 *  slugs.py), returns the canonical /s/<slug>/ path to redirect to, or
 *  null if this pathname isn't a known legacy meeting slug. Pulled out as
 *  its own pure function so it's directly testable without needing a real
 *  Request/Response or the JSON import itself (see worker.test.ts). */
export function resolveLegacyMeetingRedirect(
  pathname: string, redirectMap: Record<string, string>,
): string | null {
  const legacySlug = pathname.replace(/^\/s\/|\/$/g, '');
  const canonicalSlug = redirectMap[legacySlug];
  return canonicalSlug ? `/s/${canonicalSlug}/` : null;
}

/** Phase 2, item 2f (2026-10-08): same shape as resolveLegacyMeetingRedirect()
 *  above, for /facilities/<slug>/ instead of /s/<slug>/ -- a facility-slug
 *  merge (two `places` rows for the same real place, one kept, one
 *  deleted) is the same "old static page deleted, URL must still 301"
 *  problem the meeting-slug merge already solved, just a different URL
 *  namespace. facility-redirects.json is town-agnostic (facility slugs are
 *  globally unique, drawn from the shared `places` table) and hand-
 *  maintained (unlike legacy-meeting-redirects.json, this isn't a bulk
 *  script output -- see that file's own module comment on when a static
 *  table beats a pure function: a merge is a one-off dedup decision, not a
 *  systematic rename). */
export function resolveFacilityRedirect(
  pathname: string, redirectMap: Record<string, string>,
): string | null {
  const legacySlug = pathname.replace(/^\/facilities\/|\/$/g, '');
  const canonicalSlug = redirectMap[legacySlug];
  return canonicalSlug ? `/facilities/${canonicalSlug}/` : null;
}

interface StaticGateRedirect { to: string; status: 301 | 302; }

/** QA finding #6 (2026-10): the same root cause as worker.ts's own
 *  /this-week/ block above (built as `output: 'static'`, so a page's own
 *  `Astro.redirect()` only ever bakes to a static HTML fallback with a
 *  2-second <meta refresh> and HTTP 200 -- never a real 3xx -- since
 *  there's no server left at request time to run that call). These ~15
 *  pages each conditionally `Astro.redirect()` depending on whether their
 *  route applies to the town this build is for (e.g. sports.astro:
 *  `if (siteConfig.townId !== 'moreno_valley_ca') return Astro.redirect('/', 302)`).
 *
 *  Duplicated here by hand (not imported from site/src/lib/site-config.ts)
 *  for the exact same reason TOWN_HOSTNAMES/TOWN_TIMEZONES above and
 *  isoWeekSlugForInstant's own doc comment are: this Worker resolves town
 *  from the request's own hostname at request time, and site-config.ts's
 *  SiteConfig is a build-time constant baked per Astro build via
 *  `import.meta.env.SITE_CITY` -- a Vite/Astro mechanism this Worker's
 *  separate wrangler bundle doesn't have, the same reasoning that already
 *  ruled out importing this-week.ts directly.
 *
 *  Each entry's status mirrors that page's own Astro.redirect() call
 *  exactly: 302 (temporary -- the route could become available for that
 *  town later) for every route except reviews.astro's own deliberate 301
 *  (a retired content track, not expected to come back). whats-on.astro
 *  isn't listed -- hasWhatsOn is true for all three towns today, so it
 *  never actually redirects anywhere right now; nothing to fix yet.
 *
 *  KEEP IN SYNC BY HAND with each listed .astro file's own condition --
 *  there is no shared module between the Astro build and this Worker
 *  bundle for hasClosureWatch/hasWorkplaceWatch/hasNewInTown/
 *  MONTH_IN_REVIEW_START (none of them were needed server-side before
 *  this, so nothing existed yet to share). */
const STATIC_GATE_REDIRECTS: Record<string, Record<string, StaticGateRedirect>> = {
  brookings_sd: {
    '/sports/': { to: '/', status: 302 },
    '/burro-bonanza/': { to: '/', status: 302 },
    '/workplace-watch/': { to: '/', status: 302 },
    '/new-in-town/': { to: '/', status: 302 },
    // /help/ (help-resources Phase 3): siteConfig.help off here (under min_entries 6); help.astro redirects. Mirror: nav-sections.test.ts.
    '/help/': { to: '/', status: 302 },
    '/month/': { to: '/', status: 302 },
    '/safety/': { to: '/', status: 302 },
    // Fas 5 source 2 (2026-11-20): /projects/ only where siteConfig.capitalProjects is set (Broomfield); projects/index.astro redirects.
    '/projects/': { to: '/', status: 302 },
  },
  moreno_valley_ca: {
    '/jackrabbits/': { to: '/', status: 302 },
    '/university/': { to: '/', status: 302 },
    '/play/': { to: '/', status: 302 },
    '/farm-report/': { to: '/', status: 302 },
    '/new-in-town/': { to: '/', status: 302 },
    '/game-day/': { to: '/', status: 302 },
    '/trash-recycling/': { to: '/', status: 302 },
    '/winter-guide/': { to: '/', status: 302 },
    '/how-city-council-works/': { to: '/', status: 302 },
    '/sdsu-campus-open-to-public/': { to: '/', status: 302 },
    // '/open-late/' has no row for any town (owner 22 Dec 2026): the page is built or it is a 404 (pages/[openlate].astro); a row here
    // would hide a real page (Moreno Valley has a snapshot but no late places yet). QA build.open-late-page.
    '/university/weeks/': { to: '/', status: 302 },
    // Fas 5 source 2 (2026-11-20): /projects/ only where siteConfig.capitalProjects is set (Broomfield); projects/index.astro redirects.
    '/projects/': { to: '/', status: 302 },
  },
  broomfield_co: {
    '/jackrabbits/': { to: '/', status: 302 },
    '/sports/': { to: '/', status: 302 },
    '/university/': { to: '/', status: 302 },
    '/play/': { to: '/', status: 302 },
    '/farm-report/': { to: '/', status: 302 },
    '/burro-bonanza/': { to: '/', status: 302 },
    '/closures/': { to: '/', status: 302 },
    '/new-in-town/': { to: '/', status: 302 },
    // /help/ (help-resources Phase 3): siteConfig.help off here (under min_entries 6); help.astro redirects. Mirror: nav-sections.test.ts.
    '/help/': { to: '/', status: 302 },
    '/month/': { to: '/', status: 302 },
    '/game-day/': { to: '/', status: 302 },
    // '/trash-recycling/': built here since Fas 3 B2 (config/city-answers/broomfield_co.ts); the line stayed and sent the page in
    // the sitemap home (found 2026-12-08, owner p3). city-answers-broomfield.test.ts keeps answer pages free of redirects.
    '/winter-guide/': { to: '/', status: 302 },
    '/how-city-council-works/': { to: '/', status: 302 },
    '/sdsu-campus-open-to-public/': { to: '/', status: 302 },
    '/university/weeks/': { to: '/', status: 302 },
  },
  // Audit Fas 1 (2026-11-16, 01-built-pages.md 5.2): every Glasgow stub was
  // served as a 200 meta refresh. Temporary hand list; Fas 4 derives it.
  glasgow: {
    '/advertising/': { to: '/', status: 302 },
    // Fas 5 source 2 (2026-11-20): /projects/ only where siteConfig.capitalProjects is set (Broomfield); projects/index.astro redirects.
    '/projects/': { to: '/', status: 302 },
    '/burro-bonanza/': { to: '/', status: 302 },
    '/closures/': { to: '/', status: 302 },
    '/election-results/': { to: '/', status: 302 },
    '/farm-report/': { to: '/', status: 302 },
    '/game-day/': { to: '/', status: 302 },
    '/how-city-council-works/': { to: '/', status: 302 },
    // Fas 3 hub (06802739, 2026-11-19): only towns with confirmed answer pages (config/city-answers); Glasgow has none
    // (G1/G2 link-only), so how-do-i.astro redirects. Remove this line when Glasgow gets its first confirmed answer.
    '/how-do-i/': { to: '/', status: 302 },
    '/jackrabbits/': { to: '/', status: 302 },
    // '/jobs/' answers 410 in every town (GONE_PREFIXES_ALL, owner 4 dec (1)).
    '/month/': { to: '/', status: 302 },
    '/new-in-town/': { to: '/', status: 302 },
    '/play/': { to: '/', status: 302 },
    '/safety/': { to: '/', status: 302 },
    '/sdsu-campus-open-to-public/': { to: '/', status: 302 },
    // '/sports/': served since S7 (owner 2026-12-05, sports.enabled; sports-hub.test.ts keeps this mirror of the hub gate).
    '/trash-recycling/': { to: '/', status: 302 },
    '/university/': { to: '/', status: 302 },
    '/university/weeks/': { to: '/', status: 302 },
    '/vote/': { to: '/', status: 302 },
    '/winter-guide/': { to: '/', status: 302 },
    '/workplace-watch/': { to: '/', status: 302 },
  },
  // Chicago C2 skeleton (2026-12-17): every stub the skeleton build makes (verify_stub_redirects: a stub is never served as a 200).
  // Remove a line when its section gets a source (C3) or launches (C4), or the Worker hides the real page.
  chicago_il: {
    '/advertising/': { to: '/', status: 302 },
    '/burro-bonanza/': { to: '/', status: 302 },
    '/closures/': { to: '/', status: 302 },
    '/election-results/': { to: '/', status: 302 },
    // '/facilities/': served since the launch (batch 1, 20 Dec 2026); the line stayed and sent the sitemap URL home
    // (QA build.sitemap-not-redirected, scripts/verify_sitemap_not_redirected.mjs).
    '/farm-report/': { to: '/', status: 302 },
    '/game-day/': { to: '/', status: 302 },
    // '/help/': built since 26 Dec 2026 (food pantries, siteConfig.help).
    '/how-city-council-works/': { to: '/', status: 302 },
    '/how-do-i/': { to: '/', status: 302 },
    '/jackrabbits/': { to: '/', status: 302 },
    '/month/': { to: '/', status: 302 },
    '/new-in-town/': { to: '/', status: 302 },
    '/play/': { to: '/', status: 302 },
    '/projects/': { to: '/', status: 302 },
    '/safety/': { to: '/', status: 302 },
    '/sdsu-campus-open-to-public/': { to: '/', status: 302 },
    // '/sports/': built since 23 Dec 2026 (home games, lib/home-games-page.ts); so are /tonight/, /this-weekend/ and /whats-on/
    // (siteConfig.cityEvenings + hasWhatsOn).
    '/university/': { to: '/', status: 302 },
    '/university/weeks/': { to: '/', status: 302 },
    '/vote/': { to: '/', status: 302 },
    // '/weather/': built since 23 Dec 2026 (NWS forecast).
    '/winter-guide/': { to: '/', status: 302 },
    '/workplace-watch/': { to: '/', status: 302 },
  },
  // Manchester M2 skeleton (2026-12-20): every stub the skeleton build makes (verify_stub_redirects: a stub is never served as a 200).
  // Remove a line when its section gets a source (M7) or before launch (M10): no sitemap URL may stay here (L4, verify_sitemap_not_redirected).
  greater_manchester: {
    '/advertising/': { to: '/', status: 302 },
    '/burro-bonanza/': { to: '/', status: 302 },
    '/closures/': { to: '/', status: 302 },
    '/election-results/': { to: '/', status: 302 },
    '/facilities/': { to: '/', status: 302 },
    '/farm-report/': { to: '/', status: 302 },
    '/game-day/': { to: '/', status: 302 },
    '/help/': { to: '/', status: 302 },
    '/how-city-council-works/': { to: '/', status: 302 },
    '/how-do-i/': { to: '/', status: 302 },
    '/jackrabbits/': { to: '/', status: 302 },
    '/month/': { to: '/', status: 302 },
    '/new-in-town/': { to: '/', status: 302 },
    '/play/': { to: '/', status: 302 },
    '/projects/': { to: '/', status: 302 },
    '/safety/': { to: '/', status: 302 },
    '/sdsu-campus-open-to-public/': { to: '/', status: 302 },
    '/sports/': { to: '/', status: 302 },
    '/this-weekend/': { to: '/', status: 302 },
    '/tonight/': { to: '/', status: 302 },
    '/university/': { to: '/', status: 302 },
    '/university/weeks/': { to: '/', status: 302 },
    '/vote/': { to: '/', status: 302 },
    '/weather/': { to: '/', status: 302 },
    '/whats-on/': { to: '/', status: 302 },
    '/winter-guide/': { to: '/', status: 302 },
    '/workplace-watch/': { to: '/', status: 302 },
  },
};

/** Content-track sections a town has switched off (SiteConfig.disabledSections)
 *  for good: the Worker answers 410 Gone, not a redirect. A 301 to the home page
 *  from a recipe or column section reads to Google as a soft 404; 410 says the
 *  page is gone on purpose (owner 2026-11-04). Moreno's /reviews/ used to be a
 *  301 in STATIC_GATE_REDIRECTS above and moved here.
 *
 *  KEEP IN SYNC BY HAND with each town's disabledSections in
 *  site/src/lib/site-config.ts; src/lib/gone-sections-mirror.test.ts fails if
 *  the two disagree. */
const GONE_SECTIONS = ['/recipes/', '/reviews/', '/columns/', '/editorials/'];
export const GONE_SECTIONS_BY_TOWN: Record<string, string[]> = {
  brookings_sd: GONE_SECTIONS,
  moreno_valley_ca: GONE_SECTIONS,
  broomfield_co: GONE_SECTIONS,
  glasgow: GONE_SECTIONS,
  chicago_il: GONE_SECTIONS,
  greater_manchester: GONE_SECTIONS,
};

/** The Ticketmaster detail pages /whats-on/<title>-<id>/ are no longer built (SPEC Fas 13a, owner B8 2026-11-16): the cards
 *  link straight to the ticket page. An old address answers 302 to the /whats-on/ listing, where the show is still listed while
 *  it is ahead; a shared link lands somewhere useful (the home-sales precedent, owner 2026-10-28). Every town: none builds them.
 *  One path segment only, so nothing deeper and not the listing itself. */
export function resolveWhatsOnDetailRedirect(pathname: string): string | null {
  return /^\/whats-on\/[^/]+\/?$/.test(pathname) ? '/whats-on/' : null;
}

/** True when `pathname` (with or without a trailing slash) is a section this
 *  town has retired. Unknown town = false, same convention as the resolvers here. */
export function isGoneSection(pathname: string, townId: string | null): boolean {
  if (!townId) return false;
  const normalized = pathname.endsWith('/') ? pathname : `${pathname}/`;
  return GONE_SECTIONS_BY_TOWN[townId]?.includes(normalized) ?? false;
}

/** Slug prefixes of the retired content track (owner 3 dec (10), A1): the six source types under their own names
 *  plus the four English public prefixes they were later published under. Checked against the stories table
 *  3 dec: no other source type uses any of them. Every /s/<prefix>-... address answers 410 directly. */
export const RETIRED_STORY_PREFIXES = [
  'culture_essay', 'editorial', 'vetenskap_kronika', 'kvick_essa', 'media_recension', 'vardagsmiddag',
  'science-column', 'quick-essay', 'review', 'recipe',
];

/** Gone in every town: the retired story prefixes, Home Sales (owner 3 dec (10), A2) -- the hub, the archive, every
 *  parcel and ZIP page and the monthly digests -- /vail-resorts/ (A3, Broomfield's only; the other towns had a 302) and
 *  /jobs/ with its category pages (owner 4 dec (1)).
 *  Before A2 the other three towns answered /home-sales/ with a 302 to /. */
const GONE_PREFIXES_ALL = [
  ...RETIRED_STORY_PREFIXES.map((p) => `/s/${p}-`),
  '/home-sales/', '/s/home-sales-digest-', '/vail-resorts/',
  // Owner 27 Dec 2026: Moreno Valley's weekly recaps from MLB's data (its terms allow no such use).
  '/s/sports-digest-',
  // Owner 4 dec (1), point 3: Adzuna off in every town; /jobs/ and every /jobs/category/<slug>/ are gone.
  '/jobs/',
];

/** Path prefixes that answer 410 in a town (everything at or below the prefix). Broomfield's Worker Pulse (A3): the page
 *  and its digests. Moreno keeps /workplace-watch/; its digests are a 301 there (resolveRetiredDigestRedirect). */
export const GONE_PREFIXES_BY_TOWN: Record<string, string[]> = {
  brookings_sd: GONE_PREFIXES_ALL,
  moreno_valley_ca: GONE_PREFIXES_ALL,
  broomfield_co: [...GONE_PREFIXES_ALL, '/workplace-watch/', '/s/workplace-watch-'],
  glasgow: GONE_PREFIXES_ALL,
  chicago_il: GONE_PREFIXES_ALL,
  greater_manchester: GONE_PREFIXES_ALL,
};

/** Moreno Valley's Worker Pulse digests are no longer built (owner 3 dec (10), A3): each answers 301 to /workplace-watch/,
 *  which stays. Null everywhere else and for every other path. */
export function resolveRetiredDigestRedirect(pathname: string, townId: string | null): string | null {
  return townId === 'moreno_valley_ca' && pathname.startsWith('/s/workplace-watch-') ? '/workplace-watch/' : null;
}

/** True when the Worker answers 410 for `pathname`: a retired section or anything under a gone prefix. */
export function isGone(pathname: string, townId: string | null): boolean {
  if (!townId) return false;
  if (isGoneSection(pathname, townId)) return true;
  // A prefix that is a whole section ('/home-sales/') also covers the address without its trailing slash.
  const withSlash = pathname.endsWith('/') ? pathname : `${pathname}/`;
  return (GONE_PREFIXES_BY_TOWN[townId] ?? []).some((p) => pathname.startsWith(p) || withSlash === p);
}

/** `pathname` with or without a trailing slash resolves the same entry
 *  (mirrors this-week's own dual `/this-week` + `/this-week/` check in
 *  worker.ts, generalized via normalization instead of listing both
 *  forms per route). Unknown town or a route this town's own build
 *  already serves for real both return null -- same "absence means
 *  nothing to do" convention as every other resolver in this file. */
export function resolveStaticGateRedirect(pathname: string, townId: string | null): StaticGateRedirect | null {
  if (!townId) return null;
  const normalized = pathname.endsWith('/') ? pathname : `${pathname}/`;
  return STATIC_GATE_REDIRECTS[townId]?.[normalized] ?? null;
}
