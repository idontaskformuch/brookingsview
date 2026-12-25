/** The marquee of Chicago's /whats-on/ (owner 25 Dec 2026; QA build.city-whats-on-marquee): it opened with Joey Cash (Outset) and the Matt
 *  Martin Duo (Carol's Pub) while Katseye at the United Center lay far down the list. Rows: stored tm_events of 25 Dec to 8 Jan at the venues
 *  involved (fixtures/tm-chicago-marquee-2026-12-25.json, read 25 Dec 2026). */
import { describe, expect, it, vi } from 'vitest';
import fixture from './fixtures/tm-chicago-marquee-2026-12-25.json';

vi.mock('./site-config', async (orig) => {
  const real = await orig<typeof import('./site-config')>();
  return { ...real, siteConfig: real.ALL_CONFIGS.find((c) => c.townId === 'chicago_il')! };
});

const { cityShows, cityMarquee, CITY_MARQUEE_DAYS } = await import('./city-shows');
const { groupRepeatSlots, normalizeTicketmasterRaw } = await import('./ticketmaster');
const { MARQUEE_SIZE } = await import('./whats-on');

type Raw = import('./ticketmaster').RawTicketmasterEvent;
const raw = fixture.events as unknown as Raw[];
const NOW = new Date('2026-12-25T18:00:00Z'); // noon in Chicago
const items = groupRepeatSlots(normalizeTicketmasterRaw(raw)); // no sport, as the page asks for
const { here } = cityShows(items);
const { marquee, rest } = cityMarquee(here, NOW, MARQUEE_SIZE);
const names = (list: typeof here) => list.map((i) => `${i.ticketmasterEvent.title.trim()} @ ${i.ticketmasterEvent.venueName}`);

describe('cityMarquee', () => {
  it('Christmas Day 2026: the six largest venues of the next 14 days, in date order', () => {
    expect(names(marquee)).toEqual([
      'Harlem Globetrotters: Rivalry Tour Presented By Sprite @ Credit Union 1 Arena at UIC',
      'Joffrey Ballet w/ The Nutcracker @ Civic Opera House',
      'Green Velvet (18+ Event) @ Radius - Chicago',
      'Greensky Bluegrass with Holly Bowling @ The Salt Shed Indoors (Shed)',
      "DeRay Davis' Funny And Famous Chi Town Comedy Countdown @ Arie Crown Theater",
      'Katseye: The Wildworld Tour @ United Center',
    ]);
  });
  it('the order the page had before opens with the small rooms', () => {
    expect(names(here.filter((i) => ['Outset', "Carol's Pub"].includes(i.ticketmasterEvent.venueName!)).slice(0, 2)))
      .toEqual(['Joey Cash @ Outset', "The Matt Martin Duo - Acoustic @ Carol's Pub"]);
    expect(names(marquee).join()).not.toMatch(/Outset|Carol's Pub/);
  });
  it('one show per venue; the others stay in the list below, nothing is lost or listed twice', () => {
    expect(new Set(marquee.map((i) => i.ticketmasterEvent.venueName)).size).toBe(marquee.length);
    expect(names(rest)).toContain('Matt Rife: Stay Golden World Tour @ United Center');
    expect(marquee.length + rest.length).toBe(here.length);
    expect(rest.some((i) => marquee.includes(i))).toBe(false);
  });
  it('14 days are today and 13 more: The Chicago Theatre on 8 Jan comes in on the 26th, not on the 25th', () => {
    expect(CITY_MARQUEE_DAYS).toBe(14);
    expect(names(marquee).join()).not.toContain('The Chicago Theatre');
    expect(names(cityMarquee(here, new Date('2026-12-26T18:00:00Z'), MARQUEE_SIZE).marquee).join()).toContain('The Chicago Theatre');
  });
});

describe('a kind of ticket is never on /whats-on/', () => {
  it('"2 Day Pass", "Package", "Court Pass", "Fan Pass" and the game ball are stored, and on neither list', () => {
    const TICKET = /2 Day Pass|Package|Court Pass|Fan Pass|Replica Game Ball/;
    expect(raw.filter((r) => TICKET.test(r.name))).toHaveLength(5);
    expect(items.filter((i) => TICKET.test(i.ticketmasterEvent.title)).length).toBeGreaterThan(0); // the listings do reach the page's filter
    expect(names([...marquee, ...rest]).filter((n) => TICKET.test(n))).toEqual([]);
  });
});
