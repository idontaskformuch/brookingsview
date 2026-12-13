/** Council lookup in the browser (multi-authority A7b, owner 13 Dec 2026; spec .claude/specs/multi-authority-a7-proposal.md section 3).
 *  Markup: components/areas/CouncilLookup.astro. The list of the site's councils, each with its bin-day finder, is ALWAYS in the
 *  server-rendered HTML; this script only shows the form, answers one postcode and moves the matching council to the top.
 *   - ONE GET to postcodes.io on the button, nothing before it, 4 s timeout. codes.admin_district (GSS) is matched to the list.
 *   - In a site area: "You're in <name>", its bin-day button first, a link to its hub (not on that hub itself).
 *   - Valid postcode, other council: "<PC> is in <council>, which this site doesn't cover." + GOV.UK's council finder (a link only)
 *     + the list.
 *   - Anything else (not a postcode, unknown, network, timeout): one neutral line "Pick your council below". No error box.
 *  Nothing is stored or sent to us: the input has no name (no query string even if the form ever submitted), no storage, no cookie,
 *  no analytics event. */

const API = 'https://api.postcodes.io/postcodes';
export const LOOKUP_TIMEOUT_MS = 4000;
export const GOV_UK_FIND_COUNCIL = 'https://www.gov.uk/find-local-council';
export const PICK_BELOW = 'Pick your council below';

/** A full UK postcode, any case and spacing; normalised to "OUTCODE INCODE". null when it is not one (no request is made). */
export function normalisePostcode(raw: string): string | null {
  const s = raw.toUpperCase().replace(/\s+/g, '');
  const m = /^([A-Z]{1,2}\d[A-Z\d]?)(\d[A-Z]{2})$/.exec(s);
  return m ? `${m[1]} ${m[2]}` : null;
}

export type LookupResult = { kind: 'council'; gss: string; name: string } | { kind: 'fail' };

type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

/** The council (GSS + name) of a postcode, ONE request; fail on anything else. */
export async function lookupCouncil(postcode: string, fetchFn: FetchFn = (u, i) => fetch(u, i), timeoutMs = LOOKUP_TIMEOUT_MS): Promise<LookupResult> {
  const pc = normalisePostcode(postcode);
  if (!pc) return { kind: 'fail' };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchFn(`${API}/${encodeURIComponent(pc)}`, { signal: ctl.signal });
    if (!res.ok) return { kind: 'fail' };
    const r = ((await res.json()) as { result?: { admin_district?: string | null; codes?: { admin_district?: string | null } } | null }).result;
    const gss = r?.codes?.admin_district, name = r?.admin_district;
    return gss && name ? { kind: 'council', gss, name } : { kind: 'fail' };
  } catch {
    return { kind: 'fail' };
  } finally {
    clearTimeout(timer);
  }
}

export interface LookupRow { gss?: string; slug?: string; name?: string; bins?: string }

/** What the visitor sees, from the list rows' data and the lookup (pure, so the three outcomes are tested without a DOM). */
export type Outcome =
  | { kind: 'in'; index: number; head: string; bins: string | null; hub: string | null; hubLabel: string }
  | { kind: 'other'; line: string; govUk: string }
  | { kind: 'fail'; line: string };

export function decide(rows: LookupRow[], postcode: string, r: LookupResult, current?: string): Outcome {
  if (r.kind === 'fail') return { kind: 'fail', line: PICK_BELOW };
  const index = rows.findIndex((x) => x.gss === r.gss);
  if (index >= 0) {
    const d = rows[index];
    return { kind: 'in', index, head: `You're in ${d.name}`, bins: d.bins || null,
      hub: current === d.slug ? null : `/area/${d.slug}/`, hubLabel: `More about ${d.name}` };
  }
  return { kind: 'other', line: `${normalisePostcode(postcode)} is in ${r.name}, which this site doesn't cover.`, govUk: GOV_UK_FIND_COUNCIL };
}

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = doc.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

function link(doc: Document, cls: string, text: string, href: string, external: boolean): HTMLAnchorElement {
  const a = el(doc, 'a', cls, text);
  a.href = href;
  if (external) a.rel = 'noopener';
  return a;
}

/** Writes the outcome into [data-cl-result] and moves the matching row to the top of [data-cl-list]; text only, never HTML. */
function showResult(root: HTMLElement, postcode: string, r: LookupResult): void {
  const doc = root.ownerDocument;
  const out = root.querySelector<HTMLElement>('[data-cl-result]')!;
  const list = root.querySelector<HTMLElement>('[data-cl-list]')!;
  const rows = [...list.querySelectorAll<HTMLElement>(':scope > [data-cl-row]')];
  rows.forEach((row) => row.classList.remove('is-match'));
  out.replaceChildren();
  const o = decide(rows.map((x) => ({ ...x.dataset })), postcode, r, root.dataset.current);
  if (o.kind === 'in') {
    out.append(el(doc, 'p', 'cl-head', o.head));
    if (o.bins) out.append(link(doc, 'cl-bin', 'Check your bin day', o.bins, true));
    if (o.hub) out.append(link(doc, 'cl-hub', o.hubLabel, o.hub, false));
    rows[o.index].classList.add('is-match');
    list.prepend(rows[o.index]);
  } else if (o.kind === 'other') {
    const p = el(doc, 'p', 'cl-line', `${o.line} `);
    p.append(link(doc, '', 'Find your council on GOV.UK', o.govUk, true));
    out.append(p);
  } else {
    out.append(el(doc, 'p', 'cl-line', o.line));
  }
}

export function init(doc: Document = document): void {
  doc.querySelectorAll<HTMLElement>('[data-council-lookup]').forEach((root) => {
    const form = root.querySelector<HTMLFormElement>('[data-cl-form]');
    if (!form) return;
    form.hidden = false;
    const input = form.querySelector<HTMLInputElement>('input')!;
    const button = form.querySelector<HTMLButtonElement>('button')!;
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const pc = input.value.trim();
      if (!pc) return;
      button.disabled = true;
      try {
        showResult(root, pc, await lookupCouncil(pc));
      } finally {
        button.disabled = false;
      }
    });
  });
}
