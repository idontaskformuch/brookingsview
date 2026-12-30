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
import { rangeLabel, rowDate } from './public-holidays';

/** A row as stored (all values are the source's text). */
export interface ParkActivity {
  activity_id: string; type: string; title: string; category?: string; activity_type?: string; age_range?: string; fee?: string;
  start_date: string; end_date: string; date_notes?: string; location_facility?: string; address?: string; zip?: string;
  latitude?: string; longitude?: string; url: string; area?: string;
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
  period: string;
  /** "Jan 18, Feb 15": canceled dates from today on. */
  off: string;
  fee: string | null; url: string;
  /** The next session and the last one that is not canceled (YYYY-MM-DD). */
  next: string; last: string;
  /** When the next session starts ("09:30"; '' when the sentence has another form), and the hours of a single day ("5–7 PM"; null otherwise). */
  start: string; dayHours: string | null;
}

/** `place`: name and address as shown, null when nobody has confirmed it. A point only for one confirmed place. */
export interface Offsite { place: string | null; lat: number | null; lon: number | null }
/** Read by the owner on the registration site, 30 Dec 2026, by activity_id; points from OpenStreetMap the same day. 595904 has two places, so no point. */
export const CONFIRMED_PLACES: Record<string, Offsite & { place: string }> = {
  594535: { place: 'Lawn Lanes, 6750 S. Pulaski Rd, 60629', lat: 41.7701, lon: -87.7229 },
  597015: { place: 'Waveland Bowl, 3700 N. Western Ave., 60618', lat: 41.949, lon: -87.6888 },
  594528: { place: 'Waveland Bowl, 3700 N. Western Ave., 60618', lat: 41.949, lon: -87.6888 },
  626391: { place: 'Wintrust Sports Complex, 5499 W. 65th St., Bedford Park', lat: 41.7732, lon: -87.7593 },
  595904: { place: 'Wintrust Sports Complex, 5499 W. 65th St., Bedford Park, and Hope Student Athletic Center, 2641 W. Harrison St., Chicago', lat: null, lon: null },
};
/** The list gives the park that runs an activity, the registration site another "Activity location" for every bowling class and Special Olympics
 *  Sports League (owner 30 Dec 2026): the park's address, area, ZIP code and point are then not the activity's. 598955 has bowling only in its title. */
export function offsiteOf(r: ParkActivity): Offsite | null {
  if (r.category !== 'Sports - Bowling' && !/\bbowling\b|\bspecial olympics sports league\b/i.test(r.title)) return null;
  return CONFIRMED_PLACES[r.activity_id] ?? { place: null, lat: null, lon: null };
}

/** `match`: the title or the category; without it the titles are read by hand (ADAPTIVE_TITLES, VETERANS_TITLES). `parts`: the page's sections by title, not by kind.
 *  `leave`: titles left out all the same. `what`: the page's description after the sport's name. */
export interface ParkSport { slug: string; name: string; h1: string; match?: RegExp;
  parts?: { id: string; title: string; match: RegExp }[]; leave?: RegExp; what?: string; /** Heading of the open rows, "Open play" when not set. */ openTitle?: string }
