/** Owner 28 Dec 2026: most sessions end in March. A sports page with none left is noindex (so out of the sitemap) and not on /sports/, until new
 *  sessions are read. Real rows: the park list read 27 Dec 2026 and the five small-sports sources read 28 Dec 2026. */
import { describe, expect, it } from 'vitest';
import parks from './fixtures/park-sports-2026-12-27.json';
import leagues from './fixtures/park-sports-leagues-2026-12-28.json';
import offsite from './fixtures/park-sports-offsite-2026-12-30.json';
import gone from './fixtures/park-sports-gone-2026-12-31.json';
import periodRows from './fixtures/park-sports-periods-2026-12-30.json';
import small from './fixtures/small-sports-2026-12-28.json';
import { PARK_SPORTS, byPeriods, cardsOf, offsiteOf, parkSportsInArea, placeOf, sectionsOf, toRow, unclearDates, unreadPlaces, type ParkActivity } from './park-sports';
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
  it('every activity links with "Details", for screen readers too, never "Register": open play, classes, leagues and swims, on every sport\'s page', () => {
    const seen = new Set<string>();
    for (const sport of PARK_SPORTS) {
      for (const section of sectionsOf(sport, rows, TODAY, NONE)) for (const r of section.rows) {
        const html = parkSportHtml(sport, [{ ...section, rows: [r] }], null);
        seen.add(r.kind);
        expect(html, `${sport.slug} ${r.id}`).toContain('aria-label="Details: ');
        expect(html, `${sport.slug} ${r.id}`).not.toMatch(/\bregister\b/i);
      }
    }
    expect([...seen].sort()).toEqual(['class', 'event', 'league', 'open']);
  });
});

