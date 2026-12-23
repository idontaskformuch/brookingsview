import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contentHash } from '../src/alerts/hash';
import { newestPerWarning, parseFeed, pointInGeometry, toRecord, fetchMetOffice } from '../src/alerts/metoffice';
import { fetchNws, parseNws } from '../src/alerts/nws';
import { concernsTown, TOWN_RINGS } from '../src/alerts/area';
import { refreshAlerts } from '../src/alerts/refresh';
import { storeNws } from '../src/alerts/store';
import { ALERT_TOWNS } from '../src/alerts/towns';

const cfg = (town: string) => JSON.parse(readFileSync(new URL(`../../configs/${town}.json`, import.meta.url), 'utf8'));

describe('towns mirror the configs', () => {
  for (const t of ALERT_TOWNS) {
    it(t.townId, () => {
      const c = cfg(t.townId);
      if (t.kind === 'nws') {
        expect(t.zones).toEqual(String(c.data_sources.weather_alerts.area).split(','));
        expect(t.counties).toEqual(String(c.data_sources.weather_alerts.counties).split(','));
      } else expect([t.lat, t.lon]).toEqual([c.coordinates.lat, c.coordinates.lon]);
    });
  }
});

describe('contentHash is the Python db.content_hash', () => {
  it('sha256 of the parts joined with |', async () => {
    expect(await contentHash('nws', 'urn:oid:1')).toBe(createHash('sha256').update('nws|urn:oid:1').digest('hex'));
    expect(await contentHash('a', null, 'b')).toBe(createHash('sha256').update('a||b').digest('hex'));
  });
});

const NWS_BODY = {
  features: [
    { properties: { id: 'urn:oid:A', '@id': 'https://api.weather.gov/alerts/urn:oid:A', event: 'Winter Weather Advisory', onset: '2026-10-28T12:00:00-05:00',
      ends: '2026-10-29T00:00:00-05:00', areaDesc: 'Brookings', severity: 'Minor', headline: 'h', description: 'd', instruction: 'i' } },
    { properties: { event: 'no id is skipped' } },
  ],
};

describe('NWS', () => {
  it('parses like nws_alerts.py: onset/ends, source, hash of "nws|id"', async () => {
    const [r] = await parseNws(NWS_BODY);
    expect(r).toMatchObject({ title: 'Winter Weather Advisory', starts_at: '2026-10-28T12:00:00-05:00', ends_at: '2026-10-29T00:00:00-05:00', source: 'nws_alert' });
    expect(r.content_hash).toBe(createHash('sha256').update('nws|urn:oid:A').digest('hex'));
    expect((await parseNws(NWS_BODY)).length).toBe(1);
  });
  it('asks for zones and county in one request, never for zones alone, and refuses a non-200', async () => {
    let url = '';
    const ok = async (u: any) => { url = String(u); return new Response(JSON.stringify(NWS_BODY), { status: 200 }); };
    const town = { townId: 'broomfield_co', zones: ['COZ039', 'COZ040'], counties: ['COC014'] };
    await fetchNws(town, ok as typeof fetch);
    expect(url).toBe('https://api.weather.gov/alerts/active?zone=COZ039%2CCOZ040%2CCOC014');
    await expect(fetchNws(town, (async () => new Response('', { status: 503 })) as typeof fetch)).rejects.toThrow('HTTP 503');
    for (const half of [{ ...town, counties: [] }, { ...town, zones: [] }]) await expect(fetchNws(half, ok as typeof fetch)).rejects.toThrow('both zones and counties');
  });
});

