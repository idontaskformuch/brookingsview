/** New Year's Eve in the streets, per town (owner 24 Dec 2026: fireworks, bridges, free transit, "bara från officiell källa"): what the
 *  organizers' own pages say for this season, and what they say we could not read, as a link to check. Shown on /new-year/ only in the
 *  season it is written for. Resident question: where are the fireworks at midnight, and how do I get there and home?
 *
 *  - `events`: free or public things that night, at the top of the evening's list. `travel`: bridges and transit, under "Check before you go".
 *  - Every row names its source and was read on `checkedOn`. www.chicago.gov answers 403 to our fetcher and is never fetched: its rows were
 *    read by the owner (messages of 24 and 26 Dec 2026). metra.com refuses our fetcher too (robots.txt 403): read by the owner 26 Dec 2026. navypier.org was read by our fetcher too (.claude/evidence/chicago-new-year-2026-12-24/), and so were
 *    transitchicago.com and pacebus.com (29 Dec 2026, .claude/evidence/new-year-2026-12-29/). */
import type { Source } from '../../lib/holiday-page';

/** `fireworks`: also on the city's front page (lib/city-front.ts). */
/** `more`: a page of ours on the same thing, linked only in a build that has it. */
export interface NewYearFact { label: string; text: string; source: Source; fireworks?: true; more?: { label: string; href: '/open-late/' } }
/** A show the venue's own page says is sold out while the ticket listing does not. `title` and `venue` as Ticketmaster writes them. */
export interface SoldOut { title: string; venue: string; source: Source }
/** A New Year's Eve show with the venue's own start times ("HH:MM", town clock), where the ticket listing has others or none. It replaces any
 *  ticket listing of that night whose title holds `title`, on every page (lib/venue-shows.ts). `stage`: the venue as a row shows it; the area comes from the point. */
export interface VenueShow { title: string; stage: string; at: VenuePoint; times: string[]; source: Source }
export interface VenuePoint { address: string; city: string; state: string; zip: string; lat: number; lon: number }
export interface NewYearFacts { townId: string; year: number; checkedOn: string; events: NewYearFact[]; travel: NewYearFact[]; soldOut: SoldOut[]; shows: VenueShow[] }

const PIER: Source = { name: 'Navy Pier: New Year’s Eve', url: 'https://navypier.org/nye-at-navy-pier/' };

const CITY: Source = { name: 'City of Chicago: New Year’s Eve', url: 'https://www.chicago.gov/nye' };

/** Read by the owner 24 Dec 2026 (the page fills its list in the browser, so our fetcher gets it empty). The theater's page for Pandemonium says 7 PM
 *  and 10 PM too (.claude/evidence/chicago-new-year-2026-12-24/sc-show.html). */
const SECOND_CITY: Source = { name: 'The Second City', url: 'https://www.secondcity.com/show-finder?location=chicago&dates=2026-12-31' };

const SECOND_CITY_AT: VenuePoint = { address: '1616 N. Wells St.', city: 'Chicago', state: 'IL', zip: '60614', /* Ticketmaster's point for the theater */ lat: 41.9225, lon: -87.651 };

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
    { label: 'CTA', text: 'Trains and buses are free from 10 PM to 4 AM. Purple and Yellow Line trains run until 2 AM. Buses 29, 65, 66 and 124 run extra trips on changed routes. Jan 1: Sunday schedule.',
      source: { name: 'CTA, December 28, 2026', url: 'https://www.transitchicago.com/ring-in-the-new-year-safely-and-let-cta-carry-you-into-2027-/' } },
    { label: 'Metra', text: 'Trains to and from downtown are free after 6 PM on Dec 31. No alcohol on any train after 7 PM. The last trains leave downtown after 1 AM on BNSF, Metra Electric, Milwaukee District North and West, Rock Island, and Union Pacific North, Northwest and West. The last SouthWest Service train leaves at 12:42 AM. Jan 1: Sunday schedule, no Heritage Corridor, North Central or SouthWest trains.',
      source: { name: 'Metra, December 17, 2026', url: 'https://metra.com/newsroom/make-your-holiday-travel-plans-on-metra-with-family-fares-holiday-schedules-and-free-new-0' } },
    // No word on free rides: Pace's own page does not have it (owner 29 Dec 2026).
    { label: 'Pace', text: 'Jan 1: Sunday schedule on most routes that run. Many routes have no service.',
      source: { name: 'Pace, December 16, 2026', url: 'https://www.pacebus.com/news/christmas-day-and-new-years-day-service-notice' } },
    { label: 'Bars', text: 'Bars close at 2 AM. Those with a late-hour license can stay open until 4 AM.',
      source: { name: 'City of Chicago: liquor licenses', url: 'https://www.chicago.gov/city/en/depts/bacp/supp_info/classes_of_liquorlicenses.html' },
      more: { label: '4 AM bars by neighborhood', href: '/open-late/' } },
  ],
  soldOut: [{ title: 'Whethan', venue: 'Navy Pier', source: PIER }],
  shows: [
    { title: 'Best of The Second City', stage: 'The Second City', at: SECOND_CITY_AT, times: ['15:00'], source: SECOND_CITY },
    { title: 'Pandemonium, Please Hold', stage: 'The Second City: Mainstage', at: SECOND_CITY_AT, times: ['19:00', '22:00'], source: SECOND_CITY },
    { title: 'Reality Detox: The Improv Experience', stage: 'The Second City: e.t.c. Theater', at: SECOND_CITY_AT, times: ['19:00', '22:00'], source: SECOND_CITY },
  ],
};

export const NEW_YEAR_FACTS: NewYearFacts[] = [CHICAGO];

/** The town's facts for the season that starts on Dec 31 of `year`, or null. */
export const newYearFactsFor = (townId: string, year: number): NewYearFacts | null => NEW_YEAR_FACTS.find((f) => f.townId === townId && f.year === year) ?? null;
