// A6 step 1 (owner 12 Dec 2026): the per-build read cache. Query texts are lib/db.ts's own (weather sign read, the build's one write);
// the row is the Brookings story /s/meeting-2026-08-12-7109/ as built 12 Dec 2026.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isCacheableRead, stripSqlComments, withReadCache } from './query-cache';

const ROW = { slug: 'meeting-2026-08-12-7109', source_type: 'meeting' };

/** A stand-in for neon(): counts what reaches the "database" and answers with a fresh copy of ROW. */
function fakeNeon(fail = 0) {
  const sent: string[] = [];
  let failures = fail;
  const fn = (first: TemplateStringsArray | string, ...rest: unknown[]) => {
    sent.push(typeof first === 'string' ? first : first.join('?'));
    if (failures > 0) { failures -= 1; return Promise.reject(new Error('fetch failed')); }
    return Promise.resolve([{ ...ROW }]);
  };
  return { fn, sent };
}

const weather = (sql: (s: TemplateStringsArray, ...v: unknown[]) => Promise<unknown>, town: string) =>
  sql`SELECT payload FROM weather_snapshots WHERE town_id = ${town} ORDER BY observed_for DESC LIMIT 1`;

describe('withReadCache', () => {
  it('the same read with the same parameters goes to the database once; each caller gets its own copy', async () => {
    const db = fakeNeon();
    const sql = withReadCache(db.fn, true);
    const [a, b] = await Promise.all([weather(sql as never, 'brookings_sd'), weather(sql as never, 'brookings_sd')]);
    expect(db.sent).toHaveLength(1);
    expect(a).toEqual(b);
    expect(a).not.toBe(b);
    (a as typeof ROW[]).sort().push({ ...ROW, slug: 'x' });
    expect(await weather(sql as never, 'brookings_sd')).toEqual([ROW]);
    expect(sql.stats).toEqual({ calls: 3, sent: 1, hits: 2 });
  });

  it('other parameters are another key', async () => {
    const db = fakeNeon();
    const sql = withReadCache(db.fn, true);
    await weather(sql as never, 'brookings_sd');
    await weather(sql as never, 'glasgow');
    expect(db.sent).toHaveLength(2);
  });

  it('a write goes through and empties the cache, so the next read asks again (this_week_image_usage)', async () => {
    const db = fakeNeon();
    const sql = withReadCache(db.fn, true);
    await weather(sql as never, 'brookings_sd');
    await (sql as never as (s: TemplateStringsArray, ...v: unknown[]) => Promise<unknown>)`
    INSERT INTO this_week_image_usage (town_id, iso_year_week, image_id)
    VALUES (${'brookings_sd'}, ${'2026-w50'}, ${'img'})
    ON CONFLICT (town_id, iso_year_week) DO NOTHING
  `;
    await weather(sql as never, 'brookings_sd');
    expect(db.sent).toHaveLength(3);
  });

  it('a failed read is not kept', async () => {
    const db = fakeNeon(1);
    const sql = withReadCache(db.fn, true);
    await expect(weather(sql as never, 'brookings_sd')).rejects.toThrow('fetch failed');
    expect(await weather(sql as never, 'brookings_sd')).toEqual([ROW]);
    expect(db.sent).toHaveLength(2);
  });

  it('the function form sql(text, params) is cached too, keyed by params and options', async () => {
    const db = fakeNeon();
    const sql = withReadCache(db.fn, true) as unknown as (t: string, p?: unknown[], o?: object) => Promise<unknown>;
    const text = 'SELECT payload FROM weather_snapshots WHERE town_id = $1 ORDER BY observed_for DESC LIMIT 1';
    await sql(text, ['brookings_sd']);
    await sql(text, ['brookings_sd']);
    await sql(text, ['brookings_sd'], { arrayMode: true });
    expect(db.sent).toHaveLength(2);
  });

  it('off (dev server, vitest): every call reaches the database', async () => {
    const db = fakeNeon();
    const sql = withReadCache(db.fn, false);
    await weather(sql as never, 'brookings_sd');
    await weather(sql as never, 'brookings_sd');
    expect(db.sent).toHaveLength(2);
  });
});

