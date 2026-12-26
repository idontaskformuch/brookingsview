/** /open-late/ (owner 26 Dec 2026). Rows: real, fixtures/chicago-open-late-2026-12-26.json. QA build.city-open-late, build.open-24-hours. */
import { describe, expect, it } from 'vitest';
import fixture from './fixtures/chicago-open-late-2026-12-26.json';
import checked from './fixtures/chicago-licensed-kitchens-2026-12-26.json';
import { cityLate, licenseAddress, type LateLicense } from './city-open-late';
import { placesFromOverpass, placesFromSnapshot, type OverpassElement } from './osm-open-late';
import { daysText, lateNights, nightsText } from './open-tonight';
import { usualHoursOff } from './usual-hours-off';

const NOW = new Date('2026-12-26T18:00:00Z');
const elements = fixture.elements as unknown as OverpassElement[];
const licenses = fixture.licenses as LateLicense[];
const build = (els = elements, lic = licenses, today = '2026-12-26') =>
  cityLate(els, placesFromSnapshot({ fetchedAt: '2026-12-26T09:00:00Z', elements: els }, NOW)!, lic, today, () => 'Near North Side');
const names = (g: { rows: { name: string }[] }[]) => g.flatMap((x) => x.rows.map((r) => r.name));
const nights = (name: string) => nightsText(lateNights(placesFromOverpass(elements).find((p) => p.name === name)!), 'us');

describe('the two lists', () => {
  const late = build();
  it('4 AM bars: every licensed place, with hours only where OpenStreetMap has them', () => {
    const rows = late.licensed.flatMap((g) => g.rows);
    expect(names(late.licensed)).toEqual(expect.arrayContaining(['The Boss Bar', 'Celeste', 'Hopsmith', 'Smart Bar', 'Eight Bar and Patio', 'Jefferson Tap & Grille']));
    expect(nightsText(rows.find((r) => r.name === 'The Boss Bar')!.nights, 'us')).toBe('Sat until 5 AM · Sun to Fri until 4 AM');
    expect(rows.find((r) => r.name === 'Hopsmith')!.nights).toEqual([]); // hours last edited January 2024: too old
  });
  it('licensed, but closing at the usual time: in the second list; closing before midnight: in neither', () => {
    expect(names(late.after)).toEqual(expect.arrayContaining(['Fado Irish Pub', "Gibson's Bar & Steakhouse", 'Miller’s Pub']));
    expect(names(late.licensed)).not.toContain('Fado Irish Pub');
    expect([...names(late.after), ...names(late.licensed)]).not.toContain('Maple & Ash');
  });
  it('a licensed restaurant or cafe without hours: only when its own page says open past 3 AM (owner 26 Dec 2026)', () => {
    const run = cityLate(checked.rows as unknown as OverpassElement[], [], checked.licenses as LateLicense[], '2026-12-26', () => 'Chicago').licensed.flatMap((g) => g.rows);
    expect(run.map((r) => r.name).sort()).toEqual(['Bourbon On Division', 'Cleos', "Dublin's Bar and Grill", 'Fireside', 'Rocbar', 'TAO']);
    expect(run.find((r) => r.name === 'TAO')!.kind).toBe('Nightclub');
    expect(run.find((r) => r.name === 'Rocbar')!.address).toBe('25 West Hubbard Street'); // the license's, OpenStreetMap has none
  });
  it('no concert venue, no strip club, no place that has another name than the license', () => {
    const all = [...names(late.after), ...names(late.licensed)];
    for (const n of ['Metro', "Vip's Gentlemen's Club", 'The Barrelhouse Flat']) expect(all, n).not.toContain(n);
  });
  it('a bar without the license and with later hours is left out; a restaurant is not', () => {
    expect(late.hidden.map((r) => r.name).sort()).toEqual(['Celtic Crossing', "Cheesie's Pub & Grub"]);
    expect(names(late.after)).toContain('Burrito House');
  });
  it('a license that has ended no longer counts', () => {
    const boss = licenses.find((l) => l.name === 'BOSS BAR')!;
    expect(names(build(elements, licenses, '2028-05-16').licensed)).not.toContain('The Boss Bar');
    expect(boss.end).toBe('2028-05-15');
  });
  it('a renamed place is not the one that was matched', () => {
    // EDGE: The Boss Bar's own element with only the name changed.
    const renamed = elements.map((e) => (e.tags!.name === 'The Boss Bar' ? { ...e, tags: { ...e.tags, name: 'Another Bar' } } : e));
    const l = build(renamed);
    expect([...names(l.licensed), ...names(l.after)]).not.toContain('Another Bar');
  });
});

describe('hours in words', () => {
  it('24 hours, never "until midnight" (IHOP in Broomfield, White Palace Grill, Griddle 24)', () => {
    expect(nights('Griddle 24')).toBe('Open 24 hours');
  });
  it('a full day on some days only is no 24-hour place (Mharsanta, Glasgow, as stored 23 Dec 2026)', () => {
    const [p] = placesFromOverpass([{ type: 'node', id: 1, tags: { name: 'Mharsanta - Restaurant & Bar', amenity: 'restaurant', opening_hours: 'Su-Th 12:00-23:00; Fr,Sa 00:00-24:00' } }]);
    expect(nightsText(lateNights(p), 'gb')).toBe('Fri, Sat until midnight');
  });
  it('hours cut at midnight are one night (Farraguts)', () => expect(nights('Farraguts')).toBe('Sat until 3 AM · Sun to Fri until 2 AM'));
  it('the same time all week is "Every night", in the UK too', () => {
    expect(nights('Miller’s Pub')).toBe('Every night until 2 AM');
    expect(nightsText(lateNights(placesFromOverpass(elements).find((p) => p.name === 'Miller’s Pub')!), 'gb')).toBe('Every night until 02:00');
  });
  it('days', () => {
    expect(daysText([3, 4])).toBe('Thu, Fri');
    expect(daysText([6, 0, 1, 2])).toBe('Sun to Wed');
    expect(daysText([6, 2, 3, 4])).toBe('Sun, Wed to Fri');
  });
});

it('every branch of a chain is listed (Parlor Pizza Bar, The Bad Apple); a place mapped twice is not', () => {
  const places = placesFromOverpass(elements);
  expect(places.filter((p) => p.name === 'Parlor Pizza Bar').length).toBeGreaterThan(1);
  expect(places.filter((p) => p.name === 'The Bad Apple')).toHaveLength(2);
  const boss = elements.find((e) => e.tags!.name === 'The Boss Bar')!;
  expect(placesFromOverpass([boss, { ...boss, type: 'way' }])).toHaveLength(1); // EDGE: the same element as a building way
});

it('the license addresses, as OpenStreetMap writes one', () => {
  expect(licenseAddress('25 W HUBBARD ST LL + 1')).toBe('25 West Hubbard Street');
  expect(licenseAddress('4703-4713 N BROADWAY  LL+1')).toBe('4703 North Broadway');
  expect(licenseAddress('2043-2051 N MILWAUKEE AVE BSMT-1')).toBe('2043 North Milwaukee Avenue');
  expect(licenseAddress("4000 N O'HARE FIELD  1ST")).toBeNull();
});

it('"Regular hours" stands on the days the other lists are left out', () => {
  const day = (iso: string) => Date.parse(iso) / 86_400_000;
  const chicago = { townId: 'chicago_il', country: 'us' as const };
  expect(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'].map((d) => usualHoursOff(chicago, day(d)))).toEqual([false, true, true, false]);
});
