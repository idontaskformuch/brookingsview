/** Single events that none of the feeds has, typed in from the organiser's own page (owner 2 Jan 2027). Never read by machine: nba.com's terms say no.
 *  `days`: date, opens, closes. Coordinates of Aviva Studios: Ticketmaster's for "Aviva Studios - The Hall". */
export interface OrganiserEvent {
  townId: string; id: string; title: string; url: string; days: [string, string, string][]; segment: string; genre: string;
  venue: { name: string; address: string; city: string; postcode: string; lat: number; lon: number };
}
export const ORGANISER_EVENTS: OrganiserEvent[] = [
  // https://nbaevents.nba.com/manchester/nbahouse, read 2 Jan 2027: "Entry to NBA House Manchester is completely free. Register for your ticket".
  { townId: 'greater_manchester', id: 'nba-house-2027', title: 'NBA House Manchester: free entry, register first', url: 'https://nbaevents.nba.com/manchester/nbahouse',
    days: [['2027-01-15', '10:00', '20:00'], ['2027-01-16', '12:00', '20:00'], ['2027-01-17', '10:00', '18:00']], segment: 'Family', genre: 'Family',
    venue: { name: 'Aviva Studios', address: 'Water Street', city: 'Manchester', postcode: 'M3 4JQ', lat: 53.48008, lon: -2.25446 } },
];
