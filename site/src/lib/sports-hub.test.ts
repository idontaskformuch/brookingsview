// Real rows (CLAUDE.md #15): sports-hub.fixture.json = live sport_events for town glasgow, read 2026-12-04 (ids in the file). Kantfall on
// a real row with one changed field are marked in the test. Sportmonks rows are display data only (not for redistribution).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import fixture from './sports-hub.fixture.json';
import { townSportsBlock } from './town-sports-config';
import {
  configHomeVenue, distanceText, eveningSportGames, hubGames, hubProgramIds, hubStrings, hubTeams, isForbiddenDeepLink, isSportsHub, latestResults,
  nextGame, registerBySport, teamForm, teamIndexable, teamLedeLine, weekDays, type HubRow,
} from './sports-hub';
import { sportLabel } from './sports-registry.generated';
import { buildEveningEntries } from './evening-items';
import { eveningRow } from './evening-rows';
import { eveningPopDays } from './pop-days';

const block = townSportsBlock('glasgow');
const on = { ...block, enabled: true };
const ctx = { city: 'Glasgow', country: 'gb', locale: 'en-GB', tz: 'Europe/London' };
const rows: HubRow[] = (fixture as any[]).map((r) => ({
  id: r.id, source: r.source, programId: r.program_id, homeProgramId: r.home_program_id, homeName: r.home_name, awayProgramId: r.away_program_id,
  awayName: r.away_name, startAt: new Date(r.start_at), tz: r.tz, timeTba: r.time_tba, status: r.status, scoreHome: r.score_home,
  scoreAway: r.score_away, venue: r.venue, competition: r.competition, url: r.url,
}));
const games = hubGames(rows, on, ctx);
/** The same rows with the Clan's entry for 30 Dec 2026 taken out of the config: the span 26 Dec-1 Jan (unconfirmed) decides, as it did until 28 Dec. */
const beforeBox = hubGames(rows, { ...on, programs: on.programs!.map((p: any) => (p.id === 'glasgow-clan'
  ? { ...p, venue_overrides: p.venue_overrides.filter((o: any) => o.date !== '2026-12-30') } : p)) }, ctx);
const byId = (id: number) => games.find((g) => g.id === id)!;
const team = (id: string) => hubTeams(on).find((t) => t.id === id)!;

describe('sports hub gate', () => {
  it('Glasgow is a hub only while sports.enabled is true (on since S7, owner 2026-12-05); Brookings (enabled, no register) never', () => {
    expect(block.enabled).toBe(true);
    expect(isSportsHub(block)).toBe(true);
    expect(isSportsHub({ ...block, enabled: false })).toBe(false);
    expect(isSportsHub(on)).toBe(true);
    expect(isSportsHub(townSportsBlock('brookings_sd'))).toBe(false);
    expect(isSportsHub(townSportsBlock('moreno_valley_ca'))).toBe(false);
  });
  it('reads the seven teams plus the Sportmonks league program', () => {
    expect(hubTeams(on).map((t) => t.id)).toEqual(['celtic', 'rangers', 'queens-park', 'queens-park-women', 'glasgow-clan', 'gladiators-men', 'gladiators-women']);
    expect(hubProgramIds(on)).toContain('scottish-premiership');
  });
});

