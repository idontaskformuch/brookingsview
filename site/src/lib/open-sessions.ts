/** The weekly sessions of Greater Manchester's leisure centres (OpenActive, CC BY 4.0; scrapers/openactive_sessions.py): which are a sport, when they
 *  are on next and what they cost (owner 1 Jan 2027, .claude/specs/manchester-till-slapp.md). Pure; the pages: lib/open-sessions-page.gb.ts.
 *
 *  - Only sessions still to come. Oldham's feed has single dates: a session without one is not shown, a week it is off is named. Trafford's and
 *    Wigan's feeds have the weekday and the time only.
 *  - Without `byDay` the weekday is the start date's: so it was for 442 of Oldham's 442 dated sessions on 1 Jan 2027.
 *  - Trafford's feed keeps sessions that no longer run. Those of its sports that were not in the operator's own week 2-7 Jan 2027 are in
 *    data/open-sessions/not-running.json and not shown.
 *  - Left out: gym, classes, spa, one-to-one, lessons and assessments, staff training, "Invite only".
 *  - Wigan's school holiday times are not shown (owner 1 Jan 2027, holidayRows()): its feed has them as short series beside the usual ones, and they
 *    were not those of its own timetable (Ashton, Mon 4 Jan 2027). Its usual times stay as they are, with one line per centre while the holiday lasts.
 *  - Elsewhere a dated time takes the place of the usual ones it overlaps, that day only.
 *  - Times of one activity at one place that overlap (settle()): a session every half hour is real (Ashton's timetable, Sun 3 Jan 2027: 13 of 13), so
 *    with another start, another end and the same price both are shown; any other overlap is not explained: "Times vary, see Details".
 *  - A session whose place is not known is not shown.
 *  - A sport has a page from MIN_SESSIONS a week (owner). A price of 0 is "Free" only when the session's text says so. */
import { rowDate } from './public-holidays';
import { DAY_MS } from './units';
import notRunning from '../data/open-sessions/not-running.json';

export interface SessionTimes { days?: number[]; from: string; to: string; start: string; end?: string }
export interface OpenSession { id: string; name: string; venue: string; category: string; times: SessionTimes[]; prices: [string, number][]; text: string;
  /** The session's own page, where the feed gives one. */ url?: string | null }
export interface SessionDate { id: string; series: string; start: string }
/** England Netball has a row per date (owner 2 Jan 2027). */
export interface NetballDate { id: string; name: string; venue: string; postcode: string; start: string; to: string; url: string | null }
export interface SessionSource { source_id: string; confirmed_at: string; rows: (OpenSession | SessionDate | NetballDate)[] }
export interface SessionVenue { name: string; borough: string; address?: string;
  /** Left out where no page may be linked (GLL's terms, owner 2 Jan 2027). */ href?: string }
export interface OpenSessionsConfig {
  operators: Record<string, { name: string; href?: string }>;
  venues: Record<string, SessionVenue>;
  /** `match`: in the session's name or text. `weekday` and `hours` where the place follows from the time; `href`: the page that says so. */
  places: { match: RegExp; weekday?: number; hours?: [string, string]; name: string; address?: string; href?: string }[];
  /** Sessions whose price in the feed is not the one the operator charges. */
  noPrice: string[];
  /** The feeds whose short series are school holiday times that are not shown. */
  hideHoliday: string[];
  elsewhere: { venue: string; borough: string; href: string };
  /** Courts one books, without set times (owner 2 Jan 2027): never mixed with the sessions. By sport, only what the centre's own page names too. */
  courts?: { borough: string; operator: string; venues: Record<string, SessionVenue>; sports: Record<string, string[]>;
    /** Sports with a page from their courts alone, whatever the number of sessions. */ pages: string[] };
  /** Pools without times here: a place and a link to the council's page of it. `operator`: whose feed has the addresses. */
  pools?: { borough: string; operator: string; list: SessionVenue[]; councilHref: string };
}
export interface SessionRow {
  id: string; operator: string; sport: string; title: string; venue: SessionVenue; weekday: number; from: string; to: string;
  age: string | null; price: string | null; period: string; off: string[]; last: string;
  /** The first day to come. */ next: string;
  /** The series' first day. */ start: string;
  /** A series of at most DATED_DAYS: a holiday's or a single day's time, not a weekly one. */ dated: boolean;
  /** Its times overlapped (settle): none is shown. */ vary?: true;
  /** One line for a centre's school holiday times, which are not shown; `last` is the last of them. */ holiday?: true;
}
export interface OpenSport { slug: string; name: string; /** In the heading, where it is not the name. */ heading?: string; match: (s: OpenSession) => boolean; title: (s: OpenSession) => string }

