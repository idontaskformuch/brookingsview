/** A short line under a place's hours, in the town's own words or pointing to the town's own notice (owner 2026-12-17,
 *  .claude/specs/broomfield-manual-hours-2026-12-16.md points 2 and 3). It answers "will it be open over the holidays?"
 *  where the source gives no dates we may state.
 *
 *  City offices: the city's "Holiday Closures" news item lists the dates, but that page is llm_excluded (robots.txt names AI
 *  crawlers), so its content is never read or restated here: the line only links to it. Shown through `until` (YYYY-MM-DD,
 *  the town's calendar date at build); the item's address changes each year, so a new season needs a new entry.
 *  Depot Museum: its page says "Open Saturdays, 11 a.m. to 4 p.m. except on holidays" (broomfield.org/3515, read 2026-12-16),
 *  with no dates, so no exception rows: the note stands with the weekly hours. */
export interface HoursNotice {
  text: string;
  link?: { label: string; url: string };
  /** Last day the line is shown; none = always. */
  until?: string;
}

const BROOMFIELD_HOLIDAYS_2026: HoursNotice = {
  text: 'Hours may change over the holidays.',
  link: { label: "See the city's holiday closures notice", url: 'https://www.broomfield.org/CivicAlerts.aspx?AID=3155' },
  until: '2027-01-02',
};

export const HOURS_NOTICES: Record<string, Record<string, HoursNotice>> = {
  broomfield_co: {
    'broomfield-court-services': BROOMFIELD_HOLIDAYS_2026,
    'broomfield-health-human-services': BROOMFIELD_HOLIDAYS_2026,
    'broomfield-police-department': BROOMFIELD_HOLIDAYS_2026,
    'broomfield-workforce-center': BROOMFIELD_HOLIDAYS_2026,
    library: BROOMFIELD_HOLIDAYS_2026,
    'broomfield-recycling-center': BROOMFIELD_HOLIDAYS_2026,
    'broomfield-depot-museum': { text: 'Closed on holidays.' },
  },
};

/** The line for this place on `isoDate`, or null. */
export function hoursNotice(townId: string, slug: string, isoDate: string): HoursNotice | null {
  const n = HOURS_NOTICES[townId]?.[slug];
  return n && (!n.until || isoDate <= n.until) ? n : null;
}
