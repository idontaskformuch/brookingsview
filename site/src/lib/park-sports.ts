/** Chicago's park sports (owner 27 Dec 2026, .claude/specs/chicago-park-sports-27dec.md): what a row of the Park District's activity list
 *  (data.cityofchicago.org tn7v-6rnw, read by scrapers/chicago_park_sports.py) says about days, canceled dates, sport, age and price. Pure.
 *
 *  Resident question: where near me can I play or learn this sport, on which days, what does it cost and where do I sign up?
 *
 *  - Days and canceled dates come from the source's own sentence ("From January 4, 2027 to March 8, 2027 Each Monday from 9:30am to 1:30pm Except
 *    the following dates: Monday, Jan 18, 2027 ..."). A sentence of another form ("on the 2nd, 4th weeks of each month") is shown as it stands.
 *  - An activity is over after its last session that is not canceled; then it is on no page.
 *  - Price: a fee above 0. The column has no empty value, so 0 cannot be told from "not entered" and is never "Free" (owner 19 Dec 2026, rule (b)).
 *  - Same park, title, price and age = one row with every session (cardsOf); the same day and time twice is there once (owner 27 Dec 2026).
 *  - Bowling and the Special Olympics Sports League are held at another place than the park the list names (offsiteOf).
 *  - Left out: a year package beside its own seasons ("Special Olympics Seasonal Sports - FWS"), permits and staff offerings.
 *  - /sports/adaptive/ holds only titles reviewed by hand (ADAPTIVE_TITLES). A new one is not there until it is added, and the build log names it. */
import { daysCompact, timesCompact } from './answer-facility';
import { formatClock } from './facility-hours';
import { rangeLabel, rowDate } from './public-holidays';
import adaptiveTitles from '../data/park-sports/adaptive-titles.json';
import known from '../data/park-sports/read-2026-12-30.json';

/** A row as stored (all values are the source's text). */
export interface ParkActivity {
  activity_id: string; type: string; title: string; category?: string; activity_type?: string; age_range?: string; fee?: string;
  start_date: string; end_date: string; date_notes?: string; location_facility?: string; address?: string; zip?: string;
  latitude?: string; longitude?: string; url: string; area?: string;
  /** From the registration site (scrapers/chicago_park_sports.py): its "Activity location", and its periods with the sentence they were read for. */
  site_location?: string; /** "Cancelled as of Jul 27, 2026."; '' = read and not canceled. */ canceled?: string; periods?: { date_notes?: string; patterns: DatePattern[] };
}
export interface ParkSportsSnapshot { sourceUpdatedAt: string; fetchedAt: string; rows: ParkActivity[] }

export type Kind = 'open' | 'class' | 'league' | 'event';
export type AgeGroup = 'adult' | 'senior' | 'youth' | 'all';
export interface ParkSportRow {
  id: string; title: string; park: string; /** Held at another place than the park, which only runs it; its place when confirmed. */ offsite: Offsite | null; area: string | null; address: string | null; zip: string | null; lat: number | null; lon: number | null;
  kind: Kind; /** "Team league" or "Individual league", when the list says it. */ league: string | null; age: string | null; ages: AgeGroup[];
  /** "Mon, Wed 6:45–8:45 PM"; the source's own words when they are of another form. */
  when: string;
  /** "Jan 4 – Mar 8, 2027"; '' for a single day, which `when` says. */
  period: string; /** Its first and last day (YYYY-MM-DD). */ span: [string, string];
  /** "Jan 18, Feb 15": canceled dates from today on. */
  off: string;
  fee: string | null; url: string;
  /** The next session and the last one that is not canceled (YYYY-MM-DD). */
  next: string; last: string;
  /** When the next session starts ("09:30"; '' when the sentence has another form), and the hours of a single day ("5–7 PM"; null otherwise). */
  start: string; dayHours: string | null;
}

/** `place`: name and address as shown, null when it is not known. A point only for one known place. `runBy`: the park, null when the list has none ("at Offsite"). */
export interface Offsite { place: string | null; runBy: string | null; lat: number | null; lon: number | null }
export interface Venue { shown: string; /** On the text of placeKey. */ address: RegExp; names: RegExp; lat: number; lon: number }
/** The places the registration site names, as shown (owner 30 Dec 2026): the town and state only outside Chicago. Points from OpenStreetMap that day,
 *  of the two parks from the list, Palmisano Park from the park register (31 Dec). */
