// tm_events T2 (design .claude/specs/tm-events-design.md, owner 13-14 Dec 2026): the read rule for stored Ticketmaster rows, the
// build-side guards of source "db", the ingest-mode fetch (fetchTicketmasterRaw) and that source "api" (the default) is unchanged.
// No database: lib/db.ts is mocked; the rows below are what its two SELECTs return.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  readAllPages, readTicketmasterStore, unfoldSlots, tmEventVerdict, isTmEventShown, TicketmasterStoreMissing, TM_CAP_STREAK_WARN,
  type TmEventRow, type TmRunRow,
} from './ticketmaster-store';
import {
  fetchTicketmasterRaw, getTicketmasterEventsForTown, normalizeTicketmasterRaw, ticketmasterQueryKey, discoveryDateTime, tmWindowShort,
  _resetTicketmasterCacheForTests, _resetTicketmasterLimiterForTests, DAILY_CALL_LIMIT, TICKETMASTER_HORIZON_DAYS,
  type RawTicketmasterEvent,
} from './ticketmaster';
import daySlots from './fixtures/tm-day-of-slots-2026-12-31.json';
import { rowFromTicketmaster, rowEnvFor } from './event-row';
import { rankTicketmasterEvents, collapseMarqueeRuns } from './whats-on';

const store = vi.hoisted(() => ({ runs: [] as unknown[], events: [] as unknown[], calls: [] as string[] }));
vi.mock('./db', () => ({
  getTicketmasterStore: async (queryKey: string) => { store.calls.push(queryKey); return { runs: store.runs, events: store.events }; },
}));

beforeEach(() => _resetTicketmasterLimiterForTests({ paceMs: 0, retryBaseMs: 0 }));

/** The real Discovery row ticketmaster.test.ts uses (Brookings 75 mi search, fetched live 2026-09-07: SDSU Jackrabbits Football vs.
 *  Murray State, Dana J. Dykhouse Stadium, 24 Oct 2026 14:00 local = 19:00Z), trimmed the same way. Tests change only the fields they
 *  name (rule 15). */
function realRow(overrides: Partial<RawTicketmasterEvent> = {}): RawTicketmasterEvent {
  return {
    id: 'Z7r9jZ1A70S3p',
    name: 'South Dakota State Jackrabbits Football vs. Murray State Racers Football',
    url: 'https://www.ticketmaster.com/event/Z7r9jZ1A70S3p',
    images: [{ url: 'https://s1.ticketm.net/dam/.../TABLET_LANDSCAPE_LARGE_16_9.jpg', width: 2048, height: 1152, ratio: '16_9' }],
    dates: { start: { localDate: '2026-10-24', localTime: '14:00:00', dateTime: '2026-10-24T19:00:00Z' } },
    _embedded: {
      venues: [{
        id: 'Z7r9jZaeWt', name: 'Dana J. Dykhouse Stadium', address: { line1: '1396 Stadium Rd' }, city: { name: 'Brookings' },
        state: { stateCode: 'SD' }, postalCode: '57006', location: { latitude: '44.301399000', longitude: '-96.869202000' }, distance: 3.57,
      }],
    },
    classifications: [{ primary: true, segment: { name: 'Sports' } }],
    ...overrides,
  };
}
const START = '2026-10-24T19:00:00Z';
const QK = '44.3114,-96.7984,75,365';

/** Runs twice a day (11:00 / 23:00 UTC, SCRAPE_CRON) before the event. Ids follow started_at unless a test says otherwise. */
function run(id: number, started: string, coveredUntil: string | null, outcome: TmRunRow['outcome'] = 'complete', capped = 0): TmRunRow {
  return { id: String(id), started_at: started, covered_until: coveredUntil, outcome, capped_windows: capped };
}
const event = (seenRun: number, startAt: string | null = START, raw: RawTicketmasterEvent = realRow()): TmEventRow =>
  ({ tm_id: raw.id, start_at: startAt, raw, last_seen_run_id: String(seenRun) });

const YEAR_AHEAD = '2027-10-20T11:00:00Z';
const R1 = run(1, '2026-10-20T11:00:00Z', YEAR_AHEAD);
const R2 = run(2, '2026-10-20T23:00:00Z', '2027-10-20T23:00:00Z');

