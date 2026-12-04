// Escaping in the string-built pages (owner 2026-12-04): every data value in the sports hub's and the team pages' HTML strings (team,
// opponent, venue, town, competition, links) and in the weather page's string modules must be escaped; links must be http(s) or a site path.
// Real rows (CLAUDE.md #15) with the changed fields named in each test: sport_events 262 (Celtic v St. Johnstone, 5 Dec) and 3979
// (Glasgow Clan v Cardiff Devils, Braehead Arena, 13 Dec) from sports-hub.fixture.json; Glasgow weather_snapshots 5252 (4 Dec,
// periods "Today"/"Tonight" and the 17:00/18:00 hours as read 2026-12-04).
import { describe, expect, it } from 'vitest';
import fixture from './sports-hub.fixture.json';
import { townSportsBlock } from './town-sports-config';
import { hubGames, registerBySport, safeHref, type HubRow } from './sports-hub';
import { gameRowHtml, hubBodyHtml, ledeHtml, nextMatchHtml, registerHtml, resultsHtml } from './sports-hub-html';
import { hubStrings } from './sports-hub';
import { viewFor, weatherRegionHtml } from './weather-html';

const EVIL = `A&B <b>x</b> "q" <script>alert(1)</script>`;
const EVIL_HREF = `https://example.org/?a=1&b="><script>alert(1)</script>`;
const s = hubStrings('gb');
const ctx = { city: 'Glasgow', country: 'gb', locale: 'en-GB', tz: 'Europe/London' };
const base = townSportsBlock('glasgow');
const toRow = (r: any): HubRow => ({
  id: r.id, source: r.source, programId: r.program_id, homeProgramId: r.home_program_id, homeName: r.home_name, awayProgramId: r.away_program_id,
  awayName: r.away_name, startAt: new Date(r.start_at), tz: r.tz, timeTba: r.time_tba, status: r.status, scoreHome: r.score_home,
  scoreAway: r.score_away, venue: r.venue, competition: r.competition, url: r.url,
});
const real = (id: number) => toRow((fixture as any[]).find((r) => r.id === id));

