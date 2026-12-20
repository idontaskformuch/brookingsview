/** Manchester View's front-page settings (M2 skeleton, 20 Dec 2026), British English like Glasgow's. Only the pages every town
 *  builds; facilities/holidays join when their sources do (M7). Same shape as config/front-page.ts. */
import type { FrontPageConfig } from '../front-page';

export const MANCHESTER_FRONT_PAGE: FrontPageConfig = {
  holiday: { daysBefore: 14, showOnDay: true, daysAfter: 0, leadWithinDays: 7 },
  // No Met Office source yet (weather off); traffic never leads (no source).
  alerts: { weatherEvents: [], metOfficeLevels: ['amber', 'red'], traffic: false },
  // GMCA meetings arrive in M7b; until then no body leads.
  meeting: { withinDays: 2, leadBodies: [] },
  big: { sports: [], withinDays: 3 },
  minEvents: 3,
  guides: [
    { title: 'Council meetings and agendas', url: '/city-hall/', deck: "Where each of Greater Manchester's ten councils publishes its meetings, agendas and minutes." },
    { title: 'Events calendar', url: '/events/', deck: 'Everything listed in the coming weeks, by day.' },
  ],
};
