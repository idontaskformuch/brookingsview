import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  normalizeTicketmasterEvent, cleanTicketmasterTitle, fetchTicketmasterEvents, getTicketmasterEventsForTown, isSportsEvent,
  isNonEventListing, isUpgradeProductTitle, distanceLabel, _resetTicketmasterCacheForTests, _resetTicketmasterLimiterForTests,
  MAX_REQUESTS_PER_SECOND, DAILY_CALL_LIMIT, DEEP_PAGING_CAP, ticketmasterHorizon, TICKETMASTER_HORIZON_DAYS, discoveryDateTime,
  townFetchRadiusMiles, retryDelayMs, RETRY_MAX, TicketmasterRateLimited, TicketmasterFetchFailed,
  type RawTicketmasterEvent,
} from './ticketmaster';
import { siteConfig } from './site-config';

// The limiter spaces real requests 556 ms apart; every test but the limiter's own runs with no spacing so the suite stays fast.
beforeEach(() => _resetTicketmasterLimiterForTests({ paceMs: 0, retryBaseMs: 0 }));

/** Trimmed from a real Discovery API response, fetched live for a
 *  75-mile-radius Brookings search on 2026-09-07 (SDSU football vs. Murray
 *  State) -- field names and nesting are verbatim, most of the real
 *  ~10-entry `images` array and every field this adapter doesn't read are
 *  dropped for readability. `classifications` is real too -- confirmed
 *  live that every one of Brookings' own 14 in-city results (all 13 SDSU
 *  games and the one non-SDSU "MaskedMania Wrestling") carried
 *  segment.name === 'Sports'. Venue address/geo/distance are the real
 *  captured Dana J. Dykhouse Stadium object (3.57mi from the search
 *  origin -- Brookings' own coordinates, so genuinely "in town"). */
function realFixture(overrides: Partial<RawTicketmasterEvent> = {}): RawTicketmasterEvent {
  return {
    id: 'Z7r9jZ1A70S3p',
    name: 'South Dakota State Jackrabbits Football vs. Murray State Racers Football',
    url: 'https://www.ticketmaster.com/event/Z7r9jZ1A70S3p',
    images: [
      { url: 'https://s1.ticketm.net/dam/.../CUSTOM.jpg', width: 305, height: 225, ratio: '4_3' },
      { url: 'https://s1.ticketm.net/dam/.../TABLET_LANDSCAPE_LARGE_16_9.jpg', width: 2048, height: 1152, ratio: '16_9' },
      { url: 'https://s1.ticketm.net/dam/.../RETINA_LANDSCAPE_16_9.jpg', width: 1136, height: 639, ratio: '16_9' },
    ],
    dates: { start: { localDate: '2026-10-24', localTime: '14:00:00', dateTime: '2026-10-24T19:00:00Z' } },
    _embedded: {
      venues: [{
        id: 'Z7r9jZaeWt',
        name: 'Dana J. Dykhouse Stadium',
        address: { line1: '1396 Stadium Rd' },
        city: { name: 'Brookings' },
        state: { stateCode: 'SD' },
        postalCode: '57006',
        location: { latitude: '44.301399000', longitude: '-96.869202000' },
        distance: 3.57,
      }],
    },
    classifications: [{ primary: true, segment: { name: 'Sports' } }],
    ...overrides,
  };
}

