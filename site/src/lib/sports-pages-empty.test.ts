/** Owner 28 Dec 2026: most sessions end in March. A sports page with none left is noindex (so out of the sitemap) and not on /sports/, until new
 *  sessions are read. Real rows: the park list read 27 Dec 2026 and the five small-sports sources read 28 Dec 2026. */
import { describe, expect, it } from 'vitest';
import parks from './fixtures/park-sports-2026-12-27.json';
import leagues from './fixtures/park-sports-leagues-2026-12-28.json';
import small from './fixtures/small-sports-2026-12-28.json';
import { PARK_SPORTS, sectionsOf, type ParkActivity } from './park-sports';
import { parkSportHtml, parkSportsList, sportNoindex } from './park-sports-page';
import { SMALL_SPORTS, countOf, smallSportsList } from './small-sports-page';
import { fresh, type SmallSportsSource } from './small-sports';

const rows = [...parks.rows.map((r) => ({ ...r, url: r.information_link.url })), ...leagues.rows] as unknown as ParkActivity[];
const NONE = new Map<string, string>();
const TODAY = '2026-12-28', AFTER = '2027-12-31';
const listed = (html: string) => [...html.matchAll(/href="\/sports\/([a-z-]+)\/"/g)].map((m) => m[1]);
const noindexed = (list: ParkActivity[], today: string) => PARK_SPORTS.filter((s) => sportNoindex(sectionsOf(s, list, today, NONE))).map((s) => s.slug);

describe('a sports page with no session left', () => {
  it('parks: noindex and off the list together, on every day of the season', () => {
    for (const day of [TODAY, '2027-02-01', '2027-03-15', '2027-04-05', '2027-06-01', AFTER]) {
      const gone = noindexed(rows, day);
      expect(listed(parkSportsList(rows, day)), day).toEqual(PARK_SPORTS.map((s) => s.slug).filter((s) => !gone.includes(s)));
    }
    expect(noindexed(rows, TODAY)).not.toContain('floor-hockey');
    expect(noindexed(rows, AFTER)).toEqual(PARK_SPORTS.map((s) => s.slug));
    expect(parkSportsList(rows, AFTER)).toBe('');
  });
  it('one sport ends before the others, and is back when a new session is read', () => {
    const floor = (day: string, list = rows) => [noindexed(list, day).includes('floor-hockey'), listed(parkSportsList(list, day)).includes('floor-hockey')];
    const two = rows.filter((r) => /pickleball/i.test(r.title) || leagues.rows.some((l) => l.activity_id === r.activity_id));
    expect(floor('2027-04-04', two)).toEqual([false, true]); // Merrimac's last Sunday
    expect(floor('2027-04-05', two)).toEqual([true, false]);
    // changed: Merrimac's league a year later (its three dates)
    const next = two.map((r) => (r.activity_id === '594858' ? JSON.parse(JSON.stringify(r).replaceAll('2027', '2028')) : r));
    expect(floor('2027-04-05', next)).toEqual([false, true]);
  });
  it('bowling, roller derby and curling: listed exactly while something is left, and gone when the sources are 45 days old', () => {
    const sources = small as unknown as SmallSportsSource[];
    for (const day of [TODAY, '2027-01-24', '2027-03-14', AFTER]) {
      expect(listed(smallSportsList(sources, day)), day).toEqual(SMALL_SPORTS.filter((s) => countOf(s.slug, sources, day) > 0).map((s) => s.slug));
    }
    expect(listed(smallSportsList(sources, TODAY))).toEqual(['bowling', 'roller-derby', 'curling']);
    expect(countOf('roller-derby', sources, '2027-03-14')).toBe(0); // the last night is 13 March
    expect(smallSportsList(fresh(sources, Date.parse('2027-03-01T00:00:00Z')), '2027-03-01')).toBe('');
  });
});

describe('leagues in the parks', () => {
  it('the source\'s type stands right before the price (594858 Merrimac, 594857 Kelvyn)', () => {
    const sport = PARK_SPORTS.find((s) => s.slug === 'floor-hockey')!;
    const html = parkSportHtml(sport, sectionsOf(sport, leagues.rows as unknown as ParkActivity[], TODAY, NONE), null);
    expect(html).toContain('Adult · Team league · $315');
    expect(html).toContain('Adult · Individual league · $26');
  });
  it('a league links with "Details", for screen readers too; open play and classes keep "Register", on every sport\'s page', () => {
    let leagueRows = 0, others = 0;
    for (const sport of PARK_SPORTS) {
      const sections = sectionsOf(sport, rows, TODAY, NONE);
      for (const section of sections) for (const r of section.rows) {
        const html = parkSportHtml(sport, [{ ...section, rows: [r] }], null);
        const [word, not] = r.league ? ['Details', 'Register'] : ['Register', 'Details'];
        if (r.league) leagueRows++; else others++;
        expect(html, `${sport.slug} ${r.id}`).toContain(`aria-label="${word}: `);
        expect(html, `${sport.slug} ${r.id}`).not.toContain(`${not}: `);
        expect(html, `${sport.slug} ${r.id}`).not.toContain(`>${not}</a>`);
      }
    }
    expect(leagueRows).toBeGreaterThanOrEqual(2);
    expect(others).toBeGreaterThan(20);
  });
});
