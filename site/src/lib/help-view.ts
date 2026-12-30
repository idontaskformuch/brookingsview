/** /help/ page model (spec .claude/specs/help-resources.md Phase 3): rows from db.getHelpEntries -> sections of cards. Pure; no town
 *  branches (standard-layout test), the differences are the town's country (clock style, date order) and config. What is shown is
 *  decided by lib/help-visibility.ts helpVisible, the mirror of the alarm's count (db/help_places.py). */
import type { HelpClosedRow, HelpEntryRow, HelpHoursRow } from './db';
import { helpVisible } from './help-visibility';
import { daysCompact, longDate, shortDate, timesCompact } from './answer-facility';
import { facilityMapLink } from './facility-lede';
import { postalDistrict } from './help-geo';
import { HELP_CALL_FIRST_DAYS, HELP_CLOSED_DAYS, HELP_NEXT_DATES as NEXT_DATES, HELP_HOLIDAY_DAYS } from './constants';
export { NEXT_DATES, HELP_HOLIDAY_DAYS };

export { distanceKm, outcodeOrder, postalDistrict, sortByDistance } from './help-geo';

export interface HelpInput { entries: (HelpEntryRow & { place_id: number })[]; hours: HelpHoursRow[]; closed: HelpClosedRow[];
  /** Public holidays and December 31 (lib/public-holidays.ts helpHolidayDates): a place that states no closure around one is not counted as open. */
  holidays?: readonly string[] }
export type HelpSectionId = 'food' | 'winter' | 'bills';

export interface HelpCard {
  key: string;
  name: string;
  /** The postal district: what the "By area" grouping uses (owner 2026-11-28: always the district); the area's name when the source gives no
   *  postal code. */
  area: string | null;
  /** The group's heading: "G40 · Bridgeton" when the row has an area_name, else the district alone. */
  areaLabel: string | null;
  district: string | null;
  postcode: string | null;
  /** The building the help is in, when the source names one ("Ibrox Parish Church"). */
  place: string | null;
  address: string | null;
  mapHref: string | null;
  phone: string | null;
  lat: number | null;
  lon: number | null;
  /** Weekly hours, one line per time window ("Mon–Fri" "8:30–9:30am"); weekdays 0=Sun..6=Sat for the browser's today mark. */
  weekly: { days: string; time: string; weekdays: number[] }[];
  openDays: number[];
  /** "Dec 15 – Jan 12" when the source gives the weekly hours for a period only (the row is hidden after its last day), else null. */
  season: string | null;
  /** Dated sessions (from a monthly rule) from today on, at most NEXT_DATES. */
  next: { ymd: string; label: string }[];
  /** The source's own words for the schedule: a role's schedule_text, a place's schedule_rule is not read here (its dates are). */
  scheduleText: string | null;
  /** The closures that start within HELP_CLOSED_DAYS, runs of days as one: "Sat Dec 26, Thu Dec 31 to Fri Jan 1". */
  closedNext: string | null;
  /** Every closed day from today on (YYYY-MM-DD): the browser does not count the place as open then. */
  closedDays: string[];
  /** Holidays the place's own page says nothing about: not counted as open either. */
  holidayDays: string[];
  /** "December 31 and January 1: call before you go.", from HELP_CALL_FIRST_DAYS before; only days the place is normally open. */
  holidayNote: string | null;
  requirements: string | null;
  /** The only ZIP codes the place takes people from ("Only for ZIP codes ..."); empty = no such limit. */
  onlyZips: string[];
  sourceHref: string;
  sourceHost: string;
  checked: string;
}
export interface HelpSection { id: HelpSectionId; title: string; cards: HelpCard[] }

const SECTION_OF: Record<string, HelpSectionId> = { food_pantry: 'food', meal_program: 'food', warm_space: 'winter', assistance_program: 'bills' };
const SECTIONS: { id: HelpSectionId; title: string }[] = [
  { id: 'food', title: 'Food' },
  { id: 'winter', title: 'Winter help' },
  { id: 'bills', title: 'Help with bills & rent' },
];