describe('normalizeTicketmasterEvent', () => {
  it('maps a real captured event correctly', () => {
    const result = normalizeTicketmasterEvent(realFixture());
    expect(result).toEqual({
      sourceKind: 'ticketmaster',
      occurs_at: '2026-10-24T19:00:00Z',
      ticketmasterEvent: {
        id: 'Z7r9jZ1A70S3p',
        title: 'South Dakota State Jackrabbits Football vs. Murray State Racers Football',
        attractionId: null,
        venueId: 'Z7r9jZaeWt',
        venueName: 'Dana J. Dykhouse Stadium',
        venueLatitude: 44.301399,
        venueLongitude: -96.869202,
        venueAddress: '1396 Stadium Rd',
        venueCity: 'Brookings',
        venueStateCode: 'SD',
        venueCountryCode: null,
        venuePostalCode: '57006',
        venueDistanceMiles: 3.57,
        ticketUrl: 'https://www.ticketmaster.com/event/Z7r9jZ1A70S3p',
        imageUrl: 'https://s1.ticketm.net/dam/.../TABLET_LANDSCAPE_LARGE_16_9.jpg',
        imageWidth: 2048,
        imageHeight: 1152,
        priceRangeText: null,
        priceMin: null,
        priceMax: null,
        priceCurrency: null,
        segment: 'Sports',
        genre: null,
        attractionNames: [],
        localDate: '2026-10-24',
        localTime: '14:00:00',
        onSaleFrom: null,
        promoterName: null,
      },
    });
  });

  // Owner 2026-11-26: the public on-sale date (Offer validFrom) and the promoter (organizer), as Discovery gives them. Values from the real
  // Broomfield row rZ7HnEZ1Af8f17 "Chibs" (build 2026-11-26); the fixture's other fields are unchanged.
  it('reads the public on-sale date and the promoter; an on-sale date marked TBD is none', () => {
    const r = normalizeTicketmasterEvent(realFixture({
      sales: { public: { startDateTime: '2026-11-04T22:00:00Z' } }, promoter: { name: 'INSOMNIAC PRESENTS' },
    })).ticketmasterEvent;
    expect([r.onSaleFrom, r.promoterName]).toEqual(['2026-11-04T22:00:00Z', 'INSOMNIAC PRESENTS']);
    const tbd = normalizeTicketmasterEvent(realFixture({ sales: { public: { startDateTime: '2026-11-04T22:00:00Z', startTBD: true } } }));
    expect(tbd.ticketmasterEvent.onSaleFrom).toBeNull();
  });

  it('parses the real primary attraction id (What\'s On Phase 5 follow-up, "Tour-Run Collapsing" -- real captured value: 6 live Disney On Ice tour stops all shared this exact id)', () => {
    const result = normalizeTicketmasterEvent(realFixture({
      _embedded: {
        venues: [{ name: 'Denny Sanford PREMIER Center' }],
        attractions: [
          { id: 'K8vZ9172HM0', name: 'Disney On Ice presents Find Your Hero' },
          { id: 'K8vZ9171K80', name: 'Disney On Ice' },
        ],
      },
    }));
    expect(result.ticketmasterEvent.attractionId).toBe('K8vZ9172HM0');
  });

  it('keeps every attraction name in order for the JSON-LD performer (Search Console, owner 2026-11-18; same real Disney On Ice row)', () => {
    const result = normalizeTicketmasterEvent(realFixture({
      _embedded: {
        venues: [{ name: 'Denny Sanford PREMIER Center' }],
        attractions: [
          { id: 'K8vZ9172HM0', name: 'Disney On Ice presents Find Your Hero' },
          { id: 'K8vZ9171K80', name: 'Disney On Ice' },
        ],
      },
    }));
    expect(result.ticketmasterEvent.attractionNames).toEqual(['Disney On Ice presents Find Your Hero', 'Disney On Ice']);
  });

  it('handles no attractions at all -- confirmed live, real events can lack this field entirely', () => {
    const result = normalizeTicketmasterEvent(realFixture({ _embedded: { venues: [{ name: 'X' }] } }));
    expect(result.ticketmasterEvent.attractionId).toBeNull();
  });

  it('parses the real venue id (What\'s On Phase 5 follow-up: preferred over name for tier matching, since names can drift)', () => {
    const result = normalizeTicketmasterEvent(realFixture());
    expect(result.ticketmasterEvent.venueId).toBe('Z7r9jZaeWt');
  });

  it('parses real venue geo/address/distance fields', () => {
    const result = normalizeTicketmasterEvent(realFixture());
    const e = result.ticketmasterEvent;
    expect(e.venueLatitude).toBe(44.301399);
    expect(e.venueLongitude).toBe(-96.869202);
    expect(e.venueDistanceMiles).toBe(3.57);
    expect(e.venueAddress).toBe('1396 Stadium Rd');
    expect(e.venueCity).toBe('Brookings');
    expect(e.venueStateCode).toBe('SD');
    expect(e.venuePostalCode).toBe('57006');
  });

  it('handles missing venue geo/address/distance entirely -- never crashes, never guesses', () => {
    const result = normalizeTicketmasterEvent(realFixture({ _embedded: undefined }));
    const e = result.ticketmasterEvent;
    expect(e.venueId).toBeNull();
    expect(e.venueLatitude).toBeNull();
    expect(e.venueLongitude).toBeNull();
    expect(e.venueDistanceMiles).toBeNull();
    expect(e.venueAddress).toBeNull();
    expect(e.venueCity).toBeNull();
    expect(e.venueStateCode).toBeNull();
    expect(e.venueCountryCode).toBeNull();
    expect(e.venuePostalCode).toBeNull();
  });

  it('handles a malformed (non-numeric) coordinate string without crashing', () => {
    const result = normalizeTicketmasterEvent(realFixture({
      _embedded: { venues: [{ name: 'X', location: { latitude: 'not-a-number', longitude: '-96.8' } }] },
    }));
    expect(result.ticketmasterEvent.venueLatitude).toBeNull();
    expect(result.ticketmasterEvent.venueLongitude).toBe(-96.8);
  });

  it('captures raw price min/max/currency alongside the formatted display text', () => {
    const result = normalizeTicketmasterEvent(realFixture({ priceRanges: [{ min: 25, max: 75, currency: 'USD' }] }));
    const e = result.ticketmasterEvent;
    expect(e.priceMin).toBe(25);
    expect(e.priceMax).toBe(75);
    expect(e.priceCurrency).toBe('USD');
    expect(e.priceRangeText).toBe('$25–75'); // Fas 2 (owner 2026-11-20): "$25–159" form
  });

  it('picks the widest image, not just the first in the array -- URL and dimensions together', () => {
    const result = normalizeTicketmasterEvent(realFixture());
    expect(result.ticketmasterEvent.imageUrl).toContain('TABLET_LANDSCAPE_LARGE_16_9');
    expect(result.ticketmasterEvent.imageWidth).toBe(2048);
    expect(result.ticketmasterEvent.imageHeight).toBe(1152);
  });

  it('handles a missing images array (no live-captured example had one, but Discovery API omits the key entirely for some listings)', () => {
    const result = normalizeTicketmasterEvent(realFixture({ images: undefined }));
    expect(result.ticketmasterEvent.imageUrl).toBeNull();
    expect(result.ticketmasterEvent.imageWidth).toBeNull();
    expect(result.ticketmasterEvent.imageHeight).toBeNull();
  });

  it('handles a missing venue (real live example: "MaskedMania Wrestling" carried a venue, but Discovery API can omit _embedded entirely)', () => {
    const result = normalizeTicketmasterEvent(realFixture({ _embedded: undefined }));
    expect(result.ticketmasterEvent.venueName).toBeNull();
  });

  it('handles a missing dates.start.dateTime (no live example lacked one, but the API schema allows date/time-TBD listings) -- never fabricates a time', () => {
    const result = normalizeTicketmasterEvent(realFixture({ dates: { start: { localDate: '2026-10-24' } } }));
    expect(result.occurs_at).toBeNull();
  });

  it('formats a price range when present (constructed -- none of the 14 live Brookings results had pricing set)', () => {
    const result = normalizeTicketmasterEvent(realFixture({ priceRanges: [{ min: 25, max: 75, currency: 'USD' }] }));
    expect(result.ticketmasterEvent.priceRangeText).toBe('$25–75');
  });

  it('formats a single-value price range without a dash', () => {
    const result = normalizeTicketmasterEvent(realFixture({ priceRanges: [{ min: 40, max: 40, currency: 'USD' }] }));
    expect(result.ticketmasterEvent.priceRangeText).toBe('$40');
  });

  it('returns null price range when absent (the real, common case)', () => {
    const result = normalizeTicketmasterEvent(realFixture({ priceRanges: undefined }));
    expect(result.ticketmasterEvent.priceRangeText).toBeNull();
  });
});