describe('a row as the hub shows it', () => {
  it('Sportmonks 262: Celtic v St. Johnstone, Celtic Park, the club fixtures page as link, no town (Glasgow)', () => {
    expect(byId(262)).toMatchObject({ title: 'Celtic v St. Johnstone', day: 'Sat 5 Dec', time: '15:00', venue: 'Celtic Park', place: null,
      href: 'https://www.celticfc.com/fixtures/', sourceDomain: 'celticfc.com', sportmonks: true, teamIds: ['celtic'], group: 'town' });
  });
  it('Clan 3979 at home: no venue in the source -> Braehead Arena from config, Renfrew, about 5 miles', () => {
    expect(byId(3979)).toMatchObject({ title: 'Glasgow Clan v Cardiff Devils', venue: 'Braehead Arena', place: 'Renfrew',
      distance: 'about 5 miles from the city centre', href: 'https://clanihc.com/games/fixtures/' });
  });
  it('Clan 3986 (30 Dec) and 3987 (31 Dec): OVO Hydro, in Glasgow; 3986 without its own entry (F16, before 28 Dec): venue to be confirmed', () => {
    expect(byId(3986)).toMatchObject({ venue: 'OVO Hydro', place: null });
    expect(beforeBox.find((g) => g.id === 3986)).toMatchObject({ venue: 'Venue to be confirmed', place: null, distance: null });
    expect(byId(3987)).toMatchObject({ venue: 'OVO Hydro', place: null });
    expect(configHomeVenue(team('glasgow-clan'), '2027-01-01')).toEqual({ venue: null, tbc: true });
    expect(configHomeVenue(team('glasgow-clan'), '2027-01-02')).toEqual({ venue: 'Braehead Arena', tbc: false });
  });
  it('Gladiators women 4084 at home: the Arena at Playsport, East Kilbride, no distance (no coordinates), group around', () => {
    expect(byId(4084)).toMatchObject({ venue: 'the Arena at Playsport', place: 'East Kilbride', distance: null, group: 'around' });
  });
  it('an away game shows only the source venue, never a town: 1378 Caledonian Stadium; 3977/3978 Clan away, no venue', () => {
    expect(byId(1378)).toMatchObject({ title: 'Inverness Caledonian Thistle v Queen\'s Park', venue: 'Caledonian Stadium', place: null });
    expect(byId(3978)).toMatchObject({ title: 'Coventry Blaze v Glasgow Clan', venue: null, place: null });
  });
  it('Queen\'s Park 1377 at home: the ground as the club\'s own address writes it, not as the calendar row does', () => {
    expect(rows.find((r) => r.id === 1377)!.venue).toBe('The city Stadium');
    expect(byId(1377)).toMatchObject({ venue: 'The City Stadium', place: null, venueUnknown: false });
  });
  it('Queen\'s Park Women 1414 at Kirkintilloch: town without distance', () => {
    expect(byId(1414)).toMatchObject({ venue: 'Kirkintilloch Community Sport Complex', place: 'Kirkintilloch', distance: null });
  });
  it('the Old Firm game 292 belongs to both teams, once, with the home side\'s link', () => {
    expect(games.filter((g) => g.id === 292)).toHaveLength(1);
    expect(byId(292)).toMatchObject({ teamIds: ['celtic', 'rangers'], href: 'https://www.rangers.co.uk/fixture/list/65' });
  });
  it('a final carries the score; a played game without a kick-off time shows none (4015 London Lions 87-76, time_tba)', () => {
    expect(byId(255)).toMatchObject({ result: '3–0', status: 'final', time: '19:45' });
    expect(byId(4015)).toMatchObject({ result: '87–76', time: '' });
    // An upcoming game without a time says TBA (262 with time_tba set: the one changed field).
    expect(hubGames([{ ...rows.find((r) => r.id === 262)!, timeTba: true }], on, ctx)[0].time).toBe('TBA');
  });
  it('another club\'s Sportmonks game never shows (211 Aberdeen v St. Johnstone, deleted 4 Dec; the one changed field: id)', () => {
    const other = { ...rows.find((r) => r.id === 262)!, id: 211, homeName: 'Aberdeen', awayName: 'St. Johnstone' };
    expect(hubGames([other], on, ctx)).toEqual([]);
  });
  it('a row with no link anywhere is dropped (262 with Celtic\'s fixtures_link removed: the one changed field)', () => {
    const noLink = { ...on, programs: on.programs.map((p: any) => (p.id === 'celtic' ? { ...p, fixtures_link: undefined } : p)) };
    expect(hubGames(rows.filter((r) => r.id === 262), noLink, ctx)).toEqual([]);
  });
});