describe('read rule: one test per case (design "Build read rule")', () => {
  it('the deciding run saw it: shown', () => {
    expect(tmEventVerdict(event(2), [R1, R2])).toBe('shown-deciding-run');
  });

  it('a later run saw it in a capped window (its coverage stops before the event): shown', () => {
    // R3 capped at its second window, which starts before the event: R2 still decides the event's time; R3 can keep it, never drop it.
    const R3 = run(3, '2026-10-21T11:00:00Z', '2026-10-22T00:00:00Z', 'partial', 1);
    expect(tmEventVerdict(event(3), [R1, R2, R3])).toBe('shown-later-run');
  });

  it('only an earlier run saw it (the deciding run covered its time and did not return it: cancelled or moved): hidden', () => {
    expect(tmEventVerdict(event(1), [R1, R2])).toBe('hidden-cancelled');
  });

  describe('no deciding run (no covered_until reaches start_at): shown only if the newest complete/partial run saw it', () => {
    // Both runs capped in their first window: covered_until NULL (changed field vs R1/R2: covered_until, outcome, capped_windows).
    const C1 = run(1, '2026-10-20T11:00:00Z', null, 'partial', 1);
    const C2 = run(2, '2026-10-20T23:00:00Z', null, 'partial', 1);
    it('seen by the newest run: shown', () => expect(tmEventVerdict(event(2), [C1, C2])).toBe('shown-newest-run'));
    it('seen only by an older run: hidden', () => expect(tmEventVerdict(event(1), [C1, C2])).toBe('hidden-not-in-newest-run'));
  });

  describe('TBA (start_at NULL; changed field: dates.start has no date)', () => {
    const tba = realRow({ dates: { start: {} } });
    it('seen by the newest complete/partial run: shown', () => expect(isTmEventShown(event(2, null, tba), [R1, R2])).toBe(true));
    it('seen only by an older run: hidden', () => expect(isTmEventShown(event(1, null, tba), [R1, R2])).toBe(false));
  });

  it('date-only: start_at is localDate 00:00 town time for the rule only; the page never renders 00:00', () => {
    // Changed field: dates.start carries only localDate + noSpecificTime (no dateTime, no localTime). Brookings is America/Chicago, so
    // the ingest stores 2026-10-24 00:00 CDT = 05:00Z.
    const dateOnly = realRow({ dates: { start: { localDate: '2026-10-24', noSpecificTime: true } } });
    const read = readTicketmasterStore(QK, [R1, R2], [event(2, '2026-10-24T05:00:00Z', dateOnly)], new Date('2026-10-21T00:00:00Z'), 'America/Chicago');
    expect(read.raw).toHaveLength(1);
    const [item] = normalizeTicketmasterRaw(read.raw, { includeSports: true });
    expect(item.occurs_at).toBeNull();
    expect(item.ticketmasterEvent.localTime).toBeNull();
    for (const c of [{ timezone: 'America/Chicago', cityName: 'Brookings', country: 'us' as const }, { timezone: 'Europe/London', cityName: 'Glasgow', country: 'gb' as const }]) {
      const row = rowFromTicketmaster(item, rowEnvFor(c, new Date('2026-10-21T00:00:00Z')));
      expect(row.day).toBe('2026-10-24');
      expect(row.time).toBe('');
      expect(JSON.stringify(row)).not.toMatch(/00:00(?!:00Z)|12 ?am/i);
    }
  });

  it('a failed run never decides, and never counts as the newest run', () => {
    // A failed run with a covered_until (the ingest refuses one; the rule ignores it all the same) started after R2.
    const F = run(9, '2026-10-21T11:00:00Z', YEAR_AHEAD, 'failed');
    expect(tmEventVerdict(event(2), [R1, R2, F])).toBe('shown-deciding-run');
    const tba = realRow({ dates: { start: {} } });
    expect(isTmEventShown(event(2, null, tba), [R1, R2, F])).toBe(true);
  });

  it('"newer" is by started_at, not by id', () => {
    // Same runs, ids swapped (changed field: id): run 2 started first, run 1 second; run 1 decides.
    const A = run(2, '2026-10-20T11:00:00Z', YEAR_AHEAD);
    const B = run(1, '2026-10-20T23:00:00Z', '2027-10-20T23:00:00Z');
    expect(tmEventVerdict(event(1), [A, B])).toBe('shown-deciding-run');
    expect(tmEventVerdict(event(2), [A, B])).toBe('hidden-cancelled');
  });
});

describe('build-side guards of source "db"', () => {
  const at = (iso: string) => new Date(iso);
  it('no run at all for the query_key: the build fails (the only hard fail)', () => {
    expect(() => readTicketmasterStore(QK, [], [], at('2026-10-21T00:00:00Z'), 'America/Chicago')).toThrow(TicketmasterStoreMissing);
  });

  it('a newest covering run up to 36 h old: no warning', () => {
    expect(readTicketmasterStore(QK, [R1, R2], [event(2)], at('2026-10-22T10:00:00Z'), 'America/Chicago').warnings).toEqual([]);
  });

  it('older than 36 h: one ::warning::, the build passes with the stored rows', () => {
    const read = readTicketmasterStore(QK, [R1, R2], [event(2)], at('2026-10-22T12:00:00Z'), 'America/Chicago');
    expect(read.warnings).toHaveLength(1);
    expect(read.warnings[0]).toMatch(/^::warning::.*older than 36 h \(run 2 .*37 h old\)/);
    expect(read.raw).toHaveLength(1);
  });

  it('older than 7 days: a titled ::warning:: "Ticketmaster data N days old", still no failure', () => {
    // Changed field: dates.start/start_at a week later (31 Oct), so the row has not started at 29 Oct and is still served.
    const later = realRow({ dates: { start: { localDate: '2026-10-31', localTime: '14:00:00', dateTime: '2026-10-31T19:00:00Z' } } });
    const read = readTicketmasterStore(QK, [R1, R2], [event(2, '2026-10-31T19:00:00Z', later)], at('2026-10-29T00:00:00Z'), 'America/Chicago');
    expect(read.warnings).toHaveLength(1);
    expect(read.warnings[0]).toMatch(/^::warning title=Ticketmaster data 8 days old::/);
    expect(read.raw).toHaveLength(1);
  });

  it('the staleness age is of the newest run that covers the next 14 days, not of a newer short one', () => {
    const short = run(3, '2026-10-22T11:00:00Z', '2026-10-25T00:00:00Z', 'partial', 1);
    const read = readTicketmasterStore(QK, [R1, R2, short], [event(2)], at('2026-10-22T12:00:00Z'), 'America/Chicago');
    expect(read.warnings[0]).toContain('run 2 ');
  });

  it(`capped windows in ${TM_CAP_STREAK_WARN} consecutive runs: ::warning::; in 2: none`, () => {
    const capped = (id: number, started: string) => run(id, started, '2026-10-30T00:00:00Z', 'partial', 1);
    const two = [R1, capped(2, '2026-10-20T23:00:00Z'), capped(3, '2026-10-21T11:00:00Z')];
    expect(readTicketmasterStore(QK, two, [], at('2026-10-21T12:00:00Z'), 'America/Chicago').warnings.filter((w) => /capped/.test(w))).toEqual([]);
    const three = [...two, capped(4, '2026-10-21T23:00:00Z')];
    expect(readTicketmasterStore(QK, three, [], at('2026-10-22T00:00:00Z'), 'America/Chicago').warnings.filter((w) => /newest 3 runs all had capped/.test(w))).toHaveLength(1);
  });
});