/** The sports with a page, in the order of the list on /sports/. */
export const PARK_SPORTS: ParkSport[] = [
  { slug: 'adaptive', name: 'Adaptive sports', h1: 'Adaptive sports in Chicago' },
  { slug: 'veterans', name: 'Sports for veterans', h1: 'Sports for veterans in Chicago parks', what: 'archery, boxing, rowing, water aerobics, yoga and more, with days, times and the link to register' },
  { slug: 'pickleball', name: 'Pickleball', h1: 'Pickleball in Chicago parks', match: /\bpickleball\b/i },
  { slug: 'table-tennis', name: 'Table tennis (ping pong)', h1: 'Table tennis (ping pong) in Chicago parks', match: /\btable tennis\b/i },
  { slug: 'badminton', name: 'Badminton', h1: 'Badminton in Chicago parks', match: /\bbadminton\b/i },
  { slug: 'volleyball', name: 'Volleyball', h1: 'Volleyball in Chicago parks', match: /\bvolleyball\b/i, leave: /\bpartnership\b/i, what: 'open play, classes and leagues by park, with days, times, ages, prices and the link to register' },
  { slug: 'floor-hockey', name: 'Floor hockey', h1: 'Floor hockey in Chicago parks', match: /\bfloor hockey\b/i, what: 'open play, classes and leagues by park, with days, times, ages, prices and the link to register' },
  { slug: 'open-swim', name: 'Open swim and lap swim', h1: 'Open swim and lap swim in Chicago parks', what: 'open swim and lap swim by pool, with days, times, ages, prices and the link to register',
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
 *  the title without " at <park>", in lower case. */
export const ADAPTIVE_TITLES: Record<string, string[]> = {
  'adult wheelchair basketball': ['wheelchair-basketball'],
  'youth wheelchair basketball': ['wheelchair-basketball'],
  'sled hockey season (adaptive)': ['sled-hockey'],
  'adaptive goalball (blind-vi)': ['goalball'],
  'adaptive pickleball': ['pickleball'],
  'adult beginner pickleball pilot (deaf & hoh)': ['pickleball'],
  'pickleball (deaf & hoh)': ['pickleball'],
  'pickleball league (deaf & hoh)': ['pickleball'],
  'adaptive fitness and swimming': ['swimming'],
  'adult swim (special rec)': ['swimming'],
  'aquatic exercise (deaf & hoh)': ['swimming'],
  'aquatic exercise (special rec)': ['swimming'],
  'fitness and swimming (special rec)': ['swimming'],
  'learn to swim (special rec)': ['swimming'],
  'open swim (special rec)': ['swimming'],
  'parent and child swim (special rec)': ['swimming'],
  'special olympics family learn to swim': ['swimming'],
  'special olympics swim team': ['swimming'],
  'special olympics swimming': ['swimming'],
  'special olympics swimming (special rec)': ['swimming'],
  'special recreation parent & child swim': ['swimming'],
  'swim team (special rec)': ['swimming'],
  'swimming (special rec)': ['swimming'],
  'swimming/special olympics seasonal sports': ['swimming'],
  'adaptive archery': ['archery'],
  'adaptive archery (blind-vi)': ['archery'],
  'youth archery (deaf & hoh)': ['archery'],
  'special olympics snowshoeing and archery': ['snowshoeing', 'archery'],
  'deaf & hoh basketball': ['basketball'],
  'special olympics basketball': ['basketball'],
  'youth basketball & volleyball (deaf & hoh)': ['basketball', 'volleyball'],
  'bowling (deaf & hoh, blind-vi)': ['bowling'],
  'bowling (special rec)': ['bowling'],
  'bowling beginner and intermediate (special rec)': ['bowling'],
  'bowling/seasonal sports (special rec)': ['bowling'],
  'special olympics bowling': ['bowling'],
  'special olympics bowling and barre sculpt': ['bowling'],
  'adaptive/veterans rock climbing': ['climbing'],
  'adult low-impact cardio exercise (deaf & hoh)': ['fitness'],
  'fitness (special rec)': ['fitness'],
  'fitness & nutrition (special rec)': ['fitness'],
  'spin #1 (special rec)': ['fitness'],
  'spin #2 (special rec)': ['fitness'],
  'yoga & movement (special rec)': ['fitness'],
  'zumba (special rec)': ['fitness'],
  'zumba #1 (special rec)': ['fitness'],
  'zumba # 2 (special rec)': ['fitness'],
  'gymnastics (special rec)': ['gymnastics'],
  'gymnastics team (special rec)': ['gymnastics'],
  'special olympics tiny tot tumbling': ['gymnastics'],
  'powerlifting (special rec)': ['powerlifting'],
  'special olympics powerlifting': ['powerlifting'],
  'special olympics snowshoes': ['snowshoeing'],
  'special olympics track and field': ['track'],
  'special olympics volleyball': ['volleyball'],
  'teen volleyball (deaf & hoh)': ['volleyball'],
  'walking club (special rec)': ['walking'],
  'adult sports (deaf & hoh)': ['several'],
  'teen sports (deaf & hoh)': ['several'],
  'leisure sport & recreation (special rec)': ['several'],
  'seasonal sports (special rec)': ['several'],
  'special olympics future athletes': ['several'],
  'special olympics seasonal sports': ['several'],
  'special olympics seasonal sports - spring': ['several'],
  'special olympics seasonal sports - winter': ['several'],
  'special olympics seasonal sports and gameshow': ['several'],
  'special olympics sports league': ['several'],
  'special olympics sports league (special rec)': ['several'],
  'special olympics sports league and leisure ed': ['several'],
  'special olympics young athletes (special rec)': ['several'],
  // A year package: its Winter and Spring seasons are rows of their own.
  'special olympics seasonal sports - fws': [],
  // Not a sport: clubs, crafts, cooking, daily living, games, after-school care, outings.
  'adult adventure club (special rec)': [], 'adult leadership club (special rec)': [], 'adult social club (special rec)': [],
  'arts & crafts (deaf & hoh, blind-vi)': [], 'arts & crafts (special rec)': [], 'arts & leisure (special rec)': [],
  'ceramics (deaf & hoh, blind-vi)': [], 'cooking (special rec)': [], 'daily living skills (special rec)': [],
  'deaf & hoh social outing to restaurant': [], 'deaf & hard of hearing winter break extravaganza': [], 'deaf kids code partnership (deaf & hoh)': [],
  'dinner and a movie (special rec)': [], 'dinner w/ friends (special rec)': [], 'family asl class (deaf & hoh)': [],
  'fun & games (special rec)': [], 'fun and games (special rec)': [], 'leisure ed (special rec) - fall winter spr': [],
  'leisure ed (special rec) - spring': [], 'leisure ed (special rec) - winter': [], 'leisure education (special rec)': [],
  'music & board games (special rec)': [], 'music and movement (special rec)': [], 'out of school program (special rec)': [],
  'park kids (spec rec) - fall winter spring': [], 'park kids (spec rec) - spring': [], 'park kids (spec rec) - winter': [],
  "post new year's eve party (special rec)": [], 'social club (special rec)': [], 'super saturdays (deaf & hoh)': [],
  'super saturdays (special rec)': [], 'teen club (deaf & hoh)': [], 'teen leadership club (deaf & hoh)': [],
  'young adult social club (special rec)': [],
};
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
export function slotWords(slots: Slot[]): string {
  const byDay = new Map<number, string[]>();
  for (const s of [...slots].sort((a, b) => mondayFirst(a.weekday) - mondayFirst(b.weekday) || a.from.localeCompare(b.from))) {
    const t = timesCompact(s.from, s.to, 'us');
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
  const fee = num(r.fee);
  const off = (s?.except ?? []).filter((d) => d >= from && d <= end && s!.slots.some((x) => x.weekday === weekdayOf(d)));
  const { age, ages } = ageOf(r.age_range);
  const offsite = offsiteOf(r);
  const dayHours = first === end ? listed(s!.slots.map((x) => timesCompact(x.from, x.to, 'us'))) : null;
  return {
    id: r.activity_id, title: shownTitle(title), park: r.location_facility ? parkName(r.location_facility) : r.title.replace(/\s+/g, ' ').trim().slice(title.length + 4),
    offsite, ...(offsite ? { area: null, address: null, zip: null, lat: offsite.lat, lon: offsite.lon }
      : { area: r.area ? areaNames.get(r.area) ?? null : null, address: r.address ? shownAddress(r.address) : null, zip: r.zip ?? null, lat: num(r.latitude), lon: num(r.longitude) }),
    kind: kindOf(r, title), league: LEAGUE_TYPES[r.activity_type ?? ''] ?? null, age, ages,
    when: first === end ? `${rowDate(first, 'en-US')}, ${dayHours}`
      : s ? slotWords(s.slots) : (r.date_notes ?? '').replace(/\s+/g, ' ').replace(/^From \w+ \d+, \d{4} to \w+ \d+, \d{4}\s*/, '').trim(),
    period: first === end ? '' : rangeLabel(first, end, 'en-US'),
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

function linesOf(rows: ParkSportRow[]): SessionLine[] {
  const seen = new Set<string>(), lines = new Map<string, SessionLine>();
  for (const r of [...rows].sort((a, b) => a.next.localeCompare(b.next) || a.start.localeCompare(b.start) || a.id.localeCompare(b.id))) {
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
  const rows = atOpenPools(list);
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
  const mine = atOpenPools(rows).filter((r) => r.area === areaSlug && !offsiteOf(r));
  return PARK_SPORTS.map((s) => ({ slug: s.slug, name: s.name, parks: [...new Set(sectionsOf(s, mine, today, new Map()).flatMap((x) => x.rows.map((r) => r.park)))].sort() }))
    .filter((s) => s.parks.length > 0);
}