export const VENUES: Venue[] = [
  { shown: 'Wintrust Sports Complex, 5499 W. 65th St., Bedford Park, IL 60638', address: /\b5499 w 65th( st)?\b/, names: /\bwintrust sports complex\b/, lat: 41.7732, lon: -87.7593 },
  { shown: 'Hope Student Athletic Center, 2641 W. Harrison St., Chicago', address: /\b2641 w harrison( st)?\b/, names: /\bhope student athletic center\b/, lat: 41.8734, lon: -87.6924 },
  { shown: 'Waveland Bowl, 3700 N. Western Ave., 60618', address: /\b3700 n western ave\b/, names: /\bwaveland bowl\b/, lat: 41.949, lon: -87.6888 },
  { shown: 'Lawn Lanes, 6750 S. Pulaski Rd, 60629', address: /\b6750 s pulaski( rd)?\b/, names: /\blawn lanes( bowl)?\b/, lat: 41.7701, lon: -87.7229 },
  { shown: 'Habetler Bowl, 5250 N. Northwest Hwy, 60630', address: /\b5250 n northwest hwy\b/, names: /\bhabetler bowl\b/, lat: 41.9763, lon: -87.771 },
  { shown: 'Diversey River Bowl, 2211 W. Diversey Pkwy, 60647', address: /\b2211 w diversey pkwy\b/, names: /\bdiversey river bowl\b/, lat: 41.9316, lon: -87.6834 },
  { shown: 'Arena Lanes, 4700 W. 103rd St., Oak Lawn, IL 60453', address: /\b4700 w 103rd( st)?\b/, names: /\barena lanes\b/, lat: 41.7067, lon: -87.7385 },
  { shown: 'Olympia Lanes, 4150 Calumet Ave., Hammond, IN 46320', address: /\b4150 calumet ave\b/, names: /\bolympia lanes\b/, lat: 41.638, lon: -87.5097 },
  { shown: 'Dolton Bowl, 1401 E. Sibley Blvd., Dolton, IL 60419', address: /\b1401 (e )?sibley blvd\b/, names: /\bdolton bowl\b/, lat: 41.622, lon: -87.5828 },
  { shown: 'First Ascent Avondale, 3516 N. Spaulding Ave., 60618', address: /\b3516 n spaulding ave\b/, names: /\bfirst ascent avondale\b/, lat: 41.9451, lon: -87.7104 },
  { shown: 'Northside Archery Club, 2818 N. Halsted St.', address: /\b2818 n halsted st\b/, names: /\bnorthside archery club\b/, lat: 41.9334, lon: -87.6494 },
  { shown: 'Cube Padel Chicago, 3900 S. Ashland Ave., 60609', address: /\b3900 s ashland ave\b/, names: /\bcube padel chicago\b/, lat: 41.8226, lon: -87.6667 },
  { shown: 'Agricultural High School Pool, 3857 W. 111th St.', address: /\b3857 w 111th st\b/, names: /\bagricultural high school pool\b/, lat: 41.6881, lon: -87.719 },
  { shown: 'Morgan Park Sports Center, 11505 S. Western Ave.', address: /\b11505 s western ave\b/, names: /\bmorgan park sports ctr gymnastics center\b/, lat: 41.6836, lon: -87.6805 },
  { shown: 'Palmisano Park, 2700 S. Halsted St., 60608', address: /\b2700 s halsted( st)?\b/, names: /\bpalmisano park\b/, lat: 41.8427, lon: -87.6487 },
  { shown: 'Bessemer Park, 8930 S. Muskegon Ave.', address: /\b8930 s muskegon( ave)?\b/, names: /\bbessemer park\b/, lat: 41.7331, lon: -87.5556 },
];
/** By activity_id, before what the site says (owner 30 Dec 2026): 598955 names Lawn Lanes only in its notes, and only the bowling is there. */
const PLACE_OF_ID: Record<string, string> = { 598955: 'McGuane Park, 2901 S. Poplar Ave., and Lawn Lanes, 6750 S. Pulaski Rd' };

