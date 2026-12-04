/** Sportmonks data may only reach the build of a town that has a sportmonks source (owner 2026-12-04, S6 del A p4: Glasgow). Any other
 *  town's dist holding the source key, a fixture id (source_uid "sportmonks:<id>") or the credit line fails the build
 *  (scripts/verify_sportmonks_town.mjs, battery.sh and verify_dist.sh). The owning towns are read from configs/*.json, not listed here. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CONFIG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../configs');
const TEXT_EXT = new Set(['.html', '.htm', '.xml', '.json', '.ics', '.txt', '.js', '.mjs', '.css', '.webmanifest', '.rss', '.atom', '.csv', '.svg']);
// "sportmonks" in any case covers the source key, the credit line ("Data provided by Sportmonks") and every source_uid "sportmonks:<id>".
const MARKER = /sportmonks/i;

/** town_ids whose configs/<town>.json has a sports source with adapter "sportmonks". */
export function sportmonksTowns(configDir = CONFIG_DIR) {
  const out = [];
  for (const f of fs.readdirSync(configDir).filter((n) => n.endsWith('.json')).sort()) {
    const cfg = JSON.parse(fs.readFileSync(path.join(configDir, f), 'utf8'));
    if ((cfg?.sports?.sources ?? []).some((s) => s?.adapter === 'sportmonks')) out.push(cfg.town_id ?? f.replace(/\.json$/, ''));
  }
  return out;
}

function* walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (TEXT_EXT.has(path.extname(e.name).toLowerCase())) yield p;
  }
}

/** Files in `root` (relative, forward slashes) with a Sportmonks marker, plus the first match; [] for a town that owns the source. */
export function sportmonksLeaks(root, townId, owners = sportmonksTowns()) {
  if (owners.includes(townId)) return [];
  const out = [];
  for (const file of walk(root)) {
    const text = fs.readFileSync(file, 'utf8');
    const m = MARKER.exec(text);
    if (m) {
      const at = Math.max(0, m.index - 40);
      out.push({ file: path.relative(root, file).replace(/\\/g, '/'), excerpt: text.slice(at, m.index + 50).replace(/\s+/g, ' ') });
    }
  }
  return out;
}
