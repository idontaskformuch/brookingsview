// Adzuna is off in every town (owner 4 dec (1), point 3; terms audit .claude/audit/adzuna-terms-2026-12-03.md). Plain JS so
// astro.config.mjs can run it on the finished dist/ in astro:build:done; the build fails on any problem. Checked: every built
// text file (.html, .xml, .txt, .json, .js) for the word Adzuna or a link to /jobs/, and that no /jobs/ page is built.
import fs from 'node:fs';
import path from 'node:path';

export const ADZUNA_RE = /adzuna/i;
/** A link or sitemap entry to /jobs/ or anything below it (href="/jobs/", <loc>https://x/jobs/category/y/</loc>). */
export const JOBS_LINK_RE = /(?:href=["']|<loc>[^<]*?)(?:https?:\/\/[^/"'<]+)?\/jobs\/(?:[a-z0-9-]+\/)*["'<]/i;
const TEXT_EXT = new Set(['.html', '.xml', '.txt', '.json', '.js', '.mjs']);

function* textFiles(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* textFiles(p);
    else if (TEXT_EXT.has(path.extname(entry.name))) yield p;
  }
}

/** Problems for a built site: '/<file>: <what>' per hit, at most 10. */
export function adzunaProblems(root) {
  const problems = [];
  if (fs.existsSync(path.join(root, 'jobs'))) problems.push('/jobs/ is built');
  for (const file of textFiles(root)) {
    const text = fs.readFileSync(file, 'utf8');
    const rel = `/${path.relative(root, file).split(path.sep).join('/')}`;
    if (ADZUNA_RE.test(text)) problems.push(`${rel}: names Adzuna`);
    if (JOBS_LINK_RE.test(text)) problems.push(`${rel}: links /jobs/`);
    if (problems.length >= 10) break;
  }
  return problems;
}
