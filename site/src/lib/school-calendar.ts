/** /school-calendar/ (owner 2026-12-05 p2b): "When is there no school in <town>?" from the district's own calendar and the
 *  university's academic calendar, read by scripts/refresh_school_calendar.py into config/school-calendar/<town>.json (deterministic
 *  parsing only; sdstate.edu is llm_excluded). Pure functions; the page renders what they return, nothing else. A town without a
 *  file has no page (getStaticPaths returns nothing, the nav entry is off). */

export type DistrictKind = 'no_school' | 'early_dismissal' | 'date';
export type UniversityKind = 'no_classes' | 'start' | 'finals' | 'commencement';

export interface DistrictEvent { id: number; title: string; kind: DistrictKind; start: string; end: string; allDay: boolean; startTime?: string; endTime?: string }
export interface UniversityDate { term: string; text: string; kind: UniversityKind; start: string; end: string }
export interface SchoolCalendarData {
  townId: string;
  checkedOn: string;
  district: { name: string; source: { name: string; url: string }; events: DistrictEvent[] };
  university: { name: string; source: { name: string; url: string }; dates: UniversityDate[] };
}

const FILES = import.meta.glob<SchoolCalendarData>('../config/school-calendar/*.json', { eager: true, import: 'default' });
const BY_TOWN: Record<string, SchoolCalendarData> = Object.fromEntries(Object.values(FILES).map((d) => [d.townId, d]));

export function schoolCalendarFor(townId: string): SchoolCalendarData | null {
  return BY_TOWN[townId] ?? null;
}
export function townHasSchoolCalendar(townId: string): boolean {
  return townId in BY_TOWN;
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const parts = (iso: string) => { const d = new Date(`${iso}T00:00:00Z`); return { wd: WD[d.getUTCDay()], mon: MON[d.getUTCMonth()], day: d.getUTCDate() }; };

/** "Wed, Dec 23" / "Wed, Dec 23 – Mon, Jan 4" (inclusive end). */
export function dayRange(start: string, end: string): string {
  const a = parts(start);
  if (end === start) return `${a.wd}, ${a.mon} ${a.day}`;
  const b = parts(end);
  return `${a.wd}, ${a.mon} ${a.day} – ${b.wd}, ${b.mon} ${b.day}`;
}

/** The district's title without its "No School - " lead, the grades it names kept: "No School (ECE-5th Grade) - Comp. Day for
 *  Evening Conferences" -> "Comp. Day for Evening Conferences (ECE-5th Grade)". Any other title as written. */
export function displayTitle(title: string): string {
  const m = /^No School(?: \(([^)]+)\))? - (.+)$/i.exec(title.trim());
  return m ? (m[1] ? `${m[2]} (${m[1]})` : m[2]) : title.trim();
}

/** "12–4 p.m." style for a timed district event; all-day events have none. */
export function timeRange(e: Pick<DistrictEvent, 'allDay' | 'startTime' | 'endTime'>): string | null {
  if (e.allDay || !e.startTime || !e.endTime) return null;
  const f = (t: string) => { const [h, m] = t.split(':').map(Number); return { n: `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''}`, ap: h < 12 ? 'a.m.' : 'p.m.' }; };
  const a = f(e.startTime), b = f(e.endTime);
  return a.ap === b.ap ? `${a.n}–${b.n} ${b.ap}` : `${a.n} ${a.ap}–${b.n} ${b.ap}`;
}

export interface SchoolCalendarView {
  next: DistrictEvent | null;
  noSchool: DistrictEvent[];
  earlyDismissal: DistrictEvent[];
  otherDates: DistrictEvent[];
  university: UniversityDate[];
}

/** Only what has not ended yet (todayIso in the town's zone). */
export function schoolCalendarView(data: SchoolCalendarData, todayIso: string): SchoolCalendarView {
  const upcoming = data.district.events.filter((e) => e.end >= todayIso);
  const noSchool = upcoming.filter((e) => e.kind === 'no_school');
  return {
    next: noSchool[0] ?? null,
    noSchool,
    earlyDismissal: upcoming.filter((e) => e.kind === 'early_dismissal'),
    otherDates: upcoming.filter((e) => e.kind === 'date'),
    university: data.university.dates.filter((d) => d.end >= todayIso),
  };
}

/** The status sentence under the H1: the next no-school day(s), from the district's own title. Null when none is left. */
export function nextDayOffLine(v: SchoolCalendarView): string | null {
  return v.next ? `Next day off: ${displayTitle(v.next.title)}, ${dayRange(v.next.start, v.next.end)}` : null;
}
