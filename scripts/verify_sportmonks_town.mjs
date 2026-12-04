#!/usr/bin/env node
/**
 * Owner 2026-12-04 (S6 del A p4): Sportmonks data (source key, fixture ids, credit line) may only be in the dist of a town with a
 * sportmonks source (Glasgow). Exits 1 when another town's dist holds it. Logic: site/src/lib/sportmonks-dist.mjs.
 *
 * Usage: node scripts/verify_sportmonks_town.mjs <dist-dir> <town_id>   (town_id defaults to $SITE_CITY)
 */
import { sportmonksLeaks } from '../site/src/lib/sportmonks-dist.mjs';

const dist = process.argv[2];
const town = process.argv[3] ?? process.env.SITE_CITY;
if (!dist || !town) { console.error('Usage: node scripts/verify_sportmonks_town.mjs <dist-dir> <town_id>'); process.exit(2); }

const leaks = sportmonksLeaks(dist, town);
if (leaks.length) {
  console.error(`verify_sportmonks_town: ${town} has Sportmonks data in ${leaks.length} file(s):`);
  for (const l of leaks.slice(0, 20)) console.error(`  ${l.file}: ...${l.excerpt}...`);
  process.exit(1);
}
console.log(`verify_sportmonks_town: ok (${town})`);
