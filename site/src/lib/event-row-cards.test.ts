/** The marquee cards of /whats-on/ say the clock times of their day, as the rows under "Also on" do (owner 25 Dec 2026), and Decadence has no 10:59 AM.
 *  Rows: fixtures/tm-cards-daytime-2026-12-25.json. QA build.marquee-card-time, data.decadence-pass. */
import { describe, expect, it } from 'vitest';
import fixture from './fixtures/tm-cards-daytime-2026-12-25.json';
import { cardFromRun, rowEnvFor } from './event-row';
import { groupRepeatSlots, normalizeTicketmasterRaw, type RawTicketmasterEvent } from './ticketmaster';
import { collapseSeriesRows } from './whats-on';

const NOW = new Date('2026-12-25T18:00:00Z');
const raw = (rows: unknown) => normalizeTicketmasterRaw(rows as RawTicketmasterEvent[]);
const chicago = rowEnvFor({ timezone: 'America/Chicago', cityName: 'Chicago', country: 'us' }, NOW);
const denver = rowEnvFor({ timezone: 'America/Denver', cityName: 'Broomfield', country: 'us' }, NOW);
const uk = rowEnvFor({ timezone: 'Europe/London', cityName: 'Glasgow', country: 'gb' }, NOW);

describe('cardFromRun', () => {
  it('Chicago (grouped listings): the Joffrey twice on Saturday, Greensky on two evenings', () => {
    const cards = groupRepeatSlots(raw(fixture.towns.chicago_il)).map((i) => cardFromRun(i, [i], chicago));
    expect(cards.map((c) => [c.row.title, c.when, ...c.facts])).toEqual([
      ['Joffrey Ballet w/ The Nutcracker', 'Sat, Dec 26 · 2 PM & 7 PM', 'Dec 26–27'],
      ['Greensky Bluegrass with Holly Bowling', 'Wed, Dec 30 · 8:30 PM', 'Dec 30–31'],
    ]);
  });
  it('the other towns (a run folded by the page): the same words', () => {
    const run = collapseSeriesRows(raw(fixture.towns.glasgow)).find((r) => r.primary.ticketmasterEvent.title.includes('Panto'))!;
    const card = cardFromRun(run.primary, run.members, uk);
    expect([card.when, ...card.facts]).toEqual(['Sun 27 Dec · 12pm & 2pm', '27–28 Dec']);
  });
  it('one show: its day and time', () => {
    const [item] = raw(fixture.towns.glasgow).filter((i) => i.ticketmasterEvent.title.includes('BSL'));
    expect(cardFromRun(item, [item], uk)).toMatchObject({ when: 'Sun 27 Dec · 12pm', facts: [] });
  });
});

describe('Decadence, Denver, 30 and 31 Dec 2026', () => {
  it('two evenings at 6 PM, as the organizer says; no 10:59 AM', () => {
    const items = raw(fixture.towns.broomfield_co);
    expect(items.map((i) => `${i.ticketmasterEvent.localDate} ${i.ticketmasterEvent.localTime}`)).toEqual(['2026-12-30 18:00:00', '2026-12-31 18:00:00']);
    const [run] = collapseSeriesRows(items);
    const { when, facts } = cardFromRun(run.primary, items, denver);
    expect([when, facts[0]]).toEqual(['Wed, Dec 30 · 6 PM', 'Dec 30–31']);
  });
});