describe('the place on the registration site (owner 30 Dec 2026)', () => {
  const list = offsite.rows as unknown as ParkActivity[], adaptive = PARK_SPORTS.find((s) => s.slug === 'adaptive')!;
  const NOW = '2026-12-30';
  const names = new Map(list.filter((r) => r.area).map((r) => [r.area!, `Area ${r.area}`]));
  const htmlOf = (id: string, slug = 'adaptive', from = list) => {
    const sport = PARK_SPORTS.find((s) => s.slug === slug)!;
    return parkSportHtml(sport, [{ id: 'x', title: 'X', rows: sectionsOf(sport, from, NOW, names).flatMap((s) => s.rows).filter((r) => r.id === id) }], null);
  };
  const WINTRUST = 'Wintrust Sports Complex, 5499 W. 65th St., Bedford Park, IL 60638', HOPE = 'Hope Student Athletic Center, 2641 W. Harrison St., Chicago';
  // The owner's list of 30 Dec 2026, by activity_id; null = "see Details".
  const SHOWN: Record<string, string | null> = {
    629096: 'Agricultural High School Pool, 3857 W. 111th St.', 629100: 'Morgan Park Sports Center, 11505 S. Western Ave.', 629267: 'Bessemer Park, 8930 S. Muskegon Ave.',
    594162: 'First Ascent Avondale, 3516 N. Spaulding Ave., 60618', 596420: 'Northside Archery Club, 2818 N. Halsted St.', 599540: 'Cube Padel Chicago, 3900 S. Ashland Ave., 60609',
    ...Object.fromEntries(['594529', '594532', '624907'].map((i) => [i, 'Habetler Bowl, 5250 N. Northwest Hwy, 60630'])),
    ...Object.fromEntries(['594528', '597015', '597012', '597013'].map((i) => [i, 'Waveland Bowl, 3700 N. Western Ave., 60618'])),
    ...Object.fromEntries(['594534', '594535'].map((i) => [i, 'Lawn Lanes, 6750 S. Pulaski Rd, 60629'])),
    598955: 'McGuane Park, 2901 S. Poplar Ave., and Lawn Lanes, 6750 S. Pulaski Rd', 594530: 'Diversey River Bowl, 2211 W. Diversey Pkwy, 60647',
    ...Object.fromEntries(['594531', '598956'].map((i) => [i, 'Arena Lanes, 4700 W. 103rd St., Oak Lawn, IL 60453'])),
    ...Object.fromEntries(['597014', '629264'].map((i) => [i, 'Olympia Lanes, 4150 Calumet Ave., Hammond, IN 46320'])),
    598958: 'Dolton Bowl, 1401 E. Sibley Blvd., Dolton, IL 60419',
    ...Object.fromEntries(['595908', '598972', '598975', '598976', '598979', '598981', '624951', '628718', '626391'].map((i) => [i, WINTRUST])),
    ...Object.fromEntries(['595904', '595905', '595906', '595909', '595910', '595912', '598973'].map((i) => [i, `${WINTRUST}, and ${HOPE}`])),
    595907: null, 598977: null, 629251: null, 597016: null, 598978: null,
  };

  it('each of the 43 activities held elsewhere has its place; nothing of the park that runs it but the name', () => {
    expect(Object.keys(SHOWN)).toHaveLength(43);
    expect(list.filter((r) => offsiteOf(r)).map((r) => r.activity_id).sort()).toEqual(Object.keys(SHOWN).sort());
    for (const r of list.filter((x) => offsiteOf(x))) {
      const id = r.activity_id, html = htmlOf(id, id === '599540' ? 'veterans' : 'adaptive');
      expect(html, id).toContain(`Place: ${SHOWN[id] ?? 'see Details'}</span></p>`);
      expect(html.includes('data-lat'), id).toBe(!!SHOWN[id] && !SHOWN[id]!.includes(', and '));  // two places, or none known: last in "Nearest first"
      const gone = ['Register', ...(r.area ? [`Area ${r.area}`] : []), ...(r.address && id !== '598955' ? [r.address] : []), ...(r.latitude ? [Number(r.latitude).toFixed(4)] : [])];
      for (const g of gone) expect(html, `${id} ${g}`).not.toContain(g);
      if (r.area) expect(parkSportsInArea([r], r.area, NOW)).toEqual([]);
    }
  });
  it('the park runs it; without a park (594162, 596420, 599540 "at Offsite") only the place is there', () => {
    expect(htmlOf('597015')).toContain('<h3>Bowling (Special Recreation)</h3><p class="ps-meta">Run by Welles Park · <span data-ps-place>Place: Waveland Bowl, 3700 N. Western Ave., 60618</span></p>');
    expect(htmlOf('597015')).toMatch(/aria-label="Details: Bowling \(Special Recreation\), run by Welles Park, [^"]+">Details<\/a>/);
    for (const [id, slug] of [['594162', 'adaptive'], ['594162', 'veterans'], ['596420', 'adaptive'], ['596420', 'archery'], ['599540', 'veterans']]) {
      expect(htmlOf(id, slug), `${id} ${slug}`).toContain('<p class="ps-meta"><span data-ps-place>Place: ');
      expect(htmlOf(id, slug), `${id} ${slug}`).not.toMatch(/Offsite|Run by|Register/);
    }
  });
  it('an unclear text is no place, a new one in plain words is shown and named in the build log', () => {
    for (const t of ['Various Locations', 'Activities take place offsite at Wintrust,and Pullman Center  Athletic Center 2641 W Harrison Chicago IL 60612',
      'La Villita Park,2800 S. Sacramento , Chicago, Il. 60622CSO Multiplex 1301 E. 47th st.', 'off site, see the notes']) expect(placeOf(t).place, t).toBeNull();
    const fresh = { ...list.find((r) => r.activity_id === '597015')!, activity_id: '999', site_location: 'Timber Lanes, 1851 W. Irving Park Rd., Chicago, IL 60613' }; // changed: number, place
    expect(offsiteOf(fresh)).toMatchObject({ place: 'Timber Lanes, 1851 W. Irving Park Rd., 60613', lat: null });
    expect(unreadPlaces([fresh])).toEqual(['999 Timber Lanes, 1851 W. Irving Park Rd., Chicago, IL 60613']);
    expect(offsiteOf({ ...fresh, site_location: undefined })).toMatchObject({ place: null, runBy: 'Welles Park' }); // not read yet
    const swim = list.find((r) => r.activity_id === '598985')!;
    expect([offsiteOf({ ...swim, site_location: '' }), offsiteOf({ ...swim, site_location: 'Welles Park, 2333 W. Sunnyside Ave., Chicago' })]).toEqual([null, null]);
  });
  it('every adaptive activity links with "Details", also on the pages of its sport (598510 Warren Park, 598985)', () => {
    for (const s of sectionsOf(adaptive, list, NOW, names)) expect(parkSportHtml(adaptive, [s], null)).not.toContain('Register');
    expect(htmlOf('598510')).toContain('6601 N. Western Ave., 60645');
    expect(htmlOf('598510', 'pickleball')).toContain('>Details</a>');
    expect(htmlOf('598510', 'pickleball')).not.toContain('Register');
  });
});