describe('fetchTicketmasterEvents error handling -- a persistent 429, or a 5xx/network error before any event, fails the build; every other path returns what was fetched', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('returns [] when TICKETMASTER_API_KEY is missing, without attempting a fetch', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', '');
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const result = await fetchTicketmasterEvents(44.3114, -96.7984, 75);
    expect(result).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('a missing key logs a ::warning:: (What\'s On production fix) -- a real GitHub Actions annotation, not just a line buried in the build log, distinguishing "the key never arrived" from "no events in the area"', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', '');
    vi.stubGlobal('fetch', vi.fn());
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await fetchTicketmasterEvents(44.3114, -96.7984, 75);
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('::warning::'));
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('TICKETMASTER_API_KEY not set'));
    warnSpy.mockRestore();
  });

  it('a 429 that persists through every retry FAILS the build (rejects), never returns a partial list (owner 2026-12-11)', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    const fetchSpy = vi.fn().mockResolvedValue({ ok: false, status: 429, text: async () => '' });
    vi.stubGlobal('fetch', fetchSpy);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(fetchTicketmasterEvents(44.3114, -96.7984, 75)).rejects.toBeInstanceOf(TicketmasterRateLimited);
    expect(fetchSpy).toHaveBeenCalledTimes(1 + RETRY_MAX);
  });

  it('a persistent 429 logs one ::warning:: per retry and one ::error:: -- the 2026-09-08 production incident (What\'s On production fix) was specifically that this failure mode was silent, indistinguishable from "no events in the area"', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 429, text: async () => '' }));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await fetchTicketmasterEvents(44.3114, -96.7984, 75).catch(() => {});
    const warningCalls = warnSpy.mock.calls.filter((c) => String(c[0]).includes('::warning::'));
    expect(warningCalls.map((c) => String(c[0]).match(/retry (\d) of 4/)?.[1])).toEqual(['1', '2', '3', '4']);
    const errorCalls = errSpy.mock.calls.filter((c) => String(c[0]).startsWith('::error::'));
    expect(errorCalls).toHaveLength(1);
    expect(errorCalls[0][0]).toContain('still rate-limited (HTTP 429)');
    expect(errorCalls[0][0]).toContain('failing the build');
    // build_retry.sh retries only transient DB/network errors: this message must not match its markers (no second build hammering the API)
    expect(errorCalls[0][0]).not.toMatch(/fetch failed|ECONNRESET|ETIMEDOUT|socket hang up|\b(502|503|504)\b/i);
  });

  it('a 429 after earlier pages returned events still fails: the earlier events are not deployed on their own', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    const musicEvent = realFixture({ id: 'concert-1', classifications: [{ primary: true, segment: { name: 'Music' } }] });
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ _embedded: { events: [musicEvent] }, page: { totalPages: 2, number: 0, totalElements: 201 } }) })
      .mockResolvedValue({ ok: false, status: 429, text: async () => '' }));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(fetchTicketmasterEvents(44.3114, -96.7984, 75)).rejects.toBeInstanceOf(TicketmasterRateLimited);
  });

  it('a 429 that clears on the third retry returns the events', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    const musicEvent = realFixture({ id: 'concert-1', classifications: [{ primary: true, segment: { name: 'Music' } }] });
    const r429 = { ok: false, status: 429, text: async () => '' };
    const fetchSpy = vi.fn().mockResolvedValueOnce(r429).mockResolvedValueOnce(r429).mockResolvedValueOnce(r429)
      .mockResolvedValueOnce({ ok: true, json: async () => ({ _embedded: { events: [musicEvent] }, page: { totalPages: 1, number: 0 } }) });
    vi.stubGlobal('fetch', fetchSpy);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const result = await fetchTicketmasterEvents(44.3114, -96.7984, 75);
    expect(result).toHaveLength(1);
    expect(fetchSpy).toHaveBeenCalledTimes(4);
  });

  describe('retryDelayMs (429 backoff, owner 2026-12-11)', () => {
    const now = Date.parse('2026-12-11T22:00:00Z');
    it('1 s, 2 s, 4 s, 8 s nominal, +-30 % jitter at the ends of the random range', () => {
      expect([1, 2, 3, 4].map((a) => retryDelayMs(a, null, 0.5, now))).toEqual([1000, 2000, 4000, 8000]);
      expect([1, 2, 3, 4].map((a) => retryDelayMs(a, null, 0, now))).toEqual([700, 1400, 2800, 5600]);
      expect(retryDelayMs(4, null, 0.999999, now)).toBe(10400);
    });
    it('honours Retry-After in seconds or as an HTTP date, capped at 60 s', () => {
      expect(retryDelayMs(1, '3', 0.5, now)).toBe(3000);
      expect(retryDelayMs(1, 'Fri, 11 Dec 2026 22:00:05 GMT', 0.5, now)).toBe(5000);
      expect(retryDelayMs(1, 'Fri, 11 Dec 2026 21:59:00 GMT', 0.5, now)).toBe(0);
      expect(retryDelayMs(1, '3600', 0.5, now)).toBe(60_000);
    });
    it('an unreadable Retry-After falls back to the backoff', () => {
      expect(retryDelayMs(2, 'soon', 0.5, now)).toBe(2000);
      expect(retryDelayMs(2, '', 0.5, now)).toBe(2000);
    });
  });

  it('a 429 that succeeds on retry returns real events and logs only the retry warning, not a failure', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    const musicEvent = realFixture({ id: 'concert-1', classifications: [{ primary: true, segment: { name: 'Music' } }] });
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 429, text: async () => '' })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ _embedded: { events: [musicEvent] }, page: { totalPages: 1, number: 0 } }),
      });
    vi.stubGlobal('fetch', fetchSpy);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const result = await fetchTicketmasterEvents(44.3114, -96.7984, 75);
    expect(result).toHaveLength(1);
    const warningCalls = warnSpy.mock.calls.filter((c) => String(c[0]).includes('::warning::'));
    expect(warningCalls).toHaveLength(1); // only the "retry 1 of 4" line -- no failure line, since it recovered
    warnSpy.mockRestore();
  });

  it('a persistent 5xx on the first page is retried 4 times, then fails the build with one ::error:: (owner 2026-12-12: no empty event pages)', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    const fetchSpy = vi.fn().mockResolvedValue({ ok: false, status: 503, text: async () => 'Service Unavailable' });
    vi.stubGlobal('fetch', fetchSpy);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(fetchTicketmasterEvents(44.3114, -96.7984, 75, { now: new Date('2026-12-11T22:00:00Z') }))
      .rejects.toBeInstanceOf(TicketmasterFetchFailed);
    expect(fetchSpy).toHaveBeenCalledTimes(1 + RETRY_MAX);
    expect(warnSpy.mock.calls.filter((c) => /server error \(HTTP 503\).*retry \d of 4/.test(String(c[0])))).toHaveLength(4);
    const errors = errSpy.mock.calls.map((c) => String(c[0])).filter((m) => m.startsWith('::error::'));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('HTTP 503');
    expect(errors[0]).toContain('window now..2027-12-11T22:00:00Z');
    expect(errors[0]).toContain('no events received');
    expect(errors[0]).toContain('failing the build');
    expect(errors[0]).not.toContain('the build continues');
  });

  it('a 5xx that clears on a retry returns the events, with no ::error::', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    const musicEvent = realFixture({ id: 'concert-1', classifications: [{ primary: true, segment: { name: 'Music' } }] });
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 502, text: async () => '' })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ _embedded: { events: [musicEvent] }, page: { totalPages: 1, number: 0 } }) }));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await fetchTicketmasterEvents(44.3114, -96.7984, 75)).toHaveLength(1);
    expect(errSpy.mock.calls.filter((c) => String(c[0]).startsWith('::error::'))).toHaveLength(0);
  });

  it('a 5xx in a later window keeps the earlier windows and names the missing range from that window on', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    const musicEvent = realFixture({ id: 'concert-1', classifications: [{ primary: true, segment: { name: 'Music' } }] });
    // page 0 of the whole year reports 1000 (split); first half answers, the second half's page 0 fails every time
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ _embedded: { events: [] }, page: { totalPages: 5, number: 0, totalElements: 1000 } }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ _embedded: { events: [musicEvent] }, page: { totalPages: 1, number: 0, totalElements: 1 } }) })
      .mockResolvedValue({ ok: false, status: 500, text: async () => '' });
    vi.stubGlobal('fetch', fetchSpy);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await fetchTicketmasterEvents(44.3114, -96.7984, 75, { now: new Date('2026-12-11T22:00:00Z') });
    expect(result.map((i) => i.ticketmasterEvent.id)).toEqual(['concert-1']);
    const errors = errSpy.mock.calls.map((c) => String(c[0])).filter((m) => m.startsWith('::error::'));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('events from 2027-06-12T10:00:00Z to 2027-12-11T22:00:00Z may be missing');
    expect(errors[0]).toContain('keeping 1 event(s) from earlier pages');
  });

  it('logs the response body snippet on an HTTP error, when one is available', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false, status: 500, text: async () => '{"fault":{"faultstring":"real Discovery API error body"}}',
    }));
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await fetchTicketmasterEvents(44.3114, -96.7984, 75).catch(() => {});
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining('real Discovery API error body'));
  });

  it('a 4xx other than 401/403/429 is not retried (the request itself is wrong)', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    const fetchSpy = vi.fn().mockResolvedValue({ ok: false, status: 400, text: async () => '' });
    vi.stubGlobal('fetch', fetchSpy);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await fetchTicketmasterEvents(44.3114, -96.7984, 75)).toEqual([]);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('an error response with no .text() method at all (a non-standard Response-like object) is still reported as the 5xx it is', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500 })); // no .text at all
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(fetchTicketmasterEvents(44.3114, -96.7984, 75)).rejects.toBeInstanceOf(TicketmasterFetchFailed);
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining('server error (HTTP 500)'));
  });

  it.each([401, 403])('an HTTP %i (auth error) logs a ::warning:: -- the key was sent but Discovery API rejected it, a different silent failure mode than a missing key', async (status) => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status, text: async () => '' }));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const result = await fetchTicketmasterEvents(44.3114, -96.7984, 75);
    expect(result).toEqual([]);
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('::warning::'));
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('auth error'));
    warnSpy.mockRestore();
  });

  it('a persistent network failure before any event is retried 4 times, then fails the build with one ::error:: (owner 2026-12-12)', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    const fetchSpy = vi.fn().mockRejectedValue(new Error('network down'));
    vi.stubGlobal('fetch', fetchSpy);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(fetchTicketmasterEvents(44.3114, -96.7984, 75)).rejects.toBeInstanceOf(TicketmasterFetchFailed);
    expect(fetchSpy).toHaveBeenCalledTimes(1 + RETRY_MAX);
    const errors = errSpy.mock.calls.map((c) => String(c[0])).filter((m) => m.startsWith('::error::'));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/network error for .*window now\.\..*after 4 retries and no events received .*failing the build.*network down/);
  });

  it('a persistent network failure after earlier pages keeps their events, logs one ::error:: with the range, the build continues', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    const musicEvent = realFixture({ id: 'concert-1', classifications: [{ primary: true, segment: { name: 'Music' } }] });
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ _embedded: { events: [musicEvent] }, page: { totalPages: 2, number: 0, totalElements: 201 } }) })
      .mockRejectedValue(new Error('network down')));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await fetchTicketmasterEvents(44.3114, -96.7984, 75, { now: new Date('2026-12-11T22:00:00Z') });
    expect(result.map((i) => i.ticketmasterEvent.id)).toEqual(['concert-1']);
    const errors = errSpy.mock.calls.map((c) => String(c[0])).filter((m) => m.startsWith('::error::'));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('events from now to 2027-12-11T22:00:00Z may be missing');
    expect(errors[0]).toContain('keeping 1 event(s) from earlier pages, the build continues');
  });

  it('a network failure that clears on a retry returns the events', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    const musicEvent = realFixture({ id: 'concert-1', classifications: [{ primary: true, segment: { name: 'Music' } }] });
    vi.stubGlobal('fetch', vi.fn()
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce({ ok: true, json: async () => ({ _embedded: { events: [musicEvent] }, page: { totalPages: 1, number: 0 } }) }));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await fetchTicketmasterEvents(44.3114, -96.7984, 75)).toHaveLength(1);
  });

  it('normalizes a real non-Sports result on a successful single-page response', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    const musicEvent = realFixture({
      id: 'concert-1',
      name: 'A Touring Band Live in Brookings',
      classifications: [{ primary: true, segment: { name: 'Music' } }],
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        _embedded: { events: [musicEvent] },
        page: { totalPages: 1, number: 0 },
      }),
    }));
    const result = await fetchTicketmasterEvents(44.3114, -96.7984, 75);
    expect(result).toHaveLength(1);
    expect(result[0].ticketmasterEvent.title).toBe('A Touring Band Live in Brookings');
  });

  it('a successful fetch with real events logs a plain (non-::warning::) outcome line stating the count -- What\'s On production fix: every fetch must produce an outcome line, not just failures', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    const musicEvent = realFixture({ id: 'concert-1', classifications: [{ primary: true, segment: { name: 'Music' } }] });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ _embedded: { events: [musicEvent] }, page: { totalPages: 1, number: 0 } }),
    }));
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    await fetchTicketmasterEvents(44.3114, -96.7984, 75);
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('fetched 1 event(s)'));
    expect(logSpy).not.toHaveBeenCalledWith(expect.stringContaining('::warning::'));
    logSpy.mockRestore();
  });

  it('a successful fetch with zero events in the radius (a legitimate, unremarkable state) still logs a plain outcome line, distinct from a failure', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ _embedded: { events: [] }, page: { totalPages: 1, number: 0 } }),
    }));
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const result = await fetchTicketmasterEvents(44.3114, -96.7984, 75);
    expect(result).toEqual([]);
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('fetched 0 event(s)'));
    expect(warnSpy).not.toHaveBeenCalled(); // zero events in a real, successful response is not a problem
    logSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it('filters out a real Sports-classified event entirely -- the Athletics filter (prerequisite to Phase 4)', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        // realFixture()'s default classification IS Sports -- this is the
        // real captured shape for every one of Brookings' 14 live results.
        _embedded: { events: [realFixture()] },
        page: { totalPages: 1, number: 0 },
      }),
    }));
    const result = await fetchTicketmasterEvents(44.3114, -96.7984, 75);
    expect(result).toEqual([]);
  });

  it('keeps non-Sports events and drops Sports events from the same mixed response', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    const musicEvent = realFixture({
      id: 'concert-1',
      name: 'A Touring Band Live in Brookings',
      classifications: [{ primary: true, segment: { name: 'Music' } }],
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        _embedded: { events: [realFixture(), musicEvent] },
        page: { totalPages: 1, number: 0 },
      }),
    }));
    const result = await fetchTicketmasterEvents(44.3114, -96.7984, 75);
    expect(result).toHaveLength(1);
    expect(result[0].ticketmasterEvent.id).toBe('concert-1');
  });

  it('filters out a real "Premium Perch Add-On" listing entirely -- the Ticket-Type filter (What\'s On Phase 5 follow-up)', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    const addon = realFixture({
      id: 'addon-1',
      name: 'Premium Perch Add-On: Jonas Brothers: 5:00 PM',
      classifications: [{ primary: true, segment: { name: 'Miscellaneous' }, type: { name: 'Upsell' } }],
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        _embedded: { events: [addon] },
        page: { totalPages: 1, number: 0 },
      }),
    }));
    const result = await fetchTicketmasterEvents(44.3114, -96.7984, 75);
    expect(result).toEqual([]);
  });

  it('keeps a real event and drops an add-on listing from the same mixed response', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    const musicEvent = realFixture({
      id: 'concert-1',
      name: 'Jonas Brothers: The Burning Up Tour All Over Again',
      classifications: [{ primary: true, segment: { name: 'Music' }, type: { name: 'Undefined' } }],
    });
    const addon = realFixture({
      id: 'addon-1',
      name: 'Premium Perch Add-On: Jonas Brothers: 5:00 PM',
      classifications: [{ primary: true, segment: { name: 'Miscellaneous' }, type: { name: 'Upsell' } }],
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        _embedded: { events: [musicEvent, addon] },
        page: { totalPages: 1, number: 0 },
      }),
    }));
    const result = await fetchTicketmasterEvents(44.3114, -96.7984, 75);
    expect(result).toHaveLength(1);
    expect(result[0].ticketmasterEvent.id).toBe('concert-1');
  });
});

