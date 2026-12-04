/** THE rule for whether a town builds the sports hub (/sports/ + /sports/<team>/, sports-deep S6, owner 2026-12-04). Plain .mjs so
 *  astro.config.mjs (TOWN_GATED_PAGES) and lib/sports-hub.ts (pages, sections) read the same function.
 *  A hub = the town's `sports` block is enabled, has a `register` list, and at least one team with a source and a group. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CONFIG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../configs');

export function isSportsHubBlock(block) {
  return block?.enabled === true && Array.isArray(block.register)
    && (block.programs ?? []).some((p) => p?.status === 'source' && (p.group === 'town' || p.group === 'around'));
}

/** town_ids (configs/*.json) whose sports block is a hub. */
export function sportsHubTowns(configDir = CONFIG_DIR) {
  return fs.readdirSync(configDir).filter((n) => n.endsWith('.json')).sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(configDir, f), 'utf8')))
    .filter((cfg) => isSportsHubBlock(cfg?.sports))
    .map((cfg) => cfg.town_id);
}

/** Domains the spec (section 4) allows only as a bare home-page link: no deep links into their fixtures or pages. */
export const NO_DEEP_LINK_DOMAINS = ['eliteleague.co.uk', 'spfl.co.uk', 'slfl.co.uk', 'scottishrugby.org', 'glasgowwarriors.org', 'fixtures.scottishrugby.org'];

/** True for a link into one of those domains that is not its home page (fixtures.scottishrugby.org is never linked). */
export function isForbiddenDeepLink(href) {
  let u;
  try { u = new URL(href); } catch { return false; }
  const host = u.hostname.replace(/^www\./, '');
  if (!NO_DEEP_LINK_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`))) return false;
  return host === 'fixtures.scottishrugby.org' || (u.pathname !== '/' && u.pathname !== '') || u.search !== '';
}
