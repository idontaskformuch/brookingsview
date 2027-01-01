/**
 * Per-stad sajtidentitet. Väljs vid byggtid via miljövariabeln SITE_CITY
 * (t.ex. SITE_CITY=moreno_valley_ca). Faller tillbaka på Brookings så att
 * befintliga byggen inte ändrar beteende förrän variabeln sätts.
 *
 * Detta är navet som gör "central push" möjlig: en kodbas, komponenterna
 * läser härifrån istället för hårdkodad Brookings-text. Lägg till en ny stad
 * = lägg till en post här + sätt SITE_CITY i den stadens byggmiljö.
 *
 * OBS: håll värdena i synk med configs/<town_id>.json (samma town_id).
 * Identiteten (townId, cityName, siteName, domain, siteUrl, timezone, country, nation, noindexSite) kommer ur
 * town-registry.mjs (audit Fas 3a) och sprids in först i varje stads post.
 */

import { TOWN_REGISTRY } from './town-registry.mjs';
import { isSportsHubBlock } from './sports-hub-gate.mjs';
import { townHasSchoolHolidays } from './school-holidays';
import glasgowTownConfig from '../../../configs/glasgow.json';
import type { NavConfig } from './nav-sections';
import type { TodayPageConfig } from './today-page';
import type { TrafficIndexingRule } from './traffic-verdict';
import { validatePlaceConfig, type CountryId, type NationId } from './country-profile';
import type { RestrictionSource } from './restrictions';
import type { TownPageId } from './town-pages';
import type { ImageCategory } from './images';
import { GLASGOW_CITY_BINS, GM_BINS, type BinFinder } from '../config/council-bins';
import { gmAreaRecords } from '../config/gb/areas-greater-manchester';
import { MORENO_VALLEY_HOME_TEAMS } from '../config/home-teams/moreno_valley_ca';
import { CHICAGO_HOME_TEAMS, CHICAGO_STATIONS } from '../config/home-teams/chicago_il';
import type { HomeStations, HomeTeam } from './home-games';
import { CHICAGO_SMALL_SPORTS } from '../config/small-sports/chicago_il';
import { GREATER_MANCHESTER_SESSIONS } from '../config/open-sessions/greater_manchester.gb';
import type { OpenSessionsConfig } from './open-sessions';
import { MORENO_VALLEY_WEEKLY_SPORTS } from '../config/weekly-sports/moreno_valley_ca';
import { GLASGOW_WEEKLY_SPORTS } from '../config/weekly-sports/gb/glasgow';
import type { WeeklySportsPage } from './weekly-sports';
import { chicagoAreaRecords, chicagoAreaPolygons, chicagoAliases, type AreaAlias } from './chicago-areas';
import type { AreaFeatureCollection } from './client/area-lookup-us';

/** One area of a multi-area site (A7): a council (UK) or a community area (Chicago). */
export interface AreaRecord {
  slug: string;
  /** 'Glasgow City' */
  name: string;
  /** the body that runs it, as the lead names it: 'Glasgow City Council', 'the City of Chicago' */
  council: string;
  /** meetings.authority_id of the body that governs it ('gla_glasgow_city'); a single-area site's NULL rows belong to it too */
  authorityId: string;
  /** the council's GSS code (UK), matched against the postcode cache and postcodes.io's admin_district */
  gss?: string;
  /** link only, never fetched (D10) */
  binFinder?: BinFinder;
  /** The council's own meetings page (M1): https only, a plain link on the hub, NEVER fetched (D10; link-only launch, owner 16 Dec).
   *  Not a block with rows: it never lifts a thin hub into the index (D6 amended). */
  meetingsUrl?: string;
  /** ISO date the owner said yes to this authority's meetings source. Since D6 was amended (owner 16 Dec 2026) it does not gate
   *  indexing: it switches on the ::error:: alert when that source goes quiet (lib/areas.ts quietSourceAlert). */
  meetingsVerifiedOn?: string;
}

export interface AreasConfig {
  /** nav entry and headings */
  label: 'Areas' | 'Council' | 'Councils' | 'Neighborhoods' | 'Boroughs';
  /** the visitor lookup on the hubs (A7b UK, A7c Chicago); null = none */
  lookup: 'uk-postcode' | 'us-chicago' | null;
  /** C-3 (Chicago): what residents call parts of an area, per area slug, each with its cited source (data/area-aliases/<town>.json).
   *  The /area/ index shows them under the area's name (pages/[area].astro). Unset = none. */
  aliases?: Readonly<Record<string, readonly AreaAlias[]>>;
  /** false = every hub is noindex for good (a single-area site: the hub repeats the front page and /city-hall/; decision 1). */
  indexable: boolean;
  list: AreaRecord[];
  /** US community areas (A9 C3): each area's polygon, `properties.slug` = an AreaRecord slug. A place with coordinates belongs to the
   *  area its point falls in (lib/areas.ts areaOfPlace, the same areaAt as the visitor lookup); outside every polygon = no area. */
  polygons?: AreaFeatureCollection;
  /** C-10 (Chicago, owner 17 + 19 Dec 2026): one council for every area, so each hub shows the next council and committee meetings
   *  as a shared city-wide list, NOT as the area's own block (it never counts toward the A5 thin-page rule: the same rows on every hub). */
  cityWideMeetings?: boolean;
  /** The city's own garbage/recycling page, a plain link on every hub (never fetched; owner 17 Dec, Chicago C3). `source` names where
   *  the URL was found (a City-published record), since the page itself is not read. */
  wasteLink?: { href: string; label: string; note: string; source: string };
  /** The name of the whole the areas make up, where it is not cityName: Manchester's ten councils are "Greater Manchester", not the
   *  City of Manchester (owner 20 Dec 2026: /area/ is "Councils in Greater Manchester"). Unset = cityName. */
  placeName?: string;
}