describe('getTicketmasterEventsForTown: source "db" vs the default "api"', () => {
  const brookings = { enabled: true, latitude: 44.3114, longitude: -96.7984, radiusMiles: 75 };
  // BUILD_NOW pinned before START: since the started-event rule (owner 2026-12-16) the real clock would hide the 24 Oct row.
  beforeEach(() => { store.runs = [R1, R2]; store.events = [event(2)]; store.calls = []; vi.stubEnv('BUILD_NOW', '2026-10-21T00:00:00Z'); });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); _resetTicketmasterCacheForTests(); });

  it('"db" reads the stored rows under the build cache key, makes no Discovery call and needs no key', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', '');
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const got = await getTicketmasterEventsForTown({ timezone: 'America/Chicago', ticketmaster: { ...brookings, source: 'db' } }, { includeSports: true });
    expect(got.map((g) => g.ticketmasterEvent.id)).toEqual(['Z7r9jZ1A70S3p']);
    expect(store.calls).toEqual([ticketmasterQueryKey(44.3114, -96.7984, 75)]);
    expect(store.calls[0]).toBe(`44.3114,-96.7984,75,${TICKETMASTER_HORIZON_DAYS}`);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('"db" applies the same filters as a fetch (Sports out unless asked for)', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await getTicketmasterEventsForTown({ timezone: 'America/Chicago', ticketmaster: { ...brookings, source: 'db' } })).toEqual([]);
  });

  it('"db" with no run for the query_key rejects (the build fails)', async () => {
    store.runs = [];
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(getTicketmasterEventsForTown({ timezone: 'America/Chicago', ticketmaster: { ...brookings, source: 'db' } })).rejects.toThrow(TicketmasterStoreMissing);
  });

  it('no source (the default, every site today) fetches from the API and never reads the store', async () => {
    vi.stubEnv('TICKETMASTER_API_KEY', 'fake-key-for-test');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const fetchSpy = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ _embedded: { events: [realRow()] }, page: { totalPages: 1, number: 0, totalElements: 1 } }) });
    vi.stubGlobal('fetch', fetchSpy);
    const got = await getTicketmasterEventsForTown({ ticketmaster: brookings }, { includeSports: true });
    expect(got.map((g) => g.ticketmasterEvent.id)).toEqual(['Z7r9jZ1A70S3p']);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(store.calls).toEqual([]);
  });
});