export const MIN_SESSIONS = 5;
/** The longest series taken for a holiday's or a single day's times; Wigan's over Christmas ran for 16 days. */
export const DATED_DAYS = 28;
/** So many such series at once are a holiday; fewer are single sessions. Wigan had 27 on 1 Jan 2027. */
export const HOLIDAY_SERIES = 5;
/** Days without one between two series of the same holiday: a weekend, a bank holiday. */
const HOLIDAY_GAP = 4;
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
export const OPEN_SPORTS: OpenSport[] = [
  { slug: 'open-swim', name: 'Swimming', match: (s) => SWIM.test(words(s)) && !/\bextreme\b|\btriathlon\b|\baqua/i.test(s.name), title: swimTitle },
  { slug: 'pickleball', name: 'Pickleball', match: named(/\bpickleball\b/i), title: own([[/^new to/i, 'New to pickleball'], [/^new-ish/i, 'New-ish to pickleball'], [/in the park/i, 'In the park']], 'Pickleball') },
  { slug: 'badminton', name: 'Badminton', match: named(/\bbadminton\b/i), title: own([[/^stay active/i, 'Stay Active badminton'], [/^no strings/i, 'No Strings badminton'], [/^women/i, "Women's badminton"]], 'Badminton') },
  { slug: 'walking-football', name: 'Walking football', match: named(/\bwalking football\b/i), title: own([[/^women/i, "Women's walking football"]], 'Walking football') },
  { slug: 'table-tennis', name: 'Table tennis', match: named(/\btable tennis\b/i), title: () => '' },
  { slug: 'tennis', name: 'Tennis', match: (s) => /\btennis\b/i.test(s.name) && !/\btable tennis\b/i.test(s.name),
    title: own([[/^t360/i, 'Free tennis for children'], [/^tennis taster/i, 'Tennis taster'], [/^adult social/i, 'Adult social tennis'], [/^social/i, 'Social tennis'], [/^walking/i, 'Walking tennis'], [/^cardio/i, 'Cardio tennis']], 'Tennis') },
  { slug: 'basketball', name: 'Basketball', match: named(/\bbasketball\b/i), title: () => '' },
  { slug: 'netball', name: 'Netball', match: named(/\bnetball\b/i), title: own([[/^walking/i, 'Walking netball']], 'Netball') },
  { slug: 'football', name: 'Football', match: (s) => /\bfootball\b/i.test(s.name) && !/\bwalking\b/i.test(s.name), title: own([], 'Football') },
  { slug: 'squash', name: 'Squash', match: named(/\bsquash\b/i), title: own([], 'Squash') },
  { slug: 'bowls', name: 'Bowls and petanque', match: named(/\bbowls\b|\bpetanque\b/i), title: own([], 'Bowls') },
  { slug: 'climbing', name: 'Climbing', match: named(/\bclip & climb\b|\bclimb session\b|\bhang five\b|\bplay and climb\b/i),
    title: (s) => (/play and climb/i.test(s.name) ? 'SEND play and climb' : /hang five/i.test(s.name) ? 'Hang Five: climb, skate and play' : /clip/i.test(s.name) ? 'Clip and climb' : 'Climb session') },
  { slug: 'skating', name: 'Skating', match: named(/\bskate session\b|\broller disco\b|\bhang five\b/i),
    title: (s) => (/hang five/i.test(s.name) ? 'Hang Five: climb, skate and play' : /disco/i.test(s.name) ? 'Roller disco' : 'Skate session') },
  { slug: 'running', name: 'Running', heading: 'Running groups', match: named(/^5k|\bcouch to 5k\b|\brunning club\b|\brun club\b/i),
    title: own([[/^5k/i, '5k+ running group'], [/^couch/i, 'Couch to 5k, week 1'], [/^move run/i, 'Move run club']], 'Running') },
  { slug: 'disability', name: 'Disability sport', match: (s) => DISABILITY.test(words(s)), title: disabilityTitle },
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

/** null: not known, and the session is not shown (owner 1 Jan 2027). */
function placeOf(s: OpenSession, c: OpenSessionsConfig, weekday: number, from: string): SessionVenue | null {
  if (s.venue !== c.elsewhere.venue) return c.venues[s.venue] ?? null;
  const p = c.places.find((x) => x.match.test(`${s.name} ${s.text}`) && (x.weekday ?? weekday) === weekday && (!x.hours || (from >= x.hours[0] && from < x.hours[1])));
  return p ? { name: p.name, address: p.address, borough: c.elsewhere.borough, href: p.href ?? c.elsewhere.href } : null;
}

const overlap = (a: SessionRow, b: SessionRow): boolean => a.from < b.to && b.from < a.to;
/** Whether both are on on some day; of one weekday. */
const sameDays = (a: SessionRow, b: SessionRow): boolean => a.next <= b.last && b.next <= a.last;
const activity = (r: SessionRow): string => [r.sport, r.venue.name, r.title, r.weekday].join('|');
/** A session every half hour: another start, another end, the same price (owner 1 Jan 2027). */
const explained = (a: SessionRow, b: SessionRow): boolean => a.from !== b.from && a.to !== b.to && a.price === b.price;
/** The pairs of shown times whose overlap is not explained: none after settle(). */
export function clashes(rows: SessionRow[]): [SessionRow, SessionRow][] {
  const groups = new Map<string, SessionRow[]>();
  for (const r of rows) if (!r.vary && !r.holiday) groups.set(activity(r), [...(groups.get(activity(r)) ?? []), r]);
  return [...groups.values()].flatMap((g) => g.flatMap((a, i) => g.slice(i + 1)
    .filter((b) => overlap(a, b) && !explained(a, b) && sameDays(a, b) && !(a.dated !== b.dated && replaced(a.dated ? b : a, a.dated ? a : b))).map((b): [SessionRow, SessionRow] => [a, b])));
}
const daysOf = (r: SessionRow): string[] => { const days: string[] = []; for (let d = r.next; d <= r.last; d = addDays(d, 7)) days.push(d); return days; };
/** Whether the usual time is off on every day of the dated one. */
const replaced = (usual: SessionRow, dated: SessionRow): boolean => daysOf(dated).every((d) => d < usual.next || usual.off.includes(d));

/** Instead of the school holiday times of the feeds in `hide`: one line per sport and centre while the holiday lasts. A short series is a holiday's
 *  when the centre has the same activity every week too; a course's single day ("New to pickleball", "Couch to 5k, week 1") is not. */
function holidayRows(rows: SessionRow[], hide: string[], today: string): SessionRow[] {
  const at = (r: SessionRow) => [r.sport, r.venue.name, r.title].join('|');
  const every = new Set(rows.filter((r) => !r.dated).map(at));
  const gone = new Set<SessionRow>(), lines = new Map<string, SessionRow>();
  for (const operator of hide) {
    const spans: SessionRow[][] = [];
    for (const r of rows.filter((x) => x.operator === operator && x.dated && every.has(at(x))).sort((a, b) => a.start.localeCompare(b.start))) {
      const span = spans.at(-1);
      if (span && r.start <= addDays(span.map((x) => x.last).sort().at(-1)!, HOLIDAY_GAP)) span.push(r); else spans.push([r]);
    }
    for (const span of spans.filter((s) => new Set(s.map((r) => r.id)).size >= HOLIDAY_SERIES)) for (const r of span) {
      gone.add(r);
      if (span[0].start > today) continue; // not begun
      const key = `${r.sport}|${r.venue.name}`, line = lines.get(key);
      if (!line || r.last > line.last) lines.set(key, { ...r, title: '', from: '', to: '', age: null, price: null, off: [], holiday: true });
    }
  }
  return [...rows.filter((r) => !gone.has(r)), ...lines.values()];
}

/** A dated time takes the place of the usual ones it overlaps, on its days; overlaps that are not explained become one "times vary". */
function settle(rows: SessionRow[]): SessionRow[] {
  const dated = new Map<string, SessionRow[]>();
  // a dated time that is the usual one is not said twice
  const own = rows.filter((r) => !r.dated || !rows.some((u) => !u.dated && activity(u) === activity(r) && u.from === r.from && u.to === r.to && daysOf(r).every((d) => d >= u.next && d <= u.last && !u.off.includes(d))));
  for (const r of own) if (r.dated) dated.set(activity(r), [...(dated.get(activity(r)) ?? []), r]);
  const now = own.map((r) => {
    if (r.dated) return r;
    const off = (dated.get(activity(r)) ?? []).filter((d) => overlap(r, d)).flatMap(daysOf).filter((d) => d >= r.next && d <= r.last);
    return off.length ? { ...r, off: [...new Set([...r.off, ...off])].sort() } : r;
  });
  const bad = new Set(clashes(now).flat());
  const vary = new Map<string, SessionRow>();
  for (const r of bad) {
    const key = `${activity(r)}|${r.dated ? r.period : ''}`, v = vary.get(key);
    vary.set(key, !v ? { ...r, from: '', to: '', off: [], vary: true, period: r.dated ? r.period : '' }
      : { ...v, age: v.age === r.age ? v.age : null, price: v.price === r.price ? v.price : null, last: v.last > r.last ? v.last : r.last, next: v.next < r.next ? v.next : r.next });
  }
  return [...now.filter((r) => !bad.has(r)), ...vary.values()];
}

const isDate = (r: SessionSource['rows'][number]): r is SessionDate => 'series' in r;
const isNetball = (r: SessionSource['rows'][number]): r is NetballDate => 'postcode' in r;
/** England Netball's dates as the other feeds have them: a weekly series and its single dates. No price: the feed says £0, the session's own text
 *  that one pays at the session (owner 2 Jan 2027). */
function withSeries(all: SessionSource[], today: string): SessionSource[] {
  return all.flatMap((src) => {
    if (src.source_id !== 'netball') return [src];
    const groups = new Map<string, NetballDate[]>();
    for (const r of src.rows.filter(isNetball)) {
      const key = [r.name, r.venue, weekdayOf(r.start.slice(0, 10)), r.start.slice(11), r.to].join('|');
      groups.set(key, [...(groups.get(key) ?? []), r]);
    }
    const series: OpenSession[] = [], dates: SessionDate[] = [];
    for (const g of groups.values()) {
      const byDay = g.sort((a, b) => a.start.localeCompare(b.start)), first = byDay[0], day = (r: NetballDate) => r.start.slice(0, 10), id = `netball-${first.id}`;
      series.push({ id, name: first.name, venue: first.venue, category: '', prices: [], text: '', url: (byDay.find((r) => day(r) >= today) ?? first).url,
        times: [{ days: [weekdayOf(day(first))], from: first.start.slice(11), to: first.to, start: day(first), end: day(byDay.at(-1)!) }] });
      dates.push(...byDay.map((r) => ({ id: r.id, series: id, start: r.start })));
    }
    return [{ ...src, rows: series }, { ...src, source_id: 'netball-dates', rows: dates }];
  });
}
/** Every weekly session of every sport that is still to come, one row per weekday and time; the same session twice is there once. */
export function sessionRows(given: SessionSource[], c: OpenSessionsConfig, today: string, nowMs = Date.parse(`${today}T12:00:00Z`)): SessionRow[] {
  const all = withSeries(given, today), sources = all.filter((x) => nowMs - Date.parse(x.confirmed_at) <= STALE_DAYS * DAY_MS);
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
      if (isDate(s) || isNetball(s) || gone.has(s.id) || !isSport(s)) continue;
      const sports = OPEN_SPORTS.filter((x) => x.match(s));
      for (const t of s.times) for (const weekday of t.days ?? [weekdayOf(t.start)]) {
        const place = placeOf(s, c, weekday, t.from);
        if (!place) continue;
        const venue = s.url ? { ...place, href: s.url } : place;
        const from = t.start > today ? t.start : today;
        const mine = [...(dates.get(s.id) ?? [])].filter((d) => weekdayOf(d) === weekday).sort();
        const next = dated ? mine[0] : nextOn(weekday, from, t.end ?? NO_END);
        if (!next) continue;
        const last = t.end ? lastOn(weekday, t.end) : NO_END;
        const off: string[] = [];
        if (dated) for (let d = nextOn(weekday, from > today ? from : addDays(today, 1), until); d && d <= until && d <= last; d = addDays(d, 7)) if (!mine.includes(d)) off.push(d);
        // One day, a start to come, an end within half a year: said; else it is on every week.
        const period = last <= next ? dayMonth(next) : [t.start > addDays(today, 6) && `from ${dayMonth(next)}`, last !== NO_END && last <= addDays(today, 183) && `until ${dayMonth(last)}`].filter(Boolean).join(' ');
        const isDated = last !== NO_END && addDays(t.start, DATED_DAYS) >= t.end!;
        for (const sport of sports) {
          const row: SessionRow = { id: s.id, operator: src.source_id, sport: sport.slug, title: sport.title(s), venue, weekday, from: t.from, to: t.to, age: ageOf(s), price: c.noPrice.includes(s.id) ? null : priceOf(s), period, off, last: last <= next ? next : last, next, start: t.start, dated: isDated };
          const key = [sport.slug, venue.name, row.title, weekday, t.from, t.to, isDated].join('|');
          if (!out.has(key)) out.set(key, row);
        }
      }
    }
  }
  // England Netball lists the centres' own sessions too: the same place, day and sport from two sources is the centre's (owner 2 Jan 2027). Robin Park,
  // Tue 11am under the same name; Leigh, Thu 10am at "Leigh Leisure Centre" and 11am at "Leigh Sports Village", one postcode.
  const found = [...out.values()], postcode = (v: SessionVenue) => v.address?.match(/[A-Z]{1,2}\d[A-Z\d]? \d[A-Z]{2}$/)?.[0];
  const samePlace = (a: SessionVenue, b: SessionVenue) => a.name === b.name || (!!postcode(a) && postcode(a) === postcode(b));
  const rows = found.filter((r) => r.operator !== 'netball' || !found.some((o) => o.operator !== 'netball' && o.sport === r.sport && o.weekday === r.weekday && samePlace(o.venue, r.venue)));
  return settle(holidayRows(rows, c.hideHoliday, today));
}