describe('isSportsEvent', () => {
  it('is true for a real captured Sports-classified event', () => {
    expect(isSportsEvent(realFixture())).toBe(true);
  });

  it('is false for a non-Sports segment', () => {
    expect(isSportsEvent(realFixture({ classifications: [{ primary: true, segment: { name: 'Music' } }] }))).toBe(false);
    expect(isSportsEvent(realFixture({ classifications: [{ primary: true, segment: { name: 'Arts & Theatre' } }] }))).toBe(false);
  });

  it('falls back to the first classification when none is marked primary', () => {
    expect(isSportsEvent(realFixture({ classifications: [{ segment: { name: 'Sports' } }] }))).toBe(true);
  });

  it('is false (never excluded) when classifications are entirely absent -- not enough signal to guess', () => {
    expect(isSportsEvent(realFixture({ classifications: undefined }))).toBe(false);
  });

  it('is false when classifications is an empty array', () => {
    expect(isSportsEvent(realFixture({ classifications: [] }))).toBe(false);
  });
});

describe('isNonEventListing (What\'s On Phase 5 follow-up, "Ticket-Type Filtering")', () => {
  it('is true for a real captured "Premium Perch Add-On" listing (Upsell type)', () => {
    expect(isNonEventListing(realFixture({
      name: 'Premium Perch Add-On: Jonas Brothers: 5:00 PM',
      classifications: [{
        primary: true,
        segment: { name: 'Miscellaneous' },
        type: { name: 'Upsell' },
      }],
    }))).toBe(true);
  });

  it('is false for a real event (Undefined type, the common real-data case)', () => {
    expect(isNonEventListing(realFixture({
      classifications: [{ primary: true, segment: { name: 'Music' }, type: { name: 'Undefined' } }],
    }))).toBe(false);
  });

  it('is false when type is entirely absent -- confirmed live, most real events have no type field at all', () => {
    expect(isNonEventListing(realFixture({ classifications: [{ primary: true, segment: { name: 'Music' } }] }))).toBe(false);
  });

  it('does not falsely exclude an event just because its NAME resembles an add-on -- this is a structural check, not a name match', () => {
    expect(isNonEventListing(realFixture({
      name: 'The Add-Ons Live Tour',
      classifications: [{ primary: true, segment: { name: 'Music' }, type: { name: 'Undefined' } }],
    }))).toBe(false);
  });

  it('falls back to the first classification when none is marked primary', () => {
    expect(isNonEventListing(realFixture({ classifications: [{ type: { name: 'Upsell' } }] }))).toBe(true);
  });

  it('is false (never excluded) when classifications are entirely absent -- not enough signal to guess', () => {
    expect(isNonEventListing(realFixture({ classifications: undefined }))).toBe(false);
  });
});