export interface SmallSportsConfig {
  stateCode: string;
  /** The point of a derby rink, by the address the source gives. */
  points: { address: string; lat: number; lon: number }[];
  /** Clubs with leagues, as links. */
  curlingLeagues: { name: string; place: string; href: string }[];
}
export interface SiteConfig {
  townId: string;
  /** Section navigation (tabs + All-sheet groups), see lib/nav-sections.ts and
   *  .claude/spec-section-nav.md. Required: every town gets the shared SectionNav and
   *  resolveNav() fails the build when the config disagrees with the section registry. */
  nav: NavConfig;
  /** Sections the footer lists besides layouts/BaseLayout.astro's own rows, by the footer group's label (Chicago, owner 24 Dec 2026). */
  footerExtra?: Record<string, string[]>;
  /** Visningsnamn, t.ex. "Moreno Valley" */
  cityName: string;
  /** Section ids (lib/nav-sections.ts SECTIONS) switched off for this town: they leave the
   *  nav/footer, and their page redirects to / (lib/sections.ts isSectionBuilt). Used by towns whose
   *  data source for that section does not exist yet (Glasgow skeleton). */
  disabledSections?: string[];
  /** Sections that exist but have no real content yet (owner 2026-10-23): the page stays reachable by URL but is noindex, out of the
   *  sitemap (astro.config.mjs QUIET_PAGES mirrors this) and out of the nav and footer. Lift it by removing the id here and adding
   *  the section back to `nav`. */
  quietSections?: string[];
  /** Per-town nav/footer label overrides by section id (Glasgow: cityhall -> "Council"). */
  navLabels?: Record<string, string>;
  /** Site-wide noindex until the town has real data (Glasgow Phase 2): every page carries
   *  noindex, robots.txt advertises no sitemap, and the sitemap is empty. */
  noindexSite?: boolean;
  /** false = robots.txt does not advertise /news-sitemap.xml (the file is still built). For a town that publishes no /s/ stories, so
   *  the news sitemap is always empty (Chicago, owner 19 Dec 2026). Unset = advertised. */
  advertiseNewsSitemap?: boolean;
  /** The AI content track (recipes, reviews, editorials, columns, essays) is retired for this town (owner 2026-11-04, Broomfield): its stories are
   *  not built (no /s/ page, 404), not listed on the front page, and the pages that described the track as live drop that text. Rows stay in the database. */
  contentTrackRetired?: boolean;
  /** Evening layer (/tonight, /this-weekend), see lib/evening-threshold.ts. 'threshold' = indexable once the median over the next 14 evenings
   *  reaches 10 items in 3 groups (8 to stay); 'never' = always noindex (Brookings). Unset = the town has no evening layer. Owner 2026-10-28. */
  eveningLayer?: {
    mode: 'threshold' | 'never';
    /** Ticketmaster shows up to this many miles from the centre count for /tonight (T1, owner 2026-10-29): Glasgow 15, Broomfield 20, Moreno Valley 35,
     *  Brookings 75. Rows outside the town show an estimated drive time. */
    maxMiles: number;
    /** Ticketmaster sport counts toward the evening layer. true where the town has no sport source of its own (Broomfield, Moreno Valley, Glasgow);
     *  false in Brookings, where it would duplicate the SDSU feed. */
    includeTicketmasterSports: boolean;
    /** "Open late" block from the weekly OpenStreetMap snapshot (osm_places, scripts/refresh_osm_places.py; centre and radius live in configs/<town>.json).
     *  Set only where OSM has opening hours mapped (Brookings and Moreno Valley have almost none, t1-report.md section 1). */
    openLate?: true;
    /** Curated venue register (evening_register_* tables, scripts/refresh_evening_register.py; the venue list lives in configs/<town>.json). Set where a list exists. */
    register?: true;
    /** Rows within this many miles come first; the rest follow under "Further afield" (Broomfield 5, owner 2026-10-29). Absent = one list. */
    nearMiles?: number;
    /** The owner's yes to index /tonight and /this-weekend (2026-10-29: Glasgow and Broomfield). Without it both pages stay noindex whatever the threshold says. */
    indexApproved?: true;
    /** Page heading when the town's own pattern does not fit (Broomfield: "Tonight in and around Broomfield"). */
    h1?: string;
    /** The source note at the bottom of /tonight/ and /this-weekend/ writes its day as "1 January 2027"; the one on
     *  /tonight/ says nothing about drive times, which its cards with cityLabels never show (owner 1 Jan 2027: Manchester). */
    plainNotes?: true;
    /** Card layout of /tonight (spec .claude/specs/tonight-cards.md) instead of rows. regions = the coarse areas of the chips (region -> OSM neighbourhoods
     *  in it, owner-approved table; chip order = key order). A neighbourhood in no region shows only under "All" and is logged at build. */
    cards?: {
      regions: Record<string, string[]>;
      /** US towns (owner 2026-11-04): no price badge until we know what Ticketmaster's priceRanges contain, and "Denver · 15 mi" (the venue's own city
       *  and straight-line miles from the town centre) instead of the estimated drive time. */
      hidePrice?: true;
      cityLabels?: true;
    };
  };
  /** Public-safety notices (wildfires near the town, air quality, evacuation links): /safety/ and the line on /today. Moreno Valley and Broomfield
   *  (owner 2026-10-29); the towns must also exist in lib/safety-towns.ts. Other towns redirect /safety/ to /. */
  safetyNotices?: true;
  /** Fire and water restrictions from the City's own Alert Center (Fas 5 source 1, owner 2026-11-19; lib/restrictions.ts). Mirrors
   *  configs/<town_id>.json data_sources.restrictions.pages[].url (the scraper reads those; this is the link shown when there is no
   *  check yet). Shown as CityStatus rows ('fire_restrictions', 'water_restrictions') and a section on /safety/. Absent: nothing. */
  restrictions?: { fire?: RestrictionSource; water?: RestrictionSource };
  /** The City's own list of current capital improvement projects (Fas 5 source 2, owner 2026-11-20; lib/capital-projects.ts): turns
   *  on /projects/ and /projects/<slug>/. Mirrors configs/<town_id>.json data_sources.capital_projects.list_url (the scraper reads
   *  it; this is the source link on the pages). Absent: /projects/ redirects to / (Worker STATIC_GATE_REDIRECTS). */
  capitalProjects?: { listUrl: string };
  /** false = not listed in the other towns' multi-site disclosure yet (an unlaunched, noindexed
   *  site is not advertised from the live ones). Default true. */
  listedInNetwork?: boolean;
  /** Land (config/countries/<id>.json). Styr locale, valuta, helgdagar, juridiska
   *  sidor m.m. Alla amerikanska orter är 'us'. */
  country: CountryId;
  /** Nation inom landet (gb: 'scotland' | 'england'); väljer standardkällor. */
  nation?: NationId;
  /** Region för orter utan delstat (Glasgow: "Scotland"). Krävs för country 'gb'. */
  region?: string;
  /** Delstatens fulla namn, t.ex. "California". Krävs för country 'us' (validatePlaceConfig). */
  stateName?: string;
  /** Delstatens förkortning, t.ex. "CA". Krävs för country 'us' (validatePlaceConfig). */
  stateAbbr?: string;
  /** Varumärke i sidhuvudet. "View"-delen kursiveras. */
  brandLead: string;   // "Moreno Valley"
  brandTail: string;   // "View"
  /** og:site_name, RSS-titel, PWA-titel, JSON-LD name */
  siteName: string;    // "Moreno Valley View"
  domain: string;      // "morenovalleyview.com"
  siteUrl: string;     // "https://morenovalleyview.com"
  /** GA4 measurement ID ("G-XXXXXXXXXX"), Mediavine Journey verification
   *  (2026-10-08). Undefined until this town's own GA4 property exists --
   *  BaseLayout.astro renders no tag, no script, no empty placeholder at
   *  all when this is unset, same "render nothing when data is absent"
   *  rule as every other optional field here. Never hardcode an ID in the
   *  layout itself; this is the only place one is allowed to live. */
  ga4MeasurementId?: string;
  /** The town's zone has a Cloudflare Web Analytics site with automatic setup (account rum/site_info), so Cloudflare injects the
   *  cookieless beacon at the edge. Drives only the privacy/cookies texts that describe it; the layout adds NO beacon and holds no
   *  token (owner 2026-12-16: the manual snippet of 14 Dec displaced the working automatic one; QA build.cf-web-analytics-beacon). */
  cfWebAnalytics?: boolean;
  /** IANA-tidszon för datumraden */
  timezone: string;
  /** Har stadens `meetings`-källa ett RIKTIGT klockslag per möte (eSCRIBE/
   *  AgendaLink), eller bara ett datum (Legistars EventDate, ingen EventTime
   *  hämtad än -- se scrapers/parsers/legistar_v1.py)? Styr om
   *  getNextMeeting() får visa ett klockslag alls: ett datum-utan-tid
   *  konverterat via AT TIME ZONE skiftar till föregående kvälls klockslag
   *  (samma "midnatt UTC blir fel lokal dag/tid"-bugg som formatCalendarDate()
   *  redan skyddar mot på visningssidan -- se dess kommentar). false för varje
   *  stad tills dess källa bevisat ger ett äkta klockslag. */
  meetingsHaveTime: boolean;
  /** Does this town's pipeline have ANY post-meeting outcome-tracking
   *  mechanism wired in at all (writes to `meeting_decisions`)? Legistar
   *  (Brookings, ai_pipeline/meeting_decisions_legistar.py) and AgendaLink
   *  (Broomfield, ai_pipeline/meeting_decisions_agendalink.py) both do;
   *  eSCRIBE (Moreno Valley) has no such script at all (QA finding #1,
   *  2026-10 -- confirmed zero meeting_decisions rows for the whole town).
   *  Drives s/[slug].astro's post-meeting banner wording: false gets "not
   *  available from the city's published records yet" (a structural gap),
   *  not "not published yet" (which implies it's merely a matter of time). */
  meetingDecisionsTracked: boolean;
  /** Meta description-standard, and the front page's fixed meta and og:description: one plain sentence on what the site offers
   *  (owner 11 dec; before that the front page used the day's lead item). */
  description: string;
  /** Public mailto address on /contact (and /about, gb privacy). null = form-only contact: the domain receives no mail
   *  (Chicago, owner 17 Dec: null MX stays, no Email Routing). */
  removalEmail: string | null;
  /** Verified local movie theaters, for Reviews' "showing locally" anchor
   *  (see NEEDS-HUMAN-REVIEW.md "3.3 Reviews" and "Review Writing Standard")
   *  -- names/address/phone/one practical detail, never showtimes (no
   *  permitted showtimes feed found; theater chains' own showtimes aren't
   *  publicly scrapable/licensed the same way MaxPreps/HomeCampus weren't).
   *  address/phone/detail mirrored into configs/<town_id>.json's
   *  local_theaters for the Python content-generation pipeline (same
   *  deliberate cross-language duplication as venue_registry.py <-> db.ts).
   *  Optional: only populate for a town once its theaters are actually
   *  verified, never guessed. */
  localTheaters?: { name: string; url: string; address: string; phone: string; detail: string }[];
  /** The real, live traffic-incident source /traffic.astro attributes and
   *  links to -- see NEEDS-HUMAN-REVIEW.md "Traffic wrong-state source fix":
   *  the page used to hardcode "Source: Caltrans QuickMap" for every town,
   *  which was actively wrong for Brookings (Caltrans is California-only).
   *  Undefined = no working public incident feed has been found for this
   *  town yet (Brookings, as of this writing -- SD511.org has no public
   *  developer API, and South Dakota DOT's own ArcGIS server at
   *  sdgis.sd.gov is GIS asset/inventory data, not live incidents; both
   *  re-verified live). The page must render an honest "no source found
   *  yet" state in that case, never a silent/misattributed empty table --
   *  same "never render a silent gap" principle as home-sales.astro.
   *  scopeNote: what the source does/doesn't cover (e.g. state highways
   *  only, not city streets) -- shown on the page, not left implicit.
   *  indexing (owner 2026-11-15, lib/traffic-verdict.ts): 'standing' = the source lists planned closures in every read, the page is
   *  always indexed; 'inertia' = the page is often empty, an indexed page goes noindex only after >= 72 h and >= 3 empty reads.
   *  heroScope: what the source covers, in the hero's "on <heroScope> in and near <town>" (lib/traffic-hero.ts). */
  trafficSource?: { name: string; url: string; scopeNote: string; heroScope: string; indexing: TrafficIndexingRule };
  /** Transit service alerts on /traffic/ for a town with no road source (Chicago C3, owner 19 Dec 2026: CTA alerts API,
   *  scrapers/parsers/cta_alerts_v1.py -> traffic_incidents incident_type 'transit_alert', page pages/[transit].astro). `credit` is the
   *  operator's own suggested credit wording; `notAffiliated` the sentence that says we are not them (CTA licence: never imply
   *  affiliation). sourceKey: the data_sources key whose scrape_runs give the read time. */
  transitAlerts?: { operator: string; url: string; credit: string; notAffiliated: string; sourceKey: string };
  /** /warming-centers/ from the city's own list (Chicago, owner 25 Dec 2026; lib/warming-centers.ts). `cityPage`: the city's rules (32°F, city
   *  holidays, 311), linked and never fetched. indexApproved false = the page is built, noindex and linked from nowhere; the owner's yes turns
   *  on the index, the sitemap, the link on /weather/ and the All menu together. */
  /** A big city's /open-late/ (Chicago, owner 26 Dec 2026; lib/city-open-late.ts, components/CityOpenLate.astro). The rows: scrapers/chicago_late_hours.py. */
  cityOpenLate?: { datasetUrl: string; licensePage: string; trains: { name: string; url: string }[] };
  warmingCenters?: { datasetUrl: string; cityPage: string; indexApproved: boolean };
  /** /winter-parking-ban/ (Chicago, owner 26 Dec 2026; lib/winter-parking.ts). `cityPage`: the city's rules, a link only; the two maps are the
   *  city's own on its Data Portal. */
  winterParking?: { cityPage: string; overnightMap: string; snowMap: string };
  /** /sports/<sport>/ and the list of them on /sports/, from the Park District's activities (Chicago, owner 27 Dec 2026; lib/park-sports.ts).
   *  zips: ZIP codes fixed by hand, by the park's name in the list; every other one is the source's (lib/park-register.ts). */
  parkSports?: { zips: Record<string, string> };
  /** /sports/bowling/, /sports/roller-derby/ and /sports/curling/ from the organizers' own pages (Chicago, owner 28 Dec 2026; lib/small-sports.ts). */
  smallSports?: SmallSportsConfig;
  /** /sports/<slug>/ from a source that lists sessions by weekday without dates (Moreno Valley, Glasgow; owner 28 Dec 2026; lib/weekly-sports.ts). */
  weeklySports?: WeeklySportsPage[];
  /** /sports/ and /sports/<sport>/ from the leisure centres' OpenActive feeds (Greater Manchester, owner 1 Jan 2027; lib/open-sessions.ts).
   *  Mirrored in astro.config.mjs TOWN_GATED_PAGES '/sports/'. */
  openSessions?: OpenSessionsConfig;
  /** /sports/ = these teams' upcoming home games from the stored Ticketmaster listings, by team (Chicago, owner 23 Dec 2026;
   *  lib/home-games.ts). Mirrored in astro.config.mjs TOWN_GATED_PAGES '/sports/' (home-games.test.ts). */
  homeGames?: {
    teams: HomeTeam[];
    stations?: HomeStations;
    /** The town's own sports photo between the week and the teams. */
    photo?: true;
    /** Title and H1 where the teams are not the town's own (Moreno Valley). */
    title?: string;
  };
  /** Traffic Phase 5 (2026-10-09): named highways that count as an
   *  "approach corridor" into this town, e.g. I-215 and SR-60 for Moreno
   *  Valley -- confirmed against real stored incidents, not every highway
   *  within some radius (Moreno Valley's bounding-box scraper was ALSO
   *  storing SR-38/I-10/I-210/SR-91 incidents at a similar raw distance
   *  that don't actually serve the town; this list is the deliberate,
   *  named exclusion of those). `numbers` are the bare route numbers as
   *  they appear in `traffic_incidents.road` once run through
   *  extractRouteNumber() in lib/traffic.ts (e.g. "215", "60") -- matching
   *  on the digits alone is enough to be unambiguous for each town's own
   *  real road inventory (re-verified per town, not assumed globally safe).
   *  `label` is the human-readable form shown on the page. Undefined/empty
   *  = no corridors configured (Brookings today -- traffic.enabled is
   *  false in its config, so this is inert until a real source exists). */
  trafficCorridors?: { label: string; numbers: string[] }[];
  /** How far (miles) from the town's own boundary (not center -- see
   *  lib/town-boundary.ts's distanceToBoundaryMiles()) a corridor incident
   *  may be and still count as "Approach roads." Chosen per town from real
   *  stored incident distances (see .claude/state.md for the numbers this
   *  was set against) -- not a single global constant, since towns differ
   *  in how far out their real corridor incidents land. */
  trafficCorridorMaxMiles?: number;
  /** Parenthetical shown on /traffic when trafficSource is undefined --
   *  what was actually checked and ruled out, so the "no source yet" state
   *  reads as researched rather than lazy. Town-specific research, so it
   *  must be town-specific text -- traffic.astro used to hardcode
   *  Brookings' own research ("checked SD511.org...") in this parenthetical
   *  UNCONDITIONALLY, which was a real bug: rendered verbatim for ANY town
   *  with no trafficSource, falsely claiming SD511/South Dakota DOT were
   *  checked for towns (e.g. Broomfield, CO) where they never were. Found
   *  2026-08-26 building Broomfield's first real production build.
   *  Undefined = a generic, still-honest fallback (see traffic.astro). */
  noTrafficSourceNote?: string;
  /** Reader-facing official page to send people to when the town has no live incident feed (shown instead of the developer note above). */
  trafficFallback?: { name: string; url: string };
  /** Whether this town's config has data_sources.workplace_watch enabled --
   *  a separate flag from the town-equality checks elsewhere (home-sales,
   *  pro_sports, burro-bonanza are still genuinely Moreno-Valley-only), so
   *  Broomfield can carry Workplace Watch (see NEEDS-HUMAN-REVIEW.md
   *  "Broomfield launch") without also unlocking those unrelated features
   *  that happen to share the same `isMorenoValley` boolean in BaseLayout/
   *  index.astro/og/[slug].png.ts. */
  hasWorkplaceWatch?: boolean;
  /** Whether configs/<town_id>.json's features.closure_watch.enabled is true --
   *  gates the /closures page and its nav link. Same reasoning as
   *  hasWorkplaceWatch above: a dedicated flag rather than reusing the
   *  isBrookings/isMorenoValley/isBroomfield booleans, since Closure Watch is
   *  keyed on "does this town have a real school_alerts + weather_alerts
   *  source", not on town identity. Keep this in sync with that config file
   *  by hand -- tests/test_feature_flags.py asserts they match. */
  hasClosureWatch?: boolean;
  /** Mirrors configs/<town_id>.json's features.new_in_town.enabled. See
   *  hasClosureWatch above for the sync requirement. */
  hasNewInTown?: boolean;
  /** /help/ (spec .claude/specs/help-resources.md Phase 3): food banks/pantries, free meals, warm spaces. `enabled` false = the page is a
   *  redirect stub and is in no menu or sitemap (owner 2026-11-28: off in every town until the owner says yes). Even when on, a
   *  town under help-visibility HELP_MIN_ENTRIES visible entries gets the stub (owner decision 1). `foodTerm` is the town's own word
   *  in the title and H1 ("Food banks" / "Food pantries"). `postcodeSearch` = the postcode box (postcodes.io, in the browser only,
   *  nothing stored). Only the Python side's min_entries (configs/shared/source_watch.json) is configured apart from this. */
  help?: { enabled: boolean; foodTerm: string; postcodeSearch: boolean;
    /** The ZIP box (Chicago, owner 26 Dec 2026): nearest first from the town's own ZIP points (lib/zip-points.ts), nothing leaves the browser. */ zipSearch?: boolean;
    /** The words after the H1 in the <title>, the meta description, and a link under the last section to someone else's list. */
    titleTail?: string; description?: string; more?: { text: string; href: string } };
  /** Area hubs /area/<slug>/ (multi-authority A7, owner 13 Dec 2026; rules in lib/areas.ts, spec .claude/specs/multi-authority-a7-proposal.md).
   *  One record per area. `inTown.authorities` must equal the list's GSS codes (site-config test). Absent = no /area/ pages. */
  areas?: AreasConfig;
  /** Show the Met Office warning banner (fed by GET /api/weather-warnings, no rebuild). UK towns only. */
  hasMetOfficeWarnings?: boolean;
  /** Mirrors configs/<town_id>.json's features.housing_market.enabled. See
   *  hasClosureWatch above for the sync requirement. */
  hasHousingMarket?: boolean;
  /** What's On Phase 5: gates the /whats-on/ listing (no detail pages since SPEC Fas 13a) and
   *  their nav link. Mirrors configs/<town_id>.json's
   *  features.whats_on.enabled -- see hasClosureWatch above for the sync
   *  requirement (tests/test_feature_flags.py checks this pairing for
   *  ALL THREE towns, same as every other feature flag, even though only
   *  Brookings has a real ticketmaster config to go with it). False
   *  everywhere, including Brookings -- this is a real, fully-built,
   *  human-reviewed page kept dark for town-by-town rollout (Phase 7),
   *  the same "enabled: false everywhere" convention as siteConfig.
   *  ticketmaster.enabled and every other What's On phase before this. */
  hasWhatsOn?: boolean;
  /** /events/ lists the next DAY_WINDOW days in full and links one page per ISO week (/events/week/<iso-week>/, noindex) for the later
   *  days, instead of printing them under "Further out" (owner 19 Dec 2026: Chicago's /events/ was 1.2 MB with 30 days of City Data
   *  Portal rows; target under ~300 KB). Off: the page is unchanged. lib/events-page.ts. */
  eventsWeekPages?: boolean;
  /** Whether this town has at least one ENABLED events source in
   *  configs/<town_id>.json's data_sources.events (see scrapers/
   *  event_sources.py's registry) -- gates CityStatus's `events_today`
   *  module (lib/cityStatus.ts). Rule (audit PROGRESS.md decision 1,
   *  2026-11-16): true only once a source covering the town's general
   *  calendar is enabled. Broomfield stays unset: its one enabled source
   *  is a bowling alley (Chipper's Lanes), so "0 events tonight" would be a
   *  claim about the town the data does not carry. Undefined/false, not
   *  true, since "no source" and "quiet day" are different states and events_today is
   *  an always-rendered module (getCityStatus() fails the build if a town
   *  configures it without this flag, see CITY_STATUS_MODULES). Keep in
   *  sync with that config file by hand, same convention as
   *  hasClosureWatch above. */
  hasEventsSource?: boolean;
  /** The town's own event calendars (owner 2026-11-13, frozen sources): plain links on /events/ (pages/events.astro). */
  eventCalendars?: { city: { label: string; url: string }; library?: { label: string; url: string } };
  /** Broomfield place-layer handoff, Section 7: gates /place/[slug],
   *  /places/ and their nav link -- a per-town test, not a permanent
   *  platform feature (see the handoff's own "this is a test, not a
   *  migration" framing). False everywhere except Broomfield, same
   *  "enabled:false by default, opt in per town" convention as every
   *  other flag here. Deliberately NOT mirrored into
   *  configs/<town_id>.json's features block -- no Python/scraper code
   *  reads this (seeding is manual, see scripts/seed_broomfield_places_batch1.py),
   *  so there's nothing on that side to drift out of sync with, unlike
   *  hasClosureWatch/hasNewInTown/hasHousingMarket/hasWhatsOn which all
   *  gate a real Python-side pipeline too. */
  hasPlaces?: boolean;
  /** Top-event marquee (configs/<town_id>.json features.top_events): events whose
   *  title contains one of `patterns` (case-insensitive) get a marquee card on the
   *  front page from `leadDays` days before until the event has ended. Patterns,
   *  not dates -- the event itself comes from existing data. Absent = off.
   *  Keep in sync with the JSON by hand; tests/test_top_events_config.py checks. */
  topEvents?: { patterns: string[]; leadDays: number };
  /** Heat/dust advisory for outdoor and warehouse shift work (Worker Pulse's
   *  HeatAdvisoryWidget, CityStatus's worker_pulse row, the /weather heat
   *  cross-link). Shift/dock framing fits Moreno Valley's employer set only.
   *  OFF by default, on for Moreno Valley alone -- a flag, not a town-name
   *  check, so a future town opts in here. TS-only like hasPlaces: no Python
   *  side reads it. */
  hasHeatAdvisory?: boolean;
  /** Staleness thresholds for the place layer (handoff Section 4) -- how
   *  many days old verified_date/last_verified_at can be before a place's
   *  hours/address downgrade from a bare present-tense fact to "Last
   *  confirmed <date>". Two thresholds, not per-category ones: the
   *  handoff's own suggested defaults (hours 45 days, address/phone 180
   *  days) vary by WHICH FACT is stale, not by place type -- a park's
   *  hours go stale exactly as fast as a library's. Present only when
   *  hasPlaces is true. */
  placeStaleness?: { hoursDays: number; addressPhoneDays: number };
  /** /today/ written into the HTML with its own index rule (lib/today-page.ts; Broomfield AdSense plan F3, owner 2026-11-12). Absent: the
   *  page fills its events in the browser and is noindex only when the week has no events. */
  todayPage?: TodayPageConfig;
  /** CityStatus (front-page condensed strip, lib/cityStatus.ts) -- which
   *  modules render, in render order. An id with no matching resolver, or
   *  an always-rendered module configured for a town with no real source
   *  behind it, fails the build loudly rather than silently degrading (see
   *  getCityStatus()'s own validation) -- this array is the single source
   *  of truth for "does this town have X", never a hand-maintained prose
   *  matrix (one of those was wrong about Broomfield's traffic source
   *  twice; the fix is deriving availability from this file, not writing a
   *  third copy of the same claim). Missing/empty disables the component
   *  for that town entirely -- no empty container ships. */
  statusModules?: string[];
  /** Closure Watch's operational parameters -- mirrors configs/<town_id>.json's
   *  features.closure_watch (districts/weather_zones excluded here since
   *  school_alerts/events are already scoped by town_id at scrape/query
   *  time; only what closures.astro's render-time SQL and copy actually
   *  need are duplicated, same "duplicate across layers" tradeoff as
   *  localTheaters/home-sales.ts's OUTLIER_PRICE_FLOOR). Present only when
   *  hasClosureWatch is true -- keep in sync with that config file by hand,
   *  tests/test_feature_flags.py only checks the enabled/disabled flag
   *  itself, not these values. districtUrl is the district's own public
   *  notification channel, used for the page's hardcoded (non-AI)
   *  "no closure announced" line. */
  closureWatch?: {
    relevantAlertEvents: string[];
    /** Per-alert-event threshold (NWS event name -> required closure_history
     *  matches before Watch is allowed; 'default' covers any
     *  relevantAlertEvents entry without its own key). NOT a single number
     *  -- see configs/<town_id>.json's identical map shape and its own
     *  comment for why: a single town-wide threshold can't single out one
     *  over-triggering alert type (Air Quality Alert, measured 2026-08-28)
     *  without also suppressing a genuinely rarer one (Red Flag Warning)
     *  that should still reach Watch immediately. */
    minHistoricalClosuresForWatch: Record<string, number>;
    districtName: string;
    districtUrl: string;
    /** The link text shown INSTEAD of any "no closure announced" line when the district's notices could not be read (owner
     *  2026-12-05 p2: e.g. "MVUSD closures and notices" -> districtUrl, no explanation). */
    noticesLabel: string;
    /** This page only reads districtName above -- when another district's
     *  real boundary overlaps the town (confirmed by the Fas 9 research:
     *  parts of Moreno Valley fall in Val Verde USD, not MVUSD) but isn't
     *  itself a tracked source (valverde.edu's own content loads from
     *  /schoolfeed, which its robots.txt disallows -- not robots-compliant
     *  to scrape, see configs/moreno_valley_ca.json's closure_watch._notes),
     *  this renders a plain text-plus-link pointer to that district's own
     *  site. Never a scraped source, just a disclosure of what this page
     *  does NOT cover. */
    otherDistrictsNote?: { districtName: string; url: string };
  };
  /** Local Accent Identity: one restrained per-town accent color, two tokens
   *  (never one -- a hue that reads right decoratively almost never also
   *  clears text contrast on white). `accent` is decorative/non-text use
   *  only (boundaries, active-state indicators); `accentInk` is any real
   *  text or interactive control. Both are enforced at build time against
   *  WCAG minimums -- see lib/accent-contrast.ts's assertAccentContrast()
   *  -- never hand-picked without running that check. Optional: a town with
   *  no `brand` block falls back to the shared navy palette unchanged (see
   *  astro.config.mjs's BRAND_TOKENS, which mirrors this field exactly --
   *  same cross-layer duplication tradeoff as this file's other astro.config
   *  mirrors, needed because astro.config.mjs evaluates before this file's
   *  own import.meta.env-based SITE_CITY read is available). Broomfield-only
   *  through v1 (rollout order, not a technical limitation -- Brookings and
   *  Moreno Valley were still working through the August indexing backlog
   *  and shouldn't have absorbed a site-wide render change until that
   *  cleared). Completed for all three towns in the sitewide presentation-
   *  layer pass -- see each town's own `brand` value below for its hue
   *  reasoning and contrast ratios. */
  brand?: { accent: string; accentInk: string; accentDark: string; accentInkDark: string };
  /** What's On Phase 3: Ticketmaster Discovery API adapter (lib/
   *  ticketmaster.ts). Object-shaped (not a bare boolean) the same way
   *  closureWatch is above. `enabled: false` everywhere until Phase 7
   *  (town-by-town rollout) -- the adapter itself is fully built and
   *  tested, but not called from buildEventFeed() or any page this phase
   *  (see lib/ticketmaster.ts's own module comment for why). Missing
   *  entirely for every town but Brookings -- Phase 3 is Brookings-only,
   *  on purpose.
   *
   *  latitude/longitude/radiusMiles (What's On Phase 3 follow-up, "Radius
   *  Fix"): the fetch is a real geographic search (Discovery API's
   *  latlong+radius+unit), not the original city/stateCode exact-tag match
   *  it shipped with -- that version structurally excluded everything
   *  outside a town's own city limits, including a real nearby market
   *  (Sioux Falls, ~53mi from Brookings) regardless of what's actually
   *  playing there. Coordinates mirror configs/brookings_sd.json's own
   *  `coordinates` field exactly (same cross-layer duplication tradeoff as
   *  this file's other configs/*.json mirrors -- that file is Python-
   *  pipeline-side JSON, not importable here). radiusMiles is deliberately
   *  generous (75mi, comfortably past the ~53mi to Sioux Falls) rather than
   *  tight -- the point of this fix is to stop excluding a real regional
   *  market, not to guess the smallest radius that still works. Moreno
   *  Valley and Broomfield deliberately have NO radius set yet (and no
   *  `ticketmaster` block at all) -- both sit inside dense metro areas
   *  (Inland Empire, Denver) where the right radius is a real editorial
   *  call, not a small-city default; Ticketmaster isn't enabled for either
   *  yet, so there's no urgency to guess. Flagged as a Phase 7 follow-up
   *  decision, not made here (since resolved -- see each town's own
   *  `ticketmaster` value below; all three now have a real radius).
   *
   *  The marquee size and the query horizon are site thresholds (lib/thresholds.mjs: ticketmaster.marqueeSize, ticketmaster.horizonDays;
   *  multi-authority A5c). A town overrides the marquee size in configs/<town>.json features.whats_on.ticketmaster.marquee_size, which
   *  ai_pipeline/event_deck_digest.py reads too, and the horizon in site_thresholds.
   *
   *  `source` (tm_events T2, owner 13 Dec): "api" (default, also when absent) = the build calls the Discovery API itself, as before;
   *  "db" = the build reads tm_events/tm_fetch_runs, written at scrape time (lib/ticketmaster-store.ts has the read rule). */
  ticketmaster?: { enabled: boolean; latitude: number; longitude: number; radiusMiles: number; source?: 'api' | 'db';
    /** A9 C3 (owner 17 Dec): fold repeated time slots of one event at one venue into one listing (lib/ticketmaster.ts groupRepeatSlots). */
    groupRepeats?: boolean;
    /** The kinds of ticket for one event on one day are one row (owner 31 Dec 2026): lib/ticketmaster.ts oneRowPerDay. */
    oneRowPerDay?: boolean;
    /** Map points that are not the venue's own: lib/ticketmaster.ts withoutPlaceholderPoints. */
    placeholderPoints?: { lat: number; lon: number }[];
    /** The building's own point by street address, where Ticketmaster gives the middle of the postcode: lib/ticketmaster.ts withVenuePoints. */
    venuePoints?: { street: string; lat: number; lon: number }[] };
  /** /today/ in a big city (owner 26 Dec 2026): every event of today and tomorrow in the city is on the page, and "34 more today" opens. Without it the
   *  first 40 of the week, and "+N more" as text. */
  todayFull?: true;
  /** A big city's /tonight/ and /this-weekend/ on the /events/ pipeline (lib/city-days.ts), instead of the evening layer. The city boundary
   *  decides what is in the city; shows first, library and park programs after. Also: /whats-on/ lists the city's shows, the other towns' under
   *  Nearby, and carries no Event JSON-LD (no row has a page of its own). indexApproved = the owner's yes to index the two evening pages,
   *  whatsOnIndexApproved = the same for /whats-on/; without it the page is noindex. */
  cityEvenings?: { indexApproved?: true; whatsOnIndexApproved?: true };
  /** The clubs' own calendars (configs/<town>.json evening_register venues with a `reader`; lib/club-shows.ts) beside Ticketmaster's shows. */
  clubCalendars?: { stateCode: string };
  /** /live-music/ in a big city (lib/live-music.ts): what /gigs/ is in the other towns, from the big-city rows. Needs cityEvenings. */
  liveMusicPage?: {
    /** Venues (the name or its first words) where a listing without any genre is a concert, unless its title says otherwise. */
    concertVenues: string[];
    /** Venues where everything from `fromHour` on (and after midnight) is a club night, whatever the genre. */
    clubNights: { venue: string; fromHour: number }[];
  };
  /** "Big shows nearby" (owner 2026-11-06): a separate Ticketmaster module on /events/, never mixed into the town's own events, and on /tonight the
   *  Ticketmaster rows are kept out of the "N things on tonight" count (a "+ N big shows nearby" line instead). Requires `ticketmaster.enabled`.
   *  maxMiles = straight-line miles from townCenter; the horizon is bigShows.horizonDays in lib/thresholds.mjs. See lib/big-shows.ts. */
  bigShows?: { enabled: boolean; maxMiles: number };
  /** The in-town rule (multi-authority A4, owner 2026-12-12; lib/in-town.ts): a place is in town when its address names one of
   *  `postalTowns` (cityName is always one) OR geography says so -- a UK postcode whose local authority (GSS code, postcodes.io via
   *  scripts/refresh_postcode_authorities.py) is in `authorities`, or US coordinates inside the town's Census polygon
   *  (lib/town-boundary.ts). Out of town only when both say out.
   *  `boundaryDecides` (Chicago, owner 18 Dec): when the coordinates give an answer, the polygon alone decides; the address counts only
   *  for a place without coordinates (a venue in Evanston or Cicero with a "Chicago" mailing city stays out). */
  inTown: { postalTowns: string[]; authorities?: string[]; boundaryDecides?: boolean };
  /** Phase 2 (2026-10-08), "In <Town> vs Nearby": the town's own centroid,
   *  for lib/town-boundary.ts's distance-from-center fallback when a venue
   *  resolves OUTSIDE the town's Census boundary polygon. Same real
   *  coordinates already used by `ticketmaster` above (deliberately a
   *  SEPARATE field, not reused from that optional/Ticketmaster-specific
   *  one -- this is a general-purpose town location, unrelated to
   *  Ticketmaster, and future consumers (Traffic, Jobs, per the phase2
   *  spec) shouldn't have to reach through an unrelated feature's config to
   *  get it). Required, not optional -- same "fails loud" convention as
   *  `renderWindow` below: a town missing this is a compile error, not a
   *  silently-skipped geo feature. */
  townCenter: { lat: number; lon: number };
  /** Render-window handoff: how many months of history actually get a
   *  BUILT page for each page type -- null means no window (render
   *  everything, today's behavior). This is deliberately NOT a retention
   *  or index-policy control -- see lib/render-window.ts's own module doc
   *  for why those three concepts (retention/render window/index policy)
   *  must stay separate, and why isWithinRenderWindow() is the ONLY place
   *  this value is ever read. Required (not optional, no `?? null`
   *  fallback anywhere) so a town missing this field is a compile error,
   *  not a silently-assumed "no window" -- same "fails loud" convention as
   *  ticketmaster.marqueeSize above. Every town starts at null everywhere:
   *  enabling a window for a page type is a deliberate, reviewed, one-line
   *  change per type per town, never a default. */
  renderWindow: RenderWindow;
  /** Ads (owner 3 dec (10), C): the ONE switch for the AdSense loader (BaseLayout), ad units (AdSlot), /ads.txt, the cookie
   *  banner's wording and the advertising sections of /privacy/, /cookies/ and /terms/. `client` is the AdSense client id
   *  (ca-pub-...), needed only when enabled. The build fails when ad code is in dist/ while this is off
   *  (lib/ad-code-check.mjs, run from astro.config.mjs; ADS_ENABLED_TOWNS there mirrors this, ads.test.ts checks). */
  ads: { enabled: boolean; client?: string };
  /** Town-only pages this town builds (lib/town-pages.ts hasTownPage; multi-authority A5d, owner 12 dec). A page not listed
   *  redirects to / and is in no menu, cluster or related link. Replaces the `townId === '<town>'` checks. */
  townPages?: TownPageId[];
  /** The town's university, when the site covers one (Brookings: SDSU). `name` is the short name shown in links and copy;
   *  `campusFacet` = /events/campus/; `artsCalendar` = the sdsu_events arts calendar feeds events and this-week;
   *  `seasonGames` = this-week counts the university's season games (otherwise the regional games). */
  university?: { name: string; campusFacet: boolean; artsCalendar: boolean; seasonGames: boolean };
  /** Image categories this town does not require (lib/images.ts requiredImageCategories): a pool without real local photos yet. */
  imageCategoriesNotRequired?: ImageCategory[];
  /** Extra og:image cards only this town builds (pages/og/[slug].png.ts). */
  extraOgCards?: { slug: string; title: string; kicker: string }[];
  /** Worker Pulse's "How was your shift today?" poll (pages/workplace-watch): fits a warehouse workforce, not office HQs. */
  workplaceShiftPoll?: boolean;
  /** The Search Console verification file this town's property uses (pages/google1f70310a17e1b00a.html.ts serves it only
   *  where this names it). */
  gscVerificationFile?: string;
  /** Official services /today/ links to, with the emergency number (Glasgow). Links only; nothing is copied. */
  officialLinks?: { links: { label: string; url: string }[]; emergencyNumber: string };
  /** Per-town copy (US towns; Glasgow's legal pages have their own bodies). */
  content?: {
    /** /about/'s opening paragraphs (trusted HTML, written here). */
    aboutIntro?: string[];
    /** /about/ "Who built it": the operator line with the contact address. */
    aboutOperatorName?: string;
    /** /about/ links the advertising policy (when /advertising/ is built). */
    aboutAdvertisingLink?: boolean;
    /** /contact/ "Right now the site covers ..." */
    contactCoverage?: string;
  };
}

