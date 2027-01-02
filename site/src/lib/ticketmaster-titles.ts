/** What a Ticketmaster title says besides the show (owner 25 Dec 2026, /whats-on/): characters the source lost, "SOLD OUT", and the words for a
 *  kind of ticket. Pure over the title; the only caller that changes a listing is lib/ticketmaster.ts normalizeTicketmasterRaw. */

/** Titles the source itself sends with broken characters, each corrected by hand (owner 25 Dec 2026: a correction for that title, never a general
 *  guess). The stored rows hold other accents intact ("Mariachi Herencia de México"), so the loss is not ours. The key is the title exactly as
 *  sent, spaces folded. Sources, .claude/evidence/whats-on-2026-12-25/: the act's own name in the same listing's `attractions` (MANÁ, Keenan
 *  TreVon, Yousuke Yukimatsu, Rally Round The Family); chicagosymphony.org for Klaus Mäkelä. */
export const TITLE_FIXES: Record<string, string> = {
  // the clubs' own names (owner 27 Dec 2026)
  'Chicago Wolves V Wilkes-barre/scranton Penguins': 'Chicago Wolves V Wilkes-Barre/Scranton Penguins',
  'Chicago Wolves V Hartford Wolfpack': 'Chicago Wolves V Hartford Wolf Pack',
  'Chicago Wolves V Rockford Icehogs': 'Chicago Wolves V Rockford IceHogs',
  'Mozart 40 & Tchaikovsky Path??tique': 'Mozart 40 & Tchaikovsky Pathétique',
  'Hru??a Conducts Shostakovich 7': 'Hrůša Conducts Shostakovich 7',
  'M??kel??, Batiashvili & Sibelius 1': 'Mäkelä, Batiashvili & Sibelius 1',
  'M??kel?? Conducts Beethoven 9': 'Mäkelä Conducts Beethoven 9',
  'Keenan Trevonâ\u0080\u0099S Flowers After Dark Tour W/ Tba': 'Keenan Trevon’s Flowers After Dark Tour W/ Tba',
  'That 1 Guy Â\u0080\u0093 Salty Snacks Tour': 'That 1 Guy – Salty Snacks Tour',
  'Charlotte Wessels Â\u0080\u0093 the Obsession': 'Charlotte Wessels – the Obsession',
  'Anime Nightâ® Feat. Shadow Realm': 'Anime Night® Feat. Shadow Realm',
  'Swimming Paul ??? North America Tour 2027 - 18+': 'Swimming Paul – North America Tour 2027 - 18+',
  'Rally ???Round The Family - Ages 16+': 'Rally ’Round The Family - Ages 16+',
  'The Lord of the Rings: The Return of the King ??? In Concert': 'The Lord of the Rings: The Return of the King – In Concert',
  'Man?? - La Residencia - Ages 21+': 'Maná - La Residencia - Ages 21+',
  '¥ØU$UK\u0080 ¥UK1MAT$U': '¥ØU$UK€ ¥UK1MAT$U',
  'Sabaton \u0096 The Legendary Tour': 'Sabaton – The Legendary Tour',
  // The teams are not in Ticketmaster's title; NBA's own page names them (owner 2 Jan 2027).
  'NBA Manchester Game 2027': 'NBA: New Orleans Pelicans v San Antonio Spurs',
};

/** Ticketmaster's own data sometimes carries "?" where a character was lost on their side ("Tim Burton???s The Nightmare Before
 *  Christmas"; seen live 2026-10-29, Q3 on /tonight). Only the one known pattern is repaired (a lost apostrophe inside a contraction), and
 *  the titles in TITLE_FIXES; every other character is left exactly as the source has it (owner 2026-10-29: never remove characters). Also
 *  collapses the CR/LF the feed puts inside titles. */
export function cleanTicketmasterTitle(name: string): string {
  const t = name.replace(/\s+/g, ' ').trim();
  return Object.hasOwn(TITLE_FIXES, t) ? TITLE_FIXES[t] : t.replace(/(\w)\?{2,}(s|t|re|ve|ll|d|m)\b/gi, '$1’$2');
}

