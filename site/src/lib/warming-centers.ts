/** /warming-centers/ (owner 25 Dec 2026, .claude/specs/chicago-warming-centers-25dec.md). Resident question: "It is freezing: where can I get warm,
 *  when is it open, and whom do I call?" Pure functions over the city's own list (Data Portal h243-v2q5, stored as received by
 *  scrapers/chicago_warming_centers.py); the page is pages/[warming].astro.
 *
 *  Never said: "open now" (a center opens only when it is 32°F or below), "24 hours" (the city's list does not), a date that has passed, or
 *  week hours that cannot be read whole. A row whose hours are a single day ("Open 1/18 9am-1pm"), impossible (White: "10pm-9pm") or leave
 *  words over ("M-F 3pm-9pm, 10:30am-4:30pm") keeps its address and says nothing about hours. */
import { hoursCompact } from './answer-facility';
import { groupHours } from './facility-page-meta';
import type { FacilityHours } from '../config/city-answers/types';
import { PARK_ADDRESSES } from './warming-park-addresses';

export interface WarmingRow { site_type: string; site_name: string; address: string; hours_of_operation?: string; zip?: string; phone?: string; /** community area slug, from the address */ area?: string | null }
export interface WarmingSnapshot { sourceUpdatedAt: string; fetchedAt: string; rows: WarmingRow[] }
/** One of our own libraries: its week and its closed days come from the library's data, not from this list. */
export interface OwnLibrary { name: string; href: string; street: string; hoursText: string | null; hours: { day_of_week: number; opens: string | null; closes: string | null }[]; exceptions: { date: string; opens: string | null; closes: string | null }[] }

export interface WarmingPlace {
  name: string;
  href: string | null;
  area: string | null;
  address: string;
  phone: string | null;
  /** "Mon–Fri 9 AM–5 PM"; null when the list has no readable week. */
  hours: string | null;
  /** "Temporarily closed due to facility work" / "Closed until further notice": said instead of hours. */
  status: string | null;
  /** YYYY-MM-DD, today and later; [] when the line above the group says them. */
  closed: string[];
  /** The list names no closed days here, although the line above the group does for the others. */
  noClosedDays?: boolean;
}

