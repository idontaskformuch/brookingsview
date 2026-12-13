/** QA build.council-lookup (multi-authority A7b, owner 13 Dec 2026) on a built dist/: the council lookup can never leave a visitor
 *  with nothing, and never puts the postcode anywhere but postcodes.io.
 *   - a block [data-council-lookup] holds at least one council row [data-cl-row]; a row with data-bins links that bin finder
 *   - its form is hidden in the HTML (shown only by the script, so no dead form without JavaScript), has no action, and its input
 *     has no name (no postcode in a URL even if the form ever submitted)
 *   - /area/index.html, when built, is a real page, never a meta-refresh stub (owner 13 Dec, change 6: no /area/ = a real 404)
 *  Used by scripts/verify_council_lookup.mjs; tested in council-lookup-dist.test.ts. */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const REFRESH_RE = /http-equiv=["']refresh["']/i;

/** Problems in one page's HTML (path for the messages). */
export function lookupProblemsInHtml(html, path) {
  const out = [];
  const blocks = html.split(/(?=<div[^>]*\sdata-council-lookup[\s>])/).slice(1);
  for (const raw of blocks) {
    const end = raw.indexOf('</ul>');
    const block = end >= 0 ? raw.slice(0, end) : raw;
    const rows = block.split(/(?=<li[^>]*\sdata-cl-row[\s>])/).slice(1);
    if (rows.length === 0) out.push(`${path}: council lookup without a council list`);
    for (const row of rows) {
      const bins = /\sdata-bins="([^"]+)"/.exec(row.slice(0, row.indexOf('>') + 1))?.[1];
      if (bins && !row.includes(`href="${bins}"`)) out.push(`${path}: council row with data-bins but no link to ${bins}`);
    }
    const form = /<form[^>]*\sdata-cl-form[^>]*>([\s\S]*?)<\/form>/.exec(block);
    if (form) {
      const tag = form[0].slice(0, form[0].indexOf('>') + 1);
      if (!/\shidden[\s>=]/.test(tag)) out.push(`${path}: lookup form is not hidden in the HTML`);
      if (/\saction=/.test(tag)) out.push(`${path}: lookup form has an action`);
      if (/<input[^>]*\sname=/.test(form[1])) out.push(`${path}: lookup input has a name (the postcode could end up in a URL)`);
    }
  }
  return out;
}

function htmlFiles(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? htmlFiles(p) : f.endsWith('.html') ? [p] : [];
  });
}

export function councilLookupProblems(dist) {
  const out = [];
  const areaIndex = join(dist, 'area', 'index.html');
  if (existsSync(areaIndex) && REFRESH_RE.test(readFileSync(areaIndex, 'utf8'))) out.push('/area/: a redirect stub (a site without areas must not build /area/)');
  for (const f of htmlFiles(dist)) {
    const html = readFileSync(f, 'utf8');
    if (html.includes('data-council-lookup')) out.push(...lookupProblemsInHtml(html, '/' + relative(dist, f).split(sep).join('/')));
  }
  return out;
}