export const isFixedTitle = (name: string): boolean => Object.hasOwn(TITLE_FIXES, name.replace(/\s+/g, ' ').trim());

/** A cleaned title that still has lost characters ("Path??tique") or bytes no text has (U+0080 to U+009F): the build log names it, so that it
 *  gets its own line in TITLE_FIXES. */
export const hasLostCharacters = (title: string): boolean => /\w\?\?+\w|\s\?\?\?\s|[\u0080-\u009f]/.test(title);

/** "SOLD OUT" as the source marks it in a title: "*SOLD OUT* Earlybirds Club", "SOLD OUT - Dan and Peggy Reeder", "SOLD OUT: Android Paranoid".
 *  Only with its asterisks, brackets, dash or colon: a show called "Sold Out Comedy" keeps its name. */
const MARKED = String.raw`(?:\*+\s*sold[ -]?out!*\s*\*+|\(\s*sold[ -]?out!*\s*\)|\[\s*sold[ -]?out!*\s*\])`;
const SOLD_OUT_FIRST = new RegExp(String.raw`^(?:${MARKED}\s*[:\-–—]?|sold[ -]?out!*\s*[:\-–—])\s*`, 'i');
const SOLD_OUT_LAST = new RegExp(String.raw`\s*(?:${MARKED}|\s[:\-–—]\s*sold[ -]?out!*)$`, 'i');
export function splitSoldOut(title: string): { title: string; soldOut: boolean } {
  const rest = title.replace(SOLD_OUT_FIRST, '').replace(SOLD_OUT_LAST, '').trim();
  return rest && rest !== title ? { title: rest, soldOut: true } : { title, soldOut: false };
}

/** Something sold beside a show, never the show itself: "MVP Court Pass (Check In By 1:30PM)", "Reggies Rooftop New Years Eve Package", "Dru Hill |
 *  Official Caesars Ticket + Hotel Packages", "The Pre-Show Speakeasy with Hazlett - *Not a Concert Ticket*", "Deacon Blue - Merch Bundle Upgrade
 *  (No Ticket Included)", "STEPS - Official VIP & Premium Ticket Experiences", "2027 National Western Stock Show Season Grounds Pass Jan 9-24",
 *  "2027 Stock Show Gift Certificates", "Manchester Storm vs Sheffield Steelers - Premium Tickets", "Toto - Venue Premium Tickets",
 *  "Rush: Official Premium Ticket & VIP Ticket & Hotel Experiences". */
const TICKET_PRODUCT = /\b(?:court|fan) pass\b|\bpackages?\b(?!\s+tour)|\breplica game ball\b|\bnot a concert ticket\b|\bno ticket included\b|\bnot include event ticket\b|\bpremium ticket experiences?\b|\bvip upgrades?\s*$|\bseason (?:grounds )?pass\b|\bgift (?:certificate|card|voucher)s?\b|[-–—:]\s*(?:venue )?premium(?: tickets?)?\s*$|\bofficial premium ticket\b/i;
export const isTicketProduct = (title: string | null | undefined): boolean => !!title && TICKET_PRODUCT.test(title);

/** One ticket for several days: "Led Zeppelin 2 - 2 Day Ticket", "Dark Star Orchestra: 2-DAY Ticket", "Kiltro (TWO-DAY TICKETS)", "Mt. Joy - 2 DAY
 *  PASS", "... 2 Day Pass (Valid 12/30 - 12/31)", "Crying at The Shed - Festival Pass", "... - FESTIVAL TICKET (WEEKEND)". */
const DAYS_TICKET = /\s*[-–—:|]?\s*\(?\s*(?:(?:\d+|two|three|four|five)\s*-?\s*day\s+(?:festival\s+)?|(?:festival|weekend)\s+)(?:pass(?:es)?|tickets?)\b\s*(?:\([^)]*\))?\s*\)?\s*$/i;
/** One day of a festival, sold as "... - Single Day Ticket": that day itself. */
const SINGLE_DAY = /\s*[-–—:|]\s*single[- ]day\s+(?:pass|ticket)s?\s*$/i;

