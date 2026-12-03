// Ad code only where SiteConfig.ads.enabled is true (owner 3 dec (10), C). Plain JS so astro.config.mjs can run it on the
// finished dist/ in astro:build:done; the build fails on any problem. Checked: every built .html page (the AdSense loader
// or an ad unit) and /ads.txt (a seller record).
import fs from 'node:fs';
import path from 'node:path';

export const AD_CODE_RE = /googlesyndication\.com|adsbygoogle|data-adsense-client|data-ad-client/;
export const ADS_TXT_RECORD_RE = /\bpub-\d{6,}\b/;

function* htmlFiles(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* htmlFiles(p);
    else if (entry.name.endsWith('.html')) yield p;
  }
}

/** Problems for a built site whose town has ads off. A town with ads on is not checked here. */
export function adCodeProblems(root, adsEnabled) {
  if (adsEnabled) return [];
  const problems = [];
  const adsTxt = path.join(root, 'ads.txt');
  if (fs.existsSync(adsTxt) && ADS_TXT_RECORD_RE.test(fs.readFileSync(adsTxt, 'utf8'))) problems.push('/ads.txt holds a seller record');
  for (const file of htmlFiles(root)) {
    if (AD_CODE_RE.test(fs.readFileSync(file, 'utf8'))) problems.push(`/${path.relative(root, file).split(path.sep).join('/')}`);
    if (problems.length >= 10) break;
  }
  return problems;
}
