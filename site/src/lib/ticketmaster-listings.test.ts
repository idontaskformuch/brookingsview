/** /whats-on/ before it opens for search (owner 25 Dec 2026): kinds of ticket, lost characters, "$0", "*SOLD OUT*", one show twice. The rows are
 *  stored Ticketmaster rows of four towns (fixtures/tm-listings-2026-12-25.json, read 25 Dec 2026). Each block fails on the code before 25 Dec.
 *  QA build.ticket-kinds, build.lost-characters, build.no-zero-price, build.sold-out-label, build.double-listings, data.event-own-image. */
import { describe, expect, it } from 'vitest';
import fixture from './fixtures/tm-listings-2026-12-25.json';
import { groupRepeatSlots, isNonEventListing, normalizeTicketmasterRaw, stateNotes, type RawTicketmasterEvent, type TicketmasterFeedItem } from './ticketmaster';
import { hasLostCharacters, isTicketProduct, saysFree, splitSoldOut, ticketBase } from './ticketmaster-titles';
import { rowEnvFor, rowFromTicketmaster } from './event-row';
import { resolveImage } from './images';
import { ticketmasterResolvableImage } from './whats-on';

const raw = fixture.towns as unknown as Record<string, RawTicketmasterEvent[]>;
const list = (town: string) => normalizeTicketmasterRaw(raw[town], { includeSports: true });
const titles = (items: TicketmasterFeedItem[]) => items.map((i) => i.ticketmasterEvent.title);
const env = rowEnvFor({ timezone: 'America/Chicago', cityName: 'Chicago' }, new Date('2026-12-25T18:00:00Z'));
const row = (start: string) => rowFromTicketmaster(list('chicago_il').find((i) => i.ticketmasterEvent.title.startsWith(start))!, env);

describe('a kind of ticket is not a show, in any town', () => {
  it('Led Zeppelin 2 at House of Blues: both nights stay, the 2 Day Ticket goes', () => {
    expect(titles(list('chicago_il')).filter((t) => t.startsWith('Led Zeppelin'))).toEqual(['Led Zeppelin 2: Celebrating 50 Years of the 1977 North American Tour', "Led Zeppelin 2: Jimmy's Picks Birthday Bash"]);
  });
  it('Denver, Moreno Valley and Glasgow: the days stay, the ticket for all of them goes', () => {
    expect(titles(list('broomfield_co')).filter((t) => t.startsWith('Dark Star'))).toEqual(['Dark Star Orchestra', 'Dark Star Orchestra']);
    expect(titles(list('moreno_valley_ca')).filter((t) => t.startsWith('Dr. Strange'))).toEqual(['Dr. Strange Winter Bash', 'Dr. Strange Winter Bash']);
    expect(titles(list('glasgow')).filter((t) => t.startsWith('Country to Country'))).toEqual(['Country to Country 2027 - Friday', 'Country to Country 2027 - Saturday', 'Country to Country 2027 - Sunday']);
  });
  it('what is sold beside a show goes: rodeo and hotel packages, a merch bundle', () => {
    const denver = titles(list('broomfield_co'));
    expect(denver).toContain('PRCA Pro Rodeo - Tue. Jan. 19 7pm');
    expect(denver).toContain('Grounds Admission - Tue. Jan. 19'); // a day at the stock show is an event
    expect(denver.filter((t) => /package/i.test(t))).toEqual([]);
    expect(titles(list('glasgow')).filter((t) => t.startsWith('Deacon Blue'))).toEqual([]);
  });
  it('a festival sold only as a 2-Day Pass stays, under its own name', () => {
    expect(titles(list('chicago_il'))).toContain('Evanston Folk Festival 2027');
  });
  it('titles of 25 Dec that only resemble a ticket', () => {
    for (const t of ['Bryce Crawford: Not Your Average Jesus Tour', 'Fromthe108: 108 Day Live!', 'Iliza Shlesinger: Free Nights & Weekends', 'So Good! The Neil Diamond Experience starring Robert Neary']) {
      expect(isTicketProduct(t), t).toBe(false);
      expect(ticketBase(t), t).toEqual({ title: t, days: false });
    }
  });
});

describe('characters the source lost', () => {
  it('each title is corrected by its own line', () => {
    const chicago = titles(list('chicago_il'));
    expect(chicago).toContain('Mozart 40 & Tchaikovsky Pathétique');
    expect(chicago).toContain('Keenan Trevon’s Flowers After Dark Tour W/ Tba');
    expect(titles(list('broomfield_co'))).toContain('Rally ’Round The Family - Ages 16+');
    expect(titles(list('glasgow'))).toContain('Sabaton – The Legendary Tour');
    expect(new Set(titles(list('moreno_valley_ca')).filter((t) => t.startsWith('Man')))).toEqual(new Set(['Maná - La Residencia - Ages 21+']));
  });
  it('none is left in the stored rows, and an unknown one is named in the build log, not guessed', () => {
    for (const town of Object.keys(raw)) expect(titles(list(town)).filter(hasLostCharacters), town).toEqual([]);
    expect(hasLostCharacters('Mozart 40 & Tchaikovsky Path??tique')).toBe(true);
    expect(hasLostCharacters('Keenan Trevon\u00e2\u0080\u0099S Flowers After Dark Tour W/ Tba')).toBe(true);
  });
});