describe('the week, the next match, results', () => {
  const today = '2026-12-04';
  it('days from today for seven days, town first, around after, digest only with two or more games', () => {
    const days = weekDays(games, today, ctx);
    expect(days.map((d) => d.ymd)).toEqual(['2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07']);
    const sat = days[1];
    expect(sat.town.map((g) => g.id)).toEqual([262, 1377, 3977]);
    expect(sat.digest).toBe('3 matches');
    const sun = days[2];
    expect([sun.town.map((g) => g.id), sun.around.map((g) => g.id)]).toEqual([[3978], [4084]]);
    expect(sun.digest).toBe('+1 around Glasgow');
    expect(days[0]).toMatchObject({ town: [], digest: null });
  });
  it('next match: the first scheduled town game from now (Fri 4 Dec 12:00 UTC -> 262 Celtic, Sat 15:00)', () => {
    expect(nextGame(games, Date.parse('2026-12-04T12:00:00Z'), 'town')?.id).toBe(262);
  });
  it('latest results: finals of the last seven days, newest first', () => {
    expect(latestResults(games, today).map((g) => g.id)).toEqual([255, 259, 4015]);
  });
  it('form from the team\'s side: Celtic won at Dundee (259, 1-3)', () => {
    expect(teamForm(games, team('celtic')).map((f) => f.result)).toEqual(['win']);
    expect(teamForm(games, team('queens-park-women')).map((f) => [f.game.id, f.result])).toEqual([[1411, 'loss'], [1413, 'win']]);
  });
  it('index rule: >= 1 upcoming and >= 5 games within 60 days', () => {
    // Clan has exactly 5 rows in the fixture (3977, 3978, 3979, 3986, 3987), all upcoming -> index; one fewer -> noindex.
    expect(teamIndexable(games, team('glasgow-clan'), today)).toBe(true);
    expect(teamIndexable(games.filter((g) => g.id !== 3979), team('glasgow-clan'), today)).toBe(false);
    expect(teamIndexable(games.filter((g) => g.status === 'final'), team('rangers'), today)).toBe(false);
  });
});

describe('register and links', () => {
  it('per sport, teams with a source first (own page), then link rows; register_only left out', () => {
    const reg = registerBySport(on, 'gb');
    expect(reg.map((r) => r.label)).toEqual(['Football', 'Ice hockey', 'Basketball', 'Rugby', 'Hockey']);
    const football = reg[0].entries;
    expect(football.slice(0, 4).map((e) => e.href)).toEqual(['/sports/celtic/', '/sports/rangers/', '/sports/queens-park/', '/sports/queens-park-women/']);
    expect(football.some((e) => e.id === 'queens-park-u19')).toBe(false);
    expect(reg.flatMap((r) => r.entries).some((e) => e.id.includes('cricket'))).toBe(false);
  });
  it('no register link is a deep link into a forbidden domain', () => {
    expect(registerBySport(on, 'gb').flatMap((r) => r.entries).filter((e) => isForbiddenDeepLink(e.href))).toEqual([]);
    expect(isForbiddenDeepLink('https://www.glasgowwarriors.org/')).toBe(false);
    expect(isForbiddenDeepLink('https://www.eliteleague.co.uk/schedule')).toBe(true);
    expect(isForbiddenDeepLink('https://fixtures.scottishrugby.org/')).toBe(true);
    expect(isForbiddenDeepLink('https://clanihc.com/games/fixtures/')).toBe(false);
  });
});