/** See SiteConfig.renderWindow's own doc comment. Each key names a page
 *  TYPE, not a table -- home_sales/meetings/events map to real DB tables
 *  1:1 today, but the type is what a page's own getStaticPaths() (and, for
 *  home_sales, its own listing pages -- see NEEDS-HUMAN-REVIEW.md's
 *  render-window entry) filters on, not the table name itself. */
export interface RenderWindow {
  homeSales: number | null;
  meetings: number | null;
  events: number | null;
}

const NO_RENDER_WINDOW: RenderWindow = { homeSales: null, meetings: null, events: null };

const CITIES: Record<string, SiteConfig> = {
  brookings_sd: {
    ...TOWN_REGISTRY.brookings_sd,
    inTown: { postalTowns: ['Brookings'] },
    townPages: ['play', 'game-day', 'farm-report', 'university', 'university/weeks', 'sdsu-campus-open-to-public', 'how-city-council-works', 'winter-guide', 'jackrabbits'],
    university: { name: 'SDSU', campusFacet: true, artsCalendar: true, seasonGames: true },
    content: {
      aboutIntro: [
        `${TOWN_REGISTRY.brookings_sd.siteName} is a local information service for Brookings, South Dakota. It brings city and county meeting agendas, library and city calendars, official alerts, traffic and weather into one place, updated automatically through the day. Every item links to its original source.`,
        "Brookings Register, the town's newspaper, closed in August 2025. Since then there's been no single place to see what the council is deciding, what's on at the library this week, or when the Jackrabbits play next. This site is an attempt to fill that gap.",
      ],
      aboutOperatorName: 'Claudio Fransson',
      aboutAdvertisingLink: true,
      contactCoverage: 'the library, the city and county, and SDSU athletics',
    },
    help: { enabled: false, foodTerm: 'Food pantries', postcodeSearch: false },
    // Owner 2026-11-05: the AI content track (essays, recipes, reviews, columns) is retired here too: no /s/ pages (404), sections redirect to /.
    contentTrackRetired: true,
    disabledSections: ['reviews', 'recipes', 'editorials', 'columns'],
    eveningLayer: { mode: 'never', maxMiles: 75, includeTicketmasterSports: false, cards: { regions: {}, hidePrice: true, cityLabels: true } },
    renderWindow: NO_RENDER_WINDOW,
    ads: { enabled: false },
    // Spec example + the sections it left out (This week, What's On, Closure Watch are enabled here and
    // must be in a group; phase 2 merges them later).
    nav: {
      tabs: ['today', 'events', 'gameday'],
      // Desktop row after the tabs (Fas 2): SDSU sports high (owner 2026-11-19).
      desktop: ['jacks', 'university', 'cityhall', 'whatson', 'weather', 'facilities', 'closures', 'schoolcal', 'thisweek', 'holidays', 'farm', 'play'],
      groups: {
        Now: ['today', 'events', 'whatson', 'thisweek', 'weather'],
        Campus: ['gameday', 'university', 'jacks'],
        City: ['cityhall', 'closures', 'schoolcal', 'facilities', 'holidays'],
        More: ['play', 'farm'],
      },
    },
    // /traffic/ has no live incident feed (and nothing but a pointer to SD511): noindex and out of the nav until it has content.
    quietSections: ['traffic'],
    stateName: 'South Dakota',
    stateAbbr: 'SD',
    // /today/ written into the HTML like Broomfield's (owner 2026-11-25), same rule; no indexFrom: the blocks were watched on Broomfield.
    todayPage: { minBlocks: 3, requireOpenTonightData: true },
    hasClosureWatch: true,
    hasEventsSource: true,
    // Coordinates mirror configs/brookings_sd.json's own `coordinates`
    // field exactly. radiusMiles=75 comfortably clears the ~53mi to Sioux
    // Falls -- see this field's own doc comment above for why. Phase 7
    // re-confirmed against live data (2026-09-07) rather than assumed: 37
    // events, top 8 all real and correctly tiered, genuinely 0 unmapped
    // venues (BIGS Sports Bar is deliberately curated at 'small', not
    // actually unmapped -- confirmed via isVenueCurated(), not the naive
    // tier===default comparison). No change from the original Radius Fix.
    townCenter: { lat: 44.3114, lon: -96.7984 },
    // tm_events T4 (owner 2026-12-16): Brookings first on source "db" -- the build reads the scrape-time ingest, makes no TM call.
    ticketmaster: { enabled: true, latitude: 44.3114, longitude: -96.7984, radiusMiles: 75, source: 'db' },
    // Phase 7: enabled for real. Brookings' venues are curated and
    // human-reviewed across every What's On phase -- Moreno Valley and
    // Broomfield needed their own venue-curation pass first (see their own
    // ticketmaster blocks below), done as a Phase 7 follow-up before they
    // were enabled too.
    hasWhatsOn: true,
    // Hobo Day gets a front-page marquee card (configs/brookings_sd.json features.top_events).
    topEvents: { patterns: ['Hobo Day'], leadDays: 14 },
    // 'whats_on' (Phase 6a) wired in now, same "route exists, flag decides"
    // convention as hasWhatsOn itself -- safe with hasWhatsOn:false above
    // since that module isn't ALWAYS_RENDERED (see cityStatus.ts's own
    // MODULES comment), so validateStatusModules() never throws over it.
    statusModules: ['alerts', 'closures', 'events_today', 'next_meeting', 'university', 'whats_on', 'election'],
    closureWatch: {
      relevantAlertEvents: [
        'Winter Storm Warning', 'Blizzard Warning', 'Ice Storm Warning',
        'Extreme Cold Warning', 'Winter Weather Advisory',
      ],
      minHistoricalClosuresForWatch: { default: 0 },
      districtName: 'Brookings School District 05-1',
      districtUrl: 'https://www.brookings.k12.sd.us/',
      noticesLabel: 'Brookings School District closures and notices',
    },
    brandLead: 'Brookings',
    brandTail: 'View',
    ga4MeasurementId: 'G-0K3RL2H501',
    cfWebAnalytics: true, // Web Analytics site brookingsview.com (automatic setup)
    // Legistar's EventDate has no time component (EventTime not fetched
    // yet, see legistar_v1.py) -- meeting_date is a bare calendar date.
    meetingsHaveTime: false,
    meetingDecisionsTracked: true,
    description:
      'Meetings, events, Jackrabbits games, weather and market prices in Brookings, South Dakota, updated twice a day.',
    removalEmail: 'hello@brookingsview.com',
    noTrafficSourceNote:
      "checked SD511.org and South Dakota DOT's GIS server directly -- neither exposes an open incident API at this time",
    trafficFallback: { name: 'SD511, the state road conditions service', url: 'https://www.sd511.org' },
    // No live traffic source yet (see noTrafficSourceNote above) so this is
    // inert today -- configured ahead of time per the Traffic Phase 5 spec's
    // own "per-town list" instruction, not validated against real data the
    // way Moreno Valley/Broomfield's were (nothing to validate against).
    // I-29 runs ~8mi west of town (Sioux Falls direction); US-14 runs
    // through town itself (the "6th St"/"Hwy 14 Bypass" named in several
    // facility addresses above).
    trafficCorridors: [{ label: 'I-29', numbers: ['29'] }, { label: 'US-14', numbers: ['14'] }],
    trafficCorridorMaxMiles: 8,
    // Verified 2026-08-23 (Yelp, Brookings Area Chamber of Commerce
    // directory, IMDb -- cross-checked, not a single-source guess): the
    // only movie theater in Brookings. See NEEDS-HUMAN-REVIEW.md "Brookings
    // Parity Audit" -- added alongside Moreno Valley's localTheaters so
    // Brookings reviews get the same real "how to see it" anchor instead of
    // silently rendering nothing.
    localTheaters: [
      {
        name: 'Brookings Cinema 8',
        url: 'https://brookingstheatre.com/',
        address: '219 6th St, Brookings, SD 57006',
        phone: '(605) 692-4412',
        detail: '$5 tickets all day Tuesdays; expanded-legroom seating.',
      },
    ],
    // Local Accent Identity, sitewide presentation-layer pass: Brookings'
    // and Moreno Valley's own values, completing the rollout Broomfield
    // started (v1 was Broomfield-only pending the August indexing backlog
    // clearing -- see this field's own doc comment above). A muted harvest
    // gold (H50) -- South Dakota wheat country, deliberately not the shared
    // CTA orange (H17) or the `traffic` section accent (H30), far enough in
    // hue from both to never read as either. Both values verified via
    // lib/accent-contrast.ts against real WCAG minimums, not eyeballed --
    // accent 5.94:1 / accentInk 10.83:1 against the page background. Mirror
    // this exactly in astro.config.mjs's BRAND_TOKENS.
    brand: { accent: '#746311', accentInk: '#473d0a', accentDark: '#a08918', accentInkDark: '#c4a91c' },
  },

  moreno_valley_ca: {
    ...TOWN_REGISTRY.moreno_valley_ca,
    inTown: { postalTowns: ['Moreno Valley'] },
    townPages: ['burro-bonanza', 'month'],
    homeGames: { teams: MORENO_VALLEY_HOME_TEAMS, title: 'Moreno Valley sports: open play, home games and tickets' },
    weeklySports: MORENO_VALLEY_WEEKLY_SPORTS,
    workplaceShiftPoll: true,
    gscVerificationFile: 'google1f70310a17e1b00a.html',
    content: {
      aboutIntro: [
        `${TOWN_REGISTRY.moreno_valley_ca.siteName} is a local information service for Moreno Valley, California. It brings city council and planning commission agendas, city and library calendars, official alerts, traffic, weather and other local public data into one place, updated automatically through the day. Every item links to its original source.`,
        `Local newspapers have been closing or shrinking all over the country, and small and mid-sized cities are often the first places to lose the kind of coverage that keeps residents in the loop. ${TOWN_REGISTRY.moreno_valley_ca.siteName} is an attempt to give ${TOWN_REGISTRY.moreno_valley_ca.cityName} a single place to find out what's happening.`,
      ],
      contactCoverage: 'the library, the city and county',
    },
    // Owner 2026-11-28: /help/ on (14 visible entries, over min_entries 6).
    help: { enabled: true, foodTerm: 'Food pantries', postcodeSearch: false },
    // Owner 2026-11-05: the AI content track (essays, recipes, reviews, columns) is retired here too: no /s/ pages (404), sections redirect to /.
    contentTrackRetired: true,
    // No photo of its own city hall: the stock one was the Beverly Hills Civic Center, removed (owner 1 Jan 2027: rather none).
    imageCategoriesNotRequired: ['city_hall'],
    disabledSections: ['reviews', 'recipes', 'editorials', 'columns'],
    safetyNotices: true,
    eveningLayer: { mode: 'threshold', maxMiles: 35, includeTicketmasterSports: true, cards: { regions: {}, hidePrice: true, cityLabels: true } },
    // Owner-approved 2026-10-21. Tabs follow GA4 traffic. Group 'Work' (was 'Work & Home'; home sales retired, owner 4 dec (2)).
    nav: {
      tabs: ['today', 'tonight', 'events'],
      // Desktop row after the tabs (Fas 2): getting around high (owner 2026-11-19).
      desktop: ['traffic', 'cityhall', 'whatson', 'sports', 'facilities', 'weather', 'safety', 'closures', 'thisweek', 'holidays', 'workplace', 'month', 'play'],
      groups: {
        Now: ['today', 'tonight', 'events', 'whatson', 'thisweek', 'weather', 'safety'],
        City: ['cityhall', 'traffic', 'closures', 'facilities', 'help', 'holidays'],
        Work: ['workplace'],
        More: ['sports', 'play', 'month'],
      },
    },
    // Home sales retired (owner 3 dec (10), A2): no parcel pages, so no render window.
    renderWindow: NO_RENDER_WINDOW,
    ads: { enabled: false },
    hasHeatAdvisory: true,
    stateName: 'California',
    stateAbbr: 'CA',
    // /today/ written into the HTML like Broomfield's (owner 2026-11-25), same rule; no indexFrom: the blocks were watched on Broomfield.
    todayPage: { minBlocks: 3, requireOpenTonightData: true },
    hasWorkplaceWatch: true,
    hasClosureWatch: true,
    hasEventsSource: true,
    // The town's own calendars (configs/moreno_valley_ca.json events sources' _note, verified 2026-07-22): an empty event list links here.
    eventCalendars: {
      city: { label: 'City of Moreno Valley calendar', url: 'https://www.moval.org/mymoval/calendar.html' },
      library: { label: 'Moreno Valley Public Library calendar', url: 'https://www.moval.org/mv-library/library-calendar.html' },
    },
    // What's On Phase 7 radius calibration (2026-09-07, real live data, not
    // guessed): 25/35/50mi all return a genuinely regional Inland Empire
    // mix (Riverside, San Bernardino, Ontario, Corona, Temecula, Pechanga/
    // Yaamava casinos) with zero downtown-LA venues anywhere in the full
    // dataset (checked all distinct venues, not just the top of the list).
    // 75mi is where it actually breaks: Crypto.com Arena, Kia Forum,
    // Hollywood Bowl, SoFi Stadium, Intuit Dome, and the Greek Theatre all
    // start appearing -- the cliff is between 50 and 75mi, not gradual.
    // 35mi chosen as comfortably regional (Inland Empire) without reaching
    // as far as Orange County (Anaheim/Irvine, which 50mi does pull in).
    //
    // Was enabled: false through Phase 7 itself -- every venue in this
    // market was unmapped in venue-tiers.ts (the curated map was Sioux
    // Falls-only), degrading ranking entirely to date-order: a real
    // touring artist (Kany Garcia) tied directly against "Open Mic at the
    // Ontario Improv" in the real top 8. Fixed in the Phase 7 venue-
    // curation follow-up: the ~10 venues that actually surface near the
    // top of this market's ranking are now curated by real capacity (see
    // venue-tiers.ts's own comment for the full list and reasoning) --
    // re-verified live afterward that Kany Garcia now resolves to medium
    // tier and ranks below the curated large-tier Toyota Arena acts,
    // instead of tying with the open mic.
    townCenter: { lat: 33.9425, lon: -117.2297 },
    // tm_events T4-MV (owner 2026-12-16): Moreno Valley on source "db" -- the build reads the scrape-time ingest (query key
    // 33.9425,-117.2297,35,365), makes no TM call.
    ticketmaster: { enabled: true, latitude: 33.9425, longitude: -117.2297, radiusMiles: 35, source: 'db' },
    hasWhatsOn: true,
    // 'whats_on' added alongside the enable above -- see cityStatus.ts's
    // own MODULES comment for why it's safe to list even while hasWhatsOn
    // was false (not ALWAYS_RENDERED), same reasoning that already applied
    // to Brookings in Phase 6a.
    statusModules: ['alerts', 'traffic', 'closures', 'events_today', 'next_meeting', 'worker_pulse', 'whats_on', 'election'],
    closureWatch: {
      relevantAlertEvents: ['Red Flag Warning', 'Fire Weather Watch', 'Air Quality Alert'],
      // Measured 2026-08-28 against real scrape history: Air Quality Alert
      // fired on 6 of the last 36 days (~17%) with zero confirmed closures
      // ever recorded here -- same over-triggering risk heat had, see
      // configs/moreno_valley_ca.json's identical note for the full
      // reasoning (including why a severity floor doesn't work: every real
      // row has severity='Unknown').
      minHistoricalClosuresForWatch: { default: 0, 'Air Quality Alert': 1 },
      districtName: 'Moreno Valley Unified School District',
      districtUrl: 'https://www.mvusd.net/engage/news',
      noticesLabel: 'MVUSD closures and notices',
      otherDistrictsNote: {
        districtName: 'Val Verde Unified School District',
        url: 'https://www.valverde.edu/',
      },
    },
    brandLead: 'Moreno Valley',
    brandTail: 'View',
    ga4MeasurementId: 'G-5KH1S9H8SB',
    cfWebAnalytics: true, // Web Analytics site morenovalleyview.com (automatic setup)
    // eSCRIBE's StartDate is a real per-meeting clock time (see
    // escribe_v1.py's _parse_escribe_date()), localized to this zone at
    // scrape time as of the 2026-09-30 timezone fix.
    meetingsHaveTime: true,
    // No ai_pipeline/meeting_decisions_*.py exists for eSCRIBE -- see this
    // field's own doc comment.
    meetingDecisionsTracked: false,
    description:
      'City council decisions, events, weather and local happenings in Moreno Valley, California, updated twice a day.',
    removalEmail: 'hello@morenovalleyview.com',
    trafficSource: {
      name: 'Caltrans QuickMap',
      url: 'https://quickmap.dot.ca.gov',
      scopeNote: 'State highways, freeways and CHP-logged incidents, not city or county streets.',
      heroScope: 'state highways',
      // Planned Caltrans lane closures on I-215/SR-60 were on the page in every read 31 Oct - 15 Nov 2026 (2 to 7 per read).
      indexing: 'standing',
    },
    // Traffic Phase 5 (2026-10-09): the scraper's own bounding box was
    // storing SR-38/I-10/I-210/SR-91 incidents too (San Bernardino/
    // Redlands/Riverside-area highways that don't actually serve this
    // town) at a similar raw distance to real I-215/SR-60 ones -- this
    // named list is the fix. Verified against 14 days of real stored
    // incidents: every real I-215/SR-60 incident is within 7mi of the
    // town BOUNDARY (not center), so 8mi has zero false negatives here;
    // it's set to match Broomfield's own real need for the cap (see that
    // town's own comment) rather than because this town needed it.
    trafficCorridors: [{ label: 'I-215', numbers: ['215'] }, { label: 'SR-60', numbers: ['60'] }],
    trafficCorridorMaxMiles: 8,
    // Verified 2026-08-23 (search + each theater's own site): the two
    // first-run theaters actually in Moreno Valley. Not an exhaustive
    // regional list (Riverside/Redlands/Perris have more) -- deliberately
    // scoped to what's genuinely local.
    localTheaters: [
      {
        name: 'Harkins Moreno Valley 16',
        url: 'https://harkins.com/theatres/moreno-valley',
        address: '22350 Town Cir, Moreno Valley, CA 92553',
        phone: '(951) 653-6161',
        detail: 'Power-reclining stadium seating; free parking in the adjacent Moreno Valley Mall lot.',
      },
      {
        name: 'Regency Theatres — Towngate 8',
        url: 'https://www.regencymovies.com/movie-theatres/california/moreno-valley/towngate-8',
        address: '12625 Frederick St Suite L, Moreno Valley, CA 92553',
        phone: '(951) 653-5500',
        detail: 'A discount second-run house — tickets run well below first-run prices; free lot parking.',
      },
    ],
    // Local Accent Identity, sitewide presentation-layer pass: see
    // Brookings' identical comment above for the rollout context. A muted
    // sage/chaparral green (H88) -- Inland Empire high-desert scrub,
    // deliberately distinct in hue from the `events` section green (H143)
    // and from Broomfield's own teal (H185). Both values verified via
    // lib/accent-contrast.ts -- accent 6.04:1 / accentInk 9.81:1 against the
    // page background. Mirror this exactly in astro.config.mjs's
    // BRAND_TOKENS.
    brand: { accent: '#4f6b2e', accentInk: '#38491f', accentDark: '#6f9640', accentInkDark: '#8db551' },
  },

  broomfield_co: {
    ...TOWN_REGISTRY.broomfield_co,
    inTown: { postalTowns: ['Broomfield'] },
    // 'events': its former pool entries were cross-town references (Brookings' own event photo files, relabeled), removed in
    // config/category-images.ts rather than left wrong (2026-10-07); back to required once real Broomfield event photos exist.
    imageCategoriesNotRequired: ['events', 'sports'],
    extraOgCards: [{ slug: 'section-vail-news', title: `Vail Resorts Newsroom — ${TOWN_REGISTRY.broomfield_co.cityName}`, kicker: 'Vail Resorts' }],
    content: {
      aboutIntro: [
        `${TOWN_REGISTRY.broomfield_co.siteName} is a local information service for Broomfield, Colorado. It brings city and county council agendas, official calendars, alerts, traffic, weather and other local public data into one place, updated automatically through the day. Every item links to its original source.`,
        `Local newspapers have been closing or shrinking all over the country, and small and mid-sized cities are often the first places to lose the kind of coverage that keeps residents in the loop. ${TOWN_REGISTRY.broomfield_co.siteName} is an attempt to give ${TOWN_REGISTRY.broomfield_co.cityName} a single place to find out what's happening.`,
      ],
      // Broomfield's library calendar (compass.broomfield.org) is not a source (waiting on the library), so /contact/ must not claim it.
      contactCoverage: 'the city and county',
    },
    help: { enabled: false, foodTerm: 'Food pantries', postcodeSearch: false },
    safetyNotices: true,
    // Owner 2026-11-04 (Broomfield AdSense audit #2, #4, #5): AI essays/recipes/reviews retired; only the current week page stays
    // indexable. (The 25-own-words facility rule from the same audit is every town's now: lib/noindex.ts THIN_FACILITY_MIN_OWN_WORDS.)
    contentTrackRetired: true,
    disabledSections: ['reviews', 'recipes', 'editorials', 'columns'],
    eveningLayer: { mode: 'threshold', maxMiles: 20, includeTicketmasterSports: true, openLate: true, register: true, nearMiles: 5, h1: 'Tonight in and around Broomfield', indexApproved: true, cards: { regions: {}, hidePrice: true, cityLabels: true } },
    // Owner-approved 2026-10-21: six tabs for now, a seventh to be chosen (events / weather).
    nav: {
      tabs: ['today', 'tonight', 'whatson'],
      desktop: ['cityhall', 'traffic', 'facilities', 'weather', 'safety', 'thisweek', 'holidays'],
      groups: {
        // 'gigs' only shows when /gigs/ is built (nav-sections.ts DATA_GATED; owner 5 dec p3).
        // 'events' back in the All sheet (owner 20 Dec 2026: no longer a quiet section; the page decides its own indexing)
        Now: ['today', 'tonight', 'gigs', 'whatson', 'events', 'thisweek', 'weather', 'safety'],
        City: ['cityhall', 'traffic', 'facilities', 'holidays'],
      },
    },
    // /events/ is no longer a quiet section (owner 20 Dec 2026): every town's /events/ decides itself (lib/events-index-verdict.ts,
    // noindex under 5 listings in 7 days). Worker Pulse and /vail-resorts/ are gone here (owner 3 dec (10), A3: 410); /jobs/ in every
    // town (owner 4 dec (1): 410).
    renderWindow: NO_RENDER_WINDOW,
    ads: { enabled: false },
    stateName: 'Colorado',
    stateAbbr: 'CO',
    hasPlaces: true,
    placeStaleness: { hoursDays: 45, addressPhoneDays: 180 },
    // Owner 2026-11-12: noindex until 19 Nov whatever the data (a week to watch the blocks), then OpenStreetMap data + >= 3 filled blocks.
    todayPage: { minBlocks: 3, requireOpenTonightData: true, indexFrom: '2026-11-19' },
    // What's On Phase 7 radius calibration (2026-09-07, real live data):
    // 20/30/45mi return nearly IDENTICAL event counts (877/875/869) --
    // Broomfield sits close enough to central Denver that 20mi already
    // captures effectively the whole relevant metro market, and going
    // wider barely adds anything. Zero Colorado Springs or Fort Collins
    // venues appear even at 75mi, so "reaching too far" was never the real
    // risk here (unlike Moreno Valley) -- 20mi chosen as the smallest
    // sufficient radius, comfortably including Boulder (~12mi away).
    //
    // Was enabled: false through Phase 7 itself, for the SAME reason as
    // Moreno Valley: every venue here was unmapped in venue-tiers.ts, so
    // ranking was pure date-order -- genuinely major venues (Ball Arena,
    // Empower Field, Red Rocks, Mission Ballroom) only ranked high by date
    // coincidence, not because ranking recognized their scale. Fixed in
    // the Phase 7 venue-curation follow-up: 11 real Broomfield/Denver-
    // metro venues now curated by real capacity (see venue-tiers.ts's own
    // comment) -- re-verified live afterward that the top 8 is now
    // entirely genuine major touring acts at Ball Arena/Mission Ballroom,
    // matching what a real Denver-metro suburb's events page should show.
    townCenter: { lat: 39.9205, lon: -105.0866 },
    // tm_events T4-BF (owner 2026-12-16): Broomfield on source "db" -- the build reads the scrape-time ingest (query key 25 mi, the
    // Big-shows radius), makes no TM call.
    ticketmaster: { enabled: true, latitude: 39.9205, longitude: -105.0866, radiusMiles: 20, source: 'db' },
    bigShows: { enabled: true, maxMiles: 25 },
    hasWhatsOn: true,
    // 'whats_on' added alongside the enable above -- see Moreno Valley's
    // identical comment just above for why.
    statusModules: ['alerts', 'fire_restrictions', 'water_restrictions', 'traffic', 'next_meeting', 'whats_on', 'election'],
    // Fas 5 source 1 (owner 2026-11-19): same URLs as configs/broomfield_co.json data_sources.restrictions.pages.
    restrictions: {
      fire: { sourceUrl: 'https://broomfield.org/AlertCenter.aspx?CID=Fire-Alerts-and-Restrictions-8' },
      water: { sourceUrl: 'https://broomfield.org/AlertCenter.aspx?CID=Water-Restrictions-and-Drought-Condition-9' },
    },
    // Fas 5 source 2 (owner 2026-11-20): same URL as configs/broomfield_co.json data_sources.capital_projects.list_url.
    capitalProjects: { listUrl: 'https://www.broomfield.org/3763/Current-Capital-Improvement-Projects' },
    // Local Accent Identity, Broomfield-first rollout. A muted Front Range
    // slate-teal (H185) -- deliberately not green (avoids reading as an
    // interpretation of Vail Resorts' own branding) and far enough in hue from both
    // the existing shared --navy (H212) and the shared CTA --accent orange
    // (H17) to never be confused with either. Both values verified via
    // lib/accent-contrast.ts against real WCAG minimums, not eyeballed --
    // accent 5.05:1 / accentInk 10.64:1 against the page background.
    brand: { accent: '#2d7980', accentInk: '#124549', accentDark: '#3897a0', accentInkDark: '#30b9c4' },
    brandLead: 'Broomfield',
    brandTail: 'View',
    ga4MeasurementId: 'G-L7JGXKQVNV',
    cfWebAnalytics: true, // Web Analytics site broomfieldview.com (automatic setup)
    // AgendaLink's own `scheduleIso` field is a real, correct UTC instant
    // -- verified DIRECTLY against broomfield.org's own CivicEngage
    // calendar (independent of AgendaLink), not just cross-checked against
    // AgendaLink's other field (`scheduleTime`, which has its own
    // independent 1-hour error -- see agendalink_v1.py's parse comment for
    // the full, corrected investigation).
    meetingsHaveTime: true,
    meetingDecisionsTracked: true,
    description:
      'City Council decisions, events, weather and local happenings in Broomfield, Colorado, updated twice a day.',
    removalEmail: 'hello@broomfieldview.com',
    trafficSource: {
      name: 'CDOT / COtrip',
      url: 'https://www.cotrip.org',
      scopeNote: 'State highways and CDOT-logged incidents, not city or county streets.',
      heroScope: 'state highways',
      // Nothing near Broomfield in 18 of 30 reads 31 Oct - 15 Nov 2026; no CDOT closure stayed on the page from one read to the next.
      indexing: 'inertia',
    },
    // Traffic Phase 5 (2026-10-09): the scraper's own bounding box was
    // storing Denver-area I-70/I-76/I-270/CO-35 incidents too (not roads
    // that actually border Broomfield) -- this named list is the fix.
    // Verified against 14 days of real stored incidents: real I-25/
    // US-36/US-287 incidents all land within 7.2mi of the town BOUNDARY
    // (not center); 3 incidents at a Denver I-25/I-70 interchange ~9.2-
    // 9.4mi out matched the "I-25" corridor by route number alone but are
    // genuinely a different, Denver-side location -- 8mi (not 10) is the
    // cap that actually excludes those while keeping every real one.
    trafficCorridors: [{ label: 'I-25', numbers: ['25'] }, { label: 'US-36', numbers: ['36'] }, { label: 'US-287', numbers: ['287'] }],
    trafficCorridorMaxMiles: 8,
    // No verified movie theater yet either -- undefined (never guessed)
    // until one is cross-checked the way Brookings/Moreno Valley's were.
  },

  // Glasgow Loop (Glasgow Phase 2 skeleton, 2026-10-22): first non-US town, template for the UK.
  // Everything is off: no sources scrape, no feature is enabled, the whole site is noindex and not
  // yet listed in the US towns' network disclosure. Phase 3 enables sources one by one.
  glasgow: {
    ...TOWN_REGISTRY.glasgow,
    weeklySports: GLASGOW_WEEKLY_SPORTS,
    inTown: { postalTowns: ['Glasgow'], authorities: ['S12000049'] },  // Glasgow City council area
    // A7a (owner 13 Dec): one area, the same code path Manchester's ten will use. Noindex for good (indexable false, decision 1);
    // meetingsVerifiedOn not set. CoInS meetings have authority_id NULL = this one area.
    areas: { label: 'Council', lookup: 'uk-postcode', indexable: false, list: [
      { slug: 'glasgow', name: 'Glasgow City', council: 'Glasgow City Council', authorityId: 'gla_glasgow_city', gss: 'S12000049', binFinder: GLASGOW_CITY_BINS },
    ] },
    officialLinks: {
      links: [
        { label: 'Met Office weather warnings', url: 'https://weather.metoffice.gov.uk/warnings-and-advice/uk-warnings' },
        { label: 'Police Scotland', url: 'https://www.scotland.police.uk/' },
        { label: 'Scottish Fire and Rescue Service', url: 'https://www.firescotland.gov.uk/' },
      ],
      emergencyNumber: '999',
    },
    // Owner 2026-11-28: /help/ on (14 visible entries, over min_entries 6).
    help: { enabled: true, foodTerm: 'Food banks', postcodeSearch: true },
    // /today/ written into the HTML like Broomfield's (owner 2026-11-25), same rule; no indexFrom: the blocks were watched on Broomfield.
    todayPage: { minBlocks: 3, requireOpenTonightData: true },
    eveningLayer: { mode: 'threshold', maxMiles: 15, includeTicketmasterSports: true, openLate: true, register: true, indexApproved: true, cards: { regions: {
      'City Centre': ['City Centre', 'Blythswood Hill', 'Blythswood Holm', 'Garnethill', 'Cowcaddens'], // gb-spelling: OSM place names
      'Finnieston': ['Stobcross', 'Yorkhill', 'Kelvingrove', 'Sandyford'],
      'West End': ['Hillhead', 'Dowanhill', 'West End', 'Partick', 'Woodlands', 'Park District', 'North Woodside', 'Thornwood', "Queen's Cross", 'North Kelvinside'],
      'Merchant City': ['Merchant City', 'Glasgow Cross', 'Cathedral Precinct'],
      'East End': ['Calton', 'Haghill', 'Newbank'],
      'Southside': ['Laurieston', 'Crossmyloof', 'Strathbungo', 'Shawlands', 'Cessnock'],
    } } },
    nav: {
      tabs: ['today', 'tonight', 'events'],
      // gigs: data-gated (lib/nav-sections.ts DATA_GATED): shown only in a build where /gigs/ is built (lib/gigs.ts, owner 4 dec 2026).
      desktop: ['gigs', 'whatson', 'cityhall', 'facilities', 'weather', 'thisweek', 'holidays'],
      groups: {
        // sports: in the sheet once the sports hub is built (sports.enabled; the same gate as lib/sections.ts), so turning it on needs
        // no nav change and a disabled section is never listed (resolveNav rejects that).
        Now: ['today', 'tonight', 'gigs', 'thisweek', 'events', 'whatson', ...(isSportsHubBlock(glasgowTownConfig.sports) ? ['sports'] : []), 'weather'],
        // schoolholidays: listed once config/school-holidays/glasgow.json has dates (the same gate as the page, owner 2026-12-08).
        City: ['cityhall', 'facilities', 'help', 'holidays', ...(townHasSchoolHolidays('glasgow') ? ['schoolholidays'] : [])],
      },
    },
    disabledSections: ['traffic', 'advertising', 'reviews', 'recipes', 'editorials', 'columns'],
    contentTrackRetired: true,
    // Launched 2026-10-28/29 (owner's yes): indexable, sitemap on (noindexSite in town-registry.mjs); thin facility pages keep noindex (lib/noindex.ts THIN_FACILITY_MIN_OWN_WORDS).
    hasMetOfficeWarnings: true,
    // GA4 (owner 2026-11-24): Glasgow's own property. Opt-in for every visitor: BaseLayout loads it only after "Accept" (lib/ga4.ts),
    // "Cookie settings" in the footer and on /cookies/ opens the banner again.
    ga4MeasurementId: 'G-FHNM6DZ8PQ',
    cfWebAnalytics: true, // Web Analytics site glasgowloop.co.uk (automatic setup)
    // What's On (owner 2026-10-28): Ticketmaster GB within 15 miles of the centre; venue tiers in lib/venue-tiers.ts. Mirrors configs/glasgow.json.
    hasWhatsOn: true,
    // tm_events T4-GL (owner 2026-12-16): Glasgow on source "db" -- the build reads the scrape-time ingest (query key
    // 55.8642,-4.2518,15,365), makes no TM call.
    ticketmaster: { enabled: true, latitude: 55.8642, longitude: -4.2518, radiusMiles: 15, source: 'db' },
    navLabels: { cityhall: 'Council' },
    renderWindow: NO_RENDER_WINDOW,
    ads: { enabled: false },
    region: 'Scotland',
    townCenter: { lat: 55.8642, lon: -4.2518 },
    // Glasgow Life is a town-wide events source (configs/glasgow.json), so "Tonight" may say 0 (audit decision 1, 2026-11-16).
    hasEventsSource: true,
    // No 'alerts': resolveAlerts reads the US warnings table and would say "No active alerts" next to a Met Office warning.
    statusModules: ['events_today', 'next_meeting', 'whats_on'],
    // Local Accent Identity: an indigo-violet (H~255), far in hue from the shared navy (H212), the CTA
    // orange and the three US accents (olive, sage, teal). Contrast verified with lib/accent-contrast.ts.
    // Mirror this exactly in astro.config.mjs BRAND_TOKENS.
    brand: { accent: '#5a4a9a', accentInk: '#352b63', accentDark: '#8a79d1', accentInkDark: '#b0a2ee' },
    brandLead: 'Glasgow',
    brandTail: 'Loop',
    meetingsHaveTime: true,
    meetingDecisionsTracked: false,
    description: 'Council decisions, events and local happenings in Glasgow, Scotland, updated twice a day.',
    // Form-only (owner 18 Dec, like Chicago): no mailto; /contact's form shows once the glasgow Worker has its secrets.
    removalEmail: null,
  },

  // The Chicago View (A9 C2 skeleton, 2026-12-17; plan .claude/specs/chicago-a9-plan.md). Everything is off: no source scrapes
  // (configs/chicago_il.json), the whole site is noindex (noindexSite in town-registry.mjs) and not listed in the other towns'
  // network disclosure. C3 turns sources on one by one, C4 launches. The 77 community areas come from C1 (lib/chicago-areas.ts).
  chicago_il: {
    ...TOWN_REGISTRY.chicago_il,
    // Listed in the other towns' network disclosure from the launch on (owner 19 Dec 2026, eleventh + eighteenth messages:
    // a separate commit that goes in only with the launch).
    listedInNetwork: true,
    // A9 C3 (owner 18 Dec): the city boundary (the 77 community areas, lib/town-boundary.ts) decides "in Chicago".
    inTown: { postalTowns: ['Chicago'], boundaryDecides: true },
    // C-1..C-11 (owner 17 Dec): one authority, the 77 community areas, label "Neighborhoods", ZIP pick-list lookup. Hubs follow their
    // own rules (A5) AND the launch allowlist (config/launch-allowlist.mjs, owner 19 Dec: batch 1 = 12 hubs); the rest stay noindex.
    areas: {
      label: 'Neighborhoods', lookup: 'us-chicago', indexable: true, list: chicagoAreaRecords(), polygons: chicagoAreaPolygons(),
      aliases: chicagoAliases,
      cityWideMeetings: true,
      // Owner 17 Dec (C3 TODO): link only, never fetched (www.chicago.gov answers 403 to our fetcher, C0). URL given by the owner 19 Dec
      // (eighth message), the https chicago.gov form of the Streets and Sanitation page the Data Portal metadata (rccf-5427) names.
      wasteLink: {
        href: 'https://www.chicago.gov/city/en/depts/streets.html',
        label: 'Garbage and recycling on the City of Chicago website',
        note: "Collection is run by the City's Department of Streets and Sanitation.",
        source: 'Owner 19 Dec 2026; same department page as Data Portal dataset rccf-5427 metadata (2025-01-28)',
      },
    },
    nav: {
      tabs: ['today', 'events', 'tonight'],
      // Owner 24 Dec 2026: This week out of the top menu (last here = clipped into All); New Year goes by itself after Jan 1.
      desktop: ['weekend', 'newyear', 'whatson', 'areas', 'cityhall', 'sports', 'weather', 'traffic', 'facilities', 'holidays',
        ...(townHasSchoolHolidays('chicago_il') ? ['schoolcal'] : []), 'livemusic', 'openlate', 'help', 'trees', 'winterparking', 'warming', 'thisweek'],
      groups: {
        Now: ['today', 'tonight', 'weekend', 'livemusic', 'openlate', 'newyear', 'events', 'whatson', 'thisweek', 'sports', 'weather'],
        // schoolcal: listed once the owner has approved the CPS dates (config/school-holidays/chicago_il.json approvedOn).
        City: ['areas', 'cityhall', 'traffic', 'facilities', 'help', 'warming', 'trees', 'winterparking', 'holidays', ...(townHasSchoolHolidays('chicago_il') ? ['schoolcal'] : [])],
      },
    },
    footerExtra: { 'Today & events': ['tonight', 'weekend', 'livemusic', 'openlate', 'newyear'], City: ['areas', 'holidays', 'schoolcal', 'help', 'warming', 'trees', 'winterparking'] },
    navLabels: { traffic: 'Transit alerts' },
    // No source behind these yet (C3); the content track is never built here. 'areas' is on since C4 (owner 19 Dec, eleventh message):
    // the /area/ index (pages/[area].astro) + "Neighborhoods" in the nav. 'facilities' is on since the CPL branches (owner's yes
    // 19 Dec, scrapers/chicago_library_branches.py, re-read daily by chicago-scrape.yml).
    disabledSections: ['advertising', 'reviews', 'recipes', 'editorials', 'columns'],
    // /traffic/ = CTA bus and train alerts (owner 19 Dec); no road-incident source for Chicago.
    transitAlerts: {
      operator: 'CTA', url: 'https://www.transitchicago.com/alerts/', credit: 'Data provided by CTA.',
      notAffiliated: 'The Chicago View is not affiliated with, endorsed by or sponsored by the Chicago Transit Authority.',
      sourceKey: 'transit_alerts',
    },
    // Owner 28 Dec 2026: the list has 60605 (the District's head office) and 60615.
    parkSports: { zips: { 'Maggie Daley Park': '60601', 'Washington (George) Park': '60637' } },
    smallSports: CHICAGO_SMALL_SPORTS,
    homeGames: { teams: CHICAGO_HOME_TEAMS, stations: CHICAGO_STATIONS, photo: true },
    cityOpenLate: {
      datasetUrl: 'https://data.cityofchicago.org/d/uupf-x98q',
      licensePage: 'https://www.chicago.gov/city/en/depts/bacp/supp_info/late_hour_liquorlicenseapplicationprocess.html', // the owner's link; never fetched
      // "Service at all times, every day" on both pages, read 26 Dec 2026.
      trains: [{ name: 'Red', url: 'https://www.transitchicago.com/redline/' }, { name: 'Blue', url: 'https://www.transitchicago.com/blueline/' }],
    },
    warmingCenters: {
      datasetUrl: 'https://data.cityofchicago.org/d/h243-v2q5',
      cityPage: 'https://www.chicago.gov/city/en/depts/oem/supp_info/severe-weather-public-safety.html',
      indexApproved: true, // owner 26 Dec 2026, read live
    },
    winterParking: {
      cityPage: 'https://www.chicago.gov/city/en/depts/streets/provdrs/traffic/svcs/winter-snow-parking-restrictions.html', // never fetched (403)
      overnightMap: 'https://data.cityofchicago.org/d/u3qw-sa5u',
      snowMap: 'https://data.cityofchicago.org/d/nnn9-yqby',
    },
    contentTrackRetired: true,
    help: { enabled: true, foodTerm: 'Food pantries', postcodeSearch: false, zipSearch: true, // owner 26 Dec 2026; the words 27 Dec
      titleTail: ': hours by ZIP code',
      description: "Find a food pantry near you in Chicago. Days, hours, addresses and what to bring, read from each pantry's own page.",
      more: { text: "More food pantries: the Greater Chicago Food Depository's map", href: 'https://www.chicagosfoodbank.org/find-food/' } },
    renderWindow: NO_RENDER_WINDOW,
    ads: { enabled: false },
    stateName: 'Illinois',
    stateAbbr: 'IL',
    // Boundary centroid (C0, 17 Dec); Ticketmaster (C3) uses it with 20 mi, source "db" from day one.
    townCenter: { lat: 41.8372, lon: -87.686 },
    // A9 C3 Ticketmaster (owner 18 Dec): one query from the centroid, 20 mi (the farthest boundary point is 17.4 mi); the city boundary
    // decides "in Chicago" (inTown.boundaryDecides), a venue's area is its point (areas.polygons); repeated slots group (groupRepeats).
    // ON since the owner's yes of 19 Dec (was off from 18 Dec). Turning it off again: false makes chicago-scrape.yml's tm-events job
    // fetch nothing (tm-fetch --skip-if-disabled) and the build read no tm_events. A "db" build with no stored run fails on purpose
    // (TicketmasterStoreMissing): chicago-scrape runs BEFORE the first chicago-deploy after enabling.
    ticketmaster: { enabled: true, latitude: 41.8372, longitude: -87.686, radiusMiles: 20, source: 'db', groupRepeats: true,
      // Three Rosemont venues with three addresses (Impact Field, 9850 Balmoral Ave; Zanies, 5437 Park Pl; Joe's Live) carry this one point,
      // which lies inside the city's O'Hare area: 55 slots counted as Chicago (found 23 Dec 2026).
      placeholderPoints: [{ lat: 42.004002, lon: -87.895401 }],
      // Ticketmaster has the middle of the postcode for these; the buildings' own points (OpenStreetMap, 26 Dec 2026; Soldier Field: Ticketmaster's
      // other listing of it). The seven of 81 venues whose neighborhood was wrong.
      venuePoints: [
        { street: '640 W Cermak', lat: 41.8532824, lon: -87.6426088 }, // Radius: Lower West Side
        { street: '3520 S Halsted', lat: 41.8302989, lon: -87.6463185 }, // Ramova Theatre: Bridgeport
        { street: '1032 W Sheridan', lat: 41.9990955, lon: -87.6572748 }, // Gentile Arena: Rogers Park
        { street: '1410 S Museum Campus', lat: 41.86205404, lon: -87.61682143 }, // Soldier Field: Near South Side
        { street: '2011 North Ave', lat: 41.9103014, lon: -87.6780044 }, // Subterranean, as Ticketmaster writes it: West Town
        { street: '2100 W Belmont', lat: 41.9397346, lon: -87.6809524 }, // Beat Kitchen: North Center
        { street: '4120 W Diversey', lat: 41.9318251, lon: -87.7306269 }, // The Fields Studios: Avondale
      ] },
    todayFull: true,
    // /tonight/, /this-weekend/, /whats-on/ (owner 23 Dec 2026, .claude/specs/chicago-tonight-23dec.md).
    // The owner's yes after the live check: indexApproved 24 Dec 2026, whatsOnIndexApproved 25 Dec 2026.
    cityEvenings: { indexApproved: true, whatsOnIndexApproved: true },
    clubCalendars: { stateCode: 'IL' }, // owner 26 Dec 2026
    liveMusicPage: { concertVenues: ['City Winery'], clubNights: [{ venue: 'Radius', fromHour: 22 }] }, // /live-music/, owner 26 Dec 2026
    hasWhatsOn: true,
    // 30 days of Park District + CPL rows (lib/portal-events.ts) made /events/ 1.2 MB: later days go to week pages (owner 19 Dec).
    eventsWeekPages: true,
    statusModules: [],
    // CPL branches (owner 19 Dec): verification_method 'cpl_portal', verified_date re-set by every daily read, so 45 days never hides one.
    hasPlaces: true,
    placeStaleness: { hoursDays: 45, addressPhoneDays: 180 },
    // GA4 (owner 19 Dec 2026): property "The Chicago View" (America/Chicago, USD). US = the opt-out gate (lib/ga4.ts), loads on the
    // first page, as the other US sites. Live with the C4 launch deploy.
    ga4MeasurementId: 'G-TKS4R7JNZX',
    cfWebAnalytics: true, // Web Analytics site thechicagoview.com (automatic setup; owner 19 Dec 2026, launch)
    brandLead: 'The Chicago',
    brandTail: 'View',
    // Chicago publishes no /s/ stories (every source lists or links out), so the news sitemap is always empty: robots.txt does not
    // advertise it (owner 19 Dec 2026, C4). Remove this line once Chicago publishes stories.
    advertiseNewsSitemap: false,
    // Photo sets Chicago never shows (owner 19 Dec 2026, C4): 'weather_alert' (no weather-alert source: configs/chicago_il.json
    // weather_alerts off, so no alert card) and 'sports' (no sports section, so no game-day card). 'movie_review' is already off
    // (reviews in disabledSections). city_hall and events DO show (front-page cards) and stay required.
    // 23 Dec 2026: 'sports' has a photo (Wintrust Arena, on /sports/); alerts are on but shown as a bar without a photo.
    imageCategoriesNotRequired: ['weather_alert'],
    meetingsHaveTime: true,
    meetingDecisionsTracked: false,
    description: 'Meetings, events and local happenings in Chicago, Illinois, by neighborhood.',
    // Contact (owner 17 Dec): the Resend contact form as on the US sites; sends as "The Chicago View contact form
    // <contact@broomfieldview.com>" (owner 19 Dec, server/_shared.ts TOWN_CONTACT_SENDER); the form shows once the chicago Worker has its secrets (/api/contact-status).
    // Form-only (owner 17 Dec): no mailto address -- the apex keeps its null MX and gets no Email Routing.
    removalEmail: null,
    content: { contactCoverage: "Chicago's 77 community areas, with the city's own sources being added one by one" },
  },
  // Manchester View (M2 skeleton, 2026-12-20; plan .claude/specs/tm-rollout-and-multi-council-plan.md "M-PHASE REFRESH AFTER THE
  // CHICAGO LAUNCH"). Everything is off: no source scrapes (configs/greater_manchester.json), the whole site is noindex (noindexSite
  // in town-registry.mjs), the launch allowlist is empty, and it is not listed in the other towns' network disclosure. M7 turns
  // sources on one by one, M10 launches. The ten councils are the areas; their meetings are LINK-ONLY (never fetched).
  greater_manchester: {
    ...TOWN_REGISTRY.greater_manchester,
    listedInNetwork: false,
    // In town = one of the ten GM councils by postcode (A4 resolver); GMCA is not an area.
    inTown: { postalTowns: [], authorities: gmAreaRecords(GM_BINS).map((a) => a.gss!) },
    // M1/D6 amended (owner 16 Dec): a hub is indexable when it passes the A5 thin-page rule; the meetings link is only a link.
    // Until M10 the site flag + the empty launch allowlist keep every hub noindex.
    areas: { label: 'Councils', lookup: 'uk-postcode', indexable: true, list: gmAreaRecords(GM_BINS), placeName: 'Greater Manchester' },
    nav: {
      tabs: ['today', 'tonight', 'events'],
      desktop: ['gigs', 'whatson', 'areas', 'cityhall', 'weather', 'thisweek'],
      groups: {
        Now: ['today', 'tonight', 'gigs', 'thisweek', 'events', 'whatson', 'weather'],
        // holidays: once Manchester has its own holiday pages (no gb page is shared across towns: QA build.gb-christmas-per-town).
        City: ['sports', 'areas', 'cityhall'],
      },
    },
    navLabels: { cityhall: 'Council' },
    // No source behind these yet (M7). /traffic/ stays off for the launch: TfGM's open data portal is closed, no new keys (owner
    // 20 Dec); national alternatives come in a later phase. The content track is never built.
    disabledSections: ['facilities', 'traffic', 'advertising', 'reviews', 'recipes', 'editorials', 'columns'],
    contentTrackRetired: true,
    help: { enabled: false, foodTerm: 'Food banks', postcodeSearch: true },
    renderWindow: NO_RENDER_WINDOW,
    ads: { enabled: false },
    region: 'England',
    // St Peter's Square (recon 13 Dec); Ticketmaster (M7a) uses it with 18 mi, source "db" from day one.
    townCenter: { lat: 53.478, lon: -2.2445 },
    // Etapp 1 (owner 31 Dec 2026): Ticketmaster GB for all of Greater Manchester from the scrape-time store (manchester-scrape.yml).
    ticketmaster: { enabled: true, latitude: 53.478, longitude: -2.2445, radiusMiles: 18, source: 'db', oneRowPerDay: true },
    hasWhatsOn: true,
    openSessions: GREATER_MANCHESTER_SESSIONS,
    // Glasgow's evening pages. The venue's own town on each row (Salford, Stockport, Bolton), not "In Manchester" for all ten boroughs.
    eveningLayer: { mode: 'threshold', maxMiles: 18, includeTicketmasterSports: true, h1: 'Tonight in Greater Manchester', plainNotes: true, cards: { regions: {}, cityLabels: true } },
    todayPage: { minBlocks: 3, requireOpenTonightData: true },
    hasMetOfficeWarnings: true,
    officialLinks: {
      links: [
        { label: 'Met Office weather warnings', url: 'https://weather.metoffice.gov.uk/warnings-and-advice/uk-warnings' },
        { label: 'Greater Manchester Police', url: 'https://www.gmp.police.uk/' },
        { label: 'Greater Manchester Fire and Rescue Service', url: 'https://manchesterfire.gov.uk/' },
      ],
      emergencyNumber: '999',
    },
    statusModules: ['whats_on'],
    // No GA4 id until the owner creates the property (M6); gb = opt-in (lib/ga4.ts). Cloudflare Web Analytics: automatic setup,
    // lite OFF as Glasgow (UK), the site is added in the dashboard at M6; true here so privacy/cookies name it (Chicago gap, L10).
    cfWebAnalytics: true,
    brandLead: 'Manchester',
    brandTail: 'View',
    // No /s/ stories: the news sitemap is always empty, so robots.txt does not advertise it (L12, as Chicago).
    advertiseNewsSitemap: false,
    meetingsHaveTime: true,
    meetingDecisionsTracked: false,
    description: "Council links, events and local happenings across Greater Manchester's ten boroughs.",
    // Form-only contact (owner 20 Dec): "Manchester View contact form <contact@broomfieldview.com>", Reply-To = the visitor
    // (server/_shared.ts TOWN_CONTACT_SENDER); the form shows once the manchester Worker has its secrets (M6).
    removalEmail: null,
    content: { contactCoverage: "Greater Manchester's ten council areas, with sources being added one by one" },
  },
};

