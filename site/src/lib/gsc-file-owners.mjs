/** Which town owns each Google Search Console verification file (owner 20 Dec 2026). pages/google1f70310a17e1b00a.html.ts
 *  is built in every town: Moreno Valley (siteConfig.gscVerificationFile) gets the token, every other town a 200 "Not found"
 *  page. Before Chicago's launch prelaunch-cleanup removed it there; after the launch Chicago's dist/ served it and
 *  verify_portal_credit failed (no City Data Portal disclaimer). astro.config.mjs now removes it after every build, like
 *  ads.txt, unless the town owns it. GSC_FILE_OWNERS mirrors the configs (gsc-file-owners.test.ts checks). */
import fs from 'node:fs';
import path from 'node:path';

export const GSC_FILE_OWNERS = {
  'google1f70310a17e1b00a.html': 'moreno_valley_ca',
};

/** The verification files in a built `root` that `townId` must not serve. */
export function foreignGscFiles(root, townId) {
  return Object.keys(GSC_FILE_OWNERS).filter((f) => GSC_FILE_OWNERS[f] !== townId && fs.existsSync(path.join(root, f)));
}

/** Removes the verification files `townId` does not own from a built `root`. */
export function stripForeignGscFiles(root, townId) {
  for (const f of foreignGscFiles(root, townId)) fs.rmSync(path.join(root, f), { force: true });
}
