#!/usr/bin/env node
/**
 * QA build.council-lookup (multi-authority A7b, owner 2026-12-13): every built council lookup carries its council list, a hidden
 * form without action and a nameless input; /area/ is never a redirect stub. Logic: site/src/lib/council-lookup-dist.mjs.
 * A town without areas passes. Exit 1 on any problem.
 *
 * Usage: node scripts/verify_council_lookup.mjs <dist-dir>
 */
import { councilLookupProblems } from '../site/src/lib/council-lookup-dist.mjs';

const dist = process.argv[2];
if (!dist) { console.error('Usage: node scripts/verify_council_lookup.mjs <dist-dir>'); process.exit(2); }
const problems = councilLookupProblems(dist);
if (problems.length) {
  console.error(`verify_council_lookup: ${problems.length} problem(s):`);
  for (const p of problems.slice(0, 30)) console.error(`  ${p}`);
  process.exit(1);
}
console.log('verify_council_lookup: ok');