/** No live markup from the data: no <script>/<b>, every quote inside an attribute closed by our own markup only. */
function assertInert(html: string) {
  expect(html).not.toMatch(/<script/i);
  expect(html).not.toMatch(/<b>/);
  expect(html).not.toMatch(/href="(?!https?:\/\/|\/(?![/\\]))/); // every href is http(s) or a site path
  expect(html).toContain('&lt;script&gt;');
  expect(html).toContain('A&amp;B');
  expect(html).toContain('&quot;q&quot;');
}

describe('sports hub HTML escapes every data value', () => {
  // Team name: the Clan program's name; venue: a sports.venues entry named EVIL with a town EVIL and coordinates (so a distance shows).
  const block = {
    ...base, enabled: true,
    programs: base.programs.map((p: any) => (p.id === 'glasgow-clan' ? { ...p, name: EVIL, home_venue: EVIL, link: 'https://clanihc.com/' } : p)),
    venues: { ...base.venues, [EVIL]: { lat: 55.8767812, lon: -4.3649192, town: EVIL, source: 'test', fetched: '2026-12-04' } },
    register: [{ id: 'evil', name: EVIL, sport: 'soccer', group: 'town', status: 'link', link: EVIL_HREF }],
  };
  // 262: home name, away name, competition and url changed; 3979: away name changed (home is the Clan program, named EVIL above).
  const rows = [
    { ...real(262), homeName: 'Celtic', awayName: EVIL, competition: EVIL, url: EVIL_HREF },
    { ...real(3979), awayName: EVIL },
  ];
  const games = hubGames(rows, block, ctx);

  it('both rows survive (the Celtic row keeps its own, valid http link)', () => {
    expect(games.map((g) => g.id)).toEqual([262, 3979]);
    expect(games[1]).toMatchObject({ venue: EVIL, place: EVIL });
  });
  it('rows, the next match, results, register and the lede', () => {
    const finals = games.map((g) => ({ ...g, result: '1–0', scoreHome: 1, scoreAway: 0 }));
    for (const html of [
      games.map((g) => gameRowHtml(g, { showDay: true, sport: EVIL })).join(''),
      nextMatchHtml(games[1], EVIL, EVIL),
      resultsHtml(finals),
      registerHtml(registerBySport(block, 'gb'), s),
      ledeHtml(EVIL, EVIL),
      hubBodyHtml({ h1: EVIL, s, next: games[1], nextSport: EVIL, days: [], aroundLabel: EVIL, sportOf: () => EVIL, results: finals, register: registerBySport(block, 'gb') }),
    ]) assertInert(html);
  });
  it('a quote in a link stays inside the href (262 url changed)', () => {
    const html = gameRowHtml(games[0]);
    expect(html).toContain('href="https://example.org/?a=1&amp;b=&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;"');
  });
  it('javascript:, data: and protocol-relative links are never written; the row falls back or is dropped', () => {
    for (const bad of ['javascript:alert(1)', ' JavaScript:alert(1)', 'data:text/html,<script>alert(1)</script>', '//evil.example/', '/\\evil.example/', 'vbscript:x']) {
      expect(safeHref(bad), bad).toBeNull();
    }
    expect(safeHref('/sports/celtic/')).toBe('/sports/celtic/');
    // 262 with url javascript: (changed field): falls back to Celtic's fixtures_link.
    expect(hubGames([{ ...real(262), url: 'javascript:alert(1)' }], { ...base, enabled: true }, ctx)[0].href).toBe('https://www.celticfc.com/fixtures/');
    // 3979 with url javascript: and the Clan's link removed: no safe link left, the row is dropped (QA: every row has a source link).
    const noLink = { ...base, enabled: true, programs: base.programs.map((p: any) => (p.id === 'glasgow-clan' ? { ...p, link: 'javascript:alert(1)' } : p)) };
    expect(hubGames([{ ...real(3979), url: 'javascript:alert(1)' }], noLink, ctx)).toEqual([]);
    // A register row with a javascript: link is left out.
    const reg = registerBySport({ ...base, enabled: true, register: [{ id: 'x', name: 'X', sport: 'soccer', status: 'link', link: 'javascript:alert(1)' }] }, 'gb');
    expect(reg.flatMap((r) => r.entries).some((e) => e.id === 'x')).toBe(false);
  });
});

describe('weather string modules escape what the source sends', () => {
  // Snapshot 5252: "short" (conditions), "wind" and "name" changed to EVIL; pop sent as a string in one hour (changed type).
  const periods = [
    { uv: 1, pop: 9, gust: 9, name: EVIL, temp: 6, unit: 'C', wind: EVIL, feels: 5, short: EVIL, start: '2026-12-04T06:00:00Z', is_daytime: true },
    { pop: 85, gust: 16, name: 'Tonight', temp: 6, unit: 'C', wind: '4 mph S', feels: 4, short: 'Light rain', start: '2026-12-04T18:00:00Z', is_daytime: false },
  ];
  const hourly = [
    { uv: 0, pop: 4, gust: 5, temp: 6, unit: 'C', wind: EVIL, feels: 5, short: EVIL, start: '2026-12-04T17:00:00Z', precip_mm: 0, is_daytime: false },
    { uv: 0, pop: '<script>alert(1)</script>', gust: 6, temp: 6, unit: 'C', wind: '4 mph ENE', feels: 4, short: 'Overcast', start: '2026-12-04T18:00:00Z', precip_mm: 0, is_daytime: false },
  ];
  it('the weather region (hero, insights, 24 hours, week) carries no live markup from the payload', () => {
    const cfg = { unit: 'C', lat: 55.8611567, lon: -4.2502189, tz: 'Europe/London', country: 'gb', yesterday: null } as any;
    const view = viewFor({ periods, hourly, fetchedAt: '2026-12-04T17:01:03Z' } as any, cfg, new Date('2026-12-04T16:30:00Z'));
    const html = weatherRegionHtml(view);
    expect(html.length).toBeGreaterThan(200);
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<b>/);
    // The changed text is really shown (hero conditions / hour icon label / day row), escaped:
    expect(html).toContain('A&amp;B &lt;b&gt;x&lt;/b&gt; &quot;q&quot; &lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('NaN');
  });
});