// Owner 2026-12-11. Real fixture row with the one changed field named: name (the OVO Hydro 31 Dec 2026 row, ticketmaster.co.uk event
// 360064448B94348A, is titled exactly "Test") or id (King Tut's Golden Ticket, tm:LvZ18QmN5TaNuM3aFzl_h).
describe('excluded on every page: placeholder "Test" listings and King Tut\'s Golden Ticket', () => {
  it('drops a listing titled exactly "Test", case-insensitive after trim (changed field: name)', () => {
    for (const name of ['Test', ' test ', 'TEST']) expect(isNonEventListing(realFixture({ name })), name).toBe(true);
  });

  it('keeps a real event whose title only contains the word (changed field: name)', () => {
    for (const name of ['Test Match', 'Testament', 'The Test']) expect(isNonEventListing(realFixture({ name })), name).toBe(false);
  });

  it("drops King Tut's Golden Ticket by its id (changed field: id)", () => {
    expect(isNonEventListing(realFixture({ id: 'LvZ18QmN5TaNuM3aFzl_h', name: "King Tut's New Years Revolution - Golden Ticket" }))).toBe(true);
  });

  it('keeps the unchanged real fixture row', () => {
    expect(isNonEventListing(realFixture({}))).toBe(false);
  });
});

describe('getTicketmasterEventsForTown', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    // getTicketmasterEventsForTown() now memoizes by (lat,lon,radius) for
    // the lifetime of one build process (What's On production fix, three
    // redundant call sites -> one shared fetch) -- without clearing this
    // between tests, a later test using the SAME real Brookings coordinates
    // would silently receive an earlier test's mocked result instead of
    // exercising its own fetch mock.
    _resetTicketmasterCacheForTests();
  });

  it('returns [] and makes no network call when ticketmaster.enabled is false', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const result = await getTicketmasterEventsForTown({
      ticketmaster: { enabled: false, latitude: 44.3114, longitude: -96.7984, radiusMiles: 75 },
    });
    expect(result).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('returns [] and makes no network call when ticketmaster config is entirely absent', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const result = await getTicketmasterEventsForTown({});
    expect(result).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('is genuinely enabled against the REAL production Brookings config (site-config.ts) as of Phase 7, not just a synthetic test object', async () => {
    expect(siteConfig.townId).toBe('brookings_sd');
    // tm_events T4 (owner 2026-12-16): Brookings' build reads the store (source "db"); the ingest still sends this same query, so
    // the real config is checked here with source "api" forced on a copy.
    expect(siteConfig.ticketmaster).toEqual({ enabled: true, latitude: 44.3114, longitude: -96.7984, radiusMiles: 75, source: 'db' });
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true, json: async () => ({ _embedded: { events: [] }, page: { totalPages: 1, number: 0 } }),
    });
    vi.stubGlobal('fetch', fetchSpy);
    await getTicketmasterEventsForTown({ ...siteConfig, ticketmaster: { ...siteConfig.ticketmaster!, source: 'api' } });
    expect(fetchSpy).toHaveBeenCalled();
    const calledUrl = new URL(fetchSpy.mock.calls[0][0]);
    expect(calledUrl.searchParams.get('latlong')).toBe('44.3114,-96.7984');
    expect(calledUrl.searchParams.get('radius')).toBe('75');
  });

  it('one shared fetch serves both: sport only when the caller asks for it (evening layer), never in the What is On list or Today', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    const musicEvent = realFixture({ id: 'concert-1', name: 'A Touring Band', classifications: [{ primary: true, segment: { name: 'Music' } }] });
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true, json: async () => ({ _embedded: { events: [realFixture(), musicEvent] }, page: { totalPages: 1, number: 0 } }),
    });
    vi.stubGlobal('fetch', fetchSpy);
    const cfg = { ticketmaster: { enabled: true, latitude: 44.3114, longitude: -96.7984, radiusMiles: 75 } };
    const noSport = await getTicketmasterEventsForTown(cfg);
    const withSport = await getTicketmasterEventsForTown(cfg, { includeSports: true });
    expect(noSport.map((i) => i.ticketmasterEvent.id)).toEqual(['concert-1']);
    expect(withSport).toHaveLength(2);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('when enabled, passes the real coordinates/radius through to fetchTicketmasterEvents unchanged', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true, json: async () => ({ _embedded: { events: [] }, page: { totalPages: 1, number: 0 } }),
    });
    vi.stubGlobal('fetch', fetchSpy);
    await getTicketmasterEventsForTown({
      ticketmaster: { enabled: true, latitude: 44.3114, longitude: -96.7984, radiusMiles: 75 },
    });
    const calledUrl = new URL(fetchSpy.mock.calls[0][0]);
    expect(calledUrl.searchParams.get('latlong')).toBe('44.3114,-96.7984');
    expect(calledUrl.searchParams.get('radius')).toBe('75');
  });

  describe('memoization (What\'s On production fix -- three real call sites per build, previously three independent uncoordinated fetches)', () => {
    it('a second call with the SAME coordinates/radius does not fetch again -- shares the first call\'s result', async () => {
      vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
      const musicEvent = realFixture({ id: 'concert-1', classifications: [{ primary: true, segment: { name: 'Music' } }] });
      const fetchSpy = vi.fn().mockResolvedValue({
        ok: true, json: async () => ({ _embedded: { events: [musicEvent] }, page: { totalPages: 1, number: 0 } }),
      });
      vi.stubGlobal('fetch', fetchSpy);
      const cfg = { ticketmaster: { enabled: true, latitude: 44.3114, longitude: -96.7984, radiusMiles: 75 } };

      const first = await getTicketmasterEventsForTown(cfg);
      const second = await getTicketmasterEventsForTown(cfg);
      const third = await getTicketmasterEventsForTown(cfg); // the real three call sites: index.astro, [slug].astro, cityStatus.ts

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(first).toHaveLength(1);
      expect(second).toEqual(first);
      expect(third).toEqual(first);
    });

    it('two concurrent calls (arriving before the first resolves) still share ONE real fetch, not two', async () => {
      vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
      const fetchSpy = vi.fn().mockResolvedValue({
        ok: true, json: async () => ({ _embedded: { events: [] }, page: { totalPages: 1, number: 0 } }),
      });
      vi.stubGlobal('fetch', fetchSpy);
      const cfg = { ticketmaster: { enabled: true, latitude: 44.3114, longitude: -96.7984, radiusMiles: 75 } };

      // Not awaited individually -- both fire before either has a chance
      // to resolve, the real shape of three near-simultaneous page renders.
      const [a, b] = await Promise.all([getTicketmasterEventsForTown(cfg), getTicketmasterEventsForTown(cfg)]);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(a).toEqual(b);
    });

    it('a DIFFERENT radius for the same coordinates is treated as a real, separate fetch -- not merged with an unrelated cached result', async () => {
      vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
      const fetchSpy = vi.fn().mockResolvedValue({
        ok: true, json: async () => ({ _embedded: { events: [] }, page: { totalPages: 1, number: 0 } }),
      });
      vi.stubGlobal('fetch', fetchSpy);
      await getTicketmasterEventsForTown({ ticketmaster: { enabled: true, latitude: 44.3114, longitude: -96.7984, radiusMiles: 75 } });
      await getTicketmasterEventsForTown({ ticketmaster: { enabled: true, latitude: 44.3114, longitude: -96.7984, radiusMiles: 35 } });
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });
  });
});