describe('dist QA for the hub (spec section 4)', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { sportsHubProblems } = await import('./sports-hub-dist.mjs');
  const html = await import('./sports-hub-html');
  const { hubStrings } = await import('./sports-hub');
  const s = hubStrings('gb');
  const today = '2026-12-04';
  const days = weekDays(games, today, ctx);
  const body = html.hubStyleHtml() + html.hubBodyHtml({
    h1: 'x', s, next: nextGame(games, Date.parse('2026-12-04T12:00:00Z'), 'town'), nextSport: 'Football', days, aroundLabel: 'Around Glasgow',
    sportOf: () => 'Football', results: latestResults(games, today), register: registerBySport(on, 'gb'),
  }) + `<ul class="hub-rows">${html.gameRowHtml(byId(3979))}</ul>`; // Clan at Braehead, 13 Dec (a distance)
  const credit = '<p data-osm-credit>Distances: © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a></p>';
  const mk = (page: string, extra: Record<string, string> = {}) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-dist-'));
    fs.mkdirSync(path.join(root, 'sports'), { recursive: true });
    fs.writeFileSync(path.join(root, 'sports', 'index.html'), page);
    for (const [f, t] of Object.entries(extra)) fs.writeFileSync(path.join(root, f), t);
    return root;
  };
  it('the hub built from real rows passes (rows with links, credit with the Braehead distance, no deep links)', () => {
    expect(body).toContain('data-distance');
    expect(sportsHubProblems(mk(body + credit, { 'rss.xml': '<rss><item><title>Glasgow Christmas Market</title></item></rss>' }))).toEqual([]);
  });
  it('fails without the OpenStreetMap credit when a distance is shown', () => {
    expect(sportsHubProblems(mk(body)).join('\n')).toMatch(/OpenStreetMap credit/);
  });
  it('fails on a row without a source link (262 with its link removed: the one changed field)', () => {
    const row = html.gameRowHtml({ ...byId(262), href: '' } as any).replace(/<a class="hub-row__src"[^>]*>[^<]*<\/a>/, '');
    expect(sportsHubProblems(mk(`<ul>${row}</ul>`)).join('\n')).toMatch(/without a source link/);
  });
  it('fails on a home venue missing from sports.venues: Queen\'s Park Women 1413 at Petershill Park (real row, 22 Nov)', () => {
    // Found 4 Dec and fixed the same day (Petershill Park added to sports.venues: Glasgow, no town shown). The one changed field here:
    // the config without that venue, as it was before the fix.
    expect(byId(1413)).toMatchObject({ venueUnknown: false, place: null });
    const { 'Petershill Park': _dropped, ...before } = on.venues;
    const g = hubGames(rows.filter((r) => r.id === 1413), { ...on, venues: before }, ctx)[0];
    expect(g.venueUnknown).toBe(true);
    expect(sportsHubProblems(mk(`<ul>${html.gameRowHtml(g)}</ul>`)).join('\n')).toMatch(/Petershill Park" is not in sports.venues/);
  });
  it('fails on a deep link into a home-page-only domain', () => {
    expect(sportsHubProblems(mk(body + credit + '<a href="https://www.eliteleague.co.uk/schedule">x</a>')).join('\n')).toMatch(/deep link/);
  });
  it('fails when an export holds a Sportmonks row the hub shows (262 Celtic v St. Johnstone in rss.xml)', () => {
    const p = sportsHubProblems(mk(body + credit, { 'rss.xml': '<rss><item><title>Celtic v St. Johnstone</title></item></rss>' }));
    expect(p.join('\n')).toMatch(/Sportmonks row \("Celtic v St\. Johnstone"\)/);
  });
  it('a town without hub pages passes', () => {
    expect(sportsHubProblems(mk('<p>Regional sports</p>'))).toEqual([]);
  });
});

describe('the Worker sends /sports/ home in a town that does not build it', async () => {
  const { resolveStaticGateRedirect } = await import('../../server/_shared');
  const { sportsHubTowns } = await import('./sports-hub-gate.mjs');
  it('Glasgow keeps its /sports/ redirect exactly while it is not a hub (remove it in the same change that sets sports.enabled)', () => {
    const hub = sportsHubTowns().includes('glasgow');
    expect(resolveStaticGateRedirect('/sports/', 'glasgow') === null).toBe(hub);
    expect(resolveStaticGateRedirect('/sports/', 'moreno_valley_ca')).toBeNull();
  });
  it('the .mjs gate and the TS gate agree for every town', () => {
    for (const t of ['brookings_sd', 'moreno_valley_ca', 'broomfield_co', 'glasgow']) {
      expect(sportsHubTowns().includes(t), t).toBe(isSportsHub(townSportsBlock(t)));
    }
  });
});