describe('an activity with several periods (598978, owner 30 Dec 2026)', () => {
  const list = offsite.rows as unknown as ParkActivity[], of = (id: string) => byPeriods(list.filter((r) => r.activity_id === id)).map((r) => toRow(r, '2026-12-30', NONE)!);
  it('the days no period has are off, the others are not: nine Thursdays to Mar 11', () => {
    expect(of('598978')).toMatchObject([{ when: 'Thu 9 AM–2 PM', period: 'Jan 14 – Mar 11, 2027', off: '', last: '2027-03-11' }]);
    expect(of('629096')).toMatchObject([{ period: 'Jan 12 – Mar 9, 2027', off: 'Feb 9' }]);
    expect(of('598985').map((r) => [r.when, r.period, r.off])).toEqual([['Sat 11–11:30 AM and 12:30–1 PM', 'Jan 9 – Mar 13, 2027', 'Feb 13'], ['Sat 11:30 AM–12:30 PM', 'Jan 16 – Mar 13, 2027', 'Feb 13']]);
    expect(of('598280').map((r) => [r.when, r.period, r.off])).toEqual([['Wed, Fri 10–11 AM; Sat 10:15–11:15 AM', 'Jan 6 – Mar 12, 2027', ''],
      ['Mon 10–11 AM; Tue 9–10 AM and 11 AM–noon; Thu 9–10 AM', 'Feb 8 – Feb 11, 2027', ''], ['Mon, Wed, Fri 10–11 AM; Tue 9–10 AM and 11 AM–noon; Thu 9–10 AM; Sat 10:15–11:15 AM', 'Mar 15 – Mar 27, 2027', '']]);
  });
  it('"Not on" never names the last day shown, with or without the site\'s periods', () => {
    for (const r of [...list, ...list.map((x) => ({ ...x, activity_id: `${x.activity_id}0` })), ...rows]) for (const x of byPeriods([r])) {  // changed: the number, so that nothing is known of it
      const row = toRow(x, '2026-12-30', NONE);
      if (row?.off) expect(row.period.replace(/, \d{4}$/, '').endsWith(row.off.split(', ').at(-1)!), `${r.activity_id} ${row.period} not on ${row.off}`).toBe(false);
    }
  });
  it('periods read for another sentence of the list are not used', () => {
    const r = { ...list.find((x) => x.activity_id === '598978')!, date_notes: 'From January 14, 2027 to March 11, 2027 Each Thursday from 9am to 2pm' }; // changed: the sentence
    expect(byPeriods([r])).toEqual([r]);
  });
});

