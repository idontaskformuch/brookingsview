#!/usr/bin/env node
/**
 * QA build.help-zips (owner 27 Dec 2026): on the built /help/ page, a card that says "Only for ZIP code(s) ..." carries exactly those codes in
 * data-zips, which the ZIP search in the browser reads (site/src/lib/client/help-page.ts otherZipsLast). Without it the search puts a place
 * that does not take the visitor's ZIP code among the nearest. A town without /help/, or without such a card, passes.
 *
 * Usage: node scripts/verify_help_zips.mjs <dist-dir>
 */
import { existsSync, readFileSync } from 'node:fs';

const dist = process.argv[2];
if (!dist) { console.error('Usage: node scripts/verify_help_zips.mjs <dist-dir>'); process.exit(2); }
const page = `${dist}/help/index.html`;
const html = existsSync(page) ? readFileSync(page, 'utf8') : '';
const bad = [];
let limited = 0;
for (const chunk of html.split('<li class="help-item"').slice(1)) {
  const name = /<h3[^>]*>([^<]*)/.exec(chunk)?.[1] ?? '?';
  const said = (/Only for ZIP codes? ([0-9, and]+)/.exec(chunk)?.[1].match(/[0-9]{5}/g) ?? []).join(',');
  const has = /^[^>]*data-zips="([^"]*)"/.exec(chunk)?.[1] ?? '';
  if (said) limited++;
  if (said !== has) bad.push(`${name}: the card says "${said}", data-zips is "${has}"`);
}
if (bad.length) { console.error(`verify_help_zips: ${bad.length} problem(s)\n  ${bad.join('\n  ')}`); process.exit(1); }
console.log(`verify_help_zips: ok (${limited} place(s) that take only some ZIP codes)`);