describe('fetchTicketmasterRaw in ingest mode: windows, coverage and outcomes (never throws for a stop)', () => {
  const NOW = new Date('2026-12-11T20:00:00Z');
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  const quiet = () => { vi.spyOn(console, 'warn').mockImplementation(() => {}); vi.spyOn(console, 'error').mockImplementation(() => {}); vi.spyOn(console, 'log').mockImplementation(() => {}); };
  const ok = (events: RawTicketmasterEvent[], total = events.length, totalPages = 1) =>
    ({ ok: true, status: 200, json: async () => ({ _embedded: { events }, page: { totalPages, number: 0, totalElements: total } }) });
  const raw = (o: Parameters<typeof fetchTicketmasterRaw>[3] extends infer T ? Partial<T> : never = {}) =>
    fetchTicketmasterRaw(44.3114, -96.7984, 75, { apiKey: 'fake-key-for-test', mode: 'ingest', now: NOW, ...o });

  it('one complete window: outcome complete, covered to the horizon', async () => {
    quiet();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(ok([realRow()])));
    const r = await raw();
    expect(r.outcome).toBe('complete');
    expect(r.stopReason).toBeNull();
    expect(r.coveredUntil).toBe(r.horizonEnd);
    expect(r.windowResults.map((w) => w.status)).toEqual(['complete']);
  });

  it('a window that fails after its first page is recorded failed (written: nothing), though the build path kept that page', async () => {
    quiet();
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(ok([realRow()], 300, 2))
      .mockResolvedValue({ ok: false, status: 503, text: async () => '' }));
    const r = await raw();
    expect(r.windowResults).toHaveLength(1);
    expect(r.windowResults[0].status).toBe('failed');
    expect(r.all.map((e) => e.id)).toEqual(['Z7r9jZ1A70S3p']);
    expect(r.outcome).toBe('failed');
    expect(r.stopReason).toBe('5xx');
    expect(r.coveredUntil).toBeNull();
  });

  it('a 5xx in the second window: partial, covered until that window starts; the first window is written', async () => {
    quiet();
    const music = realRow({ id: 'concert-1', classifications: [{ primary: true, segment: { name: 'Music' } }] });
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(ok([], 1000, 5))
      .mockResolvedValueOnce(ok([music]))
      .mockResolvedValue({ ok: false, status: 500, text: async () => '' }));
    const r = await raw();
    expect(r.outcome).toBe('partial');
    expect(r.stopReason).toBe('5xx');
    expect(r.windowResults.map((w) => [w.status, w.events.map((e) => e.id)])).toEqual([['complete', ['concert-1']]]);
    expect(r.coveredUntil).toBe('2027-06-12T08:00:00.000Z');
  });

  it('a persistent 429 does not throw in ingest mode: outcome failed, stop reason 429', async () => {
    quiet();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 429, text: async () => '' }));
    const r = await raw();
    expect([r.outcome, r.stopReason, r.coveredUntil]).toEqual(['failed', '429', null]);
  });

  it('a network failure before any event: failed, stop reason network', async () => {
    quiet();
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));
    const r = await raw();
    expect([r.outcome, r.stopReason, r.coveredUntil]).toEqual(['failed', 'network', null]);
  });

  it('the daily limit: no request, failed, stop reason quota', async () => {
    quiet();
    _resetTicketmasterLimiterForTests({ paceMs: 0, retryBaseMs: 0, processCalls: DAILY_CALL_LIMIT });
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const r = await raw();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect([r.outcome, r.stopReason, r.coveredUntil]).toEqual(['failed', 'quota', null]);
  });

  it('a capped window keeps its events (written) but coverage stops at its start: partial, stop reason capped', async () => {
    quiet();
    // 600 events spread over the first half year, then 1200 inside one hour in the second half: the crowd's window cannot get under
    // the cap. Changed fields: id, dates.
    const spread = Array.from({ length: 600 }, (_, i) => {
      const t = new Date(NOW.getTime() + (i + 1) * 6 * 3600_000);
      return realRow({ id: `s${i}`, dates: { start: { localDate: t.toISOString().slice(0, 10), dateTime: discoveryDateTime(t) } } });
    });
    const crowd = Array.from({ length: 1200 }, (_, i) => realRow({ id: `c${i}`, dates: { start: { localDate: '2027-09-01', dateTime: '2027-09-01T03:00:00Z' } } }));
    const all = [...spread, ...crowd];
    vi.stubGlobal('fetch', vi.fn(async (u: string) => {
      const url = new URL(u);
      const from = url.searchParams.get('startDateTime');
      const to = url.searchParams.get('endDateTime')!;
      const size = Number(url.searchParams.get('size'));
      const page = Number(url.searchParams.get('page'));
      const inW = all.filter((e) => (!from || e.dates!.start!.dateTime! >= from) && e.dates!.start!.dateTime! <= to);
      return { ok: true, status: 200, json: async () => ({ _embedded: { events: inW.slice(size * page, size * (page + 1)) }, page: { totalElements: inW.length, totalPages: Math.ceil(inW.length / size), number: page } }) };
    }));
    const r = await raw();
    const cappedIdx = r.windowResults.findIndex((w) => w.status === 'capped');
    expect(cappedIdx).toBeGreaterThan(0);
    expect(r.windowResults.slice(0, cappedIdx).every((w) => w.status === 'complete')).toBe(true);
    expect(r.windowResults[cappedIdx].events.length).toBe(1000);
    expect(r.coveredUntil).toBe(r.windowResults[cappedIdx].from);
    expect(new Date(r.coveredUntil!) < new Date('2027-09-01T03:00:00Z')).toBe(true);
    expect([r.outcome, r.stopReason]).toEqual(['partial', 'capped']);
  });
});

