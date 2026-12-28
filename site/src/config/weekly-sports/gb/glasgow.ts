/** Glasgow Life's weekly sessions with a day, a time and a place, read by hand 28 Dec 2026 from glasgowlife.org.uk/sport/accessible-sport-and-activities
 *  (evidence/small-sports-all-2026-12-28). The page has more activities without a time; they are not here. */
import type { WeeklySportsPage } from '../../../lib/weekly-sports';

const DAY = { name: 'Disability Activity Day', ages: 'Adults', price: 'Included in Active Club membership' };
const PLAY = { name: 'Family play session', price: '£2.50 per child', text: 'Indoor circle games, storytelling, arts and crafts, and free play with toys.' };
const FOOTBALL = { weekday: 3, place: 'Toryglen Regional Football Centre', href: 'https://glasgowclub.org/activities/asn-football/' };

export const GLASGOW_WEEKLY_SPORTS: WeeklySportsPage[] = [{
  slug: 'disability',
  h1: 'Disability sport in Glasgow',
  description: 'Weekly disability sport in Glasgow for adults and children: days, times, venues and prices for activity days, basketball, football and family play.',
  indexApproved: false,
  hour24: true,
  after: { title: 'Contact', lines: [{ text: 'Ask about a place on an activity day or at basketball:', link: { text: 'disabilitysport@glasgowlife.org.uk', href: 'mailto:disabilitysport@glasgowlife.org.uk' } }] },
  groups: [
    { id: 'adults', title: 'Adults', needs: ['Circuits, multi-sport, supervised gym and boccia', 'Adapted for wheelchair users'], sessions: [
      { ...DAY, weekday: 1, start: '10:00', end: '14:30', place: 'Glasgow Club Tollcross' }, { ...DAY, weekday: 3, start: '10:00', end: '14:30', place: 'Glasgow Club Gorbals' },
      { ...DAY, weekday: 5, start: '10:00', end: '14:00', place: 'Glasgow Club Springburn' }] },
    { id: 'children', title: 'Children and young people', sessions: [
      { weekday: 6, start: '12:00', end: '14:00', name: 'Basketball', ages: 'Ages 12 and over', price: '£3.50', place: 'Glasgow Club Donald Dewar', text: 'Mixed ability, with Glasgow Eagles. No experience needed.' }] },
    { id: 'additional-support-needs', title: 'Children with additional support needs', sessions: [
      { ...FOOTBALL, start: '17:00', end: '17:45', name: 'Family football', ages: 'Ages 5–10', price: '£3', text: 'Free play with a parent or carer.' },
      { ...FOOTBALL, start: '18:00', end: '18:45', name: 'Coached football', ages: 'Ages 5–10 and 11–15', price: '£5' },
      { ...PLAY, weekday: 6, start: '09:30', end: '11:30', place: 'Glasgow Club Donald Dewar', phone: '0141 276 0774' },
      { ...PLAY, weekday: 0, start: '10:00', end: '12:00', place: 'Glasgow Club Tollcross', phone: '0141 276 8282' },
      { ...PLAY, weekday: 0, start: '14:00', end: '16:00', place: 'Glasgow Club Palace of Art', phone: '0141 276 3896' }] },
  ],
  source: { name: 'Accessible sport and activities, Glasgow Life', href: 'https://www.glasgowlife.org.uk/sport/accessible-sport-and-activities' },
}];