/** "Lawn Lanes Bowl, 6750 S Pulaski Rd." -> "lawn lanes bowl 6750 s pulaski rd". */
const placeKey = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\b(north|south|east|west) (?=\w)/g, (_, d: string) => `${d[0]} `).replace(/\bstreet\b/g, 'st').replace(/\bavenue\b/g, 'ave').trim();
/** What may stand beside the known places; "partially", "Pullman Center" or another name makes the text unclear, and nothing is guessed. */
const PLACE_FILLER = /^(?:activities|take|place|off|site|offsite|at|t|and|chicago|bedford|park|oak|lawn|dolton|hammond|il|in|\d{2}|\d{5})$/;
/** "Diversey Bowl, 12 N. State St., Oak Lawn, IL 60453": a place nobody has read yet, in a form that needs no reading. */
const PLAIN_PLACE = /^([A-Z][\w .'&-]*[A-Za-z]), ?(\d+ [NSEW]\.? [\w .]+?), ?([A-Z][A-Za-z ]+), ?(IL|IN),? (\d{5})$/;
/** The site's "Activity location" as shown, or no place when it is unclear. */
export function placeOf(text: string): Pick<Offsite, 'place' | 'lat' | 'lon'> {
  let rest = placeKey(text);
  const at = VENUES.filter((v) => v.address.test(rest));
  for (const v of at) rest = rest.replace(v.address, ' ').replace(v.names, ' ');
  if (at.length && rest.split(' ').filter(Boolean).every((w) => PLACE_FILLER.test(w))) {
    return { place: at.map((v) => v.shown).join(', and '), ...(at.length === 1 ? { lat: at[0].lat, lon: at[0].lon } : { lat: null, lon: null }) };
  }
  const m = at.length ? null : PLAIN_PLACE.exec(text.replace(/\s+/g, ' ').trim());
  return { place: m && `${m[1]}, ${m[2]}, ${m[3] === 'Chicago' ? m[5] : `${m[3]}, ${m[4]} ${m[5]}`}`, lat: null, lon: null };
}
/** What the registration site says of the place: as stored by the reader, else as read 30 Dec 2026; undefined = not read yet, '' = in the park. */
const locationOf = (r: ParkActivity): string | undefined => r.site_location ?? (known.places as Record<string, string>)[r.activity_id];

/** Held at another place than the park, or null. The list gives only the park that runs an activity; the place is the registration site's "Activity
 *  location" (owner 30 Dec 2026). Every bowling class and Special Olympics Sports League is held elsewhere, also when that is not read or not said:
 *  "see Details". The park's address, area, ZIP code and point are then not the activity's. */
export function offsiteOf(r: ParkActivity): Offsite | null {
  const runBy = r.location_facility ? parkName(r.location_facility) : null;
  if (Object.hasOwn(PLACE_OF_ID, r.activity_id)) return { place: PLACE_OF_ID[r.activity_id], runBy, lat: null, lon: null };
  const location = locationOf(r);
  if (location && !(r.address && placeKey(location).includes(placeKey(r.address)))) return { ...placeOf(location), runBy };
  return r.category === 'Sports - Bowling' || /\bbowling\b|\bspecial olympics sports league\b/i.test(r.title) ? { place: null, runBy, lat: null, lon: null } : null;
}

/** The period(s) of an activity as the registration site has them; `slots` in the list's words ("Each Thursday from 9am to 2pm"). `unclear`: canceled days
 *  with more times than cancellations, so that nobody can tell which is held; they are in `except` too. */
export interface DatePattern { from: string; to: string; except: string[]; slots: string[]; unclear?: string[] }
const longDay = (ymd: string) => { const d = new Date(`${ymd}T00:00:00Z`), part = (o: Intl.DateTimeFormatOptions) => d.toLocaleDateString('en-US', { ...o, timeZone: 'UTC' });
  return { from: part({ month: 'long', day: 'numeric', year: 'numeric' }), off: part({ weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' }) }; };
/** Canceled on the registration site; the city's list keeps such an activity as if it were held (587239 Boxing at Ada, owner 30 Dec 2026). */
export const isCanceled = (r: ParkActivity): boolean => !!(r.canceled ?? (known.canceled as Record<string, string>)[r.activity_id]);
/** The site's periods of an activity, only while the list's sentence is the one they were read for. */
const periodsOf = (r: ParkActivity): DatePattern[] => {
  const read = r.periods ?? (known.periods as Record<string, ParkActivity['periods']>)[r.activity_id];
  return read && read.date_notes === r.date_notes ? read.patterns : [];
};
/** Days the list cancels and no period does, though one has a session then (587239 Boxing at Ada, Dec 25 and Jan 1). */
function canceledOnlyInList(r: ParkActivity, patterns: DatePattern[]): string[] {
  return (parseSchedule(r.date_notes)?.except ?? []).filter((d) => !patterns.some((p) => p.except.includes(d)));
}
/** An activity with several periods has in the list the days and canceled dates of all of them, but the first and last day of one (598978, owner 30 Dec
 *  2026). With the site's own periods known (rule of the owner, the same day):
 *  - periods with the same days and hours and no session missed between them are one; with a break they are one row per stretch, which the page puts on one
 *    line ("Feb 8–13 and Mar 15–27", linesOf), never as one span;
 *  - other days or hours: a row per period;
 *  - a canceled day is off only in its own period, and not where another period with the same hours has it;
 *  - a canceled activity is on no page: every list of them starts here;
 *  - an unclear time is not shown: canceled in one of the two sources, or fewer cancellations than times that day, is off. */
export function byPeriods(rows: ParkActivity[]): ParkActivity[] {
  return rows.flatMap((r) => {
    if (isCanceled(r)) return [];
    const { periods: _, ...row } = r, patterns = periodsOf(r);
    if (!patterns.length) return [row];
    const unsure = canceledOnlyInList(r, patterns), sets = new Map<string, { words: string; days: Set<number>; ps: DatePattern[] }>();
    for (const p of [...patterns].sort((a, b) => a.from.localeCompare(b.from))) {
      const slots = parseSchedule(`From January 1, 2027 to January 1, 2027 ${p.slots.join(' ')}`)?.slots ?? [], key = JSON.stringify(slots);
      if (!slots.length) continue;
      const set = sets.get(key) ?? { words: p.slots.join(' '), days: new Set(slots.map((s) => s.weekday)), ps: [] };
      set.ps.push(p);
      sets.set(key, set);
    }
    return [...sets.values()].flatMap(({ words, days, ps }) => {
      const eachDay = (from: string, to: string) => { const out: string[] = []; for (let d = from; d <= to; d = addDay(d, 1)) if (days.has(weekdayOf(d))) out.push(d); return out; };
      const spans: { to: string; ps: DatePattern[] }[] = [];
      for (const p of ps) {
        const last = spans.at(-1);
        if (last && !eachDay(addDay(last.to, 1), addDay(p.from, -1)).length) { last.ps.push(p); if (p.to > last.to) last.to = p.to; } else spans.push({ to: p.to, ps: [p] });
      }
      return spans.flatMap((span) => {
        const held = new Set(span.ps.flatMap((p) => eachDay(p.from, p.to).filter((d) => !p.except.includes(d) && !unsure.includes(d)))), sorted = [...held].sort();
        if (!sorted.length) return [];
        const from = sorted[0], to = sorted.at(-1)!, off = eachDay(from, to).filter((d) => !held.has(d)).map((d) => longDay(d).off);
        return [{ ...row, start_date: from + r.start_date.slice(10), end_date: to + r.end_date.slice(10),
          date_notes: `From ${longDay(from).from} to ${longDay(to).from} ${words}${off.length ? ` Except the following dates: ${off.join(' ')}` : ''}` }];
      });
    });
  });
}
/** Days on which it is not clear what is held, by activity ("598276 2027-03-19, 2027-03-26"). For the build log; the page shows the times as off. */
export const unclearDates = (rows: ParkActivity[], today: string): string[] => rows.flatMap((r) => {
  const patterns = isCanceled(r) ? [] : periodsOf(r), days = [...patterns.flatMap((p) => p.unclear ?? []), ...(patterns.length ? canceledOnlyInList(r, patterns) : [])];
  const left = [...new Set(days)].filter((d) => d >= today).sort();
  return left.length ? [`${r.activity_id} ${left.join(', ')}`] : [];
});

/** `match`: the title or the category; without it the titles are read by hand (ADAPTIVE_TITLES, VETERANS_TITLES). `parts`: the page's sections by title, not by kind.
 *  `leave`: titles left out all the same. `what`: the page's description after the sport's name. */
export interface ParkSport { slug: string; name: string; h1: string; match?: RegExp;
  parts?: { id: string; title: string; match: RegExp }[]; leave?: RegExp; what?: string; /** Heading of the open rows, "Open play" when not set. */ openTitle?: string }
/** The sports with a page, in the order of the list on /sports/. */
export const PARK_SPORTS: ParkSport[] = [
  { slug: 'adaptive', name: 'Adaptive sports', h1: 'Adaptive sports in Chicago' },
  { slug: 'veterans', name: 'Sports for veterans', h1: 'Sports for veterans in Chicago parks', what: 'archery, boxing, rowing, water aerobics, yoga and more, with days, times and a link to the details' },
  { slug: 'pickleball', name: 'Pickleball', h1: 'Pickleball in Chicago parks', match: /\bpickleball\b/i },
  { slug: 'table-tennis', name: 'Table tennis (ping pong)', h1: 'Table tennis (ping pong) in Chicago parks', match: /\btable tennis\b/i },
  { slug: 'badminton', name: 'Badminton', h1: 'Badminton in Chicago parks', match: /\bbadminton\b/i },
  { slug: 'volleyball', name: 'Volleyball', h1: 'Volleyball in Chicago parks', match: /\bvolleyball\b/i, leave: /\bpartnership\b/i, what: 'open play, classes and leagues by park, with days, times, ages, prices and a link to the details' },
  { slug: 'floor-hockey', name: 'Floor hockey', h1: 'Floor hockey in Chicago parks', match: /\bfloor hockey\b/i, what: 'open play, classes and leagues by park, with days, times, ages, prices and a link to the details' },
  { slug: 'open-swim', name: 'Open swim and lap swim', h1: 'Open swim and lap swim in Chicago parks', what: 'open swim and lap swim by pool, with days, times, ages, prices and a link to the details',
    // Sessions without a teacher; "Learn to Swim", "Tiny Tot Swim" and the swim teams are not here (owner 28 Dec 2026).
    parts: [{ id: 'open-swim', title: 'Open swim', match: /^(?:open|adult|senior|teen|youth|youth and teen|parent and (?:child|tot)) swim\b/i }, { id: 'lap-swim', title: 'Lap swim', match: /^lap swim\b/i }] },
  { slug: 'boxing', name: 'Boxing', h1: 'Boxing in Chicago parks', match: /\bboxing\b/i, openTitle: 'Open sessions' },
  { slug: 'archery', name: 'Archery', h1: 'Archery in Chicago parks', match: /\barchery\b/i },
];

export const ADAPTIVE_SECTIONS: { id: string; title: string }[] = [
  { id: 'wheelchair-basketball', title: 'Wheelchair basketball' },
  { id: 'sled-hockey', title: 'Sled hockey' },
  { id: 'goalball', title: 'Goalball' },
  { id: 'pickleball', title: 'Pickleball' },
  { id: 'swimming', title: 'Swimming and water exercise' },
  { id: 'archery', title: 'Archery' },
  { id: 'basketball', title: 'Basketball' },
  { id: 'bowling', title: 'Bowling' },
  { id: 'climbing', title: 'Climbing' },
  { id: 'fitness', title: 'Fitness, yoga and Zumba' },
  { id: 'gymnastics', title: 'Gymnastics and tumbling' },
  { id: 'powerlifting', title: 'Powerlifting' },
  { id: 'snowshoeing', title: 'Snowshoeing' },
  { id: 'track', title: 'Track and field' },
  { id: 'volleyball', title: 'Volleyball' },
  { id: 'walking', title: 'Walking' },
  { id: 'several', title: 'Several sports' },
];

/** Every title for people with disabilities in the list of 27 Dec 2026, read by hand: its sport(s), or [] when it is not on the page. The key is
 *  the title without " at <park>", in lower case. The year package ("- fws") is [] because its Winter and Spring seasons are
 *  rows of their own; the other [] are no sport: clubs, crafts, cooking, games, after-school care, outings. A file, because the reader asks the
 *  registration site for the place of these activities (scrapers/chicago_park_sports.py). */
export const ADAPTIVE_TITLES: Record<string, string[]> = adaptiveTitles;
export const VETERANS_SECTIONS: { id: string; title: string }[] = [
  { id: 'archery', title: 'Archery' }, { id: 'boxing', title: 'Boxing' }, { id: 'climbing', title: 'Climbing' }, { id: 'judo', title: 'Judo' }, { id: 'padel', title: 'Padel' },
  { id: 'pickleball', title: 'Pickleball' }, { id: 'rowing', title: 'Rowing' }, { id: 'swimming', title: 'Swimming and water aerobics' }, { id: 'walking', title: 'Walking' },
  { id: 'yoga', title: 'Yoga' }, { id: 'several', title: 'Several sports' },
];
/** Every title for veterans in the list of 28 Dec 2026, read by hand, as ADAPTIVE_TITLES; one section each, so that no session is there twice. */
export const VETERANS_TITLES: Record<string, string[]> = {
  'veterans archery': ['archery'], 'veterans boxing, strength & conditioning': ['boxing'], 'adaptive/veterans rock climbing': ['climbing'], 'veterans judo': ['judo'],
  'veterans padel': ['padel'], 'veterans pickleball': ['pickleball'], 'veterans indoor rowing': ['rowing'], 'veterans water aerobics & lap swim': ['swimming'],
  'veterans walking club': ['walking'], 'veterans yoga': ['yoga'], 'veterans seasonal sports': ['several'],
  // Not sport or exercise: art, games, a talk, a dance evening.
  'veterans drawing and painting': [], 'veterans games club': [], 'veterans line dancing': [], 'veterans mixed media art': [], 'veterans wellness workshop': [],
};
/** The title without its park, so never "at Veteran's Memorial". */
export const VETERANS_WORDS = /\bveterans\b/i;

/** The words that make a title one for people with disabilities; the reader (scrapers/chicago_park_sports.py ADAPTIVE) keeps the same rows. */
export const ADAPTIVE_WORDS = /\badaptive\b|\bspec(?:ial)? rec|\bspecial olympics\b|\bdeaf\b|\bblind\b|\bwheelchair\b|\bsled hockey\b|\bgoalball\b/i;

/** "Pickleball - Open at Avondale" -> "Pickleball - Open"; every title of the list ends with its park. */
export function baseTitle(title: string): string {
  const s = title.replace(/\s+/g, ' ').trim();
  const cut = s.lastIndexOf(' at ');
  return cut > 0 ? s.slice(0, cut) : s;
}

const SHORT_WORDS: [RegExp, string][] = [
  [/\bDeaf & HOH\b/g, 'Deaf & Hard of Hearing'], [/\bBlind-VI\b/g, 'Blind & Visually Impaired'], [/\bSpec(?:ial)? Rec\b/g, 'Special Recreation'], [/# (?=\d)/g, '#'],
  [/ \(ASMG\)/g, ''], // the company that runs Gately Park's boxing (owner 28 Dec 2026)
];
/** The title as shown, the source's short forms written out (owner 27 Dec 2026): "Zumba # 2 (Special Rec)" -> "Zumba #2 (Special Recreation)". */
export const shownTitle = (title: string): string => SHORT_WORDS.reduce((s, [short, full]) => s.replace(short, full), title);

/** "1833 East71st Street" -> "1833 East 71st Street" (Don Nash). */
export const shownAddress = (address: string): string => address.replace(/\b(North|South|East|West)(?=\d)/g, '$1 ');

/** Parks whose surname alone is not their name: another park has it too, or nobody says it. */
const WITH_FIRST_NAME = new Set(['White', 'Smith', 'Wilson', 'Tom', 'Nash', 'Cole']);
/** "Welles (Gideon) Park" -> "Welles Park"; "White (Jesse) Park" -> "Jesse White Park"; "Morgan Park Sports Center Park (Park No. 577)" ->
 *  "Morgan Park Sports Center". */
export function parkName(facility: string): string {
  const s = facility.replace(/\s+/g, ' ').trim();
  if (/\(Park No\. \d+\)/.test(s)) return s.replace(/(?: Park)? \(Park No\. \d+\)/, '').trim();
  const m = /^([^()]+?) \(([^()]+)\) (.+)$/.exec(s);
  if (!m) return s;
  return WITH_FIRST_NAME.has(m[1]) ? `${m[2]} ${m[1]} ${m[3]}` : `${m[1]} ${m[3]}`;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const ymdOf = (month: string, day: string, year: string) => `${year}-${String(MONTHS.indexOf(month.slice(0, 3).toLowerCase()) + 1).padStart(2, '0')}-${day.padStart(2, '0')}`;
/** "9:30am" -> "09:30" */
function clock24(s: string): string {
  const m = /^(\d{1,2})(?::(\d{2}))?([ap])m$/.exec(s)!;
  return `${String((Number(m[1]) % 12) + (m[3] === 'p' ? 12 : 0)).padStart(2, '0')}:${m[2] ?? '00'}`;
}

export interface Slot { weekday: number; from: string; to: string }
export interface Schedule { slots: Slot[]; except: string[] }
const EACH = /Each (\w+day(?:,\w+day)*) from (\d{1,2}(?::\d{2})?[ap]m) to (\d{1,2}(?::\d{2})?[ap]m)/g;
const FORM = /^From \w+ \d+, \d{4} to \w+ \d+, \d{4}((?: Each \w+day(?:,\w+day)* from \d{1,2}(?::\d{2})?[ap]m to \d{1,2}(?::\d{2})?[ap]m)+)(?: Except the following dates:((?: \w+day, \w{3} \d{1,2}, \d{4})+))?$/;

/** The sentence as weekly slots and canceled dates; null when it has another form. Slots of a day that touch or overlap are one. */
export function parseSchedule(notes: string | undefined): Schedule | null {
  const m = FORM.exec((notes ?? '').replace(/\s+/g, ' ').trim());
  if (!m) return null;
  // Hours no park is open are the source's slips and not shown: "from 11:15pm to 12:15am" (595454 Parent and Tot Swim), "from 3:45am to 4:45am" (Mann).
  const all: Slot[] = [...m[1].matchAll(EACH)].flatMap(([, days, from, to]) =>
    days.split(',').map((d) => ({ weekday: DAYS.indexOf(d.toLowerCase()), from: clock24(from), to: clock24(to) }))).filter((s) => s.from >= '05:00' && s.to > s.from);
  const slots: Slot[] = [];
  for (const s of all.sort((a, b) => a.weekday - b.weekday || a.from.localeCompare(b.from))) {
    const prev = slots.at(-1);
    if (prev && prev.weekday === s.weekday && s.from <= prev.to) { if (s.to > prev.to) prev.to = s.to; } else slots.push({ ...s });
  }
  const except = [...new Set([...(m[2] ?? '').matchAll(/(\w{3}) (\d{1,2}), (\d{4})/g)].map(([, mon, d, y]) => ymdOf(mon, d, y)))].sort();
  return { slots, except };
}

const addDay = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const weekdayOf = (ymd: string) => new Date(`${ymd}T00:00:00Z`).getUTCDay();
/** The first (step 1) or last (step -1) session between two days, canceled dates skipped; null when there is none. */
function session(s: Schedule, from: string, to: string, step: 1 | -1): string | null {
  for (let d = step === 1 ? from : to; d >= from && d <= to; d = addDay(d, step)) {
    if (s.slots.some((x) => x.weekday === weekdayOf(d)) && !s.except.includes(d)) return d;
  }
  return null;
}

const mondayFirst = (d: number) => (d + 6) % 7;
/** "9–10 AM", "9–10 AM and 1–2 PM", "9–10 AM, noon–1 PM and 2–3 PM". */
const listed = (xs: string[]): string => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
/** "Mon, Wed 6:45–8:45 PM"; days with the same hours together, Monday first. */
export function slotWords(slots: Slot[], country: 'us' | 'gb' = 'us'): string {
  const byDay = new Map<number, string[]>();
  for (const s of [...slots].sort((a, b) => mondayFirst(a.weekday) - mondayFirst(b.weekday) || a.from.localeCompare(b.from))) {
    const t = s.from === s.to ? formatClock(s.from, country === 'gb') : timesCompact(s.from, s.to, country); // no length in the source: the start alone
    byDay.set(s.weekday, [...(byDay.get(s.weekday) ?? []), t]);
  }
  const groups = new Map<string, number[]>();
  for (const [d, ts] of byDay) { const t = listed(ts); groups.set(t, [...(groups.get(t) ?? []), d]); }
  return [...groups].map(([t, days]) => `${daysCompact(days)} ${t}`).join('; ');
}

const AGE_WORDS: Record<string, { age: string; ages: AgeGroup[] }> = {
  Adult: { age: 'Adult', ages: ['adult'] }, 'Young Adult': { age: 'Young adult', ages: ['adult'] }, Senior: { age: 'Senior', ages: ['senior'] },
  Youth: { age: 'Youth', ages: ['youth'] }, Teen: { age: 'Teen', ages: ['youth'] }, 'Early Childhood': { age: 'Early childhood', ages: ['youth'] },
  'All Ages': { age: 'All ages', ages: ['all'] },
};
/** The age as shown, and the choices it is under: a span that starts below 18 is for youth, "18 and up" for adults and seniors. */
export function ageOf(range: string | undefined): { age: string | null; ages: AgeGroup[] } {
  if (!range) return { age: null, ages: [] };
  if (AGE_WORDS[range]) return AGE_WORDS[range];
  const up = /^(\d+) and up$/.exec(range);
  if (up) return { age: `${up[1]} and up`, ages: Number(up[1]) >= 50 ? ['senior'] : Number(up[1]) >= 18 ? ['adult', 'senior'] : ['youth', 'adult', 'senior'] };
  const span = /^At least (\d+)(?: years \d+ months)? but less than (\d+)$/.exec(range);
  if (span) return { age: `Ages ${span[1]} to ${Number(span[2]) - 1}`, ages: Number(span[1]) >= 18 ? ['adult'] : ['youth'] };
  return { age: range, ages: [] };
}

function kindOf(r: ParkActivity, title: string): Kind {
  if (/ - Open$/.test(title) || r.activity_type === 'Open') return 'open';
  if (r.type === 'Event' || r.activity_type === 'Tournament') return 'event';
  return /\bleague\b/i.test(`${r.activity_type ?? ''} ${title}`) ? 'league' : 'class';
}

/** The list's own word for how a league is signed up for: $315 at Merrimac Park is a team's price, $26 at Kelvyn Park one player's (owner 28 Dec 2026). */
const LEAGUE_TYPES: Record<string, string> = { 'League (Team)': 'Team league', 'League (Individual)': 'Individual league' };
const LEFT_OUT = new Set(['Activity Package', 'Permit Application Fee', 'Internal Staff Offering']);
const num = (s: string | undefined): number | null => (s && Number.isFinite(Number(s)) ? Number(s) : null);

/** The schedule without the weekdays that have no session between the two days, canceled dates not counted (owner 28 Dec 2026: 629571 Adult Swim at
 *  Don Nash, "From February 9, 2027 to February 13, 2027 Each Monday,Tuesday,Wednesday,Thursday from 6pm to 7pm", and Feb 9 is a Tuesday). */
function onDays(s: Schedule, first: string, end: string): Schedule {
  const held = new Set<number>();
  for (let d = first; d <= end && held.size < 7; d = addDay(d, 1)) if (!s.except.includes(d)) held.add(weekdayOf(d));
  return { ...s, slots: s.slots.filter((x) => held.has(x.weekday)) };
}

/** The row for a page, or null: over, or not something a resident signs up for. */
export function toRow(r: ParkActivity, today: string, areaNames: ReadonlyMap<string, string>): ParkSportRow | null {
  if (LEFT_OUT.has(r.activity_type ?? '')) return null;
  const title = baseTitle(r.title);
  const first = r.start_date.slice(0, 10), end = r.end_date.slice(0, 10);
  const from = first > today ? first : today;
  const said = parseSchedule(r.date_notes);
  // A single day: every span the sentence has for its weekday (633378 Open Swim, 12:15 and 2:45), else the hours of the row (an event without a sentence).
  const own = said?.slots.filter((x) => x.weekday === weekdayOf(first)) ?? [];
  const s: Schedule | null = first !== end ? said && onDays(said, first, end)
    : { slots: own.length ? own : [{ weekday: weekdayOf(first), from: r.start_date.slice(11, 16), to: r.end_date.slice(11, 16) }], except: said?.except ?? [] };
  const next = s ? session(s, from, end, 1) : end >= today ? from : null;
  if (!next) return null;
  // The last day canceled: the period ends with the last session, never "Not on" its own last day.
  const until = s?.except.includes(end) ? session(s, first, end, -1) ?? end : end;
  const fee = num(r.fee);
  const off = (s?.except ?? []).filter((d) => d >= from && d <= until && s!.slots.some((x) => x.weekday === weekdayOf(d)));
  const { age, ages } = ageOf(r.age_range);
  const offsite = offsiteOf(r), kind = kindOf(r, title), league = LEAGUE_TYPES[r.activity_type ?? ''] ?? null;
  const dayHours = first === end ? listed(s!.slots.map((x) => timesCompact(x.from, x.to, 'us'))) : null;
  return {
    id: r.activity_id, title: shownTitle(title), park: r.location_facility ? parkName(r.location_facility) : r.title.replace(/\s+/g, ' ').trim().slice(title.length + 4),
    offsite, ...(offsite ? { area: null, address: null, zip: null, lat: offsite.lat, lon: offsite.lon }
      : { area: r.area ? areaNames.get(r.area) ?? null : null, address: r.address ? shownAddress(r.address) : null, zip: r.zip ?? null, lat: num(r.latitude), lon: num(r.longitude) }),
    kind, league, age, ages,
    when: first === end ? `${rowDate(first, 'en-US')}, ${dayHours}`
      : s ? slotWords(s.slots) : (r.date_notes ?? '').replace(/\s+/g, ' ').replace(/^From \w+ \d+, \d{4} to \w+ \d+, \d{4}\s*/, '').trim(),
    period: first === end ? '' : rangeLabel(first, until, 'en-US'), span: [first, until],
    off: off.map((d) => rowDate(d, 'en-US').split(', ')[1]).join(', '),
    fee: fee ? `$${Number.isInteger(fee) ? fee : fee.toFixed(2)}` : null, url: r.url, next, last: s ? session(s, from, end, -1)! : end,
    start: s?.slots.filter((x) => x.weekday === weekdayOf(next)).map((x) => x.from).sort()[0] ?? '', dayHours,
  };
}

/** Next session first, then by park. */
const bySession = (a: ParkSportRow, b: ParkSportRow) => a.next.localeCompare(b.next) || a.park.localeCompare(b.park) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
const rowsOf = (rows: ParkActivity[], today: string, names: ReadonlyMap<string, string>) =>
  rows.map((r) => toRow(r, today, names)).filter((r): r is ParkSportRow => r !== null).sort(bySession);

/** One line of a row: weekly sessions with one registration, or the single days with the same weekday and hours, each with its own. */
export interface SessionLine { when: string; period: string; off: string; last: string; days: { date: string; label: string; last: string; url: string }[]; url: string }
export interface ParkCard extends Pick<ParkSportRow, 'title' | 'park' | 'offsite' | 'area' | 'address' | 'zip' | 'lat' | 'lon' | 'kind' | 'league' | 'age' | 'ages' | 'fee' | 'last'> { lines: SessionLine[] }

/** "Feb 8–13", "Mar 29 – Apr 10": a stretch of an activity with a break. */
function stretch([from, to]: [string, string]): string {
  const [a, b] = [from, to].map((d) => rowDate(d, 'en-US').split(', ')[1]);
  return from === to ? a : from.slice(0, 7) === to.slice(0, 7) ? `${a}–${Number(to.slice(8))}` : `${a} – ${b}`;
}
/** The stretches of one activity with the same days and hours as one row: "Feb 8–13 and Mar 15–27" (629438, owner 30 Dec 2026). */
function joinStretches(rows: ParkSportRow[]): ParkSportRow[] {
  const groups = new Map<string, ParkSportRow[]>();
  for (const r of rows) { const k = r.dayHours === null ? `${r.id}|${r.when}` : `${r.id}|${r.when}|${r.next}`; groups.set(k, [...(groups.get(k) ?? []), r]); }
  return [...groups.values()].map((g) => (g.length === 1 ? g[0] : {
    ...g[0], last: g.at(-1)!.last, off: g.map((r) => r.off).filter(Boolean).join(', '),
    period: new Set(g.flatMap((r) => r.span.map((d) => d.slice(0, 4)))).size > 1 ? listed(g.map((r) => r.period)) : listed(g.map((r) => stretch(r.span))),
  }));
}

function linesOf(rows: ParkSportRow[]): SessionLine[] {
  const seen = new Set<string>(), lines = new Map<string, SessionLine>();
  for (const r of joinStretches([...rows].sort((a, b) => a.next.localeCompare(b.next) || a.start.localeCompare(b.start) || a.id.localeCompare(b.id)))) {
    const once = `${r.when}|${r.period}`;
    if (seen.has(once)) continue;
    seen.add(once);
    if (r.dayHours === null) { lines.set(once, { when: r.when, period: r.period, off: r.off, last: r.last, days: [], url: r.url }); continue; }
    const [weekday, label] = rowDate(r.next, 'en-US').split(', ');
    const when = `${weekday} ${r.dayHours}`;
    const day = { date: r.next, label, last: r.last, url: r.url };
    const line = lines.get(when);
    if (line) { line.days.push(day); line.last = r.last; } else lines.set(when, { when, period: '', off: '', last: r.last, days: [day], url: r.url });
  }
  // A single day alone says its date: "Sun, Dec 27, 5–7 PM".
  return [...lines.values()].map((l) => (l.days.length === 1 ? { ...l, when: l.when.replace(/^\w+/, (d) => `${d}, ${l.days[0].label},`), days: [] } : l));
}

/** The rows of a section as shown: the same park, title, price and age together, in the order of their next session. */
export function cardsOf(rows: ParkSportRow[]): ParkCard[] {
  const groups = new Map<string, ParkSportRow[]>();
  for (const r of rows) {
    const key = JSON.stringify([r.park, r.offsite, r.title.toLowerCase(), r.fee, r.age, r.kind, r.league]);
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups.values()].map((g) => ({ ...g[0], last: g.map((r) => r.last).sort().at(-1)!, lines: linesOf(g) }));
}

export interface ParkSection { id: string; title: string; rows: ParkSportRow[] }
const KIND_SECTIONS: { id: Kind; title: string }[] = [{ id: 'open', title: 'Open play' }, { id: 'class', title: 'Classes' }, { id: 'league', title: 'Leagues' }, { id: 'event', title: 'Events' }];

/** The sections of a sport's page, empty ones left out: open play before classes; for adaptive sports one section per sport. */
export function sectionsOf(sport: ParkSport, list: ParkActivity[], today: string, areaNames: ReadonlyMap<string, string>): ParkSection[] {
  const rows = atOpenPools(byPeriods(list));
  const { match, parts } = sport;
  const base = (r: ParkActivity) => baseTitle(r.title);
  if (parts) {
    return parts.map((p) => ({ id: p.id, title: p.title, rows: rowsOf(rows.filter((r) => p.match.test(base(r))), today, areaNames) })).filter((x) => x.rows.length > 0);
  }
  if (!match) {
    const [titles, sections] = sport.slug === 'veterans' ? [VETERANS_TITLES, VETERANS_SECTIONS] : [ADAPTIVE_TITLES, ADAPTIVE_SECTIONS];
    const of = (r: ParkActivity) => titles[base(r).toLowerCase()] ?? [];
    return sections.map((x) => ({ ...x, rows: rowsOf(rows.filter((r) => of(r).includes(x.id)), today, areaNames) })).filter((x) => x.rows.length > 0);
  }
  const all = rowsOf(rows.filter((r) => (match.test(base(r)) || match.test(r.category ?? '')) && !sport.leave?.test(base(r))), today, areaNames);
  return KIND_SECTIONS.map((k) => ({ ...k, title: k.id === 'open' ? sport.openTitle ?? k.title : k.title, rows: all.filter((r) => r.kind === k.id) })).filter((x) => x.rows.length > 0);
}

const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** What takes place in the water: the title, or a category "Aquatics - ..." (indoor rowing is on machines). */
const inPool = (r: ParkActivity) => /\bswim(?:ming)?\b|\baquatic\b|\bwater (?:aerobics|walking|polo)\b/i.test(r.title) || /^Aquatics - (?!Rowing)/.test(r.category ?? '');
/** Weeks a session must go on after its pool opens again to be shown from then on (owner 28 Dec 2026). */
const AFTER_CLOSURE_DAYS = 7;

/** "West Pullman Pool Closed for Repairs", Jan 4 to Mar 12, stands in the list beside that pool's own swims and lessons (owner 28 Dec 2026): the days
 *  inside the closure are taken away, those before it stay, and an activity that goes on for a week or more after it is there from its first session
 *  then. The closure is read from the list itself, so without that row everything is back. */
export function atOpenPools(rows: ParkActivity[]): ParkActivity[] {
  const closures = rows.filter((r) => /\bpool closed\b/i.test(r.title)).map((c) => ({ at: c.location_facility, from: c.start_date.slice(0, 10), to: c.end_date.slice(0, 10) }));
  return closures.reduce((list, c) => list.flatMap((r) => {
    const first = r.start_date.slice(0, 10), end = r.end_date.slice(0, 10);
    if (r.location_facility !== c.at || !inPool(r) || end < c.from || first > c.to) return [r];
    const s = parseSchedule(r.date_notes), out: ParkActivity[] = [];
    const between = (a: string, b: string) => {
      const [x, y] = s && a <= b ? [session(s, a, b, 1), session(s, a, b, -1)] : [null, null];
      if (x && y) out.push({ ...r, start_date: x + r.start_date.slice(10), end_date: y + r.end_date.slice(10) });
    };
    if (first < c.from) between(first, addDays(c.from, -1));
    if (end >= addDays(c.to, AFTER_CLOSURE_DAYS)) between(addDays(c.to, 1), end);
    return out;
  }), rows);
}

/** Titles for people with disabilities that nobody has read yet: not on /sports/adaptive/ until they are in ADAPTIVE_TITLES. */
export const unreadAdaptive = (rows: ParkActivity[]): string[] =>
  [...new Set(rows.map((r) => baseTitle(r.title)).filter((t) => ADAPTIVE_WORDS.test(t) && !Object.hasOwn(ADAPTIVE_TITLES, t.toLowerCase())))].sort();

/** Places the site names that no page shows with a point: unclear ones ("see Details"), and new ones in plain words. For the build log. */
export const unreadPlaces = (rows: ParkActivity[]): string[] => rows.filter((r) => { const o = offsiteOf(r); return o && locationOf(r) && !placeOf(locationOf(r)!).place?.split(', and ').every((p) => VENUES.some((v) => v.shown === p)) && !Object.hasOwn(PLACE_OF_ID, r.activity_id); })
  .map((r) => `${r.activity_id} ${locationOf(r)}`).sort();

/** As unreadAdaptive, for /sports/veterans/ and VETERANS_TITLES. */
export const unreadVeterans = (rows: ParkActivity[]): string[] =>
  [...new Set(rows.map((r) => baseTitle(r.title)).filter((t) => VETERANS_WORDS.test(t) && !Object.hasOwn(VETERANS_TITLES, t.toLowerCase())))].sort();

/** What the title says besides the sport and the section it stands under ("Pickleball - Drills and Skills - Int. 1" -> "Drills and Skills - Int. 1"). */
export function titleBeside(title: string, sport: ParkSport): string {
  if (!sport.match) return title;
  const name = sport.name.replace(/ \(.*\)$/, '');
  const rest = title.replace(/ - Open$/, '');
  // The source writes "Table Tennis", the page "Table tennis".
  const same = rest.slice(0, name.length).toLowerCase() === name.toLowerCase(), more = rest.slice(name.length);
  return same && !more ? '' : same && more.startsWith(' - ') ? more.slice(3) : rest;
}

/** "Open Swim (Special Recreation)" -> "Open swim (Special Recreation)", as the page writes it. */
export const swimName = (title: string): string => title.replace(/\bSwim\b/, 'swim');
const SWIM_ORDER = ['open', 'adult', 'senior', 'teen', 'youth', 'parent and child', 'parent and tot', 'lap'];
const swimRank = (title: string) => { const i = SWIM_ORDER.findIndex((w) => title.toLowerCase().startsWith(w)); return i < 0 ? SWIM_ORDER.length : i; };
/** The swims of a page pool by pool (owner 28 Dec 2026): each pool once, by name, with every session of it, open swim first and lap swim last. */
export function poolsOf(sections: ParkSection[]): { pool: ParkCard; swims: ParkCard[] }[] {
  const pools = new Map<string, ParkCard[]>();
  for (const c of sections.flatMap((s) => cardsOf(s.rows))) pools.set(c.park, [...(pools.get(c.park) ?? []), c]);
  return [...pools].sort(([a], [b]) => a.localeCompare(b)).map(([, cards]) => {
    const swims = [...cards].sort((a, b) => swimRank(a.title) - swimRank(b.title) || a.title.localeCompare(b.title) || (a.age ?? '').localeCompare(b.age ?? ''));
    return { pool: { ...swims[0], last: swims.map((c) => c.last).sort().at(-1)!, ages: [...new Set(swims.flatMap((c) => c.ages))] }, swims };
  });
}

/** The parks of one area per sport, for its page (/area/<slug>/): "Pickleball: Horner Park, Revere Park"; not a park that only runs it (offsiteOf). */
export function parkSportsInArea(rows: ParkActivity[], areaSlug: string, today: string): { slug: string; name: string; parks: string[] }[] {
  const mine = atOpenPools(byPeriods(rows)).filter((r) => r.area === areaSlug && !offsiteOf(r));
  return PARK_SPORTS.map((s) => ({ slug: s.slug, name: s.name, parks: [...new Set(sectionsOf(s, mine, today, new Map()).flatMap((x) => x.rows.map((r) => r.park)))].sort() }))
    .filter((s) => s.parks.length > 0);
}
