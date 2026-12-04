#!/usr/bin/env node
/**
 * QA for the built sports hub (spec sports-deep section 4, S6 owner 2026-12-04): source link per row, every home venue has a town,
 * OpenStreetMap credit with a distance, no deep links into home-page-only domains, no Sportmonks rows in an export.
 * Logic: site/src/lib/sports-hub-dist.mjs. A town that builds no hub passes. Exit 1 on any problem.
 *
 * Usage: node scripts/verify_sports_hub.mjs <dist-dir>
 */
import { sportsHubProblems } from '../site/src/lib/sports-hub-dist.mjs';

const dist = process.argv[2];
if (!dist) { console.error('Usage: node scripts/verify_sports_hub.mjs <dist-dir>'); process.exit(2); }
const problems = sportsHubProblems(dist);
if (problems.length) {
  console.error(`verify_sports_hub: ${problems.length} problem(s):`);
  for (const p of problems.slice(0, 30)) console.error(`  ${p}`);
  process.exit(1);
}
console.log('verify_sports_hub: ok');