const hhmm = (t: string) => t.slice(0, 5);
/** The earliest of the days in a Monday-first week (0=Sun is 6). */
const firstDay = (days: number[]) => Math.min(...days.map((d) => (d + 6) % 7));
const host = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } };

const plusDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** Days in a row, as groups. */
function dayRuns(days: readonly string[]): string[][] {
  const runs: string[][] = [];
  for (const d of [...new Set(days)].sort()) {
    const run = runs.at(-1);
    if (run && plusDays(run.at(-1)!, 1) === d) run.push(d);
    else runs.push([d]);
  }
  return runs;
}

/** The holidays (from today on) a place says nothing about. Days in a row are one holiday: a page that says it is closed on December 31 has
 *  said what it does over New Year (owner 27 Dec 2026: "places that do not give holiday hours themselves"). */
const unstatedHolidays = (holidays: readonly string[] | undefined, closedDays: readonly string[], today: string): string[][] =>
  dayRuns(holidays ?? []).filter((run) => !run.some((d) => closedDays.includes(d))).map((run) => run.filter((d) => d >= today)).filter((run) => run.length > 0);

/** The ZIP codes in the label db/help_places.py zip_label writes ("Only for ZIP codes 60640 and 60660"). */
const onlyZips = (note: string | null): string[] =>
  (note ?? '').split('; ').filter((l) => l.startsWith('Only for ZIP code')).flatMap((l) => l.match(/\b\d{5}\b/g) ?? []);

/** Closed days as words, a run of days in a row as "first to last"; only runs that start by `until`. */
export function closedWords(days: string[], until: string, country: 'us' | 'gb'): string | null {
  return dayRuns(days).map((run) => [run[0], run.at(-1)!]).filter(([from]) => from <= until)
    .map(([from, to]) => (from === to ? shortDate(from, country) : `${shortDate(from, country)} to ${shortDate(to, country)}`)).join(', ') || null;
}

/** The period a place's weekly hours hold for, when its source gives both days. */
function seasonWords(e: HelpEntryRow, country: 'us' | 'gb'): string | null {
  if (e.role || !e.valid_from || !e.valid_to) return null;
  const day = (iso: string) => shortDate(iso.slice(0, 10), country).replace(/^\w+ /, ''); // without the weekday
  return `${day(e.valid_from)} – ${day(e.valid_to)}`;
}