describe('/tonight/ and /this-weekend/ sport group (sports-deep S7, owner 2026-12-05)', () => {
  // Same real rows (sports-hub.fixture.json, 2026-12-04). Only games at a venue in sports.venues: home games, both groups.
  const ev = eveningSportGames(games, on);
  it('home games of town and around teams, never away, played, or venue-to-be-confirmed games', () => {
    expect(ev.map((g) => g.id)).toEqual([4016, 262, 1377, 4084, 1414, 3979, 3986, 3987, 292]);
    for (const away of [265, 1378, 3977, 4085]) expect(ev.some((g) => g.id === away)).toBe(false); // Easter Road, Inverness, Nottingham, Leicester
    expect(eveningSportGames(beforeBox, on).some((g) => g.id === 3986)).toBe(false); // "Venue to be confirmed" (Clan, unconfirmed override)
    expect(ev.some((g) => g.id === 255)).toBe(false); // final
  });
  it('the town is always known: around at East Kilbride, Clan at Braehead in Renfrew, Celtic Park in Glasgow', () => {
    const by = (id: number) => ev.find((g) => g.id === id)!;
    expect([by(4016).town, by(4016).group]).toEqual(['East Kilbride', 'around']);
    expect([by(3979).town, by(3979).venue]).toEqual(['Renfrew', 'Braehead Arena']);
    expect([by(262).town, by(262).href]).toEqual(['Glasgow', 'https://www.celticfc.com/fixtures/']);
  });
  it('as evening rows: group Sport, source link, the town only outside the city (owner 2026-12-06), drive time only outside it', () => {
    const entries = buildEveningEntries({
      feed: [], now: new Date('2026-12-04T12:00:00Z'), timezone: 'Europe/London', checked: '2026-12-04', cityName: 'Glasgow', sport: ev,
    });
    const celtic = entries.find((e) => e.id === 'sport:262')!;
    expect([celtic.group, celtic.source, celtic.venueCity, celtic.driveMinutes]).toEqual(['Sport', 'sport', null, null]);
    expect(eveningRow(celtic, 'Glasgow', 'Europe/London').place).toEqual(['Celtic Park']);
    const clan = entries.find((e) => e.id === 'sport:3979')!;
    expect(clan.driveMinutes).not.toBeNull();
    expect(eveningRow(clan, 'Glasgow', 'Europe/London').place).toEqual(['Braehead Arena', 'Renfrew']);
  });
  it('the pages pass the hub games in; a town without a hub gets none', () => {
    const read = (f: string) => readFileSync(fileURLToPath(new URL(f, import.meta.url)), 'utf8');
    for (const p of ['../components/town-evening/TownTonight.astro', '../components/town-evening/TownWeekend.astro']) expect(read(p)).toContain('sport: await eveningSportGamesForTown(),');
    expect(read('./sports-hub-page.ts')).toMatch(/if \(!isSportsHub\(block\)\) return \[\];/);
  });
});

