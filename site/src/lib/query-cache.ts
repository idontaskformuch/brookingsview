/** Per-build read cache for lib/db.ts (multi-authority A6 step 1, owner 12 Dec 2026).
 *
 *  Every page's layout runs the same few reads (sign weather, alerts, games, today's events, ...): about 450 identical requests each in
 *  a Brookings build, about 70 % of all requests, and every one is its own HTTPS round trip to Neon. This keeps a read's result for the
 *  rest of the build process: key = query text + parameters, in memory only, never written anywhere, gone when the process ends.
 *
 *  Rules (each one keeps output identical to an uncached build):
 *  - On only in a production build (import.meta.env.PROD, not under vitest): `astro dev` re-reads on every request as before.
 *  - Only plain reads are cached: the text starts with SELECT or WITH and names no writing keyword.
 *  - Anything else (a write, or a read naming a writing keyword) goes straight through and empties the cache, so a read after the
 *    build's one write (this_week_image_usage) sees the new row, as before.
 *  - Every caller gets its own deep copy, so a caller that sorts or edits rows cannot change what the next caller sees.
 *  - A failed read is not kept: the next call asks the database again.
 *  CI pins BUILD_NOW at build start (scripts/build_verify.sh), so reads that use "now" mean the same instant for the whole build. */

const READ = /^\s*(?:--[^\n]*\n\s*)*\(?\s*(?:SELECT|WITH)\b/i;
// What can change data inside a statement that starts with SELECT or WITH: a data-modifying CTE or a sequence function. Every other
// statement does not start with SELECT/WITH and so is never cached anyway.
const WRITES = /\b(?:INSERT|UPDATE|DELETE|MERGE|NEXTVAL|SETVAL)\b/i;

export interface QueryCacheStats { calls: number; sent: number; hits: number }

type Send = () => PromiseLike<unknown>;

export function isCacheableRead(text: string): boolean {
  return READ.test(text) && !WRITES.test(text);
}

/** Wrap a neon() query function. Both call forms are kept: sql`...${v}` and sql(text, params). The wrapper has the same type. */
export function withReadCache<F extends (...args: never[]) => unknown>(raw: F, enabled: boolean): F & { stats: QueryCacheStats } {
  const cache = new Map<string, Promise<unknown>>();
  const stats: QueryCacheStats = { calls: 0, sent: 0, hits: 0 };
  const call = raw as unknown as (...args: unknown[]) => PromiseLike<unknown>;

  function run(text: string, params: unknown[], send: Send): Promise<unknown> {
    stats.calls += 1;
    if (!enabled || !isCacheableRead(text)) {
      if (enabled) cache.clear(); // a write (or anything not a plain read): later reads go to the database again
      stats.sent += 1;
      return Promise.resolve(send());
    }
    const key = `${text}\u0000${JSON.stringify(params, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v))}`;
    let hit = cache.get(key);
    if (hit) stats.hits += 1;
    else {
      stats.sent += 1;
      hit = Promise.resolve(send());
      cache.set(key, hit);
      hit.catch(() => { if (cache.get(key) === hit) cache.delete(key); });
    }
    return hit.then((rows) => structuredClone(rows));
  }

  const wrapped = (first: unknown, ...rest: unknown[]) => {
    if (Array.isArray(first) && 'raw' in (first as object)) {
      const strings = first as unknown as TemplateStringsArray;
      return run(strings.join('\u0001'), rest, () => call(strings, ...rest));
    }
    return run(String(first), rest, () => call(first, ...rest)); // rest = [params, options]: both are part of the key
  };
  return Object.assign(wrapped, raw, { stats }) as unknown as F & { stats: QueryCacheStats };
}