function card(e: HelpEntryRow & { place_id: number }, hours: HelpHoursRow[], closed: HelpClosedRow[], holidays: readonly string[] | undefined, today: string, country: 'us' | 'gb'): HelpCard {
  const own = e.role ? [] : hours.filter((h) => h.place_id === e.place_id);
  const weeklyRows = own.filter((h) => h.valid_from === null && h.opens && h.closes);
  const byTime = new Map<string, number[]>();
  for (const h of [...weeklyRows].sort((a, b) => a.opens!.localeCompare(b.opens!))) {
    const k = `${hhmm(h.opens!)}|${hhmm(h.closes!)}`;
    byTime.set(k, [...(byTime.get(k) ?? []), h.day_of_week]);
  }
  const weekly = [...byTime].map(([k, days]) => {
    const [from, to] = k.split('|');
    const d = [...new Set(days)];
    return { days: d.length === 7 ? 'Daily' : daysCompact(d), time: timesCompact(from, to, country), weekdays: d, from };
  }).sort((a, b) => firstDay(a.weekdays) - firstDay(b.weekdays) || a.from.localeCompare(b.from))
    .map(({ from: _from, ...w }) => w);
  const dayOnly = own.filter((h) => h.valid_from === null && h.time_unknown).map((h) => h.day_of_week);
  for (const d of [...new Set(dayOnly)]) weekly.push({ days: daysCompact([d]), time: '', weekdays: [d] });
  const next = own.filter((h) => h.valid_from !== null && h.valid_from >= today && (h.opens || h.time_unknown))
    .sort((a, b) => a.valid_from!.localeCompare(b.valid_from!) || (a.opens ?? '').localeCompare(b.opens ?? ''))
    .slice(0, NEXT_DATES)
    .map((h) => ({ ymd: h.valid_from!, label: `${shortDate(h.valid_from!, country)}${h.opens && h.closes ? ` · ${timesCompact(hhmm(h.opens), hhmm(h.closes), country)}` : ''}` }));
  const district = postalDistrict(e.postal_code);
  const address = e.address ? [e.address, e.postal_code].filter(Boolean).join(', ') : null;
  const closedDays = closed.filter((c) => c.place_id === e.place_id && c.date >= today).map((c) => c.date);
  const unstated = unstatedHolidays(holidays, closedDays, today);
  const openDays = [...new Set(weekly.flatMap((w) => w.weekdays))].sort();
  // Only days the place is normally open (owner 27 Dec 2026, second order): its weekday, or a dated session on that very day.
  const normallyOpen = (d: string) => openDays.includes(new Date(`${d}T00:00:00Z`).getUTCDay())
    || own.some((h) => h.valid_from === d && (h.opens || h.time_unknown));
  const soon = unstated.filter((run) => run[0] <= plusDays(today, HELP_CALL_FIRST_DAYS)).flat().filter((d) => normallyOpen(d) && !closedDays.includes(d));
  return {
    key: e.key, name: e.name, area: district ?? e.area_name, areaLabel: [district, e.area_name].filter(Boolean).join(' · ') || null, district, postcode: e.postal_code, place: e.location_note, address,
    mapHref: facilityMapLink(e.lat, e.lon, address), phone: e.phone, lat: e.lat, lon: e.lon,
    weekly, openDays, next, season: seasonWords(e, country),
    scheduleText: e.role ? e.schedule_text : null,
    closedNext: closedWords(closedDays, plusDays(today, HELP_CLOSED_DAYS), country), closedDays,
    holidayDays: unstated.flat(),
    holidayNote: soon.length > 0 ? `${joinAnd(soon.map((d) => longDate(d, country)))}: ${e.phone ? 'call' : 'check their page'} before you go.` : null,
    requirements: e.requirements_note, onlyZips: onlyZips(e.requirements_note), sourceHref: e.source_url, sourceHost: host(e.source_url),
    checked: e.verified_date ? `Checked ${shortDate(e.verified_date.slice(0, 10), country)}` : '',
  };
}

/** The page's sections in spec order, each left out when empty; cards by name. */
export function helpSections(input: HelpInput, today: string, country: 'us' | 'gb'): HelpSection[] {
  const shown = input.entries.filter((e) => helpVisible(e, today));
  return SECTIONS.map((s) => ({
    ...s,
    cards: shown.filter((e) => SECTION_OF[e.role ?? e.category] === s.id)
      .map((e) => card(e, input.hours, input.closed, input.holidays, today, country))
      .sort((a, b) => a.name.localeCompare(b.name)),
  })).filter((s) => s.cards.length > 0);
}

/** The shown cards in one area, for its page (/area/<slug>/): the rows whose area_name is the area's name. */
export const helpCardsInArea = (input: HelpInput, today: string, country: 'us' | 'gb', areaName: string): HelpCard[] =>
  helpSections({ ...input, entries: input.entries.filter((e) => e.area_name === areaName) }, today, country).flatMap((s) => s.cards);

/** A line for the front-page holiday lead, dated by the last day it speaks of (the selector drops it once that day is past). */
export interface HelpHolidayLine { ymd: string; text: string }

export const joinAnd = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

/** What the shown /help/ places do differently around a holiday, from their own rows only (no model text): a place closed on a day
 *  within HELP_HOLIDAY_DAYS of it (place_hours_exceptions), and a dated session in that span (place_hours with valid_from, from a
 *  monthly rule). Only days from `today` on; a session on a day the place is closed is not offered. Roles (warm_space) have no dated
 *  rows and give no line. */