const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const words = (parts: string[]) => (parts.length < 2 ? parts[0] ?? '' : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`);

/** "Dec 31, Jan 1 and Feb 15"; `weekday`: "Fri Jan 1 and Mon Jan 18". */
export function dateWords(dates: string[], weekday = false): string {
  return words(dates.map((d) => {
    const t = new Date(`${d}T00:00:00Z`);
    return `${weekday ? `${WEEKDAY[t.getUTCDay()]} ` : ''}${MONTH[t.getUTCMonth()]} ${t.getUTCDate()}`;
  }));
}

/** The dates after "closed": "closed 2/12/27, 2/15/27 and 3/1/27", "closed 11/26-27/2026, 12/24-25/2026, 1/1/2027". Sorted. */
export function closedDates(text: string | undefined): string[] {
  const out = new Set<string>();
  for (const part of (text ?? '').matchAll(/\bclosed\s+((?:\d{1,2}\/[\d/-]+(?:\s*(?:,|and|&)\s*)?)+)/gi)) {
    for (const m of part[1].matchAll(/(\d{1,2})\/(\d{1,2})(?:-(\d{1,2}))?\/(\d{4}|\d{2})\b/g)) {
      const year = m[4].length === 2 ? 2000 + Number(m[4]) : Number(m[4]);
      for (let d = Number(m[2]); d <= Number(m[3] ?? m[2]); d++) out.add(`${year}-${m[1].padStart(2, '0')}-${String(d).padStart(2, '0')}`);
    }
  }
  return [...out].sort();
}

const DAY: Record<string, number> = { m: 1, t: 2, w: 3, th: 4, f: 5, sa: 6, sat: 6, su: 0, sun: 0 };
const D = String.raw`(?:Sun|Sat|SA|Su|Th|M|T|W|F)`;
const DAYS = String.raw`${D}(?:\s*(?:-|&|,|and|\s)\s*${D})*`;
const TIME = String.raw`\d{1,2}(?::\d{2})?\s*(?:[ap]\.?m\b\.?)?`;
const GROUP = new RegExp(String.raw`(?<![a-z])(${DAYS})\s*[:\-]?\s*(${TIME})\s*(?:-|to)\s*(${TIME})`, 'gi');
const SHUT = new RegExp(String.raw`(?<![a-z])(?:(${DAYS})\s+closed|closed\s+(${DAYS}))(?![a-z])`, 'gi');

function daysOf(text: string): number[] {
  const out: number[] = [];
  const parts = [...text.matchAll(new RegExp(String.raw`(-)?\s*(${D})`, 'gi'))];
  for (const [, dash, word] of parts) {
    const d = DAY[word.toLowerCase()];
    // "M-F": every day between; a week runs Monday to Sunday.
    if (dash && out.length) for (let x = (out[out.length - 1] + 1) % 7; x !== d && out.length < 7; x = (x + 1) % 7) out.push(x);
    out.push(d);
  }
  return out;
}

function minutes(text: string): { at: number; half: string | null } | null {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(?:([ap])\.?m\.?)?$/i.exec(text.trim());
  if (!m || Number(m[1]) < 1 || Number(m[1]) > 12) return null;
  const half = m[3]?.toLowerCase() ?? null;
  return { at: (Number(m[1]) % 12) * 60 + Number(m[2] ?? 0) + (half === 'p' ? 720 : 0), half };
}
const clock = (at: number) => `${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}`;

/** A list text as week hours, or null when it is not a whole, possible week text. "9-5pm" is 9 AM to 5 PM. */
export function weekHours(text: string | undefined): FacilityHours[] | null {
  if (!text) return null;
  let rest = text.replace(/[,;]?\s*\bclosed\s+\d[\s\S]*$/i, '');
  if (/\d\/\d/.test(rest)) return null; // a date outside "closed ...": one day's hours, not a week
  const rows: { day_of_week: number; opens: string; closes: string }[] = [];
  let ok = true;
  rest = rest.replace(GROUP, (_all, days: string, a: string, b: string) => {
    const from = minutes(a), to = minutes(b);
    if (!from || !to || !to.half) { ok = false; return ''; }
    if (!from.half && from.at < 7 * 60) { ok = false; return ''; } // "1-5pm": morning or afternoon is not said
    if (to.at - from.at < 60 || to.at - from.at > 16 * 60) { ok = false; return ''; } // "10pm-9pm"
    for (const d of daysOf(days)) rows.push({ day_of_week: d, opens: clock(from.at), closes: clock(to.at) });
    return '';
  }).replace(SHUT, '');
  if (!ok || rows.length === 0 || /[a-z\d]/i.test(rest)) return null;
  if (new Set(rows.map((r) => r.day_of_week)).size !== rows.length) return null; // a day said twice
  return groupHours(rows);
}

const hoursLine = (h: FacilityHours[]) => hoursCompact(h, 'us', '; ');

/** The status a text states instead of hours. */
export function statusOf(text: string | undefined): string | null {
  const m = /\b(temporarily closed[^,;]*|closed until further notice)/i.exec(text ?? '');
  return m ? m[1].trim().replace(/^./, (c) => c.toUpperCase()) : null;
}

/** The list's own typing: a search-and-replace of "St" and "Ave" went through words ("HalSt.ed", "LAve.rgne", "79TH St.", "71St. St."). */
export function cleanAddress(raw: string): string {
  return raw.replace(/\s+/g, ' ').replace(/\s\./g, ' ').trim()
    .replace(/(\d)St\./g, '$1st').replace(/\bS(\.?) St\.(?= St\.|$)/, 'S$1 State')
    .replace(/([a-z])Ave\./g, '$1 Ave.').replace(/([A-Z])Ave\.(?=[a-z])/g, '$1ave').replace(/\bAve\.(?=[a-z])/g, 'Ave')
    .replace(/([A-Za-z])St\.(?=[A-Za-z])/g, '$1st').replace(/\bForeSt\./g, 'Forest')
    .replace(/(\d)(ST|ND|RD|TH)\b/g, (_m, d: string, s: string) => d + s.toLowerCase())
    .replace(/\b[A-Za-z]{3,}\b/g, (w) => (/[A-Z].*[A-Z]/.test(w) && !/^Mc/.test(w) ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w))
    .replace(/\bBeldent\b/, 'Belden').replace(/\bSacremento\b/, 'Sacramento').replace(/\bCarondolet\b/, 'Carondelet').replace(/\bHirsh\b/, 'Hirsch').replace(/\bMaine Dr\b/, 'Marine Dr').replace(/\bPL\b/, 'Pl');
}

/** Names the list writes in capitals, with the last name first, or broken; every other name is left as it is. */
const NAMES: Record<string, string> = { 'St.anton': 'Stanton', 'WHITE, ED': 'Ed White', 'SMITH, WENDELL': 'Wendell Smith', 'SMITH (JOSEPH)': 'Joseph Smith', amundsen: 'Amundsen' };
export function placeName(raw: string): string {
  const n = raw.replace(/\s+/g, ' ').trim();
  if (Object.hasOwn(NAMES, n)) return NAMES[n];
  const spaced = n.replace(/^NorthEast$/, 'Northeast').replace(/^NorthWest$/, 'Northwest').replace(/^SouthEast$/, 'Southeast').replace(/^SouthWest$/, 'Southwest').replace(/^(\d+)St\./, '$1st').replace(/ Satellite$/, '');
  return /[a-z]/.test(spaced) || spaced.length <= 3 ? spaced : spaced.toLowerCase().replace(/(^|[\s/(])([a-z])/g, (_m, a: string, b: string) => a + b.toUpperCase());
}

/** "312-747-0200", "(312) 746-6800", "312-7453610" -> "312-745-3610"; null for anything that is not ten digits. */
export function phoneOf(raw: string | undefined): string | null {
  const d = (raw ?? '').replace(/\D/g, '');
  return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : null;
}

/** House number, direction and street, for finding our own library at the same address ("6 S. Hoyne Ave." = "6 S Hoyne"). */
export function addressCore(a: string): string {
  const m = /^(\d+)\s+(N|S|E|W)\w*\.?\s+(\w+)/i.exec(cleanAddress(a));
  return m ? `${m[1]} ${m[2]} ${m[3]}`.toUpperCase() : a.toUpperCase();
}

/** "Albany Park Branch, Chicago Public Library" -> "Albany Park"; "Daley, Richard J. Branch, ..." -> "Richard J. Daley". */
export const libraryName = (name: string): string => name.replace(/(?: Branch)?, Chicago Public Library$/, '').replace(/^Daley, (Richard [JM]\.)$/, '$1 Daley');

export interface CityHoliday { date: string; name: string }

export type SectionId = 'seniors' | 'colleges' | 'libraries' | 'parks' | 'police';
export interface WarmingSection { id: SectionId; heading: string; note: string | null; places: WarmingPlace[] }
export interface WarmingView {
  centers: WarmingPlace[];
  /** "All closed Feb 12, Feb 15 and Mar 1.": the days the centers share, said once above them. */
  centersNote: string | null;
  /** The hours every open center shares ("Mon–Fri 9 AM–5 PM"), or null when they differ. */
  centerHours: string | null;
  /** City holidays up to `periodEnd` that the list does not already name for the centers. */
  holidays: CityHoliday[];
  sections: WarmingSection[];
  updated: string;
}

/** How far ahead closed days are said: to the last closed day the city's list names, for the centers, the libraries and the city holidays alike
 *  (owner 26 Dec 2026; the libraries stopped after 60 days, before Pulaski Day). A list with no day ahead: PERIOD_DAYS days. */
export const PERIOD_DAYS = 60;
export function periodEnd(rows: WarmingRow[], today: string): string {
  const last = rows.flatMap((r) => closedDates(r.hours_of_operation)).sort().at(-1);
  return last && last >= today ? last : new Date(Date.parse(`${today}T00:00:00Z`) + PERIOD_DAYS * 86_400_000).toISOString().slice(0, 10);
}

const TYPE: Record<string, SectionId> = { 'Regional Senior Center': 'seniors', 'Satellite Senior Center': 'seniors', 'Chicago Community College': 'colleges', Library: 'libraries', Parks: 'parks', 'Police District': 'police' };
const HEADING: Record<SectionId, string> = { seniors: 'Senior centers', colleges: 'City colleges', libraries: 'Libraries', parks: 'Park buildings', police: 'Police stations' };
const ORDER: SectionId[] = ['seniors', 'colleges', 'libraries', 'parks', 'police'];
const byArea = (a: WarmingPlace, b: WarmingPlace) => Number(!a.area) - Number(!b.area) || (a.area ?? '').localeCompare(b.area ?? '') || a.name.localeCompare(b.name);
const byNumber = (a: WarmingPlace, b: WarmingPlace) => parseInt(a.name, 10) - parseInt(b.name, 10);

/** The days every library in the list is closed, and those it closes early at the same time, said once above them. */
function sharedLibraryDays(libs: OwnLibrary[], today: string, until: string): { closed: string[]; early: { date: string; closes: string }[] } {
  const open = libs.filter((l) => l.hours.length > 0);
  if (open.length === 0) return { closed: [], early: [] };
  const dates = [...new Set(open.flatMap((l) => l.exceptions.map((e) => e.date)))].filter((d) => d >= today && d <= until).sort();
  const on = (l: OwnLibrary, d: string) => l.exceptions.find((e) => e.date === d);
  return {
    closed: dates.filter((d) => open.every((l) => { const e = on(l, d); return !!e && !e.opens && !e.closes; })),
    early: dates.flatMap((d) => {
      const at = new Set(open.map((l) => on(l, d)?.closes?.slice(0, 5) ?? ''));
      return at.size === 1 && !at.has('') ? [{ date: d, closes: [...at][0] }] : [];
    }),
  };
}

/** The closed days a group shares, said once (owner 26 Dec 2026): the set more than half of its places have. A place with that set loses its own
 *  line; one with other days, or none, keeps or gets one. A place that is shut altogether (`status`) says only that. */
function shareClosedDays(places: WarmingPlace[]): string | null {
  const open = places.filter((p) => !p.status);
  const count = new Map<string, number>();
  for (const p of open) count.set(p.closed.join(), (count.get(p.closed.join()) ?? 0) + 1);
  const [key, n] = [...count].sort((a, b) => b[1] - a[1])[0] ?? ['', 0];
  if (!key || n * 2 <= open.length || n < 2) return null;
  for (const p of open) {
    if (p.closed.join() === key) p.closed = [];
    else if (p.closed.length === 0) p.noClosedDays = true;
  }
  const days = dateWords(key.split(','));
  return n === open.length ? `All closed ${days}.` : `Closed ${days}, except where a place says otherwise.`;
}

const clockWords = (hhmm: string) => { const h = Number(hhmm.slice(0, 2)), m = hhmm.slice(3, 5); return `${h % 12 || 12}${m === '00' ? '' : `:${m}`} ${h < 12 ? 'AM' : 'PM'}`; };

export function warmingView(s: WarmingSnapshot, o: { today: string; areaName: (slug: string) => string | null; libraries: OwnLibrary[]; holidays: CityHoliday[] }): WarmingView {
  const place = (r: WarmingRow): WarmingPlace => {
    const status = statusOf(r.hours_of_operation);
    const week = status ? null : weekHours(r.hours_of_operation);
    const listed = r.site_type === 'Parks' ? PARK_ADDRESSES[r.address.trim()] : undefined;
    const own = listed?.park === r.site_name.trim() ? listed : undefined;
    const area = own?.area ?? r.area;
    return {
      name: own?.name ?? placeName(r.site_name), href: null, area: area ? o.areaName(area) : null, address: own?.address ?? cleanAddress(r.address), phone: phoneOf(r.phone),
      hours: week ? hoursLine(week) : null, status, closed: status ? [] : closedDates(r.hours_of_operation).filter((d) => d >= o.today),
    };
  };
  const own = new Map(o.libraries.map((l) => [addressCore(l.street), l]));
  const listed: OwnLibrary[] = [];
  const library = (r: WarmingRow): WarmingPlace => {
    const lib = own.get(addressCore(r.address));
    const base = { ...place(r), hours: null, status: null, closed: [] };
    if (!lib) return base; // not one of ours: address and phone, no hours taken from this list
    listed.push(lib);
    const week = groupHours(lib.hours);
    return { ...base, name: lib.name, href: lib.href, hours: week.length ? hoursLine(week) : null, status: week.length ? null : statusOf(lib.hoursText ?? undefined) };
  };
  const rowsOf = (id: SectionId) => s.rows.filter((r) => TYPE[r.site_type] === id);
  const centers = s.rows.filter((r) => r.site_type === 'Community Service Center').map(place).sort((a, b) => a.name.localeCompare(b.name));
  const hours = new Set(centers.filter((c) => !c.status).map((c) => c.hours));
  const until = periodEnd(s.rows, o.today);
  const named = new Set(centers.flatMap((c) => c.closed));
  const centersNote = shareClosedDays(centers); // after `named`: it takes the shared days off the rows
  const sections = ORDER.map((id): WarmingSection => {
    const places = id === 'libraries' ? rowsOf(id).map(library) : rowsOf(id).map(place);
    if (id === 'police') places.sort(byNumber); else places.sort(byArea);
    let note: string | null = null;
    if (id === 'seniors') note = ['For seniors.', shareClosedDays(places)].filter(Boolean).join(' ');
    if (id === 'libraries') {
      const { closed, early } = sharedLibraryDays(listed, o.today, until);
      note = [closed.length ? `All closed ${dateWords(closed)}.` : '', ...early.map((e) => `All close at ${clockWords(e.closes)} on ${dateWords([e.date])}.`)].filter(Boolean).join(' ') || null;
    }
    if (id === 'parks') note = places.some((p) => !p.hours) ? 'Where no hours are shown, the city’s list has none we can use.' : null;
    return { id, heading: HEADING[id], note, places };
  }).filter((x) => x.places.length > 0);
  return {
    centers, centersNote, centerHours: hours.size === 1 ? [...hours][0] : null,
    holidays: o.holidays.filter((h) => h.date >= o.today && h.date <= until && !named.has(h.date)).sort((a, b) => a.date.localeCompare(b.date)),
    sections, updated: s.sourceUpdatedAt,
  };
}
