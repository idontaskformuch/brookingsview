/** New Year's Eve in the streets, per town (owner 24 Dec 2026: fireworks, bridges, free transit, "bara från officiell källa"): what the
 *  organizers' own pages say for this season, and what they say we could not read, as a link to check. Shown on /new-year/ only in the
 *  season it is written for. Resident question: where are the fireworks at midnight, and how do I get there and home?
 *
 *  - `facts`: read on the source's own page on `checkedOn`; the evidence file is named in the comment.
 *  - `check`: the official page we may not fetch (www.chicago.gov answers 403) or that had no text for this year yet. Never a claim
 *    about this year. A row moves to `facts` when the owner confirms its text. */
import type { Source } from '../../lib/holiday-page';

export interface NewYearFact { label: string; text: string; source: Source }
export interface NewYearCheck { label: string; text: string; link: Source }
/** A show the venue's own page says is sold out while the ticket listing does not. `title` and `venue` as Ticketmaster writes them. */
export interface SoldOut { title: string; venue: string; source: Source }
export interface NewYearFacts { townId: string; year: number; checkedOn: string; facts: NewYearFact[]; check: NewYearCheck[]; soldOut: SoldOut[] }

const PIER: Source = { name: 'Navy Pier: New Year’s Eve', url: 'https://navypier.org/nye-at-navy-pier/' };

// Evidence: .claude/evidence/chicago-new-year-2026-12-24/ (navypier-nye.html, navypier-show.html, cta-*.html).
const CHICAGO: NewYearFacts = {
  townId: 'chicago_il', year: 2026, checkedOn: '2026-12-24',
  facts: [
    { label: 'Fireworks at Navy Pier', text: 'Free on the lakefront: a drone show at 11:53 PM, then fireworks at midnight. The Pier says to arrive early for a good spot.',
      source: { name: 'Navy Pier: drone and fireworks show', url: 'https://navypier.org/pier-events/new-years-eve-fireworks/' } },
    { label: 'Televised show at Navy Pier', text: 'All tickets for the live show in Crystal Gardens are claimed. It is shown on screens around the Pier.', source: PIER },
  ],
  check: [
    { label: 'Chicago River fireworks and closed bridges', text: 'The City lists this year’s fireworks, street and bridge closures on its New Year’s Eve page.',
      link: { name: 'City of Chicago: New Year’s Eve', url: 'https://www.chicago.gov/nye' } },
    // CTA press releases of 28 Dec 2023, 26 Dec 2024 and 24 Dec 2025: free rides 10 p.m. to 4 a.m. No 2026 release on 24 Dec.
    { label: 'Free CTA rides', text: 'Trains and buses were free from 10 PM to 4 AM in 2023, 2024 and 2025. Check this year’s hours before you go.',
      link: { name: 'CTA', url: 'https://www.transitchicago.com/' } },
  ],
  soldOut: [{ title: 'Whethan', venue: 'Navy Pier', source: PIER }],
};

export const NEW_YEAR_FACTS: NewYearFacts[] = [CHICAGO];

/** The town's facts for the season that starts on Dec 31 of `year`, or null. */
export const newYearFactsFor = (townId: string, year: number): NewYearFacts | null => NEW_YEAR_FACTS.find((f) => f.townId === townId && f.year === year) ?? null;