describe('fetchTicketmasterEvents query construction (What\'s On Phase 3 follow-up: Radius Fix)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('queries with latlong/radius/unit=miles, NOT city/stateCode -- the exact-city-tag match that structurally excluded Sioux Falls', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true, json: async () => ({ _embedded: { events: [] }, page: { totalPages: 1, number: 0 } }),
    });
    vi.stubGlobal('fetch', fetchSpy);
    await fetchTicketmasterEvents(44.3114, -96.7984, 75);
    const calledUrl = new URL(fetchSpy.mock.calls[0][0]);
    expect(calledUrl.searchParams.get('latlong')).toBe('44.3114,-96.7984');
    expect(calledUrl.searchParams.get('radius')).toBe('75');
    expect(calledUrl.searchParams.get('unit')).toBe('miles');
    expect(calledUrl.searchParams.has('city')).toBe(false);
    expect(calledUrl.searchParams.has('stateCode')).toBe(false);
  });
});

describe('distanceLabel (What\'s On Phase 5: anti-doorway-pattern transparency)', () => {
  it('reads as "In <city>" for a real Brookings-proper venue (3.57mi -- Dana J. Dykhouse Stadium), never a nonsensical small number', () => {
    expect(distanceLabel(3.57, 'Brookings')).toBe('In Brookings');
  });

  it('reads as "In <city>" for a venue Discovery API places almost exactly at the search origin', () => {
    expect(distanceLabel(0.02, 'Brookings')).toBe('In Brookings');
  });

  it('shows a real rounded mileage for a genuinely regional venue (50.06mi -- Washington Pavilion, Sioux Falls)', () => {
    expect(distanceLabel(50.06, 'Brookings')).toBe('~50 miles away');
  });

  it('returns null (no label) when distance is unknown -- never fabricates "nearby"', () => {
    expect(distanceLabel(null, 'Brookings')).toBeNull();
  });

  it('rounds to the nearest whole mile', () => {
    expect(distanceLabel(48.6, 'Brookings')).toBe('~49 miles away');
    expect(distanceLabel(48.4, 'Brookings')).toBe('~48 miles away');
  });
});

describe('isUpgradeProductTitle: seating and hospitality upgrades are not events (owner 2026-10-23)', () => {
  it('filters the products seen live on /whats-on/', () => {
    for (const t of ['Club Level Seating: The Smashing Pumpkins', 'Club Level Seating: Hilary Duff', 'VIP Package - Dan + Shay', 'Premium Seating: Journey',
      'Parking: Gracie Abrams', 'Meet & Greet Package: Teddy Swims', 'Suite: Denver Nuggets', 'Hospitality Package: Kenny Chesney',
      // Glasgow, OVO Hydro (2026-10-28): 90 of 1 200 listings in 15 miles are "Venue Premium - <show>" hospitality products
      "Venue Premium - The Waterboys - Fisherman's Blues Revue", 'Venue Premium - Kevin Bridges:  Here If You Need Me', 'N-Dubz Official Vip Ticket Experiences']) {
      expect(isUpgradeProductTitle(t), t).toBe(true);
    }
  });
  it('keeps real shows, including ones whose name merely contains a product word', () => {
    for (const t of ['The Smashing Pumpkins: The Rats In A Cage Tour', 'Suite Life Live', 'Parking Lot Party Tour', 'VIPs of Comedy', 'Club Night with DJ Kai',
      'Disney On Ice presents Find Your Hero', 'Meet Me in St. Louis', 'Venue Premium Nights', 'The VIP Experiences of Glasgow Tour']) {
      expect(isUpgradeProductTitle(t), t).toBe(false);
    }
  });
  it('isNonEventListing sees the title even when the classification is an ordinary one', () => {
    expect(isNonEventListing({ id: '1', name: 'Club Level Seating: Hilary Duff', classifications: [{ primary: true, type: { name: 'Music' } }] } as never)).toBe(true);
    expect(isNonEventListing({ id: '2', name: 'Hilary Duff', classifications: [{ primary: true, type: { name: 'Music' } }] } as never)).toBe(false);
  });
});

describe('cleanTicketmasterTitle', () => {
  it('repairs a lost apostrophe', () => expect(cleanTicketmasterTitle('Disney Tim Burton???s The Nightmare Before Christmas')).toBe('Disney Tim Burton’s The Nightmare Before Christmas'));
});

describe('Ticketmaster placeholders and tours (owner 2026-10-29)', () => {
  const base = { id: 'x', name: 'A Show', dates: { start: { dateTime: '2026-11-01T20:00:00Z' } } } as RawTicketmasterEvent;
  it('a fallback picture is never used; a real one is', () => {
    const only = normalizeTicketmasterEvent({ ...base, images: [{ url: 'https://x/f.jpg', width: 2000, height: 1000, fallback: true }] });
    expect(only.ticketmasterEvent.imageUrl).toBeNull();
    const mixed = normalizeTicketmasterEvent({ ...base, images: [{ url: 'https://x/f.jpg', width: 2000, height: 1000, fallback: true }, { url: 'https://x/r.jpg', width: 640, height: 360, fallback: false }] });
    expect(mixed.ticketmasterEvent.imageUrl).toBe('https://x/r.jpg');
  });
  it('building tours are not events; an artist tour is', () => {
    expect(isNonEventListing({ ...base, name: 'KSE Venue Ball Arena Tours' })).toBe(true);
    expect(isNonEventListing({ ...base, name: 'Teddy Swims: The UGLY Tour' })).toBe(false);
    expect(isNonEventListing({ ...base, name: 'Taylor Swift | The Eras Tour' })).toBe(false);
  });
  it('cleanTicketmasterTitle leaves unknown patterns untouched', () => {
    expect(cleanTicketmasterTitle('D??a de Muertos Festival / Day of the Dead')).toBe('D??a de Muertos Festival / Day of the Dead');
    expect(cleanTicketmasterTitle('Caf?? Tacvba')).toBe('Caf?? Tacvba');
  });
});

