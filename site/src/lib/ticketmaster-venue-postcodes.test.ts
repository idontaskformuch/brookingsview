// UK Ticketmaster venue postcodes and the postcode cache (owner 2026-12-12, multi-authority A4 follow-up).
// The venue is Higginson Park as Glasgow's Ticketmaster query returned it on 12 Dec (multi-authority-a4-diff-report.md: "Pound Lane,
// Marlow, Buckinghamshire SL7 2AE, 6 events"), set on the real captured Dana J. Dykhouse Stadium event of ticketmaster.test.ts; the
// venue's name/address/city/postcode/country are the changed fields. SL7 2AE's cache entry (Buckinghamshire, 51.567742, -0.776946) is
// postcodes.io's answer of 12 Dec in site/src/data/postcodes/authorities.json.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeTicketmasterEvent, reportUncachedVenuePostcodes, type RawTicketmasterEvent } from './ticketmaster';
import { cachedPostcode } from './place-locality';

function higginsonPark(): RawTicketmasterEvent {
  return {
    id: 'Z7r9jZ1A70S3p',
    name: 'South Dakota State Jackrabbits Football vs. Murray State Racers Football',
    url: 'https://www.ticketmaster.com/event/Z7r9jZ1A70S3p',
    dates: { start: { localDate: '2026-10-24', localTime: '14:00:00', dateTime: '2026-10-24T19:00:00Z' } },
    _embedded: {
      venues: [{
        id: 'Z7r9jZaeWt',
        name: 'Higginson Park',
        address: { line1: 'Pound Lane' },
        city: { name: 'Marlow' },
        postalCode: 'SL7 2AE',
        country: { countryCode: 'GB' },
        location: { latitude: '44.301399000', longitude: '-96.869202000' },
        distance: 3.57,
      }],
    },
    classifications: [{ primary: true, segment: { name: 'Music' } }],
  } as RawTicketmasterEvent;
}

afterEach(() => { vi.unstubAllEnvs(); });

describe('reportUncachedVenuePostcodes', () => {
  it('the committed cache holds SL7 2AE with its centroid, so nothing is reported', () => {
    expect(cachedPostcode('SL7 2AE')).toMatchObject({ gss: 'E06000060', name: 'Buckinghamshire', lat: 51.567742, lon: -0.776946 });
    expect(reportUncachedVenuePostcodes([normalizeTicketmasterEvent(higginsonPark())])).toEqual([]);
  });

  it('an uncached UK venue postcode goes to POSTCODES_WANTED_FILE for the step after the build', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pc-wanted-'));
    const file = join(dir, 'postcodes-wanted.txt');
    vi.stubEnv('POSTCODES_WANTED_FILE', file);
    try {
      const item = normalizeTicketmasterEvent(higginsonPark());
      expect(reportUncachedVenuePostcodes([item, item], {})).toEqual(['SL7 2AE']);
      expect(readFileSync(file, 'utf8')).toBe('SL7 2AE\n');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a US venue (zip, not a UK postcode) is never reported', () => {
    const raw = higginsonPark();
    raw._embedded!.venues![0] = { ...raw._embedded!.venues![0], postalCode: '57006', country: { countryCode: 'US' } };
    expect(reportUncachedVenuePostcodes([normalizeTicketmasterEvent(raw)], {})).toEqual([]);
  });
});