describe('team page lede line: data only (hub-lede__meta allowed in content_first.mjs, owner yes 2026-12-05, S7)', () => {
  const s = hubStrings('gb');
  const places = (on.venues ?? {}) as Record<string, { lat: number | null; lon: number | null; town: string }>;
  const origin = places[on.distance_origin as string];
  it('the only template in the line is "Home: {venue}" (and the distance template); no other words', () => {
    expect(s.team_home_ground).toBe('Home: {venue}');
    expect(hubStrings('us').team_home_ground).toBe('Home: {venue}');
  });
  it('every segment of every team\'s line is one of the allowed fields: sport label, a competition of its games, Home: ground, town, distance', () => {
    for (const t of hubTeams(on)) {
      const mine = games.filter((g) => g.teamIds.includes(t.id));
      const comps = new Set(mine.map((g) => g.competition));
      const competition = comps.size === 1 ? [...comps][0] : null;
      const ground = t.home_venue ?? mine.find((g) => g.home === t.name && g.venue && g.venue !== s.venue_tbc)?.venue ?? null;
      const at = ground ? places[ground] : undefined;
      const place = at && at.town !== 'Glasgow' ? at.town : null;
      const distance = place ? distanceText(at, origin, s) : null;
      const line = teamLedeLine({ sport: sportLabel(t.sport, 'gb'), competition, ground, place, distance }, s);
      const allowed = new Set([sportLabel(t.sport, 'gb'), competition, ground && `Home: ${ground}`, place && (distance ? `${place}, ${distance}` : place)].filter(Boolean));
      for (const seg of (line ?? '').split(' · ')) expect(allowed.has(seg), `${t.id}: "${seg}" in "${line}"`).toBe(true);
    }
  });
  it('the real lines from the 5 Dec build: Rangers and Glasgow Clan', () => {
    expect(teamLedeLine({ sport: 'Football', competition: 'Scottish Premiership', ground: 'Ibrox Stadium', place: null, distance: null }, s))
      .toBe('Football · Scottish Premiership · Home: Ibrox Stadium');
    const clan = hubTeams(on).find((t) => t.id === 'glasgow-clan')!;
    const braehead = places[clan.home_venue!];
    expect(teamLedeLine({ sport: sportLabel('hockey', 'gb'), competition: null, ground: clan.home_venue!, place: braehead.town, distance: distanceText(braehead, origin, s) }, s))
      .toBe('Ice hockey · Home: Braehead Arena · Renfrew, about 5 miles from the city centre');
  });
  it('the page builds the line only through teamLedeLine, and only the lede writes the class', () => {
    const read = (f: string) => readFileSync(fileURLToPath(new URL(f, import.meta.url)), 'utf8');
    expect(read('./sports-hub-page.ts')).toMatch(/const meta = teamLedeLine\(\{ sport, competition: oneComp, ground, place: atGround\?\.place \?\? null, distance: atGround\?\.distance \?\? null \}, s\);/);
    expect(read('./sports-hub-html.ts').match(/class="hub-lede__meta"/g)).toHaveLength(1);
  });
});

describe('the town on the /this-weekend/ and /tonight/ list rows (live 2026-12-05: only "the Arena at Playsport"; owner 2026-12-06)', () => {
  const entries = buildEveningEntries({
    feed: [], now: new Date('2026-12-04T12:00:00Z'), timezone: 'Europe/London', checked: '2026-12-04', cityName: 'Glasgow', sport: eveningSportGames(games, on),
  });
  const rowOf = (list: typeof entries, title: string, labels = false) =>
    eveningPopDays(list, 'Europe/London', 'gb', undefined, labels ? () => null : undefined).flatMap((d) => d.rows).find((r) => r.title === title)!;
  it('outside the city: the town from sports.venues, also without coordinates (4084 at the Arena at Playsport, East Kilbride)', () => {
    const glad = rowOf(entries, 'Caledonia Gladiators Women v Manchester Basketball');
    expect([glad.venue, glad.area]).toEqual(['the Arena at Playsport', 'East Kilbride']);
    expect(rowOf(entries, 'Caledonia Gladiators Women v Manchester Basketball', true).area).toBe('East Kilbride');
  });
  it('in the city: never "· Glasgow"; the neighbourhood when one is known, else no place at all', () => {
    const celtic = rowOf(entries, 'Celtic v St. Johnstone');
    expect([celtic.venue, celtic.area]).toEqual(['Celtic Park', null]);
    expect(rowOf(entries, 'Celtic v St. Johnstone', true).area).toBeNull();
    // the same real row 262 with ONE changed field: a neighbourhood from the area lookup ("Parkhead" is the field changed here)
    const withArea = entries.map((e) => (e.id === 'sport:262' ? { ...e, area: 'Parkhead' } : e));
    expect(rowOf(withArea, 'Celtic v St. Johnstone').area).toBe('Parkhead');
    for (const r of eveningPopDays(entries, 'Europe/London', 'gb').flatMap((d) => d.rows)) expect(r.area ?? '').not.toMatch(/Glasgow/);
  });
});
