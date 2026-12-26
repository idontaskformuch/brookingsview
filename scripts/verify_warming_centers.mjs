#!/usr/bin/env node
/**
 * QA build.warming-centers (owner 25 Dec 2026): /warming-centers/ in the finished build.
 *  - never "open now" and never "24 hours" (a center opens at 32°F or below; the city's list names no place that is open all night);
 *  - no raw date from the list ("1/18") and no backwards hours ("10 PM–9 PM"); no closed day that has passed;
 *  - says 32°F, 311 and the day the city last changed its list, and has at least one city service center with a phone number.
 * No page in the build (another town, or no list stored yet) = nothing to check.
 *
 * Usage: node scripts/verify_warming_centers.mjs <dist-dir> [--today YYYY-MM-DD]
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dist = process.argv[2];
if (!dist) { console.error('Usage: node scripts/verify_warming_centers.mjs <dist-dir> [--today YYYY-MM-DD]'); process.exit(2); }
const file = join(dist, 'warming-centers', 'index.html');
if (!existsSync(file)) { console.log('verify_warming_centers: ok (no /warming-centers/ in this build)'); process.exit(0); }
const i = process.argv.indexOf('--today');
const today = i > 0 ? process.argv[i + 1] : new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date(process.env.BUILD_NOW || Date.now()));

const html = readFileSync(file, 'utf8');
const main = (/<main\b[\s\S]*?<\/main>/.exec(html)?.[0] ?? html).replace(/<(script|style)\b[\s\S]*?<\/\1>/g, ' ');
const text = main.replace(/<[^>]+>/g, ' ').replace(/&#39;|’/g, "'").replace(/\s+/g, ' ');
const bad = [];
if (/\bopen now\b/i.test(text)) bad.push('says "open now"');
if (/\b24[ -]?hours?\b|\b24\/7\b|\bopen all night\b/i.test(text)) bad.push('says "24 hours"');
const raw = /\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/.exec(text);
if (raw) bad.push(`prints a raw date from the list: "${raw[0]}"`);
const mins = (h, m, half) => (Number(h) % 12) * 60 + Number(m ?? 0) + (half === 'PM' ? 720 : 0);
for (const m of text.matchAll(/(\d{1,2})(?::(\d{2}))?(?: (AM|PM))?–(\d{1,2})(?::(\d{2}))? (AM|PM)/g)) {
  if (mins(m[1], m[2], m[3] ?? m[6]) >= mins(m[4], m[5], m[6])) bad.push(`hours that run backwards: "${m[0]}"`);
}
// "Closed Dec 24 and Jan 1": the list is in date order and reaches at most a year ahead, so a month and day before today is next year's.
const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const y = Number(today.slice(0, 4));
for (const m of main.matchAll(/>[^<]*?\b(?:All c|C)losed ((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d[^<.]*)/g)) {
  const [mon, day] = m[1].split(' ');
  const iso = (year) => `${year}-${String(MONTHS.indexOf(mon) + 1).padStart(2, '0')}-${String(parseInt(day, 10)).padStart(2, '0')}`;
  const ago = (Date.parse(today) - Date.parse(iso(y))) / 86_400_000;
  if (ago > 0 && ago < 60) bad.push(`a closed day that has passed: "${m[1]}"`);
}
if (!/32°F/.test(text)) bad.push('does not say 32°F');
// Owner 26 Dec 2026: Pulaski Day (Mar 1) was missing for the libraries. The same days for the centers and the libraries.
const days = (from, to) => { const at = main.indexOf(from); return at < 0 ? null : /\bAll closed ([^<.]+)\./.exec(main.slice(at, to ? main.indexOf(to, at) : undefined))?.[1].match(/[A-Z][a-z]{2} \d{1,2}/g) ?? null; };
const c = days('City service centers', 'Other places the city can open'), l = days('id="libraries"', 'id="parks"');
const missing = c && l ? c.filter((d) => !l.includes(d)) : [];
if (missing.length) bad.push(`the libraries lack closed days the centers have: ${missing.join(', ')}`);
if (!/href="tel:311"/.test(main)) bad.push('does not link 311');
if (!/City's list last updated [A-Z][a-z]+ \d{1,2}, \d{4}/.test(text)) bad.push("does not say when the city last changed its list");
const centers = main.slice(main.indexOf('City service centers'), main.indexOf('Other places the city can open'));
if (!/<li\b[\s\S]*?href="tel:\+1-312-/.test(centers)) bad.push('has no city service center with a phone number');
if (bad.length) { console.error(`verify_warming_centers: ${bad.length} problem(s)\n  /warming-centers/ ${[...new Set(bad)].join('\n  /warming-centers/ ')}`); process.exit(1); }
console.log(`verify_warming_centers: ok (${(main.match(/class="wp-name"/g) ?? []).length} places)`);
