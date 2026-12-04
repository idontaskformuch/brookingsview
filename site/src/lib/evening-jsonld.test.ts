import { describe, expect, it } from 'vitest';
import { eveningListJsonLd } from './evening-jsonld';
import type { EveningEntry } from './evening-items';
import type { TicketmasterFeedItem } from './ticketmaster';
import type { Facility } from './db';

const PAGE = 'https://glasgowloop.co.uk/tonight/';
const SITE = { cityName: 'Glasgow', region: 'Scotland', addressCountry: 'GB', timezone: 'Europe/London' };

/** Real Ticketmaster row: The Proclaimers, O2 Academy Glasgow, 4 Dec 2026 (Glasgow /whats-on/ build 2026-12-04, @id #tm-G5dzZbMNVGywm). */
const PROCLAIMERS: TicketmasterFeedItem = {
  sourceKind: 'ticketmaster',
  occurs_at: '2026-12-04T19:00:00Z',
  ticketmasterEvent: {
    id: 'G5dzZbMNVGywm', title: 'The Proclaimers', attractionId: null, venueId: null, venueName: 'O2 Academy Glasgow',
    venueLatitude: 55.8504496, venueLongitude: -4.2587809, venueAddress: '121 Eglinton Street', venueCity: 'Glasgow', venueStateCode: null,
    venueCountryCode: 'GB', venuePostalCode: 'G59NT', venueDistanceMiles: null,
    ticketUrl: 'https://www.ticketmaster.co.uk/the-proclaimers-glasgow-04-12-2026/event/3E006378F4339CAE',
    imageUrl: null, imageWidth: null, imageHeight: null, priceRangeText: null, priceMin: null, priceMax: null, priceCurrency: null,
    segment: 'Music', attractionNames: ['The Proclaimers'],
  },
};

const entry = (over: Partial<EveningEntry>): EveningEntry => ({
  id: '', title: '', start: '', end: null, group: 'Live music', labels: [], venue: null, href: null, source: 'own', distanceMiles: null,
  driveMinutes: null, checked: '2026-12-04', ...over,
});

/** Real facility: The Mitchell Library, North Street, G3 7DN (Glasgow /facilities/the-mitchell-library/ build 2026-12-04). The ONE changed
 *  field: aliases ['Mitchell Library'] (the event row's venue as the page shows it). */
const MITCHELL = {
  slug: 'the-mitchell-library', name: 'The Mitchell Library', category: 'library', address: 'North Street, Glasgow G3 7DN', phone: null,
  website: null, hours_text: null, description: null, source_url: null, verified_date: null, aliases: ['Mitchell Library'],
  street_address: 'North Street', postal_code: 'G3 7DN', lat: null, lon: null,
} as unknown as Facility;

describe('eveningListJsonLd', () => {
  it('a Ticketmaster row: the Discovery venue address; a register row without a known venue: left out', () => {
    const rows = [
      entry({ id: 'tm:G5dzZbMNVGywm', title: 'The Proclaimers', start: '2026-12-04T19:00:00.000Z', venue: 'O2 Academy Glasgow', source: 'ticketmaster' }),
      entry({ id: 'reg:The Stand Comedy Club|The Friday Show|2026-12-04', title: 'The Friday Show', start: '2026-12-04T20:00:00.000Z', venue: 'The Stand Comedy Club', source: 'register', group: 'Comedy & shows' }),
    ];
    const r = eveningListJsonLd(rows, { ticketmaster: [PROCLAIMERS], facilities: [MITCHELL], site: SITE, pageUrl: PAGE });
    expect(r.emitted).toBe(1);
    expect(r.skipped).toBe(1);
    const list = r.jsonLd as { '@type': string; itemListElement: { item: Record<string, any> }[] };
    expect(list['@type']).toBe('ItemList');
    const ev = list.itemListElement[0].item;
    expect(ev.name).toBe('The Proclaimers');
    expect(ev.startDate).toBe('2026-12-04T19:00:00Z');
    expect(ev.location.address.streetAddress).toBe('121 Eglinton Street');
    expect(ev.url).toContain('ticketmaster.co.uk');
  });

  it('an own row: the facility\'s street address and postcode, start in the town\'s offset, url = the event page', () => {
    const rows = [entry({
      id: 'own:event-331658', title: 'Mystery in the Dining Car: Coding workshop for kids', start: '2026-12-12T11:00:00.000Z',
      venue: 'Mitchell Library', href: '/s/event-331658/', group: 'Family',
    })];
    const r = eveningListJsonLd(rows, { ticketmaster: [], facilities: [MITCHELL], site: SITE, pageUrl: PAGE });
    const ev = (r.jsonLd as { itemListElement: { item: Record<string, any> }[] }).itemListElement[0].item;
    expect(ev).toMatchObject({
      '@type': 'Event', name: 'Mystery in the Dining Car: Coding workshop for kids', url: 'https://glasgowloop.co.uk/s/event-331658/',
      startDate: '2026-12-12T11:00:00+00:00',
      location: { '@type': 'Place', name: 'The Mitchell Library', address: { streetAddress: 'North Street', postalCode: 'G3 7DN', addressLocality: 'Glasgow', addressRegion: 'Scotland', addressCountry: 'GB' } },
    });
  });

  it('no row with an address: no list at all', () => {
    const r = eveningListJsonLd([entry({ id: 'reg:x', title: 'x', start: '2026-12-04T20:00:00.000Z', venue: 'Nowhere' })], { ticketmaster: [], facilities: [], site: SITE, pageUrl: PAGE });
    expect(r.jsonLd).toBeNull();
  });
});