describe('isCacheableRead', () => {
  it('plain reads only', () => {
    expect(isCacheableRead('SELECT s.updated_at FROM stories s')).toBe(true);
    expect(isCacheableRead('  WITH x AS (SELECT 1) SELECT * FROM x')).toBe(true);
    expect(isCacheableRead('WITH x AS (INSERT INTO t VALUES (1) RETURNING *) SELECT * FROM x')).toBe(false);
    expect(isCacheableRead('INSERT INTO this_week_image_usage (town_id) VALUES ($1)')).toBe(false);
    expect(isCacheableRead('SELECT nextval(\'s\')')).toBe(false);
  });

  // Owner 13 Dec 2026: comments are not SQL. The first text is the 1b draft of projectByMeeting in lib/db.ts, whose comment made
  // the read count as a write (never cached, and it emptied the cache on every meeting page).
  it('a writing keyword in a comment does not make a read a write', () => {
    expect(isCacheableRead(`
    SELECT DISTINCT ON (u.meeting_id) u.meeting_id, p.slug, p.title
      FROM project_updates u
      JOIN projects p ON p.id = u.project_id
     WHERE p.town_id = \u0001 AND u.meeting_id IS NOT NULL
     ORDER BY u.meeting_id, u.id -- the first update that names it
  `)).toBe(true);
    expect(isCacheableRead('/* no UPDATE here */ SELECT payload FROM weather_snapshots WHERE town_id = $1')).toBe(true);
    expect(isCacheableRead('-- sign weather\n  SELECT payload FROM weather_snapshots WHERE town_id = $1')).toBe(true);
  });

  it('a "--" inside a string hides nothing after it', () => {
    expect(stripSqlComments("SELECT 'a--b', \"x--y\" -- note\nFROM t")).toBe("SELECT 'a--b', \"x--y\"  \nFROM t");
    expect(stripSqlComments("SELECT 'it''s -- kept' /* gone */ FROM t")).toBe("SELECT 'it''s -- kept'   FROM t");
    expect(isCacheableRead(
      "WITH x AS (SELECT '--' AS a) INSERT INTO this_week_image_usage (town_id, iso_year_week, image_id) VALUES ($1, $2, $3)",
    )).toBe(false);
  });
});

describe('lib/db.ts uses it', () => {
  it('wraps its neon() client, on only in a production build outside vitest', () => {
    const src = readFileSync(new URL('./db.ts', import.meta.url), 'utf8');
    expect(src).toMatch(/const sql = withReadCache\(neon\(import\.meta\.env\.DATABASE_URL\), import\.meta\.env\.PROD && !process\.env\.VITEST\)/);
    expect(src.match(/neon\(/g)).toHaveLength(1);
  });
});

describe('lib/db.ts reads stay cacheable (A6 1b, 12 Dec 2026)', () => {
  // A read whose SQL names a writing keyword is sent every time AND empties the cache: a 1b draft did that through a comment
  // ("-- the first update that names it", now left out by stripSqlComments) and Brookings went from 984 to 1561 requests.
  it('every sql`SELECT/WITH ...` in lib/db.ts is a cacheable read', () => {
    const src = readFileSync(new URL('./db.ts', import.meta.url), 'utf8');
    const reads = [...src.matchAll(/sql`([^`]*)`/g)].map((m) => m[1]).filter((t) => /^\s*\(?\s*(?:SELECT|WITH)\b/i.test(stripSqlComments(t)));
    expect(reads.length).toBeGreaterThan(80);
    expect(reads.filter((t) => !isCacheableRead(t)).map((t) => t.trim().slice(0, 120))).toEqual([]);
  });
});