describe('the price is never $0', () => {
  it('0 from the source is no price: Rebirth Brass Band sells tickets, Tiny Tracks "0 to 20.03"', () => {
    expect(row('Rebirth Brass Band').extra).toEqual([]);
    expect(row('Tiny Tracks').extra).toEqual([]);
    for (const i of list('chicago_il')) {
      expect(i.ticketmasterEvent.priceRangeText ?? '').not.toMatch(/\$0/);
      expect(i.ticketmasterEvent.priceMin).not.toBe(0);
    }
  });
  it('"Free" where the seller\'s own text says so', () => {
    expect(row('Friday Night in the SIDEBAR w/ The Meadowlark').extra).toEqual(['Free']);
    expect(saysFree('hard as hell, free as a ray of light')).toBe(false); // Rebirth Brass Band
    expect(saysFree('Free entry for children 18 months and under.')).toBe(false); // Tiny Tracks
    expect(saysFree('Ladies get in FREE until 930 PM!')).toBe(false); // Ladies Night & Noche Sonidera, Denver
  });
});

describe('"SOLD OUT" is a label, not part of the title', () => {
  it('Thalia Hall and SPACE', () => {
    expect(row('Earlybirds Club')).toMatchObject({ title: 'Earlybirds Club', extra: ['Sold out'] });
    expect(row('S.G. Goodman').extra).toEqual(['Sold out']);
    expect(row('Android Paranoid').title).toBe('Android Paranoid: Tribute to Radiohead');
    expect(stateNotes(list('chicago_il').find((i) => i.ticketmasterEvent.title === 'Tiny Tracks')!.ticketmasterEvent)).toEqual([]);
  });
  it('only as a mark; the words inside a name stay', () => {
    expect(splitSoldOut('Earlybirds Club *SOLD OUT*')).toEqual({ title: 'Earlybirds Club', soldOut: true }); // EDGE: the mark moved last
    expect(splitSoldOut('Sold Out Comedy')).toEqual({ title: 'Sold Out Comedy', soldOut: false }); // EDGE: no such stored row
  });
  it('a sold-out night is not folded into the nights that have tickets', () => {
    // EDGE (one field changed: the name of the first Dark Star Orchestra night gets the source's own mark).
    const rows = raw.broomfield_co.filter((r) => r.name === 'Dark Star Orchestra').map((r, n) => (n === 0 ? { ...r, name: `*SOLD OUT* ${r.name}` } : r));
    const grouped = groupRepeatSlots(normalizeTicketmasterRaw(rows));
    expect(grouped.map((i) => [i.ticketmasterEvent.title, !!i.ticketmasterEvent.soldOut])).toEqual([['Dark Star Orchestra', true], ['Dark Star Orchestra', false]]);
  });
});

describe('one show is listed once', () => {
  it('Jess Williamson, Thalia Hall, 21 Jan: the hall\'s own listing, with the opening act', () => {
    expect(list('chicago_il').filter((i) => i.ticketmasterEvent.title.startsWith('Jess Williamson')).map((i) => i.ticketmasterEvent.id)).toEqual(['rZ7HnEZ1AfuKFf']);
  });
  it('Seb Lowe, 22 Jan: the Vic Theatre at 7:30 PM, as the promoter has it', () => {
    expect(list('chicago_il').filter((i) => i.ticketmasterEvent.title.startsWith('Seb Lowe')).map((i) => [i.ticketmasterEvent.venueName, i.ticketmasterEvent.localTime])).toEqual([['Vic Theatre', '19:30:00']]);
    expect(isNonEventListing(raw.chicago_il.find((r) => r.name === 'Seb Lowe w/ Kate Couriel')!)).toBe(true);
  });
  it('one venue under two names (Meow Wolf in Denver, Òran Mór in Glasgow), and the same row under two ids', () => {
    for (const [town, title] of [['broomfield_co', 'Trivecta'], ['glasgow', 'Remember Monday'], ['glasgow', 'Dave Hause']]) {
      expect(raw[town].filter((r) => r.name === title), title).toHaveLength(2);
      expect(titles(list(town)).filter((t) => t === title), title).toHaveLength(1);
    }
  });
  it('without an age limit in the title when both are for sale: 3BallMTY', () => {
    expect(titles(list('chicago_il')).filter((t) => t.startsWith('3BallMTY'))).toEqual(['3BallMTY']);
  });
  it('two dates, two venues and two start times stay', () => {
    expect(titles(list('chicago_il')).filter((t) => t === 'Rebirth Brass Band')).toHaveLength(2); // SPACE 15 Jan, Thalia Hall 16 Jan
    expect(titles(list('chicago_il')).filter((t) => t.startsWith('Joffrey')).length).toBe(raw.chicago_il.filter((r) => r.name.startsWith('Joffrey')).length);
    expect(titles(list('moreno_valley_ca')).filter((t) => t === 'Insomniac Countdown')).toHaveLength(2); // 31 Dec and 1 Jan
  });
});

describe('an event without a picture of its own has none', () => {
  const pool = { events: [{ path: '/assets/images/categories/events.jpg', alt: 'The Blues Festival', width: 1200, height: 800 }] };
  it('The Nutcracker never gets the town\'s general event photo', () => {
    // EDGE (one field changed: imageUrl null, as Ticketmaster's placeholder pictures give).
    const item = list('chicago_il').find((i) => i.ticketmasterEvent.title.includes('Nutcracker'))!;
    const bare = { ...item, ticketmasterEvent: { ...item.ticketmasterEvent, imageUrl: null } };
    for (const town of ['chicago_il', 'brookings_sd', 'moreno_valley_ca', 'broomfield_co', 'glasgow']) {
      expect(resolveImage(ticketmasterResolvableImage(bare), { town, cityName: 'Chicago', facilities: [], categoryImages: pool }), town).toBeNull();
    }
  });
});
