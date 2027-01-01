#!/usr/bin/env node
/**
 * QA build.new-year-content (Chicago gap, 23 Dec 2026): a built /new-year/ keeps what its title says ("... events and closures").
 * The live thechicagoview.com/new-year/ was an H1, a line of dates and nothing else, indexable, eight days before New Year's Eve,
 * while the database held the town's events and the library's closure days.
 *  - any day of the year: at least one of an event row, the closure table, or a list of official pages to check;
 *  - from Dec 20 to Dec 31 (town date): at least one event row or the closure table;
 *  - from Jan 1 to Jan 31: the closure table, and the season that was in the H1 (owner 1 Jan 2027: it was gone from Jan 5).
 * A town without the page passes.
 *
 * Usage: node scripts/verify_new_year_page.mjs <dist-dir> --tz <IANA zone> [--today YYYY-MM-DD]
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dist = process.argv[2];
const arg = (n) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : null; };
const tz = arg('tz');
if (!dist || !tz) { console.error('Usage: node scripts/verify_new_year_page.mjs <dist-dir> --tz <zone> [--today YYYY-MM-DD]'); process.exit(2); }
const today = arg('today') ?? new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

const page = join(dist, 'new-year', 'index.html');
if (!existsSync(page)) { console.log('verify_new_year_page: ok (no /new-year/ in this build)'); process.exit(0); }
const main = /<main[\s\S]*?<\/main>/.exec(readFileSync(page, 'utf8'))?.[0] ?? '';
const events = /class="ev-(?:row|feature)[\s"]|class="pop-|data-pop-row/.test(main);
const closures = /data-closure-grid/.test(main);
const links = /<section class="ny-sec[^>]*>[\s\S]*?<ul[\s\S]*?<a /.test(main);
const md = today.slice(5);
const bad = [];
if (!events && !closures && !links) bad.push('/new-year/ has nothing under its heading: no event, no closure table, no official page to check');
else if (md >= '12-20' && md <= '12-31' && !events && !closures) bad.push(`/new-year/ has no event and no closure table on ${today}`);
if (md <= '01-31' && !closures) bad.push(`/new-year/ has lost the closure table on ${today}`);
if (md <= '01-31' && !/<h1[^>]*>[^<]*/.exec(main)?.[0].includes(String(Number(today.slice(0, 4)) - 1))) bad.push(`/new-year/ has no ${Number(today.slice(0, 4)) - 1} in its H1 on ${today}`);
if (bad.length) { console.error(`verify_new_year_page: ${bad.join('; ')}`); process.exit(1); }
console.log(`verify_new_year_page: ok (${[events && 'events', closures && 'closures', links && 'official pages'].filter(Boolean).join(', ')})`);