describe('Discovery API pacing and daily call limit (owner 2026-11-08: max 1.8 requests/s, stop at 4500 calls/day)', () => {
  const ok = (totalPages: number, headers?: Record<string, string>) => ({
    ok: true, status: 200, json: async () => ({ _embedded: { events: [] }, page: { totalPages } }),
    headers: { get: (n: string) => headers?.[n.toLowerCase()] ?? null },
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it('the agreed numbers', () => {
    expect(MAX_REQUESTS_PER_SECOND).toBe(1.8);
    expect(DAILY_CALL_LIMIT).toBe(4500);
  });

  it('no comment or constant still claims a 5 requests/second ceiling', () => {
    const src = readFileSync(join(__dirname, 'ticketmaster.ts'), 'utf8');
    expect(src).not.toMatch(/\b5\s*(req|requests)\w*\s*\/\s*sec|5\/sec|4 req\/sec/i);
  });

  it('spaces consecutive requests at least 1000/1.8 ms apart', async () => {
    vi.useFakeTimers();
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    _resetTicketmasterLimiterForTests(); // the real spacing
    const times: number[] = [];
    vi.stubGlobal('fetch', vi.fn(async () => { times.push(Date.now()); return ok(4); }));
    const run = fetchTicketmasterEvents(55.8, -4.2, 15);
    await vi.advanceTimersByTimeAsync(5000);
    await run;
    expect(times).toHaveLength(4);
    for (let i = 1; i < times.length; i++) expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(Math.ceil(1000 / 1.8));
    expect(1000 / (times[3] - times[0]) * 3).toBeLessThanOrEqual(1.8);
  });

  it('two fetches running at the same time still share one limiter (no burst)', async () => {
    vi.useFakeTimers();
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    _resetTicketmasterLimiterForTests();
    const times: number[] = [];
    vi.stubGlobal('fetch', vi.fn(async () => { times.push(Date.now()); return ok(1); }));
    const both = Promise.all([fetchTicketmasterEvents(55.8, -4.2, 15), fetchTicketmasterEvents(39.9, -105.0, 20)]);
    await vi.advanceTimersByTimeAsync(3000);
    await both;
    expect(times).toHaveLength(2);
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(556);
  });

  it('makes no request once this build has used the daily limit, warns, and returns what it has', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    _resetTicketmasterLimiterForTests({ paceMs: 0, processCalls: DAILY_CALL_LIMIT });
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await fetchTicketmasterEvents(55.8, -4.2, 15)).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(warn.mock.calls.some((c) => String(c[0]).includes('daily call limit (4500)'))).toBe(true);
  });

  it('call number 4500 is still made, number 4501 is not', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    _resetTicketmasterLimiterForTests({ paceMs: 0, processCalls: DAILY_CALL_LIMIT - 1 });
    const fetchSpy = vi.fn(async () => ok(3));
    vi.stubGlobal('fetch', fetchSpy);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await fetchTicketmasterEvents(55.8, -4.2, 15); // wants 3 pages, gets the 4500th call only
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("the API's own Rate-Limit headers count calls from every build: 4500 used today stops, 4499 does not", async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    const run = async (available: string) => {
      _resetTicketmasterLimiterForTests({ paceMs: 0 });
      const fetchSpy = vi.fn(async () => ok(3, { 'rate-limit': '5000', 'rate-limit-available': available }));
      vi.stubGlobal('fetch', fetchSpy);
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      await fetchTicketmasterEvents(55.8, -4.2, 15);
      return fetchSpy.mock.calls.length;
    };
    expect(await run('500')).toBe(1); // 4500 used after page 0 -> page 1 is refused
    expect(await run('501')).toBe(3); // 4499 used -> all three pages
  });

  it('a response without rate-limit headers (as in every other test) does not disturb anything', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    const fetchSpy = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ _embedded: { events: [] }, page: { totalPages: 2 } }) }));
    vi.stubGlobal('fetch', fetchSpy);
    await fetchTicketmasterEvents(55.8, -4.2, 15);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});

// Multi-authority A1 (2026-12-11): every query reports its reach. The A0 audit found Broomfield (20/25 mi) and Glasgow (15 mi) at exactly
// 1000 raw (deploy runs 48850626465 and 48850626723); the build only said "1000 raw", not how far ahead the events reached.
describe('Ticketmaster horizon per query (QA build.ticketmaster-capped)', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); _resetTicketmasterCacheForTests(); });

  it('the cap is the deep-paging limit, 1000', () => {
    expect(DEEP_PAGING_CAP).toBe(1000);
  });

  it('takes the latest start date among the raw events and is capped only at 1000', () => {
    const early = realFixture();
    const late = realFixture({ id: 'late', dates: { start: { localDate: '2027-03-01' } } });
    const h = ticketmasterHorizon('44.3114,-96.7984 (75mi)', [late, early], 147);
    expect(h).toEqual({ query: '44.3114,-96.7984 (75mi)', raw: 2, total: 147, lastStart: '2027-03-01', capped: false });
    const full = Array.from({ length: 1000 }, () => early);
    expect(ticketmasterHorizon('55.8642,-4.2518 (15mi)', full, 1483).capped).toBe(true);
    expect(ticketmasterHorizon('q', Array.from({ length: 999 }, () => early), 999).capped).toBe(false);
  });

  it('logs the horizon line with the API total and writes one JSON line to TM_HORIZON_FILE', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tm-horizon-'));
    const file = join(dir, 'horizon.jsonl');
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    vi.stubEnv('TM_HORIZON_FILE', file);
    const musicEvent = realFixture({ id: 'concert-1', classifications: [{ primary: true, segment: { name: 'Music' } }] });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true, json: async () => ({ _embedded: { events: [musicEvent] }, page: { totalPages: 1, number: 0, totalElements: 1 } }),
    }));
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    await fetchTicketmasterEvents(44.3114, -96.7984, 75, { now: new Date('2026-10-01T00:00:00Z') });
    // A2: windows, horizon and the call count in the same line as A1's reach (owner 2026-12-11)
    expect(logSpy).toHaveBeenCalledWith('[ticketmaster] horizon for 44.3114,-96.7984 (75mi): 1 raw of 1 at the API in 1 window(s) through '
      + '2027-10-01 (365 d), last start 2026-10-24, capped=no, calls=1 (build 1; key today unknown of unknown, our limit 4500, pace 1.8/s)');
    const lines = readFileSync(file, 'utf8').trim().split('\n');
    expect(lines.map((l) => JSON.parse(l))).toEqual([{
      query: '44.3114,-96.7984 (75mi)', raw: 1, total: 1, lastStart: '2026-10-24', capped: false, windows: 1, calls: 1, buildCalls: 1,
      horizonDays: 365, horizonEnd: '2027-10-01', complete: true, keyCallsToday: null, keyLimit: null, dailyCallLimit: 4500,
    }]);
    logSpy.mockRestore();
    rmSync(dir, { recursive: true, force: true });
  });
});

