#!/usr/bin/env node
/**
 * QA build.home-games (owner 23 Dec 2026): /sports/ in a town that lists home games (data-home-team, site/src/lib/home-games-page.ts).
 *  - every game row (data-home-game) is dated today or later and links a ticket page; a row marked data-sale-later (Moreno Valley, owner
 *    27 Dec 2026: the sale has not opened) has no link and no time;
 *  - nothing from MLB's statistics API (its terms allow no such use)
 *  - no conditional game (a visitor "TBD"/"TBA": "Chicago Bears v TBD - NFC Championship Game" is stored for 31 Jan 2027);
 *  - no picture but the town's own photo (/assets/images/categories/) with its linked credit: team logos are not ours to use.
 * A town whose /sports/ is another page (or absent) passes.
 *
 * Usage: node scripts/verify_home_games.mjs <dist-dir> --tz <IANA zone> [--today YYYY-MM-DD]
 */
import { existsSync, readFileSync } from 'node:fs';

const dist = process.argv[2];
const arg = (n) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : null; };
const tz = arg('tz');
if (!dist || !tz) { console.error('Usage: node scripts/verify_home_games.mjs <dist-dir> --tz <zone> [--today YYYY-MM-DD]'); process.exit(2); }
const today = arg('today') ?? new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

const page = `${dist}/sports/index.html`;
const html = existsSync(page) ? readFileSync(page, 'utf8') : '';
if (!html.includes('data-home-team')) { console.log('verify_home_games: ok (no home-games page in this build)'); process.exit(0); }
const main = /<main[\s\S]*?<\/main>/.exec(html)?.[0] ?? html;
const bad = [];
let n = 0;
for (const m of main.matchAll(/<li class="hg-row" data-home-game="([^"]*)"( data-sale-later)?>([\s\S]*?)<\/li>/g)) {
  n++;
  const [, , later, row] = m;
  const text = row.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(m[1]) || m[1] < today) bad.push(`a game before ${today}: ${m[1]} ${text}`);
  if (later && (/<a\b/.test(row) || /<\/time>[^<]/.test(row))) bad.push(`a ticket link or a time before the sale has opened: ${m[1]} ${text}`);
  if (!later && !/<a href="https?:\/\/[^"]+"[^>]*>Tickets<\/a>/.test(row)) bad.push(`no ticket link: ${m[1]} ${text}`);
  if (/\b(?:TBD|TBA)\b/i.test(text)) bad.push(`a conditional game: ${m[1]} ${text}`);
}
if (/statsapi|MLB Stats|refreshed regularly/i.test(html)) bad.push("a word about MLB's statistics API");
if (n === 0) bad.push('no game row under the team headings');
const PHOTO = /<figure class="hg-photo"><img src="\/assets\/images\/categories\/[^>]*><figcaption data-photo-credit><a href="https:\/\/[^"]+"[^>]*>[^<]+<\/a><\/figcaption><\/figure>/;
if (/<img\b|<picture\b/.test(main.replace(PHOTO, ''))) bad.push('a picture other than the credited town photo on the home-games page (no team logos)');
if (bad.length) { console.error(`verify_home_games: ${bad.length} problem(s)\n  ${bad.slice(0, 20).join('\n  ')}`); process.exit(1); }
console.log(`verify_home_games: ok (${n} rows)`);