describe('whose alert it is, on the stored county-query answers of 17 Jul - 29 Aug 2026', () => {
  const stored = JSON.parse(readFileSync(new URL('../../tests/fixtures/nws_county_alerts_2026-08.json', import.meta.url), 'utf8')).alerts as
    { town: string; kind: string; feature: { geometry: any; properties: any } }[];
  const nwsTown = (id: string) => ALERT_TOWNS.find((t) => t.townId === id) as Extract<(typeof ALERT_TOWNS)[number], { kind: 'nws' }>;
  const ours = (a: (typeof stored)[number], over: object = {}) => { const t = nwsTown(a.town); return concernsTown({ ...a.feature, ...over }, t.townId, t.zones, t.counties); };
  const of = (town: string, kind: string) => stored.filter((a) => a.town === town && a.kind === kind);
  it('the 17 out-of-town Moreno Valley alerts stay hidden', () => {
    expect(of('moreno_valley_ca', 'county-only')).toHaveLength(17);
    expect(of('moreno_valley_ca', 'county-only').filter((a) => ours(a))).toEqual([]);
  });
  it('Brookings: the storm warning over the town and the three watches; Broomfield: both air quality alerts', () => {
    expect(of('brookings_sd', 'county-only').map((a) => [a.feature.properties.event, a.feature.properties.sent.slice(0, 10), ours(a)])).toEqual([
      ['Severe Thunderstorm Watch', '2026-07-25', true], ['Severe Thunderstorm Watch', '2026-07-25', true], ['Severe Thunderstorm Warning', '2026-08-07', true],
      ['Severe Thunderstorm Watch', '2026-08-09', true], ['Severe Thunderstorm Warning', '2026-08-25', false]]);
    expect(of('broomfield_co', 'county-only').map((a) => ours(a))).toEqual([true, true]);
  });
  it('zones decide where they are named: ours in, another zone of the county out', () => {
    expect([...of('moreno_valley_ca', 'our-zone'), ...of('brookings_sd', 'our-zone')].every((a) => ours(a))).toBe(true);
    expect(of('moreno_valley_ca', 'other-zone').some((a) => ours(a))).toBe(false);
  });
  it('fails open: no mapped area, or one that cannot be read, is shown (a real hidden alert with only its geometry changed)', () => {
    const a = of('moreno_valley_ca', 'county-only')[0];
    for (const geometry of [null, undefined, {}, { type: 'Point', coordinates: [1, 2] }, { type: 'Polygon', coordinates: [] }, { type: 'Polygon', coordinates: [[['x', 'y'], [1, 2], [3, 4], [1, 2]]] }]) {
      expect(ours(a, { geometry }), JSON.stringify(geometry)).toBe(true);
    }
    expect(of('moreno_valley_ca', 'none').every((x) => ours(x))).toBe(true);
  });
  it('the boundary decides, not a point: Chicago counts at O’Hare and Hegewisch (the Brookings warning moved there)', () => {
    const t = nwsTown('chicago_il');
    const box = (x: number, y: number) => ({ properties: { geocode: { UGC: ['ILC031'] } }, geometry: { type: 'Polygon', coordinates: [[[x, y], [x + 0.01, y], [x + 0.01, y + 0.01], [x, y + 0.01], [x, y]]] } });
    const at = (x: number, y: number) => concernsTown(box(x, y), t.townId, t.zones, t.counties);
    expect(TOWN_RINGS.chicago_il.length).toBeGreaterThanOrEqual(77);
    expect([at(-87.905, 41.978), at(-87.545, 41.655)]).toEqual([true, true]);
    expect([at(-87.98, 42.07), at(-87.73, 41.5)]).toEqual([false, false]); // Northern and Southern Cook
  });
  it('an alert returned twice is stored once', async () => {
    const a = of('brookings_sd', 'county-only')[2].feature;
    const t = nwsTown('brookings_sd');
    const recs = await fetchNws(t, (async () => new Response(JSON.stringify({ features: [a, a] }))) as typeof fetch);
    expect(recs.map((r) => r.title)).toEqual(['Severe Thunderstorm Warning']);
  });
});

describe('Met Office', () => {
  const square = { type: 'Polygon', coordinates: [[[-5, 55], [-3, 55], [-3, 57], [-5, 57], [-5, 55]]] };
  it('point in polygon, holes respected', () => {
    expect(pointInGeometry(-4.25, 55.86, square)).toBe(true);
    expect(pointInGeometry(-1, 55.86, square)).toBe(false);
    const holed = { type: 'Polygon', coordinates: [square.coordinates[0], [[-4.5, 55.5], [-4, 55.5], [-4, 56.2], [-4.5, 56.2], [-4.5, 55.5]]] };
    expect(pointInGeometry(-4.25, 55.86, holed)).toBe(false);
    expect(pointInGeometry(-4.25, 55.86, null)).toBe(false);
  });
  const ATOM = `<feed xmlns="http://www.w3.org/2005/Atom"><link rel="self" href="s"/><link rel="related" href="https://x/issued/1/"/>
    <entry><updated>2026-10-28T10:00:00Z</updated><link rel="alternate" href="https://x/updated/b/"/></entry>
    <entry><updated>2026-10-28T09:00:00Z</updated><link rel="alternate" href="https://x/updated/a/"/></entry></feed>`;
  it('reads the related link and the entries oldest first', () => {
    expect(parseFeed(ATOM)).toEqual({ related: 'https://x/issued/1/', entries: [
      { updated: '2026-10-28T09:00:00Z', href: 'https://x/updated/a/' }, { updated: '2026-10-28T10:00:00Z', href: 'https://x/updated/b/' }] });
  });
  it('keeps the newest version per warning and turns it into a record', async () => {
    const f = (v: string, mod: string, status: string) => ({ properties: { warningId: 'W1', warningVersion: v, modifiedDate: mod, warningStatus: status,
      warningLevel: 'YELLOW', warningHeadline: 'Wind', weatherType: "['Wind']", whatToExpect: "['Some delays']", validFromDate: 'a', validToDate: 'b', affectedAreas: [{ regionName: 'Strathclyde' }] } });
    const best = newestPerWarning([f('1.0', '2026-10-28T09:00:00Z', 'ISSUED'), f('2.0', '2026-10-28T11:00:00Z', 'CANCELLED')]);
    const rec = await toRecord(best.get('W1')!);
    expect(rec.raw_data).toMatchObject({ warning_id: 'W1', status: 'CANCELLED', level: 'yellow', weather_types: ['Wind'], what_to_expect: ['Some delays'], regions: ['Strathclyde'] });
    expect(rec.content_hash).toBe(createHash('sha256').update('met_office_warning|W1').digest('hex'));
  });
  it('stores only the warnings whose polygon contains the point', async () => {
    const feat = (id: string, geometry: any) => ({ geometry, properties: { warningId: id, warningVersion: '1', modifiedDate: 'm', warningStatus: 'ISSUED', warningLevel: 'AMBER', validFromDate: 'a', validToDate: 'b' } });
    const fetcher = (async (u: any) => {
      const url = String(u);
      if (url.endsWith('/feed')) return new Response(`<feed xmlns="http://www.w3.org/2005/Atom"><link rel="related" href="https://x/issued/1/"/></feed>`);
      return new Response(JSON.stringify({ features: [feat('IN', square), feat('OUT', { type: 'Polygon', coordinates: [[[10, 10], [11, 10], [11, 11], [10, 11], [10, 10]]] })] }));
    }) as typeof fetch;
    const recs = await fetchMetOffice(55.86, -4.25, 'key', fetcher);
    expect(recs.map((r) => r.raw_data.warning_id)).toEqual(['IN']);
  });
});