// Multi-authority A2 (owner 2026-12-11): adaptive date windows, a horizon per city, dedupe by id, one query per town, the call count.
// The fake Discovery API below filters by startDateTime/endDateTime and pages like the real one (size x page, totalElements per query).
// Every event is the real Dykhouse Stadium row (realFixture) with only id and dates changed.
describe('Ticketmaster A2: adaptive windows, horizon, dedupe, one query per town', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); _resetTicketmasterCacheForTests(); vi.restoreAllMocks(); });
  const NOW = new Date('2026-12-11T20:00:00Z');

  /** n events, one every `everyHours` hours from NOW, ids e0..e(n-1); optional per-event overrides. */
  function stream(n: number, everyHours: number, extra: (i: number) => Partial<RawTicketmasterEvent> = () => ({})): RawTicketmasterEvent[] {
    return Array.from({ length: n }, (_, i) => {
      const at = new Date(NOW.getTime() + (i + 1) * everyHours * 3600_000);
      return realFixture({ id: `e${i}`, dates: { start: { localDate: at.toISOString().slice(0, 10), dateTime: discoveryDateTime(at) } }, ...extra(i) });
    });
  }

  function fakeApi(events: RawTicketmasterEvent[]) {
    const urls: URL[] = [];
    const spy = vi.fn(async (raw: string) => {
      const u = new URL(raw);
      urls.push(u);
      const from = u.searchParams.get('startDateTime');
      const to = u.searchParams.get('endDateTime');
      const size = Number(u.searchParams.get('size'));
      const page = Number(u.searchParams.get('page'));
      const inWindow = events.filter((e) => {
        const t = e.dates!.start!.dateTime!;
        return (!from || t >= from) && (!to || t <= to); // both ends inclusive: an event on a boundary is in both windows
      });
      if (size * page >= 1000) return { ok: false, status: 400, text: async () => 'deep paging' };
      return {
        ok: true, status: 200,
        json: async () => ({
          _embedded: { events: inWindow.slice(size * page, size * (page + 1)) },
          page: { totalElements: inWindow.length, totalPages: Math.ceil(inWindow.length / size), number: page },
        }),
      };
    });
    vi.stubGlobal('fetch', spy);
    return { spy, urls };
  }

  it('a window at the cap is split in half and asked again until every window is under it; nothing is lost or doubled', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    // 1708 events in the year (Broomfield 25 mi's API total, A1 log 11 Dec) -- one every 5 hours reaches ~356 days ahead
    const all = stream(1708, 5);
    const { urls } = fakeApi(all);
    const got = await fetchTicketmasterEvents(39.9205, -105.0866, 25, { includeSports: true, now: NOW });
    expect(got.map((g) => g.ticketmasterEvent.id).sort()).toEqual(all.map((e) => e.id).sort());
    // the first window has no lower bound (as before A2) and ends at the horizon
    expect(urls[0].searchParams.has('startDateTime')).toBe(false);
    expect(urls[0].searchParams.get('endDateTime')).toBe('2027-12-11T20:00:00Z');
    // split: page 0 of the whole year (1708 >= 1000), then two halves, each paged through
    const halves = urls.slice(1).filter((u) => u.searchParams.get('page') === '0');
    expect(halves.map((u) => [u.searchParams.get('startDateTime'), u.searchParams.get('endDateTime')])).toEqual([
      [null, '2027-06-12T08:00:00Z'], ['2027-06-12T08:00:00Z', '2027-12-11T20:00:00Z'],
    ]);
  });

  it('a boundary event returned by both halves is kept once (dedupe by Ticketmaster id)', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const all = stream(1100, 5);
    all.push(realFixture({ id: 'on-the-boundary', name: 'On The Boundary', dates: { start: { localDate: '2027-06-12', dateTime: '2027-06-12T08:00:00Z' } } }));
    fakeApi(all);
    const got = await fetchTicketmasterEvents(39.9205, -105.0866, 25, { includeSports: true, now: NOW });
    expect(got.filter((g) => g.ticketmasterEvent.id === 'on-the-boundary')).toHaveLength(1);
    expect(got).toHaveLength(1101);
    expect(logSpy.mock.calls.map((c) => String(c[0])).join('\n')).toContain('1101 raw, 2 duplicate(s) across windows dropped'); // e875 starts on the midpoint too (876 x 5 h)
  });

  it('nothing past the horizon is asked for; horizonDays comes from the town config', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const { urls } = fakeApi(stream(10, 24 * 100)); // one event every 100 days: 2 inside 200 days
    const got = await fetchTicketmasterEvents(33.9425, -117.2297, 35, { includeSports: true, now: NOW, horizonDays: 200 });
    expect(urls[0].searchParams.get('endDateTime')).toBe('2027-06-29T20:00:00Z');
    expect(got.map((g) => g.ticketmasterEvent.id)).toEqual(['e0', 'e1']);
    expect(TICKETMASTER_HORIZON_DAYS).toBe(365);
  });

  it('a window too short to split that still has 1000 events is reported capped (the QA check then fails the build)', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const dir = mkdtempSync(join(tmpdir(), 'tm-horizon-'));
    const file = join(dir, 'horizon.jsonl');
    vi.stubEnv('TM_HORIZON_FILE', file);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    // 1200 events inside one hour: no window can get under the cap
    const crowd = Array.from({ length: 1200 }, (_, i) => realFixture({ id: `c${i}`, name: `Crowd ${i}`, dates: { start: { localDate: '2026-12-12', dateTime: '2026-12-12T03:00:00Z' } } }));
    fakeApi(crowd);
    const got = await fetchTicketmasterEvents(55.8642, -4.2518, 15, { includeSports: true, now: NOW });
    expect(got).toHaveLength(1000);
    const h = JSON.parse(readFileSync(file, 'utf8').trim().split('\n').pop()!);
    expect(h.capped).toBe(true);
    rmSync(dir, { recursive: true, force: true });
  });

  it('the call count: each window = 1 + its further pages; the split costs one page-0 call per level', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const { spy } = fakeApi(stream(1708, 5));
    await fetchTicketmasterEvents(39.9205, -105.0866, 25, { includeSports: true, now: NOW });
    // whole year page 0 (1) + two halves of ~854 events, 5 pages each (10) = 11
    expect(spy).toHaveBeenCalledTimes(11);
    expect(logSpy.mock.calls.some((c) => /in 2 window\(s\).*capped=no, calls=11 \(build 11;/.test(String(c[0])))).toBe(true);
  });

  describe('one query per town (Broomfield: What\'s On 20 mi + Big shows 25 mi before A2)', () => {
    const broomfield = {
      ticketmaster: { enabled: true, latitude: 39.9205, longitude: -105.0866, radiusMiles: 20 },
      bigShows: { enabled: true, maxMiles: 25 },
    };

    it('the fetch radius is the larger of the two', () => {
      expect(townFetchRadiusMiles(broomfield)).toBe(25);
      expect(townFetchRadiusMiles({ ticketmaster: broomfield.ticketmaster })).toBe(20);
      expect(townFetchRadiusMiles({ ...broomfield, bigShows: { enabled: false, maxMiles: 25 } })).toBe(20);
    });

    it('both callers share one fetch at 25 mi; the 20 mi caller gets only venues within 20 mi by the API distance', async () => {
      vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
      vi.spyOn(console, 'log').mockImplementation(() => {});
      const venue = (miles: number) => ({ _embedded: { venues: [{ ...realFixture()._embedded!.venues![0], distance: miles }] } });
      const { urls } = fakeApi(stream(3, 24, (i) => venue([3.57, 20, 22.4][i])));
      const whatsOn = await getTicketmasterEventsForTown(broomfield, { includeSports: true });
      const big = await getTicketmasterEventsForTown(broomfield, { includeSports: true, radiusMiles: 25 });
      expect(urls).toHaveLength(1);
      expect(urls[0].searchParams.get('radius')).toBe('25');
      expect(whatsOn.map((i) => i.ticketmasterEvent.id)).toEqual(['e0', 'e1']);
      expect(big.map((i) => i.ticketmasterEvent.id)).toEqual(['e0', 'e1', 'e2']);
    });

    // Distances: the real Dykhouse Stadium venue (3.57) with only `distance` changed to 20 and 22.4, as in the test above.
    it('logs how many of the 25 mi result lie within 20 mi by the API distance, with no extra call', async () => {
      vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
      const venue = (miles: number) => ({ _embedded: { venues: [{ ...realFixture()._embedded!.venues![0], distance: miles }] } });
      const { urls } = fakeApi(stream(3, 24, (i) => venue([3.57, 20, 22.4][i])));
      await getTicketmasterEventsForTown(broomfield, { includeSports: true });
      expect(urls).toHaveLength(1);
      expect(logSpy.mock.calls.some((c) => /within 20 mi for .*: 2 of 3 raw by the API's venue distance \(0 without a distance\)/.test(String(c[0])))).toBe(true);
    });
  });
});
