/** /city-hall/ while city_meetings is paused (owner 2026-12-18). Real data: configs/brookings_sd.json (city_meetings paused since
 *  2026-12-18, base_url https://cityofbrookings.legistar.com) and the last successful read, scrape_runs 16157
 *  (brookings_sd city_meetings, status ok, finished_at 2026-12-05 23:02:28Z = 17:02 on Dec 5 in America/Chicago). */
import { describe, expect, it } from 'vitest';
import brookingsConfig from '../../../configs/brookings_sd.json';
import broomfieldConfig from '../../../configs/broomfield_co.json';
import { MEETINGS_TOWNS } from '../config/meetings';
import { readFileSync } from 'node:fs';
import { lastUpdatedSentence, pausedMeetingsNotice, publicCalendarUrl } from './meetings-paused';

const LAST_OK = '2026-12-05T23:02:28.316586Z';
const TZ = 'America/Chicago';

/** brookings_sd.json with only city_meetings.paused changed. */
function withPause(paused: unknown): any {
  const c = brookingsConfig as any;
  return { ...c, data_sources: { ...c.data_sources, city_meetings: { ...c.data_sources.city_meetings, paused } } };
}

describe('pausedMeetingsNotice', () => {
  it('links the City\'s Legistar calendar and gives the last update while Brookings is paused', () => {
    expect(pausedMeetingsNotice(brookingsConfig, LAST_OK, TZ)).toEqual({
      href: 'https://cityofbrookings.legistar.com/Calendar.aspx',
      lastUpdated: 'December 5, 2026',
    });
  });

  it('says nothing once the pause is lifted, or for a running source elsewhere', () => {
    expect(pausedMeetingsNotice(withPause(undefined), LAST_OK, TZ)).toBeNull();
    expect(pausedMeetingsNotice(broomfieldConfig, LAST_OK, 'America/Denver')).toBeNull();
  });

  it('leaves the date out when no successful read is known, never guessing one', () => {
    expect(pausedMeetingsNotice(brookingsConfig, null, TZ)).toEqual({
      href: 'https://cityofbrookings.legistar.com/Calendar.aspx', lastUpdated: null });
  });

  it('uses the town zone for the date (23:02 UTC is still Dec 5 in Brookings)', () => {
    expect(pausedMeetingsNotice(brookingsConfig, '2026-12-06T05:30:00Z', TZ)?.lastUpdated).toBe('December 5, 2026');
  });

  it('builds the public calendar from base_url only', () => {
    expect(publicCalendarUrl({ type: 'legistar', base_url: 'https://cityofbrookings.legistar.com/' }))
      .toBe('https://cityofbrookings.legistar.com/Calendar.aspx');
    expect(publicCalendarUrl({ type: 'legistar' })).toBeNull();
  });
});

describe('lastUpdatedSentence', () => {
  it('names the City, since the county meetings on the same page are still read', () => {
    const when = pausedMeetingsNotice(brookingsConfig, LAST_OK, TZ)!.lastUpdated!;
    expect(lastUpdatedSentence(MEETINGS_TOWNS.brookings_sd.authority, when)).toBe('City of Brookings meetings were last updated December 5, 2026.');
  });

  it('is what /city-hall/ prints, and the page no longer speaks of the whole list', () => {
    const page = readFileSync(new URL('../pages/city-hall.astro', import.meta.url), 'utf8');
    expect(page).toContain('{lastUpdatedSentence(meetingsTown.authority, pausedNotice.lastUpdated)}');
    expect(page).not.toContain('Our meeting list');
  });
});