/** Times that follow on each other, on the same days, are one: "6:30–9:25am" (owner 1 Jan 2027, for the swims). One that overlaps another stays by
 *  itself, so that every start of a session every half hour is there. */
export function joinRuns(rows: SessionRow[]): SessionRow[] {
  const out: SessionRow[] = [];
  const days = (r: SessionRow) => [r.weekday, r.period, r.off.join(), !!r.vary].join('|');
  const alone = (r: SessionRow) => rows.some((x) => x !== r && !x.vary && days(x) === days(r) && overlap(x, r));
  let joins = false;
  for (const r of [...rows].sort((a, b) => days(a).localeCompare(days(b)) || a.from.localeCompare(b.from))) {
    const before = out.at(-1);
    if (before && joins && !r.vary && !alone(r) && days(before) === days(r) && before.to === r.from) out[out.length - 1] = { ...before, to: r.to, last: before.last > r.last ? before.last : r.last };
    else out.push(r);
    joins = !alone(r);
  }
  return out;
}

/** The sessions of an ordinary week: without single days and times that are not shown. */
export const weekly = (rows: SessionRow[]): number => rows.filter((r) => !r.dated && !r.vary && !r.holiday).length;
export const sportRows = (rows: SessionRow[], slug: string): SessionRow[] => rows.filter((r) => r.sport === slug);
/** The centres with courts for a sport, by name. */
export const courtsOf = (c: OpenSessionsConfig | undefined, slug: string): SessionVenue[] =>
  (c?.courts?.sports[slug] ?? []).map((v) => c!.courts!.venues[v]).sort((a, b) => a.name.localeCompare(b.name));
/** The sports with a page now, most sessions first: MIN_SESSIONS a week, or courts that have a page of their own. */
export const openSports = (rows: SessionRow[], c?: OpenSessionsConfig): { sport: OpenSport; n: number }[] =>
  OPEN_SPORTS.map((sport) => ({ sport, n: weekly(sportRows(rows, sport.slug)) })).filter((x) => x.n >= MIN_SESSIONS || !!c?.courts?.pages.includes(x.sport.slug)).sort((a, b) => b.n - a.n);