// T4-SW (owner 2026-12-16, prerequisite for Glasgow's T4): a leaf window whose pages fall short of its own page.totalElements by more
// than max(5, 1%) is not complete. Born from Glasgow run 13 (tm_fetch_runs id 13, 15 Dec 11:01:27.960Z, query 55.8642,-4.2518,15,365):
// outcome complete, 3 windows, 11 calls, raw_count 1516, api_total 1532. Control: run 17 (15 Dec 23:01:27.460Z, same query): complete,
// 3 windows, 11 calls, raw_count 1538, api_total 1539 (one event on a window boundary, counted in both windows, stored once).
// Not stored for either run: how the API total split over the 3 windows, nor which events were missing (the fetch file is not kept).
// The fixtures below match every stored number; the split (700 / 400 / 432, which gives 11 calls at 200 a page) and the place of the 16
// missing events (all in the last window) are the assumed fields. Every event is realRow() with only id and dates changed.
describe('T4-SW: a window short of its own totalElements is not complete', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  const quiet = () => { vi.spyOn(console, 'warn').mockImplementation(() => {}); vi.spyOn(console, 'error').mockImplementation(() => {}); vi.spyOn(console, 'log').mockImplementation(() => {}); };

  it('tmWindowShort: short by more than max(5, 1% of the total); exactly at the tolerance is still complete', () => {
    expect(tmWindowShort(1532, 1532)).toBe(false);
    expect(tmWindowShort(427, 432)).toBe(false); // 432 - 5
    expect(tmWindowShort(426, 432)).toBe(true);
    expect(tmWindowShort(693, 700)).toBe(false); // 700 - 7 (1%)
    expect(tmWindowShort(692, 700)).toBe(true);
    expect(tmWindowShort(0, 5)).toBe(false);     // a window of 5 or fewer is never short
    expect(tmWindowShort(0, null)).toBe(false);  // no total from the API: nothing to compare
  });

  /** The two windows' split points exactly as fetchWindow computes them for a year from `now`. */
  function splits(now: Date) {
    const end = now.getTime() + 365 * 86_400_000;
    const mid = Math.floor((now.getTime() + (end - now.getTime()) / 2) / 1000) * 1000;
    const q = Math.floor((now.getTime() + (mid - now.getTime()) / 2) / 1000) * 1000;
    return { q, mid, end };
  }
  /** n events strictly inside (a, b), whole seconds. */
  function inside(prefix: string, n: number, a: number, b: number): RawTicketmasterEvent[] {
    return Array.from({ length: n }, (_, i) => {
      const t = new Date(Math.floor((a + ((i + 1) * (b - a)) / (n + 1)) / 1000) * 1000);
      return realRow({ id: `${prefix}${i}`, dates: { start: { localDate: t.toISOString().slice(0, 10), dateTime: discoveryDateTime(t) } } });
    });
  }
  /** Discovery as the fake A2 API (both window ends inclusive), except that `lost` ids count in totalElements but never arrive. */
  function api(all: RawTicketmasterEvent[], lost: Set<string>) {
    vi.stubGlobal('fetch', vi.fn(async (u: string) => {
      const url = new URL(u);
      const from = url.searchParams.get('startDateTime');
      const to = url.searchParams.get('endDateTime')!;
      const size = Number(url.searchParams.get('size'));
      const page = Number(url.searchParams.get('page'));
      const inW = all.filter((e) => (!from || e.dates!.start!.dateTime! >= from) && e.dates!.start!.dateTime! <= to);
      const events = inW.slice(size * page, size * (page + 1)).filter((e) => !lost.has(e.id!));
      return { ok: true, status: 200, json: async () => ({ _embedded: { events }, page: { totalElements: inW.length, totalPages: Math.ceil(inW.length / size), number: page } }) };
    }));
  }
  function run13() {
    const now = new Date('2026-12-15T11:01:27.960Z');
    const { q, mid, end } = splits(now);
    const last = inside('w3-', 432, mid, end);
    const all = [...inside('w1-', 700, now.getTime(), q), ...inside('w2-', 400, q, mid), ...last];
    api(all, new Set(last.slice(100, 116).map((e) => e.id!)));
    return now;
  }

  it('Glasgow run 13 (1516 of 1532): partial, stop reason short, coverage stops at the short window; it writes nothing', async () => {
    quiet();
    const now = run13();
    const r = await fetchTicketmasterRaw(55.8642, -4.2518, 15, { apiKey: 'fake-key-for-test', mode: 'ingest', now, horizonDays: 365 });
    // the stored numbers of run 13
    expect([r.windows, r.calls, r.apiTotal, r.all.length, r.cappedWindows]).toEqual([3, 11, 1532, 1516, 0]);
    // before T4-SW: outcome complete, covered to the horizon (2027-12-15T11:01:27.960Z), every window written
    expect(r.windowResults.map((w) => [w.status, w.total, w.events.length])).toEqual([['complete', 700, 700], ['complete', 400, 400], ['failed', 432, 416]]);
    expect([r.outcome, r.stopReason]).toEqual(['partial', 'short']);
    expect(r.coveredUntil).toBe(r.windowResults[2].from);
    expect(r.coveredUntil! < r.horizonEnd).toBe(true);
    expect(r.horizon.complete).toBe(false);
  });

  it('the api path (build mode) keeps every event that arrived, but its horizon line says INCOMPLETE', async () => {
    quiet();
    const now = run13();
    const r = await fetchTicketmasterRaw(55.8642, -4.2518, 15, { apiKey: 'fake-key-for-test', mode: 'build', now, horizonDays: 365 });
    expect(r.all.length).toBe(1516);
    expect(r.horizon.complete).toBe(false);
  });

  // Run level (owner 2026-12-16): run 13's 16 lost events spread 7/4/5 over 700/400/432 stay inside every window's tolerance
  // (max(5, 1%) = 7, 5, 5) but 16 > max(5, 1% of 1532 = 15.32) for the run. Assumed field: where the 16 lost events sit.
  it('Glasgow run 13 split 7/4/5: no window short, the run is -- partial, short, covered only to its start, windows still written', async () => {
    quiet();
    const now = new Date('2026-12-15T11:01:27.960Z');
    const { q, mid, end } = splits(now);
    const w1 = inside('w1-', 700, now.getTime(), q), w2 = inside('w2-', 400, q, mid), w3 = inside('w3-', 432, mid, end);
    api([...w1, ...w2, ...w3], new Set([...w1.slice(100, 107), ...w2.slice(100, 104), ...w3.slice(100, 105)].map((e) => e.id!)));
    const r = await fetchTicketmasterRaw(55.8642, -4.2518, 15, { apiKey: 'fake-key-for-test', mode: 'ingest', now, horizonDays: 365 });
    expect([r.windows, r.calls, r.apiTotal, r.all.length, r.cappedWindows]).toEqual([3, 11, 1532, 1516, 0]);
    // every window inside its own tolerance: all three still written (upserted)
    expect(r.windowResults.map((w) => [w.status, w.total, w.events.length])).toEqual([['complete', 700, 693], ['complete', 400, 396], ['complete', 432, 427]]);
    // before the run-level check: complete, covered to the horizon -- the 16 would read as cancelled
    expect([r.outcome, r.stopReason]).toEqual(['partial', 'short']);
    expect(r.coveredUntil).toBe(r.startedAt);
    expect(r.horizon.complete).toBe(false);
  });

  it('Glasgow run 17 (1538 of 1539, one boundary event in two windows): stays complete', async () => {
    quiet();
    const now = new Date('2026-12-15T23:01:27.460Z');
    const { q, mid, end } = splits(now);
    const atMid = new Date(mid);
    const boundary = realRow({ id: 'boundary', dates: { start: { localDate: atMid.toISOString().slice(0, 10), dateTime: discoveryDateTime(atMid) } } });
    api([...inside('w1-', 700, now.getTime(), q), ...inside('w2-', 399, q, mid), boundary, ...inside('w3-', 438, mid, end)], new Set());
    const r = await fetchTicketmasterRaw(55.8642, -4.2518, 15, { apiKey: 'fake-key-for-test', mode: 'ingest', now, horizonDays: 365 });
    expect([r.windows, r.calls, r.apiTotal, r.all.length]).toEqual([3, 11, 1539, 1538]);
    expect(r.windowResults.map((w) => w.status)).toEqual(['complete', 'complete', 'complete']);
    expect([r.outcome, r.stopReason, r.coveredUntil]).toEqual(['complete', null, r.horizonEnd]);
  });
});