// Astro exposer env via import.meta.env vid byggtid. SITE_CITY sätts i varje
// stads byggmiljö (GitHub Action / Cloudflare Pages). Saknad eller okänd -> fel
// (audit Fas 2, P4-3: tidigare tyst reserv till Brookings).
const active = import.meta.env.SITE_CITY as string | undefined;
if (!active || !Object.hasOwn(CITIES, active)) {
  throw new Error(`site-config: unknown SITE_CITY ${JSON.stringify(active ?? null)} (known: ${Object.keys(CITIES).join(', ')})`);
}

export const siteConfig: SiteConfig = CITIES[active];

// Config gate (Glasgow Phase 1): us towns must carry a state, gb towns a region + nation.
const placeProblems = Object.values(CITIES).flatMap((c) => validatePlaceConfig(c));
if (placeProblems.length > 0) {
  throw new Error(['Invalid town place config:', ...placeProblems].join(String.fromCharCode(10)));
}

/** True when the section is "quiet" for the active town (see SiteConfig.quietSections): reachable, but noindex and out of the nav. */
export function isQuietSection(id: string): boolean {
  return siteConfig.quietSections?.includes(id) ?? false;
}

export function getSiteConfig(): SiteConfig {
  return siteConfig;
}

/** All three towns' public identity, for the multi-site disclosure on
 *  /about (AdSense doorway-abuse remediation, Phase H2: state the shared
 *  operator plainly rather than have each site look independently run --
 *  Google's policy flags CONCEALING shared operation, not the network
 *  existing). CITIES itself isn't exported -- it carries every town's full
 *  config (theaters, closure-watch params, etc.), more than a disclosure
 *  line needs -- this is a purpose-built, minimal projection of it. */
/** Every town's config (tests: each town's nav must resolve against the section registry). */
export const ALL_CONFIGS: SiteConfig[] = Object.values(CITIES);

export const ALL_SITES: { townId: string; cityName: string; siteName: string; siteUrl: string }[] =
  Object.values(CITIES).filter((c) => c.listedInNetwork !== false).map((c) => ({
    townId: c.townId, cityName: c.cityName, siteName: c.siteName, siteUrl: c.siteUrl,
  }));
