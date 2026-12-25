/** THE category of an event (owner 2026-11-26 (8): one category function for every page). One of the library's categories (colour + icon),
 *  or null. Order: the source's own category (a calendar's label, Ticketmaster's segment and genre, SDSU's category), then the title, and
 *  the venue's name only as a last resort. Riverside Christmas Market (Glasgow Life, "Museums & exhibitions") is Arts on every page; before,
 *  /events/ said Food & drink (title and label read as one string) and /this-week/ Arts (title, venue and label, other rules).
 *  Rule-based and deliberately conservative: a miss shows a neutral row, a wrong guess would colour a row with a meaning it does not have
 *  (principle 6). The story text is never read. */
import type { Category } from './ui/ui-helpers';

/** Alternatives (regex fragments, plural written out where it is wanted) -> one word-bounded pattern. "game" stays singular on purpose: "Table Top
 *  Role Playing Games Club" is not sport. */
const words = (alts: string[]) => new RegExp(String.raw`\b(?:${alts.join('|')})\b`, 'i');

const RULES: Array<[Category, RegExp]> = [
  // "board" alone is a game, not a body ("Board Games More Games" was filed as civic): it needs "board meeting" / "board of ...".
  ['civic', words(['council', 'commissions?', 'committees?', 'board meetings?', 'board of', 'hearings?', 'city hall', 'public meetings?', 'town hall', 'elections?', 'voting', 'ballots?'])],
  ['sports', words(['game', 'match(?:es)?', 'football', 'basketball', 'volleyball', 'soccer', 'baseball', 'hockey', 'tournaments?', '5k', '10k', 'marathons?', 'races?', 'run/walk', 'swim', 'golf', 'pickleball', 'jackrabbits', 'rugby', 'athletics', 'sports?'])],
  ['music', words(['celtic connections', 'concerts?', 'choirs?', 'bands?', 'orchestras?', 'symphon(?:y|ies)', 'jazz', 'music', 'musical', 'recitals?', 'singers?', 'songwriters?', 'gigs?', 'live music', 'djs?', 'carols?'])],
  ['nightlife', words(['comedy', 'stand-?up', 'karaoke', 'open mic', 'trivia', 'pub quiz', 'club nights?', 'bingo', 'drag'])],
  // Food before family (the week page's rule since 2026-10-23, now everyone's): "American Legion Family Breakfast" is a breakfast.
  ['food', words(['farmers? market', 'markets?', 'tastings?', 'dinners?', 'breakfasts?', 'brunch', 'lunch', 'suppers?', 'food', 'brew', 'beer', 'wine', 'cooking', 'bake', 'bbq', 'potlucks?', 'pancake', 'chili'])],
  ['family', words(['kids?', 'children', 'toddlers?', 'preschool', 'storytime', 'story time', 'famil(?:y|ies)', 'youth', 'teens?', 'tweens?', 'bab(?:y|ies)'])],
  ['arts', words(['arts?', 'theatre', 'theater', 'galler(?:y|ies)', 'exhibits?', 'exhibitions?', 'films?', 'movies?', 'screenings?', 'crafts?', 'painting', 'pottery', 'dance', 'ballet', 'poetry', 'reading', 'books?', 'authors?', 'museums?', 'workshops?'])],
];

/** Ticketmaster's segments (Discovery API classifications) read as they are: no keyword guess needed. "Miscellaneous"/"Undefined": none. */
const SEGMENT: Record<string, Category> = { music: 'music', sports: 'sports', 'arts & theatre': 'arts', film: 'arts' };

/** The category one text names, by the rules above in their order; null when none matches. */
export function categoryOfText(text: string | null | undefined): Category | null {
  const t = (text ?? '').trim();
  if (!t) return null;
  for (const [cat, re] of RULES) if (re.test(t)) return cat;
  return null;
}

export interface CategoryInput {
  /** The source's own labels, in order (Ticketmaster: segment, then genre -- "Dance/Electronic" under Music is music; a calendar: its category). */
  source?: (string | null | undefined)[];
  title: string;
  /** The venue's name: read only when neither the source nor the title says anything. */
  venue?: string | null;
}

/** A New Year party filed as sport (owner 23 Dec 2026): Ticketmaster has "Tartan Noir - Hogmanay at The Polo Lounge & Riding Room" as segment
 *  Sports, genre Miscellaneous. Real sport carries that pair too (Chicago Dogs, darts at the Hydro), so only a title that names the night
 *  and no contest is moved. */
export const NEW_YEAR_PARTY_RE = /\b(?:hogmanay|new year['’]?s? eve|nye)\b/i;
const CONTEST_RE = /\b(?:vs?|versus|race|run|match|game|cup|league|championships?|tournament|hockey|football|rugby|darts|racing)\b/i;
function isMislabelledParty(source: (string | null | undefined)[], title: string): boolean {
  const [segment, genre] = source.map((s) => (s ?? '').trim().toLowerCase());
  return segment === 'sports' && ['', 'miscellaneous', 'undefined'].includes(genre ?? '') && NEW_YEAR_PARTY_RE.test(title) && !CONTEST_RE.test(title);
}

/** "A Christmas Carol" is Dickens's story, a play or a film, not carol singing (Goodman Theatre, Chicago, segment Miscellaneous, genre Holiday,
 *  was filed as Music; found 23 Dec 2026). "A Christmas Carol Service" and "... Concert" stay with the title rules. */
const CHRISTMAS_CAROL_RE = /\ba\s+(?:[\w'’]+\s+)?christmas\s+carol\b(?!\s+(?:service|concert|sing))/i;

/** A label that names a whole department, not the event: Glasgow Life files "Celtic Connections proudly presents the TMSA House of Song" under
 *  "Sport & leisure" (owner 26 Dec 2026). The title goes first; the label only speaks for a title that says nothing. */
const BROAD_LABEL = /^sports?\s*(?:&|and)\s*leisure$/i;

/** The one category function (see the module comment for the order). */
export function categorize({ source = [], title, venue = null }: CategoryInput): Category | null {
  if (isMislabelledParty(source, title)) return 'nightlife';
  for (const s of source) {
    const label = (s ?? '').trim();
    if (!label) continue;
    const bySegment = SEGMENT[label.toLowerCase()];
    if (bySegment) return bySegment;
    const byLabel = (BROAD_LABEL.test(label) ? categoryOfText(title) : null) ?? categoryOfText(label);
    if (byLabel) return byLabel;
  }
  if (CHRISTMAS_CAROL_RE.test(title)) return 'arts';
  return categoryOfText(title) ?? categoryOfText(venue);
}

/** Title plus one source label: the form most callers had. Same order as categorize (the label first). */
export function categoryOfEvent(title: string, sourceCategory?: string | null, venue?: string | null): Category | null {
  return categorize({ source: [sourceCategory], title, venue });
}