/** A fake neon: records every query, answers from a script. */
function fakeSql(answer: (text: string) => any[] = () => []) {
  const calls: { text: string; values: any[] }[] = [];
  const sql = (async (strings: TemplateStringsArray, ...values: any[]) => {
    const text = strings.join('?').replace(/\s+/g, ' ').trim();
    calls.push({ text, values });
    return answer(text);
  }) as any;
  return { sql, calls };
}

describe('storeNws', () => {
  it('upserts each alert, then ends the ones NWS no longer lists', async () => {
    const records = await parseNws(NWS_BODY);
    const { sql, calls } = fakeSql((t) => (t.startsWith('INSERT') ? [{ id: 1 }] : t.startsWith('UPDATE') ? [{ id: 9 }, { id: 10 }] : []));
    const res = await storeNws(sql, 'brookings_sd', records);
    expect(res).toEqual({ written: 1, ended: 2 });
    expect(calls[0].text).toContain('ON CONFLICT (town_id, content_hash) DO UPDATE');
    expect(calls[1].text).toContain("UPDATE events SET ends_at = now()");
    expect(calls[1].values[1]).toEqual([records[0].content_hash]);
  });
});

describe('refreshAlerts', () => {
  const towns = [{ townId: 'brookings_sd', kind: 'nws' as const, zones: ['SDZ040'], counties: ['SDC011'] }, { townId: 'glasgow', kind: 'metoffice' as const, lat: 55.86, lon: -4.25 }];
  it('a failing town does not stop the next and writes nothing for itself', async () => {
    const { sql, calls } = fakeSql();
    const fetcher = (async () => new Response('', { status: 500 })) as typeof fetch;
    const res = await refreshAlerts({ DATABASE_URL: 'x', MET_OFFICE_WARNINGS_API_KEY: 'k' }, { sql, fetcher, towns });
    expect(res.map((r) => [r.townId, r.ok])).toEqual([['brookings_sd', false], ['glasgow', false]]);
    expect(calls).toEqual([]);
  });
  it('Glasgow without the Met Office key fails loudly instead of silently', async () => {
    const { sql } = fakeSql();
    const res = await refreshAlerts({ DATABASE_URL: 'x' }, { sql, fetcher: (async () => new Response('{}')) as typeof fetch, towns: [towns[1]] });
    expect(res[0]).toMatchObject({ ok: false });
    expect(res[0].error).toContain('MET_OFFICE_WARNINGS_API_KEY');
  });
  it('an empty NWS answer ends the stored active alerts (all of them were cancelled)', async () => {
    const { sql, calls } = fakeSql((t) => (t.startsWith('UPDATE') ? [{ id: 1 }] : []));
    const fetcher = (async () => new Response(JSON.stringify({ features: [] }), { status: 200 })) as typeof fetch;
    const res = await refreshAlerts({ DATABASE_URL: 'x' }, { sql, fetcher, towns: [towns[0]] });
    expect(res[0]).toEqual({ townId: 'brookings_sd', ok: true, written: 0, ended: 1, asked: 'SDZ040,SDC011' });
    expect(calls[0].values[1]).toEqual([]);
  });
});