// tm_events T4 (owner 2026-12-16): one site at a time to source "db". Brookings first (local builds 16 Dec: api and db identical
// apart from build times, db build 145 of 145 stored events, no Discovery call); the other three stay on "api" until their own yes.
describe('T4: which town reads Ticketmaster from the store', () => {
  // T4-BF (owner 2026-12-16): Broomfield second, after T4-SW was live and one scrape round was complete (run 22: 1664/1664, 3 windows).
  // T4-MV (owner 2026-12-16): Moreno Valley third (api vs db build, BUILD_NOW pinned: 1674 files, 0 differ; db run 20: 816 of 817).
  // T4-GL (owner 2026-12-16): Glasgow last (api vs db build, BUILD_NOW pinned: 1363 files, same paths; db run 21: 1540 of 1561; the
  // two pages that differ, christmas and whats-on, differ by the store's age: two 16 Dec panto sessions gone from the live API, +3 net listings).
  it('all four towns are on source "db"', async () => {
    const { ALL_CONFIGS } = await import('./site-config');
    const src = Object.fromEntries(ALL_CONFIGS.filter((c) => c.ticketmaster?.enabled).map((c) => [c.townId, c.ticketmaster!.source ?? 'api']));
    expect(src).toMatchObject({ brookings_sd: 'db', broomfield_co: 'db', moreno_valley_ca: 'db', glasgow: 'db' });
  });
});

// T4-BF (owner 2026-12-16): api and db builds of Broomfield listed the same events but in another order where two start at the same
// moment (today/this-week/this-weekend/events). Real rows, tm_events broomfield_co 16 Dec (run 22): G5vzZ_ArM9BiG 'Electronic
// Orchestra' at Fillmore Auditorium (Denver) and rZ7HnEZ1AfJ38S 'Easton Corbin' at Grizzly Rose, both 2026-12-19T03:00:00Z
// (local 2026-12-18 20:00:00). Fails before the fix: the input order came through.
describe('T4-BF: events at the same start come out in one order whatever the source order', () => {
  const start = { dateTime: '2026-12-19T03:00:00Z', localDate: '2026-12-18', localTime: '20:00:00' };
  const EO = { id: 'G5vzZ_ArM9BiG', name: 'Electronic Orchestra', dates: { start }, _embedded: { venues: [{ name: 'Fillmore Auditorium (Denver)' }] } } as RawTicketmasterEvent;
  const EC = { id: 'rZ7HnEZ1AfJ38S', name: 'Easton Corbin', dates: { start }, _embedded: { venues: [{ name: 'Grizzly Rose' }] } } as RawTicketmasterEvent;
  it('API order and store order give the same list', () => {
    const ids = (raw: RawTicketmasterEvent[]) => normalizeTicketmasterRaw(raw, { includeSports: true }).map((i) => i.ticketmasterEvent.id);
    expect(ids([EC, EO])).toEqual(['G5vzZ_ArM9BiG', 'rZ7HnEZ1AfJ38S']);
    expect(ids([EO, EC])).toEqual(['G5vzZ_ArM9BiG', 'rZ7HnEZ1AfJ38S']);
  });
  it('an earlier start still comes first (EC, start changed to 2026-12-19T02:00:00Z)', () => {
    const early = { ...EC, dates: { start: { ...start, dateTime: '2026-12-19T02:00:00Z', localTime: '19:00:00' } } };
    expect(normalizeTicketmasterRaw([EO, early], { includeSports: true }).map((i) => i.ticketmasterEvent.id)).toEqual(['rZ7HnEZ1AfJ38S', 'G5vzZ_ArM9BiG']);
  });
});