describe('periods as on the registration site, shown by the owner\'s rule of 30 Dec 2026', () => {
  const all = [...periodRows.rows, ...offsite.rows] as unknown as ParkActivity[], NOW = '2026-12-30';
  const lines = (id: string, today = NOW, list = all) => cardsOf(byPeriods(list.filter((r) => r.activity_id === id)).map((r) => toRow(r, today, NONE)!).filter(Boolean)).flatMap((c) => c.lines).map((l) => [l.when, l.period, l.off]);
  it('a break: one line with each stretch, never one span (629438, 629426)', () => {
    expect(lines('629438')).toEqual([['Mon, Wed–Thu 6–7 PM; Sat 10–11 AM', 'Feb 8–13 and Mar 15–27', '']]);
    expect(lines('629426')).toEqual([['Mon–Fri 4–5 PM; Sat 12:30–2:30 PM', 'Feb 8–13 and Mar 15–27', '']]);
    expect(lines('629438', '2027-02-14')).toEqual([['Mon, Wed–Thu 6–7 PM; Sat 10–11 AM', 'Mar 15 – Mar 27, 2027', '']]); // the first stretch is over
    expect(lines('618723')).toEqual([['Wed 6:30–9:30 PM', 'Sep 9 – Mar 3, 2027 and Apr 14 – May 12, 2027', '']]); // over the new year, with the years
  });
  it('no session missed between two periods with the same days and hours: one (595781, a weekend between)', () => {
    expect(lines('595781')).toEqual([['Mon, Fri 9:15–10:15 AM', 'Jan 4 – Mar 26, 2027', 'Jan 18, Feb 15']]);
  });
  it('other days or hours: a row per period, canceled days only in their own (594168, 629573)', () => {
    expect(lines('594168').map(([, period, off]) => [period, off])).toEqual([['Jan 4 – Mar 12, 2027', 'Jan 18, Feb 15'], ['Feb 8 – Feb 13, 2027', ''], ['Mar 15 – Mar 27, 2027', '']]);
    expect(lines('594168')[0][0]).toBe('Mon–Fri 1–2:45 PM');
    expect(lines('629573').map(([, period]) => period)).toEqual(['Feb 8 – Feb 14, 2027', 'Mar 15 – Mar 28, 2027']); // the site has no 11 o'clock on Sundays in March
  });
  it('unclear times are off and named in the build log (598276 at Gill; 629638; a day canceled in the list only)', () => {
    expect(lines('598276')).toEqual([['Mon, Fri 10–11 AM', 'Jan 4 – Mar 12, 2027', 'Jan 18, Feb 12, Feb 15'], ['Tue–Thu 10–11 AM', 'Feb 9 – Feb 11, 2027', ''], ['Mon–Thu 10–11 AM', 'Mar 15 – Mar 25, 2027', '']]);
    const ada = { ...all.find((r) => r.activity_id === '587239')!, canceled: '' }; // changed: not canceled as a whole
    expect(lines('587239', NOW, [ada])).toEqual([['Tue, Fri 8–9:30 PM; Sat 4–5:30 PM', 'Sep 8 – Jan 2, 2027', 'Jan 1']]);
    expect(lines('629638')[0][2]).toBe('Jan 18, Feb 10, Feb 12, Feb 15');
    expect(unclearDates([ada], NOW)).toEqual(['587239 2027-01-01']);
    expect(unclearDates(all, NOW)).toEqual(['629638 2027-02-10, 2027-02-12', '598276 2027-03-19, 2027-03-26']);
  });
  it('an activity canceled on the registration site is on no page and no area, though the city\'s list has it (587239 Boxing at Ada, owner 30 Dec 2026)', () => {
    const ada = all.find((r) => r.activity_id === '587239')!, boxing = PARK_SPORTS.find((s) => s.slug === 'boxing')!;
    const shown = (r: ParkActivity) => [sectionsOf(boxing, [r], NOW, NONE).length, parkSportsInArea([r], r.area!, NOW).length, parkSportsList([r], NOW) ? 1 : 0];
    expect(ada.area).toBeTruthy();
    expect(shown(ada)).toEqual([0, 0, 0]);
    const fresh = { ...ada, activity_id: '700003' }; // changed: the number, so nothing is known of it
    expect(shown(fresh)).toEqual([1, 1, 1]);
    expect(shown({ ...fresh, canceled: 'Cancelled as of Jul 27, 2026.' })).toEqual([0, 0, 0]);
  });
  it('598433 is in Palmisano Park, not in McGuane Park; the four swims the registration site no longer has are on no page (owner 31 Dec 2026)', () => {
    const list = gone.rows as unknown as ParkActivity[], html = (slug: string, from: ParkActivity[]) => {
      const sport = PARK_SPORTS.find((s) => s.slug === slug)!;
      return parkSportHtml(sport, sectionsOf(sport, from, '2026-12-31', NONE), null);
    };
    const mcguane = html('pickleball', list);
    expect(mcguane).toContain('Run by McGuane Park · <span data-ps-place>Place: Palmisano Park, 2700 S. Halsted St., 60608</span>');
    expect(mcguane).not.toContain('2901 S. Poplar');
    expect(parkSportsInArea(list, 'bridgeport', '2026-12-31')).toEqual([]);
    const swims = list.filter((r) => r.activity_id !== '598433');
    expect(swims).toHaveLength(4);
    for (const r of swims) {
      expect(sectionsOf(PARK_SPORTS.find((s) => s.slug === 'open-swim')!, [r], '2026-12-31', NONE), r.activity_id).toEqual([]);
      expect(parkSportsInArea([r], r.area!, '2026-12-31'), r.activity_id).toEqual([]);
      expect(sectionsOf(PARK_SPORTS.find((s) => s.slug === 'open-swim')!, [{ ...r, canceled: '' }], '2026-12-31', NONE), r.activity_id).toHaveLength(1); // changed: back on the site
    }
  });
});