export function helpHolidayLines(input: HelpInput, today: string, holidayYmd: string, country: 'us' | 'gb'): HelpHolidayLine[] {
  const from = [today, plusDays(holidayYmd, -HELP_HOLIDAY_DAYS)].sort()[1];
  const to = plusDays(holidayYmd, HELP_HOLIDAY_DAYS);
  if (from > to) return [];
  const within = (d: string) => d >= from && d <= to;
  const lines: HelpHolidayLine[] = [];
  for (const e of input.entries.filter((x) => x.role == null && helpVisible(x, today))) {
    const closedDays = [...new Set(input.closed.filter((c) => c.place_id === e.place_id && within(c.date)).map((c) => c.date))].sort();
    if (closedDays.length > 0) lines.push({ ymd: closedDays.at(-1)!, text: `${e.name}: closed ${joinAnd(closedDays.map((d) => shortDate(d, country)))}.` });
    const unstated = unstatedHolidays(input.holidays, input.closed.filter((c) => c.place_id === e.place_id).map((c) => c.date), today).flat();
    for (const s of input.hours.filter((h) => h.place_id === e.place_id && h.valid_from !== null && !unstated.includes(h.valid_from) && within(h.valid_from) && !closedDays.includes(h.valid_from) && (h.opens || h.time_unknown))) {
      const time = s.opens && s.closes ? ` · ${timesCompact(hhmm(s.opens), hhmm(s.closes), country)}` : '';
      lines.push({ ymd: s.valid_from!, text: `${e.name}: open ${shortDate(s.valid_from!, country)}${time}.` });
    }
  }
  return lines.sort((a, b) => a.ymd.localeCompare(b.ymd) || a.text.localeCompare(b.text));
}

/** Districts in postcode order: letters, then the number ("G2" < "G40" < "G51"); a ZIP sorts as a number. */
export const districtCompare = (a: string, b: string): number => a.localeCompare(b, 'en', { numeric: true });

/** The distinct districts of the cards with their label, in postcode order; the "By area" toggle is offered at two or more. A
 *  district whose cards disagree on the label (one has an area_name, one has not) takes the first label with an area name. */
export function helpAreas(cards: HelpCard[]): { key: string; label: string }[] {
  const out = new Map<string, string>();
  for (const c of cards) {
    if (!c.area) continue;
    const label = c.areaLabel ?? c.area;
    if (!out.has(c.area) || out.get(c.area) === c.area) out.set(c.area, label);
  }
  return [...out].sort((a, b) => districtCompare(a[0], b[0])).map(([key, label]) => ({ key, label }));
}

/** Area distribution for the build log (spec: evaluate area pages later; no area pages now). */
export function areaDistribution(cards: HelpCard[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of cards) out[c.area ?? '(none)'] = (out[c.area ?? '(none)'] ?? 0) + 1;
  return out;
}

/** Where the cards' coordinates come from (scrapers/help_geocode.py), for the About section's attribution: postcodes.io for a UK
 *  postcode (OS / Royal Mail / ONS open data), OpenStreetMap geocoding for a US address; only the sources the shown cards use. */
export function coordinateSources(cards: HelpCard[]): { name: string; href: string; note: string }[] {
  const located = cards.filter((c) => c.lat != null && c.lon != null);
  const uk = located.some((c) => c.postcode && postalDistrict(c.postcode) !== c.postcode.trim());
  const us = located.some((c) => !(c.postcode && postalDistrict(c.postcode) !== c.postcode.trim()));
  return [
    ...(uk ? [{ name: 'postcodes.io', href: 'https://postcodes.io/', note: 'Contains OS data © Crown copyright and database right; Royal Mail data © Royal Mail copyright and database right; source: Office for National Statistics' }] : []),
    ...(us ? [{ name: 'OpenStreetMap', href: 'https://www.openstreetmap.org/copyright', note: '© OpenStreetMap contributors' }] : []),
  ];
}

/** ItemList of the shown places (spec SEO: "ItemList of places where valid"; no FAQ schema). */
export function helpItemListJsonLd(sections: HelpSection[], locality: string) {
  const cards = sections.flatMap((s) => s.cards);
  return {
    '@context': 'https://schema.org', '@type': 'ItemList',
    itemListElement: cards.map((c, i) => ({
      '@type': 'ListItem', position: i + 1,
      item: { '@type': 'Place', name: c.name,
        ...(c.address ? { address: { '@type': 'PostalAddress', streetAddress: c.address.replace(c.postcode ? `, ${c.postcode}` : '', ''), ...(c.postcode ? { postalCode: c.postcode } : {}), addressLocality: locality } } : {}) },
    })),
  };
}