// Owner 2026-12-16 (after T4-GL): source "db" served events that had already started, which the API never returns (its own "not yet
// over" rule). Glasgow api vs db, BUILD_NOW 2026-12-16T18:00Z: the db build still listed the 12:00 and 14:00 Òran Mór panto sessions of
// 16 Dec, last seen by run 21 at 11:01Z, before they began. Rule: a timed event is hidden once start_at < BUILD_NOW; a date-only or TBA
// event stays until the end of its local day. Real rows (fixtures/tm-store-started-events-2026-12-16.json, read-only SELECT 16 Dec):
// glasgow LvZ18QJdQPF2Fw5aEYE0q / ...0r / ...0L (run 21), broomfield_co G5vzZ_pcRY-sY 'The Cowboy: An Immersive Journey' (date-only,
// localDate 2026-12-17, America/Denver, run 22). Fails before the fix: all three panto rows were shown at 18:00Z.
// Refined the same evening (owner): a timed event with dates.end.dateTime is hidden once the END has passed (the API still returned the
// 13:30 Scrooge matinee, no end, at 17:25Z, while the ended pantos were gone); without an end it is hidden at its start, as before.
// Real rows scrooge_glasgow: glasgow 1AdbZbUGkmiNML- (13:30) + 1AdbZbUGkmi06LN (18:00 BSL/CAP), SEC Armadillo, neither with dates.end.
describe('source "db" hides events that are already over (owner 2026-12-16)', async () => {
  const fx = (await import('./fixtures/tm-store-started-events-2026-12-16.json')).default as unknown as {
    towns: Record<string, { query_key: string; runs: TmRunRow[]; events: TmEventRow[] }>;
    scrooge_glasgow: { events: TmEventRow[] };
  };
  const gl = fx.towns.glasgow;
  const bf = fx.towns.broomfield_co;
  const ids = (r: { raw: RawTicketmasterEvent[] }) => r.raw.map((e) => e.id).sort();

  it('Glasgow 18:00Z: the 16 Dec 12:00 and 14:00 panto sessions are gone, 17 Dec 12:00 stays', () => {
    const read = readTicketmasterStore(gl.query_key, gl.runs, gl.events, new Date('2026-12-16T18:00:00Z'), 'Europe/London');
    expect(ids(read)).toEqual(['LvZ18QJdQPF2Fw5aEYE0L']);
    expect(read.summary).toMatch(/1 of 3 event\(s\) in 3 stored row\(s\) shown; 2 already over; run 21: 1 /);
  });

  it('Òran Mór (has an end): hidden once its end has passed -- the end instant counts, one ms before it does not', () => {
    // ...0q: 12:00-13:00Z (dates.end.dateTime 2026-12-16T13:00:00Z), ...0r: 14:00-15:00Z.
    expect(ids(readTicketmasterStore(gl.query_key, gl.runs, gl.events, new Date('2026-12-16T13:00:00Z'), 'Europe/London')))
      .toEqual(['LvZ18QJdQPF2Fw5aEYE0L', 'LvZ18QJdQPF2Fw5aEYE0r']);
    expect(ids(readTicketmasterStore(gl.query_key, gl.runs, gl.events, new Date('2026-12-16T12:59:59.999Z'), 'Europe/London')))
      .toEqual(['LvZ18QJdQPF2Fw5aEYE0L', 'LvZ18QJdQPF2Fw5aEYE0q', 'LvZ18QJdQPF2Fw5aEYE0r']);
  });

  it('an ongoing event with an end time is kept (Òran Mór ...0q at 12:30Z: started 12:00, ends 13:00)', () => {
    const read = readTicketmasterStore(gl.query_key, gl.runs, gl.events, new Date('2026-12-16T12:30:00Z'), 'Europe/London');
    expect(ids(read)).toEqual(['LvZ18QJdQPF2Fw5aEYE0L', 'LvZ18QJdQPF2Fw5aEYE0q', 'LvZ18QJdQPF2Fw5aEYE0r']);
    expect(read.summary).not.toMatch(/already over/);
  });

  it('Scrooge (no end): the 13:30 matinee is hidden at its start, so the 18:00 BSL/CAP show leads the run (Tonight strip)', () => {
    const sc = fx.scrooge_glasgow.events;
    const at = (iso: string) => ids(readTicketmasterStore(gl.query_key, gl.runs, sc, new Date(iso), 'Europe/London'));
    expect(at('2026-12-16T13:29:59.999Z')).toEqual(['1AdbZbUGkmi06LN', '1AdbZbUGkmiNML-']);
    expect(at('2026-12-16T13:30:00Z')).toEqual(['1AdbZbUGkmi06LN']);
    // BUILD_NOW of the 16 Dec api vs db comparison: the API still had the matinee; db now does not, and the run's primary is 18:00.
    const read = readTicketmasterStore(gl.query_key, gl.runs, sc, new Date('2026-12-16T17:25:00Z'), 'Europe/London');
    const entries = collapseMarqueeRuns(rankTicketmasterEvents(normalizeTicketmasterRaw(read.raw, { includeSports: true }), 'glasgow'));
    expect(entries).toHaveLength(1);
    expect(entries[0].primary.ticketmasterEvent.id).toBe('1AdbZbUGkmi06LN');
    expect(entries[0].members).toHaveLength(1);
  });

  it('date-only (The Cowboy, 17 Dec Denver): shown all of 17 Dec local time, gone at local midnight', () => {
    const at = (iso: string) => ids(readTicketmasterStore(bf.query_key, bf.runs, bf.events, new Date(iso), 'America/Denver'));
    expect(at('2026-12-17T07:00:00Z')).toEqual(['G5vzZ_pcRY-sY']); // 00:00 MST 17 Dec: its start_at -- not hidden as "started"
    expect(at('2026-12-18T06:59:59Z')).toEqual(['G5vzZ_pcRY-sY']); // 23:59:59 MST 17 Dec
    expect(at('2026-12-18T07:00:00Z')).toEqual([]);                // 00:00 MST 18 Dec
  });

  it('TBA (The Cowboy, changed fields: start_at NULL, dates.start without a date): never hidden by time', () => {
    const [row] = bf.events;
    const tba = { ...row, start_at: null, raw: { ...row.raw, dates: { start: { dateTBA: true } } } } as TmEventRow;
    expect(ids(readTicketmasterStore(bf.query_key, bf.runs, [tba], new Date('2027-06-01T00:00:00Z'), 'America/Denver'))).toEqual(['G5vzZ_pcRY-sY']);
  });

  it('the build passes the town time zone and BUILD_NOW to the read (ticketmaster.ts)', async () => {
    const src = (await import('node:fs')).readFileSync(new URL('./ticketmaster.ts', import.meta.url), 'utf8');
    expect(src).toMatch(/readTicketmasterStore\(queryKey, runs, events, buildNow\(\), timezone\)/);
    expect(src).toMatch(/readTicketmasterFromStore\(cacheKey, siteConfig\.timezone, inner\)/);
  });
});

