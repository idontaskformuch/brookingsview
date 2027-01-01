/** The weekly sessions of Greater Manchester's leisure centres (OpenActive, CC BY 4.0; scrapers/openactive_sessions.py): which are a sport, when they
 *  are on next and what they cost (owner 1 Jan 2027, .claude/specs/manchester-till-slapp.md). Pure; the pages: lib/open-sessions-page.gb.ts.
 *
 *  - Only sessions still to come. Oldham's feed has single dates: a session without one is not shown, a week it is off is named. Trafford's and
 *    Wigan's feeds have the weekday and the time only.
 *  - Without `byDay` the weekday is the start date's: so it was for 442 of Oldham's 442 dated sessions on 1 Jan 2027.
 *  - Trafford's feed keeps sessions that no longer run. Those of its sports that were not in the operator's own week 2-7 Jan 2027 are in
 *    data/open-sessions/not-running.json and not shown.
 *  - Left out: gym, classes, spa, one-to-one, lessons and assessments, staff training, "Invite only".
 *  - A sport has a page from MIN_SESSIONS a week (owner). A price of 0 is "Free" only when the session's text says so. */
import { rowDate } from './public-holidays';
import { DAY_MS } from './units';
import notRunning from '../data/open-sessions/not-running.json';

export interface SessionTimes { days?: number[]; from: string; to: string; start: string; end?: string }
export interface OpenSession { id: string; name: string; venue: string; category: string; times: SessionTimes[]; prices: [string, number][]; text: string }
export interface SessionDate { id: string; series: string; start: string }
export interface SessionSource { source_id: string; confirmed_at: string; rows: (OpenSession | SessionDate)[] }
export interface SessionVenue { name: string; borough: string; address?: string; href: string }
export interface OpenSessionsConfig {
  operators: Record<string, { name: string; href: string }>;
  venues: Record<string, SessionVenue>;
  places: { match: RegExp; name: string; address?: string }[];
  elsewhere: { venue: string; borough: string; href: string };
}
export interface SessionRow {
  id: string; operator: string; sport: string; title: string; venue: SessionVenue; weekday: number; from: string; to: string;
  age: string | null; price: string | null; period: string; off: string[]; last: string;
}
export interface OpenSport { slug: string; name: string; h1: string; match: (s: OpenSession) => boolean; title: (s: OpenSession) => string }

export const MIN_SESSIONS = 5;
/** A feed not read for this long is not shown: its times may have changed. */
export const STALE_DAYS = 14;
const NO_END = '9999-12-31';

