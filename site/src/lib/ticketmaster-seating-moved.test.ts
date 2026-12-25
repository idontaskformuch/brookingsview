/** /whats-on/ in every town (owner 25 Dec 2026): gift certificates and club seats are not shows, "MOVED TO <venue>", one marquee card per venue.
 *  Rows: stored tm_events of five towns (fixtures/tm-seating-moved-2026-12-25.json, read 25 Dec 2026). Each block fails on the code before.
 *  QA build.seating-tickets, build.moved-venue, build.marquee-one-per-venue. */
import { describe, expect, it } from 'vitest';
import fixture from './fixtures/tm-seating-moved-2026-12-25.json';
import { normalizeTicketmasterRaw, type RawTicketmasterEvent } from './ticketmaster';
import { isTicketProduct, movedTo, seatingShow } from './ticketmaster-titles';
import { rankTicketmasterEvents, splitMarquee } from './whats-on';

const raw = fixture.towns as unknown as Record<string, RawTicketmasterEvent[]>;
const list = (town: string, rows = raw[town]) => normalizeTicketmasterRaw(rows).map((i) => i.ticketmasterEvent);
const named = (town: string, word: string, rows = raw[town]) => list(town, rows).filter((e) => e.title.toLowerCase().includes(word.toLowerCase()));

describe('what is sold beside a show is not a show', () => {
  it('"2027 Stock Show Gift Certificates" and "Broadway In Chicago Membership" go; a day at the stock show stays', () => {
    expect(list('broomfield_co').map((e) => e.title)).toContain('National Western Stock Show: Grounds Admission');
    expect(named('broomfield_co', 'gift')).toEqual([]);
    expect(named('chicago_il', 'membership')).toEqual([]);
    expect(isTicketProduct('Temples: The BLISS Tour with GIFT')).toBe(false); // the band GIFT, Thalia Hall, 3 May 2027
  });
  it('club seats go when the show is listed that day: David Spade; both of Jimmy O. Yang\'s shows stay', () => {
    expect(named('broomfield_co', 'David Spade').map((e) => e.title)).toEqual(['David Spade: I Got A Feel For It']);
    expect(named('broomfield_co', 'Jimmy O. Yang').map((e) => e.localTime)).toEqual(['19:00:00', '21:30:00']);
    expect(named('broomfield_co', 'club seating')).toEqual([]);
  });
  it('club seats alone: the show stays, under its own name', () => {
    // EDGE (one row left out: David Spade's own listing).
    const rows = raw.broomfield_co.filter((r) => r.name !== 'David Spade: I Got A Feel For It');
    expect(named('broomfield_co', 'David Spade', rows).map((e) => e.title)).toEqual(['David Spade']);
  });
  it('a club in a name is not a seat', () => {
    for (const t of ['Club 90s Presents Glee Night - 18+', 'CLUB SLAYYY: SLAYYYTER + HYPERPOP NIGHT']) expect(seatingShow(t), t).toBeNull();
  });
});

describe('"MOVED TO <venue>"', () => {
  it('Saint Levant, 3 Apr: the Aragon Ballroom only', () => {
    expect(named('chicago_il', 'Saint Levant').map((e) => [e.id, e.venueName])).toEqual([['vv1A7Zkf_GkeWUjJ1', 'Aragon Ballroom']]);
  });
  it('Elder, Denver: no row at the new venue, so its row stays, there', () => {
    expect(named('broomfield_co', 'Elder').map((e) => [e.title, e.venueName, e.venueCity])).toEqual([['Elder', 'Oriental Theater', 'Denver']]);
  });
  it('a new venue no other row knows: by name, without the old one\'s address and distance', () => {
    // EDGE (rows left out: every listing at the Oriental Theater).
    const rows = raw.broomfield_co.filter((r) => r._embedded?.venues?.[0]?.name !== 'Oriental Theater');
    expect(named('broomfield_co', 'Elder', rows)[0]).toMatchObject({ title: 'Elder', venueName: 'Oriental Theater', venueId: null, venueAddress: null, venueLatitude: null, venueDistanceMiles: null });
  });
  it('Mayday Parade: already at the new venue, only the words go', () => {
    expect(named('chicago_il', 'Mayday').map((e) => [e.title, e.venueName])).toEqual([['Mayday Parade', 'The Salt Shed Outdoors (Fairgrounds)']]);
  });
  it('only with its dash, colon or bracket', () => {
    expect(movedTo('Moved to Tears')).toBeNull(); // EDGE: no such stored row
  });
});

describe('one show, one venue', () => {
  it('Tally Hall at the Salt Shed, Twisted Teens at King Tut\'s', () => {
    expect(named('chicago_il', 'Tally Hall').map((e) => e.venueName)).toEqual(['The Salt Shed Indoors (Shed)']);
    expect(named('glasgow', 'Twisted Teens').map((e) => [e.venueName, e.localTime])).toEqual([['King Tuts Wah Wah Hut', '19:30:00']]);
  });
});

describe('the marquee has one card per venue, in date order', () => {
  const split = (town: string) => splitMarquee(rankTicketmasterEvents(normalizeTicketmasterRaw(raw[town]), town));
  it('Broomfield: Mission Ballroom had all six cards', () => {
    const { marquee, alsoOn } = split('broomfield_co');
    const venues = marquee.map((m) => m.primary.ticketmasterEvent.venueName);
    expect(venues.filter((v) => v === 'Mission Ballroom')).toHaveLength(1);
    expect(new Set(venues).size).toBe(6);
    expect(marquee.map((m) => m.primary.occurs_at)).toEqual(marquee.map((m) => m.primary.occurs_at).sort());
    expect(alsoOn.map((i) => i.ticketmasterEvent.title)).toContain('WonkyWilla');
  });
  it('one venue under two names is one: Toyota Arena and Toyota Arena-CA', () => {
    expect(split('moreno_valley_ca').marquee.filter((m) => /^Toyota Arena/.test(m.primary.ticketmasterEvent.venueName!))).toHaveLength(1);
  });
  it('Brookings: Garth Brooks gives up the card and is still listed, though April is beyond the 60 days', () => {
    const { marquee, gaveUpCard } = split('brookings_sd');
    expect(marquee.map((m) => m.primary.ticketmasterEvent.title).join()).not.toContain('Garth Brooks');
    expect([...gaveUpCard].map((i) => i.ticketmasterEvent.title).join()).toContain('Garth Brooks');
  });
});