/** The show a ticket title is about, without the ticket's words; `days` when it is one ticket for several days. */
export function ticketBase(title: string): { title: string; days: boolean } {
  const show = title.replace(DAYS_TICKET, '').trim();
  if (show && show !== title) return { title: show, days: true };
  return { title: title.replace(SINGLE_DAY, '').trim() || title, days: false };
}

/** The kinds of ticket one day of an event is sold as (owner 31 Dec 2026, Manchester), 0 = the ordinary one: "Parklife 2027 - Weekend GA" / "VIP" /
 *  "Backstage", "Creamfields 2027 - Friday - Gold", "... - 2 Day Non Camping (Friday/Saturday) Gold", "Olly Murs + Racing - County Enclosure",
 *  "Dynamo (Early Show)". Only lib/ticketmaster.ts oneRowPerDay asks, and it changes a title only when the day has the same event twice. */
const STAY = /\s*[-–—]\s*\d+ day (?:non )?camping(?:\s*\([^)]*\))?$/i;
const PLAIN_KIND = /\s*[-–—:]?\s*(?:\b(?:weekend\s+)?(?:general admission|ga|standard)|\bgrandstand & paddock|\((?:early|late) show\))$/i;
const OTHER_KIND = /\s*[-–—:]?\s*\b(?:weekend\s+)?(?:vip|backstage|gold|silver|bronze|platinum|county enclosure)$/i;
export function ticketKind(title: string): { title: string; rank: number } {
  let t = title.trim(), rank = 0;
  if (OTHER_KIND.test(t)) { t = t.replace(OTHER_KIND, ''); rank = 2; } else if (PLAIN_KIND.test(t)) { t = t.replace(PLAIN_KIND, ''); rank = 1; }
  if (STAY.test(t)) { t = t.replace(STAY, ''); rank += 3; }
  // "Creamfields 2027 - Friday": the row's own day, but only where a kind of ticket stood after it.
  if (rank > 0) t = t.replace(/\s*[-–—]\s*(?:mon|tues|wednes|thurs|fri|satur|sun)day$/i, '');
  return t.trim() ? { title: t.trim(), rank } : { title, rank: 0 };
}
/** Sold beside a festival, never the festival: its parking, lockers, souvenirs and tents. */
export const isFestivalExtra = (title: string): boolean => /[-–—].*\bparking\b|\blocker$|\bsouvenir ticket$|^pre-pitched tents\b|^(?:dreamfields|freshfields)\b/i.test(title);

/** The words of a title in any order, without "with": "NYE w/ Tinlicker (DJ Set)" and "TINLICKER (DJ SET) NYE" are the same. */
export const wordSet = (t: string): string => titleWords(t).split(' ').filter((w) => w !== 'w' && w !== 'with').sort().join(' ');

/** A seat section sold beside the show, with the hall's name first: "Paramount Theatre Club Seating: David Spade" -> "David Spade" (owner 25 Dec
 *  2026). Null for any other title. */
const SEATING = /^(?:.*\s)?club (?:level )?seating\s*[:\-–—]\s*(.+)$/i;
export const seatingShow = (title: string): string | null => SEATING.exec(title)?.[1].trim() ?? null;

/** "MOVED TO <venue>" in a title, before or after the show (owner 25 Dec 2026): "MOVED TO ARAGON BALLROOM - SAINT LEVANT - AFANDI WORLD TOUR",
 *  "Elder - Moved to Oriental Theater", "Mayday Parade - MOVED TO THE SALT SHED OUTDOORS (FAIRGROUNDS)". Null without its dash, colon or
 *  bracket: a show may be called "Moved to Tears". */
