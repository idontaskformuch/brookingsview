import { describe, expect, it } from 'vitest';
import { decide, GOV_UK_FIND_COUNCIL, lookupCouncil, normalisePostcode, PICK_BELOW, type LookupResult } from './council-lookup';
import { ALL_CONFIGS } from '../site-config';

// A7b (owner 13 Dec 2026). Real rows, CLAUDE.md 15: postcodes from src/data/postcodes/authorities.json (postcodes.io bulk lookup,
// checked 2026-12-12): G1 1DA -> S12000049 Glasgow City, PA1 1JF -> S12000038 Renfrewshire, G4 0RB unknown to postcodes.io (null).
// The response bodies carry exactly those fields in postcodes.io's shape (result.admin_district + result.codes.admin_district).
const body = (postcode: string, gss: string, name: string) =>
  JSON.stringify({ status: 200, result: { postcode, admin_district: name, codes: { admin_district: gss } } });
const G1 = body('G1 1DA', 'S12000049', 'Glasgow City');
const PA1 = body('PA1 1JF', 'S12000038', 'Renfrewshire');

const GLASGOW = ALL_CONFIGS.find((c) => c.townId === 'glasgow')!;
const ROWS = GLASGOW.areas!.list.map((a) => ({ gss: a.gss, slug: a.slug, name: a.name, bins: a.binFinder?.url }));

describe('normalisePostcode', () => {
  it('any case and spacing -> "OUTCODE INCODE"; anything else null (no request)', () => {
    expect(normalisePostcode(' g1 1da ')).toBe('G1 1DA');
    expect(normalisePostcode('pa11jf')).toBe('PA1 1JF');
    expect(normalisePostcode('G1')).toBeNull();
    expect(normalisePostcode('Glasgow')).toBeNull();
    expect(normalisePostcode('../G1 1DA')).toBeNull();
  });
});

describe('lookupCouncil', () => {
  it('ONE GET for the visitor postcode, with an abort signal; reads the GSS and the council name', async () => {
    const calls: string[] = [];
    const fake = async (url: string, init?: RequestInit) => { calls.push(url); expect(init?.signal).toBeInstanceOf(AbortSignal); return new Response(G1); };
    expect(await lookupCouncil('g1 1da', fake)).toEqual({ kind: 'council', gss: 'S12000049', name: 'Glasgow City' });
    expect(calls).toEqual(['https://api.postcodes.io/postcodes/G1%201DA']);
  });
  it('no request at all for something that is not a postcode', async () => {
    let n = 0;
    expect(await lookupCouncil('G1', async () => { n += 1; return new Response(G1); })).toEqual({ kind: 'fail' });
    expect(n).toBe(0);
  });
  it('fail on 404 (G4 0RB is unknown to postcodes.io), a network error, a null council, and the timeout', async () => {
    expect(await lookupCouncil('G4 0RB', async () => new Response('{"status":404,"error":"Postcode not found"}', { status: 404 }))).toEqual({ kind: 'fail' });
    expect(await lookupCouncil('G1 1DA', async () => { throw new TypeError('offline'); })).toEqual({ kind: 'fail' });
    // G1 1DA's row with ONE field changed: codes.admin_district null
    expect(await lookupCouncil('G1 1DA', async () => new Response(body('G1 1DA', null as unknown as string, 'Glasgow City')))).toEqual({ kind: 'fail' });
    const hang = (_u: string, init?: RequestInit) => new Promise<Response>((_, rej) => init?.signal?.addEventListener('abort', () => rej(new Error('aborted'))));
    expect(await lookupCouncil('G1 1DA', hang, 20)).toEqual({ kind: 'fail' });
  });
});

describe('decide: the three outcomes, never an empty or error state', () => {
  const glasgow: LookupResult = { kind: 'council', gss: 'S12000049', name: 'Glasgow City' };
  const renfrew: LookupResult = { kind: 'council', gss: 'S12000038', name: 'Renfrewshire' };
  it("in a site area: \"You're in\", the bin finder, the hub (not on the hub itself)", () => {
    expect(decide(ROWS, 'G1 1DA', glasgow)).toEqual({ kind: 'in', index: 0, head: "You're in Glasgow City",
      bins: 'https://www.glasgow.gov.uk/article/1524/Bin-Collection-Days', hub: '/area/glasgow/', hubLabel: 'More about Glasgow City' });
    expect(decide(ROWS, 'G1 1DA', glasgow, 'glasgow')).toMatchObject({ kind: 'in', hub: null });
  });
  it('another council: names it and links GOV.UK; the list stays', () => {
    expect(decide(ROWS, 'pa11jf', renfrew)).toEqual({ kind: 'other',
      line: "PA1 1JF is in Renfrewshire, which this site doesn't cover.", govUk: GOV_UK_FIND_COUNCIL });
    expect(GOV_UK_FIND_COUNCIL).toBe('https://www.gov.uk/find-local-council');
  });
  it('failure: one neutral line', () => {
    expect(decide(ROWS, 'G4 0RB', { kind: 'fail' })).toEqual({ kind: 'fail', line: PICK_BELOW });
    expect(PICK_BELOW).toBe('Pick your council below');
  });
});

describe('nothing stored or sent to us (A7b privacy)', () => {
  it('the client and the component use no storage, cookie, analytics or URL for the postcode; the input has no name', async () => {
    const { readFileSync } = await import('node:fs');
    const js = readFileSync(new URL('./council-lookup.ts', import.meta.url), 'utf8').replace(/\/\*\*[\s\S]*?\*\//g, '');
    const astro = readFileSync(new URL('../../components/areas/CouncilLookup.astro', import.meta.url), 'utf8');
    for (const bad of ['localStorage', 'sessionStorage', 'document.cookie', 'gtag', 'dataLayer', 'history.', 'location.', 'sendBeacon']) {
      expect(js, bad).not.toContain(bad);
    }
    expect(astro).toMatch(/<input id="cl-pc"(?![^>]*\sname=)[^>]*>/);
    expect(astro).not.toMatch(/<form[^>]*\saction=/);
  });
});
