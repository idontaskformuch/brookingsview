import { afterEach, describe, expect, it, vi } from 'vitest';
import { neonConfig } from '@neondatabase/serverless';
import { getPastStories, getActiveAlerts } from './db';

// Owner 2026-12-12 (A5a review): BUILD_NOW must reach SQL as a bound query parameter, never spliced into the SQL text. The Neon HTTP
// driver posts { query, params }; this captures the real request db.ts sends and checks both halves.
type Sent = { query: string; params: unknown[] };

function captureNeon(): Sent[] {
  const sent: Sent[] = [];
  neonConfig.fetchFunction = async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body);
    for (const q of Array.isArray(body.queries) ? body.queries : [body]) sent.push({ query: q.query, params: q.params });
    return new Response(JSON.stringify({ fields: [], rows: [], command: 'SELECT', rowCount: 0, rowAsArray: false }), {
      status: 200, headers: { 'content-type': 'application/json' },
    });
  };
  return sent;
}

describe('BUILD_NOW in SQL is a bound parameter', () => {
  afterEach(() => { vi.unstubAllEnvs(); neonConfig.fetchFunction = undefined; });

  it('pinned: the instant is a $n parameter cast to timestamptz, and the SQL text never contains it', async () => {
    vi.stubEnv('BUILD_NOW', '2026-12-12T19:00:00Z');
    const sent = captureNeon();
    await getPastStories(['event'], 12, 14);
    const pinned = sent.filter((s) => s.query.includes('::timestamptz, now())'));
    expect(pinned.length).toBeGreaterThan(0);
    for (const s of pinned) {
      expect(s.query).not.toContain('2026-12-12');
      const idx = [...s.query.matchAll(/COALESCE\(\$(\d+)::timestamptz, now\(\)\)/g)].map((m) => Number(m[1]) - 1);
      expect(idx.length).toBeGreaterThan(0);
      for (const i of idx) expect(s.params[i]).toBe('2026-12-12T19:00:00.000Z');
    }
  });

  it('unset: the parameter is NULL, so COALESCE gives the database now() exactly as before', async () => {
    vi.stubEnv('BUILD_NOW', '');
    const sent = captureNeon();
    await getActiveAlerts();
    await getPastStories(['event'], 12, 14);
    const pinned = sent.filter((s) => s.query.includes('::timestamptz, now())'));
    expect(pinned.length).toBeGreaterThan(0);
    for (const s of pinned) {
      for (const m of s.query.matchAll(/COALESCE\(\$(\d+)::timestamptz, now\(\)\)/g)) expect(s.params[Number(m[1]) - 1]).toBeNull();
    }
  });
});
