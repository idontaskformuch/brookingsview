/** New Year's Eve in the streets, per town (owner 24 Dec 2026: fireworks, bridges, free transit, "bara från officiell källa"): what the
 *  organizers' own pages say for this season, and what they say we could not read, as a link to check. Shown on /new-year/ only in the
 *  season it is written for. Resident question: where are the fireworks at midnight, and how do I get there and home?
 *
 *  - `events`: free or public things that night, at the top of the evening's list. `travel`: bridges and transit, under "Check before you go".
 *  - Every row names its source and was read on `checkedOn`. www.chicago.gov answers 403 to our fetcher and is never fetched: its rows were
 *    read by the owner (message of 24 Dec 2026). navypier.org was read by our fetcher too (.claude/evidence/chicago-new-year-2026-12-24/). */
import type { Source } from '../../lib/holiday-page';

/** `fireworks`: also on the city's front page (lib/city-front.ts). */
export interface NewYearFact { label: string; text: string; source: Source; fireworks?: true }
/** A show the venue's own page says is sold out while the ticket listing does not. `title` and `venue` as Ticketmaster writes them. */
export interface SoldOut { title: string; venue: string; source: Source }
/** A New Year's Eve show with the venue's own start times ("HH:MM", town clock), where the ticket listing has others or none. It replaces any
 *  ticket listing of that night whose title holds `title`. `place`: the stage, then the area, as a row shows them. */
export interface VenueShow { title: string; place: string[]; times: string[]; source: Source }
export interface NewYearFacts { townId: string; year: number; checkedOn: string; events: NewYearFact[]; travel: NewYearFact[]; soldOut: SoldOut[]; shows: VenueShow[] }

const PIER: Source = { name: 'Navy Pier: New Year’s Eve', url: 'https://navypier.org/nye-at-navy-pier/' };

const CITY: Source = { name: 'City of Chicago: New Year’s Eve', url: 'https://www.chicago.gov/nye' };

/** Read by the owner 24 Dec 2026 (the page fills its list in the browser, so our fetcher gets it empty). The theater's page for Pandemonium says 7 PM
 *  and 10 PM too (.claude/evidence/chicago-new-year-2026-12-24/sc-show.html). */
const SECOND_CITY: Source = { name: 'The Second City', url: 'https://www.secondcity.com/show-finder?location=chicago&dates=2026-12-31' };

const CHICAGO: NewYearFacts = {
  townId: 'chicago_il', year: 2026, checkedOn: '2026-12-24',
  events: [
    { label: 'Navy Pier fireworks', text: 'Free drone and fireworks show over Lake Michigan. Starts at 11:53 PM, countdown at midnight.', fireworks: true,
      source: { name: 'Navy Pier', url: 'https://navypier.org/pier-locations/navy-pier/' } },
    { label: 'Chicago River fireworks', text: 'Free at midnight, from the bridges between Franklin Street and Columbus Drive. No ticket needed.', source: CITY, fireworks: true },
    { label: 'TV party in Crystal Gardens, Navy Pier', text: 'All tickets are gone. Live music out on the pier from 6 PM is open to everyone.', source: CITY },
  ],
  travel: [
    { label: 'Bridges', text: 'Franklin, LaSalle, Clark, Dearborn, State and Columbus are expected to close completely from 11:30 PM to 12:30 AM. One sidewalk on each closes at 4:30 PM. Times can change.', source: CITY },
    { label: 'CTA', text: 'Trains and buses are free from 10 PM to 4 AM. Buses 29, 65, 66 and 124 run extra trips on changed routes.', source: CITY },
  ],
  soldOut: [{ title: 'Whethan', venue: 'Navy Pier', source: PIER }],
  shows: [
    { title: 'Best of The Second City', place: ['The Second City', 'Lincoln Park'], times: ['15:00'], source: SECOND_CITY },
    { title: 'Pandemonium, Please Hold', place: ['The Second City: Mainstage', 'Lincoln Park'], times: ['19:00', '22:00'], source: SECOND_CITY },
    { title: 'Reality Detox: The Improv Experience', place: ['The Second City: e.t.c. Theater', 'Lincoln Park'], times: ['19:00', '22:00'], source: SECOND_CITY },
  ],
};

export const NEW_YEAR_FACTS: NewYearFacts[] = [CHICAGO];

/** The town's facts for the season that starts on Dec 31 of `year`, or null. */
export const newYearFactsFor = (townId: string, year: number): NewYearFacts | null => NEW_YEAR_FACTS.find((f) => f.townId === townId && f.year === year) ?? null;