describe('the stored rows are read a page at a time (Neon answers at most 64 MB; Chicago was 75 MB on 31 Dec 2026)', () => {
  // Four of the Balloon Museum's stored ids and one of FitzGerald's, tm_events chicago_il, 31 Dec 2026.
  const ids = ['LvZ18QS4Kd6tpZUJmFWlQ', 'LvZ18QS4Kd6tpZUJmFWlh', 'LvZ18QS4Kd6tpZUJmFWlj', 'LvZ18QS4Kd6tpZUJmFWlq', 'rZ7HnEZ1A4AKZS'];
  const rows = ids.map((tm_id) => ({ tm_id, start_at: START, raw: realRow({ id: tm_id }), last_seen_run_id: 167 }));
  it.each([[2, 3], [5, 2], [2000, 1]])('pages of %i: every row once, %i reads', async (size, reads) => {
    const asked: string[] = [];
    const got = await readAllPages(size, async (after) => { asked.push(after); return rows.filter((r) => r.tm_id > after).slice(0, size); });
    expect(got.map((r) => r.tm_id)).toEqual(ids);
    expect(asked).toHaveLength(reads);
  });
  it('no read of tm_events.raw without a limit', async () => {
    const { readFileSync } = await import('node:fs');
    const db = readFileSync(new URL('./db.ts', import.meta.url), 'utf8');
    const reads = db.match(/SELECT[^;`]*\braw\b[^;`]*FROM tm_events[^`]*`/g) ?? [];
    expect(reads.length).toBeGreaterThan(0);
    for (const r of reads) expect(r).toContain('LIMIT');
  });
});

describe("a day's many entry times stored as one row (scrapers/tm_compact.py, owner 31 Dec 2026)", () => {
  const events = daySlots.events as unknown as RawTicketmasterEvent[], row = daySlots.row as unknown as RawTicketmasterEvent;
  const NOW = new Date('2026-12-31T12:30:00Z'), QKC = '41.8372,-87.686,20,365';
  const run = (id: number, started: string, covered = '2027-12-31T00:18:33Z'): TmRunRow => ({ id, started_at: started, covered_until: covered, outcome: 'complete', capped_windows: 0 });
  const RUNS = [run(167, '2026-12-31T00:18:33Z'), run(162, '2026-12-30T12:18:31Z')];
  const lastStart = events.at(-1)!.dates!.start!.dateTime!;
  const single = (raw: RawTicketmasterEvent, id = 167): TmEventRow => ({ tm_id: raw.id, start_at: raw.dates!.start!.dateTime!, raw, last_seen_run_id: id });
  const day = (raw = row, id = 167): TmEventRow => ({ tm_id: raw.id, start_at: lastStart, raw, last_seen_run_id: id });
  const read = (rows: TmEventRow[], now = NOW, runs = RUNS) => readTicketmasterStore(QKC, runs, rows, now, 'America/Chicago').raw;

  it('unfolds to the very same events; any other row is itself', () => {
    expect(unfoldSlots(row)).toEqual(events);
    expect(unfoldSlots(events[0])).toEqual([events[0]]);
    expect(normalizeTicketmasterRaw(read([day()]))).toEqual(normalizeTicketmasterRaw(read(events.map((e) => single(e)))));
  });
  it('a time that is over goes, the later ones of the day stay', () => {
    const at = new Date('2027-01-29T16:40:00Z'); // 10:40 in Chicago; the 10:15 entry ends 10:30
    expect(read([day()], at)).toEqual(read(events.map((e) => single(e)), at));
    expect(read([day()], at)[0].id).toBe(events[2].id);
  });
  it('the single rows of an earlier run do not come beside the day, nor does a day a later run no longer has', () => {
    expect(read([day(), ...events.map((e) => single(e, 162))])).toHaveLength(events.length);
    expect(read([day(row, 162)])).toEqual([]);
  });
  it('a run that stopped in the middle of the day leaves the whole day of the run before, and the newest reading of a time counts', () => {
    const half = [run(167, '2026-12-31T00:18:33Z', '2027-01-29T16:40:00Z'), RUNS[1]];
    const sold = { ...events[0], dates: { ...events[0].dates, status: { code: 'offsale' } } }; // changed: the status
    const got = read([day(row, 162), single(sold)], NOW, half);
    expect(got.map((r) => r.id).sort()).toEqual(events.map((e) => e.id).sort());
    expect(got.find((r) => r.id === sold.id)!.dates!.status!.code).toBe('offsale');
  });
  it('a field the first time has and another has not is not carried over', () => {
    const slots = [{ id: 'a' }, { id: 'b', info: null }];
    expect(unfoldSlots({ ...row, info: 'x', slots }).map((r) => r.info)).toEqual(['x', undefined]);
  });
});