const MOVED_FIRST = /^moved to (.+?)\s*(?:\s[-–—|]|:)\s+(.+)$/i;
const MOVED_LAST = /^(.+?)\s*(?:\s[-–—|]|:)\s+moved to (.+)$/i;
const MOVED_BRACKET = /^(.+?)\s*[([]\s*moved to (.+)[)\]]$/i;
export function movedTo(title: string): { title: string; venue: string } | null {
  const first = MOVED_FIRST.exec(title);
  if (first) return { title: first[2].trim(), venue: first[1].trim() };
  const last = MOVED_BRACKET.exec(title) ?? MOVED_LAST.exec(title);
  return last && { title: last[1].trim(), venue: last[2].trim() };
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
/** The listing's own date, and time, after a dash at the end of the title: "PRCA Pro Rodeo - Thur. Jan. 14 7pm", "CO v the World Rodeo Finals- Sat.
 *  Jan. 9 8pm", "Grounds Admission - Sat. Jan. 9". */
const OWN_DATE = new RegExp(String.raw`\s*[-–—]\s*(?:(${WEEKDAYS.join('|')})[a-z]*\.?,?\s+)?(${MONTHS.join('|')})[a-z]*\.?\s+(\d{1,2})(?:,?\s+(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\.?)?$`, 'i');

/** A title without the date and time its row already says (owner 25 Dec 2026, the National Western Stock Show). Only when they ARE the listing's
 *  own: another date or time in a title says something the row does not, and stays. */
export function withoutOwnDate(title: string, localDate: string | null | undefined, localTime: string | null | undefined): string {
  const m = OWN_DATE.exec(title);
  if (!m || !m.index || !localDate) return title;
  const [, weekday, month, day, hour, minute, half] = m;
  const date = new Date(`${localDate}T12:00:00Z`);
  if (date.getUTCMonth() !== MONTHS.indexOf(month.toLowerCase()) || date.getUTCDate() !== Number(day)) return title;
  if (weekday && WEEKDAYS[date.getUTCDay()] !== weekday.toLowerCase()) return title;
  if (hour) {
    const at = `${String((Number(hour) % 12) + (half.toLowerCase() === 'p' ? 12 : 0)).padStart(2, '0')}:${minute ?? '00'}`;
    if (localTime?.slice(0, 5) !== at) return title;
  }
  return title.slice(0, m.index).trim();
}

/** "Grounds Admission" names no event: the seller's own name for it goes first, without its sponsor (owner 25 Dec 2026): "National Western Stock
 *  Show presented by CommonSpirit Health" -> "National Western Stock Show: Grounds Admission". */
export function withEventName(title: string, attraction: string | null | undefined): string {
  const event = attraction?.replace(/\s+presented by\s.*$/i, '').trim();
  return event && /^grounds admission\b/i.test(title) ? `${event}: ${title}` : title;
}

/** An age limit after a title: "3BallMTY (18+ Event)", "Greensky Bluegrass - Ages 16+", "Chad Daniels - Ages: 21+". */
export const hasAgeNote = (title: string): boolean => /(?:\(\d{2}\+[^)]*\)|[-–—]\s*(?:ages:?\s*)?\d{2}\+)\s*$/i.test(title);

/** A title as plain words, for comparing two listings. */
export const titleWords = (t: string): string =>
  t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** One title is the other, or the other's first words ("Jess Williamson" and "Jess Williamson with Riley Downing"). */
export function sameOrPrefix(a: string, b: string): boolean {
  const [x, y] = [titleWords(a), titleWords(b)].sort((p, q) => p.length - q.length);
  return !!x && (x === y || y.startsWith(`${x} `));
}

/** "Free" only when the source says the show is (owner 25 Dec 2026): FitzGerald's writes "FREE SHOW!" or "FREE!" in its text. A price of 0 says
 *  nothing: SPACE and Thalia Hall send 0 for shows with paid tickets and for sold-out ones. */
export const saysFree = (text: string): boolean => /\bFREE(?: SHOW)?!/.test(text) || /\bfree (?:show|admission)\b(?!\s+(?:for|with|until|before|if))/i.test(text);
