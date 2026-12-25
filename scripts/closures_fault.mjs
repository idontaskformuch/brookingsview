#!/usr/bin/env node
/**
 * Is a red build about the school closures? (owner 25 Dec 2026: the closure mornings check and alert, but deploy anyway; they stop only when the
 * build fails or the fault is in the closures themselves.) Reads the output of scripts/verify_dist.sh, which prints each check's own lines
 * and then "[verify] ok: <name>" or "[verify] RED: <name>".
 *
 * Stops the deploy (exit 1, one line why) when
 *   - the check closures-page did not run green (red, or never reached: then nothing is known about the page), or
 *   - a red check names /closures/ as the page at fault. A page that only links to the faulty one ("... linked from", "e.g. on") is not.
 * Exit 0: the fault is somewhere else.
 *
 * Usage: node scripts/closures_fault.mjs <verify-output-file>
 */
import { readFileSync } from 'node:fs';

/** Why the deploy must stop, or null. */
export function closuresFault(output) {
  let lines = [], pageOk = false;
  for (const line of output.split(/\r?\n/)) {
    const m = /^\[verify\] (ok|RED|WARN[^:]*): (\S+)/.exec(line);
    if (!m) { lines.push(line); continue; }
    const [, verdict, check] = m;
    if (check === 'closures-page') {
      if (verdict === 'RED') return `closures-page is red: ${lines.join(' ').trim()}`;
      pageOk = verdict === 'ok';
    }
    if (verdict === 'RED') {
      const hit = lines.map((l) => l.replace(/\s(?:linked from|e\.g\. on)\s.*$/, '').replace(/"[^"]*"/g, '""')).find((l) => /(?:^|[\s:,(])\/?closures\/(?:index\.html)?(?=$|[\s:,;)])/.test(l));
      if (hit) return `${check} names the closures page: ${hit.trim().slice(0, 200)}`;
    }
    lines = [];
  }
  return pageOk ? null : 'closures-page did not run';
}

if (process.argv[1] && /closures_fault\.mjs$/.test(process.argv[1])) {
  if (!process.argv[2]) { console.error('Usage: node scripts/closures_fault.mjs <verify-output-file>'); process.exit(2); }
  const why = closuresFault(readFileSync(process.argv[2], 'utf8'));
  console.log(why ? `closures fault: ${why}` : 'closures fault: none, the red checks are about other pages');
  process.exit(why ? 1 : 0);
}
