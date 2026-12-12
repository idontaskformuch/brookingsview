/**
 * The build's clock (multi-authority A5a, owner 2026-12-12). BUILD_NOW=<ISO instant> pins "now" for a whole build: every place the build
 * reads the time (page frontmatter, lib functions, astro.config.mjs, and the SQL windows in lib/db.ts via pinnedNowIso()) asks here, so two
 * builds with the same BUILD_NOW and the same database give the same pages, "tonight" and relative-date text included. Unset: the real clock,
 * exactly as before. An unparseable BUILD_NOW throws instead of silently building for "now".
 *
 * Browser code never sees BUILD_NOW (no `process` there): the same functions return the real clock, so shared helpers stay safe on the client.
 * Timing that is not "now" in the page sense (rate limiting, retry waits) keeps Date.now(). Types: build-clock.d.mts.
 */

function pinnedRaw() {
  if (typeof process === 'undefined' || !process.env) return undefined;
  const raw = process.env.BUILD_NOW;
  return raw && raw.trim() !== '' ? raw.trim() : undefined;
}

/** The pinned instant in ms, or null when BUILD_NOW is unset. Throws on an unparseable value. */
export function pinnedNowMs() {
  const raw = pinnedRaw();
  if (raw === undefined) return null;
  const ms = Date.parse(raw);
  if (Number.isNaN(ms)) throw new Error(`BUILD_NOW is not a valid ISO instant: ${JSON.stringify(raw)}`);
  return ms;
}

/** The pinned instant as ISO, or null: for SQL `COALESCE(${pinnedNowIso()}::timestamptz, now())`, which is plain now() when unset. */
export function pinnedNowIso() {
  const ms = pinnedNowMs();
  return ms === null ? null : new Date(ms).toISOString();
}

/** "Now" in ms: BUILD_NOW when set, else Date.now(). */
export function buildNowMs() {
  const ms = pinnedNowMs();
  return ms === null ? Date.now() : ms;
}

/** "Now" as a fresh Date: BUILD_NOW when set, else new Date(). */
export function buildNow() {
  return new Date(buildNowMs());
}
