/** /editorial-policy/ built from config (owner 3 dec (10), B): the sections come from the nav registry (enabledSections, the
 *  same list as the menu and the footer), the sources from about-sources (aboutSourcesFor, the same list as /about). The
 *  hand-written rules below are checked when this module loads, for all four real configs; a problem throws, so every
 *  build of every town fails on it:
 *   - a rule names another town (its cityName or siteName);
 *   - a rule names a retired section (Home Sales, the content track, Vail Resorts) or links a section path the town does
 *     not build;
 *   - the town has no section or no source to list. */
import { ALL_CONFIGS, type SiteConfig } from './site-config';
import { enabledSections, SECTIONS, type ResolvedSection } from './nav-sections';
import { aboutSourcesFor, type AboutSource } from './about-sources';
import { forCountry } from './country-profile';

export interface PolicyRule { title: string; body: string }

export interface EditorialPolicy {
  sections: ResolvedSection[];
  sources: AboutSource[];
  rules: PolicyRule[];
}

/** The rules the software follows. Short, factual; no town names other than the site's own. */
export function policyRules(c: Pick<SiteConfig, 'country' | 'cityName'>): PolicyRule[] {
  const gb = c.country === 'gb';
  return [
    {
      title: "The source's words stay the source's",
      body: `Meeting agenda items appear exactly as the agenda gives them. Events keep the title, date, time and venue the ${forCountry(c.country, 'organizer', 'organiser')} published, with a link back. We don't rewrite them.`,
    },
    {
      title: 'Status labels come from the source',
      body: 'A meeting is marked Cancelled or Postponed only when the source itself says so in a status or notice field. "Free" and age labels appear only when the source states them. Where a source gives no value, we show nothing.',
    },
    {
      title: 'What the software works out',
      body: `Times are converted to ${c.cityName}'s time zone, duplicates between sources are removed, events are sorted into groups from the source's own category or keywords in the title, and distances are measured in a straight line from the town ${forCountry(c.country, 'center', 'centre')}. These are rules, not a model, and they can be wrong. The original source is always one click away.`,
    },
    {
      title: 'No predictions, no advice',
      body: "A closure, a vote or a price is reported only once a source has published it. We don't say a decision is likely or expected.",
    },
    {
      title: 'No arrests, court records, or obituaries',
      body: "We don't collect arrest, jail-booking or obituary sources. Fire and air-quality notices that contain crime wording are held back from the page automatically, and a daily check of this site's pages reports any that slip through."
        + (gb ? ` In ${c.cityName}, an agenda title that appears to name a private individual or a court proceeding is left out; the meeting itself stays.` : ''),
    },
    {
      title: 'Sources that say no',
      body: "If a source's robots.txt forbids automated reading, or it blocks us, we don't collect from it. We link to it instead and never try to get around the block.",
    },
  ];
}

export function editorialPolicyFor(c: SiteConfig): EditorialPolicy {
  return { sections: enabledSections(c), sources: aboutSourcesFor(c.townId), rules: policyRules(c) };
}

/** Topics of retired sections (owner 3 dec (10)): the page must not describe them in any town. */
const RETIRED_TOPICS = [/home sales?/i, /buy or sell a home/i, /\brecipes?\b/i, /\beditorials?\b/i, /\bcolumns?\b/i, /\breviews?\b/i, /vail resorts/i, /adzuna/i];
// /jobs/ + Adzuna: owner 4 dec (1), point 3.
const RETIRED_PATHS = ['/home-sales/', '/recipes/', '/reviews/', '/editorials/', '/columns/', '/vail-resorts/', '/jobs/'];

export function editorialPolicyProblems(c: SiteConfig, policy: EditorialPolicy = editorialPolicyFor(c)): string[] {
  const problems: string[] = [];
  const text = policy.rules.map((r) => `${r.title} ${r.body}`).join('\n');
  for (const other of ALL_CONFIGS) {
    if (other.townId === c.townId) continue;
    for (const name of [other.cityName, other.siteName]) {
      if (name && text.includes(name)) problems.push(`${c.townId}: a rule names another town ("${name}")`);
    }
  }
  for (const re of RETIRED_TOPICS) if (re.test(text)) problems.push(`${c.townId}: a rule names a retired section (${re})`);
  const built = new Set(policy.sections.map((s) => s.href));
  const registryPaths = new Set(SECTIONS.map((s) => (typeof s.href === 'string' ? s.href : s.href(c))));
  for (const path of text.match(/\/[a-z0-9-]+\/(?:[a-z0-9-]+\/)*/g) ?? []) {
    if (RETIRED_PATHS.includes(path) || (registryPaths.has(path) && !built.has(path))) problems.push(`${c.townId}: a rule links ${path}, which this town does not build`);
  }
  for (const s of policy.sections) if (RETIRED_PATHS.includes(s.href)) problems.push(`${c.townId}: section list holds retired ${s.href}`);
  if (policy.sections.length === 0) problems.push(`${c.townId}: no section to list`);
  // A pre-launch skeleton (noindexSite: noindex everywhere, no scraper on; Chicago C2, 2026-12-17) has no running source to credit yet.
  // The check re-arms by itself when the site launches (noindexSite off).
  if (policy.sources.length === 0 && !c.noindexSite) problems.push(`${c.townId}: no source to list`);
  return problems;
}

const LOAD_PROBLEMS = ALL_CONFIGS.flatMap((c) => editorialPolicyProblems(c));
if (LOAD_PROBLEMS.length > 0) {
  throw new Error(`editorial-policy: the page does not match config (owner 3 dec (10), B):\n  ${LOAD_PROBLEMS.join('\n  ')}`);
}
