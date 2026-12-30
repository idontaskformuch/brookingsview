/** Moreno Valley's open play, read by hand 28 Dec 2026 from moval.org/parks-comm-svc/sports-calendar.html, sports-adult.html and sports-youth.html
 *  (evidence/small-sports-all-2026-12-28); the fees of 30 Dec 2026, when the city had made the calendar page over (evidence/moval-open-play-2026-12-30). Badminton is Friday only (owner 28 Dec 2026): the calendar also has Saturday, the two other pages do not. */
import type { WeeklySportsPage } from '../../lib/weekly-sports';

const UNDER_18 = 'Under 18: $2.05 residents, $2.65 nonresidents', ADULTS = 'Adults: $5.20 residents, $6.75 nonresidents';
const CRC = { place: 'Conference and Recreation Center', address: '14075 Frederick St' };

export const MORENO_VALLEY_WEEKLY_SPORTS: WeeklySportsPage[] = [{
  slug: 'open-play',
  name: 'Open play: pickleball, volleyball, badminton',
  h1: 'Open play in Moreno Valley: pickleball, volleyball, badminton',
  description: 'Open play in Moreno Valley by sport: days, times and places for pickleball, volleyball and badminton, and what to do before your first visit.',
  indexApproved: true,
  after: { title: 'Before your first visit', lines: [
    { text: 'Go to the Conference and Recreation Center, 14075 Frederick St, to fill in the applications and waivers. Fees are paid with a preloaded card you buy there.' },
    { text: 'No open play on holidays.' },
  ] },
  groups: [
    { id: 'pickleball', title: 'Pickleball', place: 'Woodland Park', address: '25705 Cactus Avenue', sessions: [
      { weekday: 0, start: '08:00', end: '11:00', ages: 'All ages' }, { weekday: 1, start: '17:00', end: '21:00', ages: 'All ages' },
      { weekday: 2, start: '08:00', end: '11:00', ages: 'All ages' }, { weekday: 4, start: '17:00', end: '21:00', ages: 'All ages' }] },
    { id: 'volleyball', title: 'Volleyball', ...CRC, needs: ['Open Play membership required, free'], sessions: [
      { weekday: 0, start: '11:00', end: '14:00', ages: 'Kids and teens', price: UNDER_18 }, { weekday: 3, start: '17:00', end: '21:00', ages: 'Adults', price: ADULTS },
      { weekday: 4, start: '17:00', end: '21:00', ages: 'Adults', price: ADULTS }] },
    { id: 'badminton', title: 'Badminton', ...CRC, needs: ['Open Play membership required', 'Bring your own equipment'], fees: `${UNDER_18}. ${ADULTS}`, sessions: [
      { weekday: 5, start: '17:00', end: '21:00', ages: 'All ages' }] },
  ],
  source: { name: 'Open play schedule, City of Moreno Valley', href: 'https://moval.org/parks-comm-svc/sports-calendar.html' },
}];