const NOT_A_SPORT = /^(?:Gym(?!nast)|Group Classes|Virtual|Cardio$|Strength|Mind And Body|Low Intensity|Aqua|Indoor Cycling|Sauna|Thermal|Staff|N P L Q|Swimming (?:Lessons|Assessment)|Adult Swim Lessons)/i;
/** Trafford files walking football under its classes. */
const sportAnyway = /\bwalking football\b/i;
const words = (s: OpenSession) => s.name.replace(/`/g, "'").replace(/\s+/g, ' ').trim();
const DISABILITY = /\bdisab|\bsend\b|\bs\.e\.n\.d\b|\bsen &|\bboccia\b|^w f a\b|\brebound therapy\b|^vi gymsparks|\btargeted swim\b/i;
const isSport = (s: OpenSession) => (!NOT_A_SPORT.test(s.category) || sportAnyway.test(s.name) || DISABILITY.test(s.name)) && !/^invite only\b/i.test(s.text);
const SWIM = /\bswim|\bfloats?\b|\bpool rocks\b|\bfamily bubble\b|\bbaby splash\b|\bwarm water\b|^ladies only (?:-|main|small)|^ladies only: open water/i;

/** What the swims are called, whatever the centre writes ("General Swim - Main Pool", "Casual Swim", "Public Swim"). */
function swimTitle(s: OpenSession): string {
  const n = words(s);
  const small = /\bsmall\b|\bteaching\b/i.test(n) ? ', small pool' : '';
  if (DISABILITY.test(n)) return disabilityTitle(s) + small;
  const women = /\bladies\b|\bwomen/i.test(n);
  if (/\bopen water\b/i.test(n)) return women ? 'Women-only open water swim' : 'Open water swim';
  if (women) return `Women-only swim${small}`;
  if (/\bfamily bubble\b/i.test(n)) return 'Family bubble, up to 6 people';
  if (/\bfloats?\b|\bpool rocks\b/i.test(n)) return `Fun and floats${small}`;
  if (/\bbaby\b|\btoddler\b/i.test(n)) return 'Baby and toddler swim';
  if (/\bfamily\b/i.test(n)) return `${/under ?8/i.test(n) ? 'Under 8s family swim' : 'Family swim'}${small}`;
  if (/\bwarm water\b|\badults? only\b/i.test(n)) return `Adults-only swim${/\bwarm water\b/i.test(n) ? ', small pool' : small}`;
  return `${/\bdeep water\b/i.test(n) ? 'Deep water lane swim' : /\blane\b/i.test(n) ? 'Lane swim' : /\bsocial\b/i.test(n) ? 'Swim social' : 'General swim'}${small}`;
}

function disabilityTitle(s: OpenSession): string {
  const n = words(s);
  if (/^w f a\b/i.test(n)) return 'Wheels for All cycling';
  if (/\bdementia friendly\b/i.test(s.text)) return 'Dementia-friendly swim';
  if (/\btargeted swim\b/i.test(n)) return 'Swim for people with disabilities';
  if (/\bdisability only swim\b/i.test(n)) return 'Disability-only swim';
  if (/\bfloats\b/i.test(n)) return 'SEND fun and floats';
  if (/\bfamily swim\b/i.test(n)) return 'SEND family swim';
  if (/\bswim\b/i.test(n)) return 'SEND swim';
  if (/\bdrop in\b/i.test(n)) return 'SEND gymnastics drop-in';
  if (/\bsiblings\b/i.test(n)) return 'SEN and siblings gymnastics';
  if (/^vi gymsparks/i.test(n)) return 'Gymnastics for blind and visually impaired people';
  if (/\bboccia\b/i.test(n)) return 'Boccia';
  if (/\brebound\b/i.test(n)) return 'Rebound therapy on a trampoline';
  return 'SEND play and climb';
}

const named = (re: RegExp) => (s: OpenSession) => re.test(words(s));
const own = (fixes: [RegExp, string][], sport: string) => (s: OpenSession): string => {
  const n = words(s);
  return fixes.find(([re]) => re.test(n))?.[1] ?? (n.toLowerCase() === sport.toLowerCase() ? '' : n);
};
const IN = 'in Greater Manchester';
export const OPEN_SPORTS: OpenSport[] = [
  { slug: 'open-swim', name: 'Swimming', h1: `Swimming ${IN}`, match: (s) => SWIM.test(words(s)) && !/\bextreme\b|\btriathlon\b|\baqua/i.test(s.name), title: swimTitle },
  { slug: 'pickleball', name: 'Pickleball', h1: `Pickleball ${IN}`, match: named(/\bpickleball\b/i), title: own([[/^new to/i, 'New to pickleball'], [/^new-ish/i, 'New-ish to pickleball'], [/in the park/i, 'In the park']], 'Pickleball') },
  { slug: 'badminton', name: 'Badminton', h1: `Badminton ${IN}`, match: named(/\bbadminton\b/i), title: own([[/^stay active/i, 'Stay Active badminton'], [/^no strings/i, 'No Strings badminton'], [/^women/i, "Women's badminton"]], 'Badminton') },
  { slug: 'walking-football', name: 'Walking football', h1: `Walking football ${IN}`, match: named(/\bwalking football\b/i), title: own([[/^women/i, "Women's walking football"]], 'Walking football') },
  { slug: 'table-tennis', name: 'Table tennis', h1: `Table tennis ${IN}`, match: named(/\btable tennis\b/i), title: () => '' },
  { slug: 'tennis', name: 'Tennis', h1: `Tennis ${IN}`, match: (s) => /\btennis\b/i.test(s.name) && !/\btable tennis\b/i.test(s.name),
    title: own([[/^t360/i, 'Free tennis for children'], [/^tennis taster/i, 'Tennis taster'], [/^adult social/i, 'Adult social tennis'], [/^social/i, 'Social tennis'], [/^walking/i, 'Walking tennis'], [/^cardio/i, 'Cardio tennis']], 'Tennis') },
  { slug: 'basketball', name: 'Basketball', h1: `Basketball ${IN}`, match: named(/\bbasketball\b/i), title: () => '' },
  { slug: 'netball', name: 'Netball', h1: `Netball ${IN}`, match: named(/\bnetball\b/i), title: own([], 'Netball') },
  { slug: 'football', name: 'Football', h1: `Football ${IN}`, match: (s) => /\bfootball\b/i.test(s.name) && !/\bwalking\b/i.test(s.name), title: own([], 'Football') },
  { slug: 'squash', name: 'Squash', h1: `Squash ${IN}`, match: named(/\bsquash\b/i), title: own([], 'Squash') },
  { slug: 'bowls', name: 'Bowls and petanque', h1: `Bowls and petanque ${IN}`, match: named(/\bbowls\b|\bpetanque\b/i), title: own([], 'Bowls') },
  { slug: 'climbing', name: 'Climbing', h1: `Climbing ${IN}`, match: named(/\bclip & climb\b|\bclimb session\b|\bhang five\b|\bplay and climb\b/i),
    title: (s) => (/play and climb/i.test(s.name) ? 'SEND play and climb' : /hang five/i.test(s.name) ? 'Hang Five: climb, skate and play' : /clip/i.test(s.name) ? 'Clip and climb' : 'Climb session') },
  { slug: 'skating', name: 'Skating', h1: `Skating ${IN}`, match: named(/\bskate session\b|\broller disco\b|\bhang five\b/i),
    title: (s) => (/hang five/i.test(s.name) ? 'Hang Five: climb, skate and play' : /disco/i.test(s.name) ? 'Roller disco' : 'Skate session') },
  { slug: 'running', name: 'Running', h1: `Running groups ${IN}`, match: named(/^5k|\bcouch to 5k\b|\brunning club\b|\brun club\b/i),
    title: own([[/^5k/i, '5k+ running group'], [/^couch/i, 'Couch to 5k, week 1'], [/^move run/i, 'Move run club']], 'Running') },
  { slug: 'disability', name: 'Disability sport', h1: `Disability sport ${IN}`, match: (s) => DISABILITY.test(words(s)), title: disabilityTitle },
];

const weekdayOf = (ymd: string) => new Date(`${ymd}T00:00:00Z`).getUTCDay();
const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
/** The first or last day with that weekday in [from, to], or null. */
const nextOn = (weekday: number, from: string, to: string): string | null => { const d = addDays(from, (weekday - weekdayOf(from) + 7) % 7); return d <= to ? d : null; };
const lastOn = (weekday: number, to: string): string => addDays(to, -((weekdayOf(to) - weekday + 7) % 7));
const dayMonth = (ymd: string) => rowDate(ymd, 'en-GB').split(' ').slice(1).join(' ');

/** "16 and over", "Ages 7 to 11": from the title or the session's own text. */
export function ageOf(s: Pick<OpenSession, 'name' | 'text'>): string | null {
  const t = `${s.name} ${s.text}`;
  const span = /\((\d+)-(\d+) ?yrs\)/i.exec(t);
  if (span) return `Ages ${span[1]} to ${span[2]}`;
  const over = /\((\d+) ?(?:yrs|rs)? ?\+\)|\bfor ages (\d+) and over\b|\b(50)\+/i.exec(t);
  const n = Number(over?.[1] ?? over?.[2] ?? over?.[3] ?? 0);
  return n > 0 ? `${n} and over` : null;
}

const pounds = (n: number) => (Number.isInteger(n) ? `£${n}` : `£${n.toFixed(2)}`);
/** "£6.30, concession £3.15, under 16s £3.25"; one price when all are the same. A junior price is left out of a session for adults. */
export function priceOf(s: Pick<OpenSession, 'prices' | 'text' | 'name'>): string | null {
  const age = ageOf(s);
  const grown = Number(/^(\d+) and over$/.exec(age ?? '')?.[1] ?? 0) >= 16;
  const of = (re: RegExp) => s.prices.find(([n]) => re.test(n))?.[1];
  const adult = of(/\badult$|^non member adult$/i), conc = of(/^concession|\bconcession$/i), junior = grown ? undefined : of(/\bjunior\b/i);
  const all = [adult, conc, junior].filter((p): p is number => p !== undefined);
  if (!all.length) return null;
  if (all.every((p) => p === 0)) return /\bfree\b/i.test(`${s.name} ${s.text}`) ? 'Free' : null;
  if (new Set(all).size === 1) return pounds(all[0]);
  const rest = conc && conc === junior ? [`concession and junior ${pounds(conc)}`] : [conc && conc !== adult && `concession ${pounds(conc)}`, junior && junior !== adult && `junior ${pounds(junior)}`];
  return [adult && pounds(adult), ...rest].filter(Boolean).join(', ');
}

function placeOf(s: OpenSession, c: OpenSessionsConfig): SessionVenue | null {
  if (s.venue !== c.elsewhere.venue) return c.venues[s.venue] ?? null;
  const p = c.places.find((x) => x.match.test(s.text));
  return { name: p?.name ?? 'Place: see Details', address: p?.address, borough: c.elsewhere.borough, href: c.elsewhere.href };
}

const isDate = (r: OpenSession | SessionDate): r is SessionDate => 'series' in r;
/** Every weekly session of every sport that is still to come, one row per weekday and time; the same session twice is there once. */
export function sessionRows(all: SessionSource[], c: OpenSessionsConfig, today: string, nowMs = Date.parse(`${today}T12:00:00Z`)): SessionRow[] {
  const sources = all.filter((x) => nowMs - Date.parse(x.confirmed_at) <= STALE_DAYS * DAY_MS);
  const gone = new Set(notRunning.ids), out = new Map<string, SessionRow>();
  for (const src of sources.filter((x) => !x.source_id.endsWith('-dates'))) {
    const dated = all.some((x) => x.source_id === `${src.source_id}-dates`);
    const dates = new Map<string, Set<string>>();
    let until = '';
    for (const d of sources.find((x) => x.source_id === `${src.source_id}-dates`)?.rows ?? []) {
      if (!isDate(d) || d.start.slice(0, 10) < today) continue;
      dates.set(d.series, (dates.get(d.series) ?? new Set()).add(d.start.slice(0, 10)));
      if (d.start.slice(0, 10) > until) until = d.start.slice(0, 10);
    }
    for (const s of src.rows) {
      if (isDate(s) || gone.has(s.id) || !isSport(s)) continue;
      const venue = placeOf(s, c), sports = OPEN_SPORTS.filter((x) => x.match(s));
      if (!venue || !sports.length) continue;
      for (const t of s.times) for (const weekday of t.days ?? [weekdayOf(t.start)]) {
        const from = t.start > today ? t.start : today;
        const mine = [...(dates.get(s.id) ?? [])].filter((d) => weekdayOf(d) === weekday).sort();
        const next = dated ? mine[0] : nextOn(weekday, from, t.end ?? NO_END);
        if (!next) continue;
        const last = t.end ? lastOn(weekday, t.end) : NO_END;
        const off: string[] = [];
        if (dated) for (let d = nextOn(weekday, from > today ? from : addDays(today, 1), until); d && d <= until && d <= last; d = addDays(d, 7)) if (!mine.includes(d)) off.push(d);
        // One day, a start to come, an end within half a year: said; else it is on every week.
        const period = last <= next ? dayMonth(next) : [t.start > addDays(today, 6) && `from ${dayMonth(next)}`, last !== NO_END && last <= addDays(today, 183) && `until ${dayMonth(last)}`].filter(Boolean).join(' ');
        for (const sport of sports) {
          const row: SessionRow = { id: s.id, operator: src.source_id, sport: sport.slug, title: sport.title(s), venue, weekday, from: t.from, to: t.to, age: ageOf(s), price: priceOf(s), period, off, last: last <= next ? next : last };
          const key = [sport.slug, venue.name, row.title, weekday, t.from, t.to].join('|');
          if (!out.has(key)) out.set(key, row);
        }
      }
    }
  }
  return [...out.values()];
}

export const sportRows = (rows: SessionRow[], slug: string): SessionRow[] => rows.filter((r) => r.sport === slug);
/** The sports with a page now, most sessions first. */
export const openSports = (rows: SessionRow[]): { sport: OpenSport; n: number }[] =>
  OPEN_SPORTS.map((sport) => ({ sport, n: sportRows(rows, sport.slug).length })).filter((x) => x.n >= MIN_SESSIONS).sort((a, b) => b.n - a.n);
