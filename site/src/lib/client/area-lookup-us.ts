/** Chicago neighborhood lookup in the browser (A7c / A9 C1; decisions C-8 + owner amendment 17 Dec: a ZIP that spans several areas
 *  gives a short pick-list, never a single guess). Markup: components/areas/NeighborhoodLookup.astro. The A-Z list of the 77 areas is
 *  ALWAYS in the server-rendered HTML; this script only shows the form and the location button and answers.
 *   - ZIP: the table (data/area-zips/chicago_il.json, ~5 KB) ships in this script. No request at all.
 *     One area at or above ZIP_MIN_SHARE -> "You're in X". Two or more -> "<ZIP> covers N neighborhoods. Pick yours:" with links,
 *     largest share first. Not in the table -> one neutral line + the list.
 *   - "Use my location": navigator.geolocation, then the boundary file (~90 KB) is loaded only now and the point is tested in the
 *     browser. The position never leaves the browser: no request carries it, nothing is stored.
 *  Nothing is sent to us: the input has no name, no storage, no cookie, no analytics event. */
import zipFile from '../../data/area-zips/chicago_il.json';
import { CHICAGO_ZIP_MIN_SHARE } from '../constants';

export const ZIP_MIN_SHARE = CHICAGO_ZIP_MIN_SHARE;
export const PICK_BELOW = 'Pick your neighborhood below';
export const NOT_CHICAGO_ZIP = "That ZIP code isn't one of Chicago's. Pick your neighborhood below";
export const OUTSIDE_CITY = "Your location isn't inside the city of Chicago. Pick your neighborhood below";
export const LOCATION_TIMEOUT_MS = 10_000;

export type ZipTable = Record<string, Array<[string, number]>>;
const ZIPS = (zipFile as unknown as { zips: ZipTable }).zips;

/** A 5-digit ZIP (ZIP+4 accepted, the +4 dropped); null when it is not one. */
export function normaliseZip(raw: string): string | null {
  const m = /^\s*(\d{5})(?:[-\s]?\d{4})?\s*$/.exec(raw);
  return m ? m[1] : null;
}

/** The areas a ZIP touches at or above `minShare` of its area, largest first; null when the ZIP is not in the table. */
export function zipCandidates(zip: string, table: ZipTable = ZIPS, minShare = ZIP_MIN_SHARE): string[] | null {
  const hits = table[zip];
  if (!hits) return null;
  return hits.filter(([, share]) => share >= minShare).map(([slug]) => slug);
}

export interface LookupRow { slug?: string; name?: string }
export interface PickOption { slug: string; name: string; hub: string | null }

export type Outcome =
  | { kind: 'in'; index: number; head: string; hub: string | null; hubLabel: string }
  | { kind: 'pick'; head: string; options: PickOption[] }
  | { kind: 'fail'; line: string };

/** What the visitor sees for a set of candidate slugs (pure; the ZIP and the location path both end here). */
export function decide(rows: LookupRow[], slugs: string[] | null, failLine: string, current?: string, zip?: string): Outcome {
  const known = (slugs ?? []).map((s) => rows.findIndex((r) => r.slug === s)).filter((i) => i >= 0);
  if (known.length === 0) return { kind: 'fail', line: failLine };
  if (known.length === 1) {
    const r = rows[known[0]];
    return { kind: 'in', index: known[0], head: `You're in ${r.name}`, hub: current === r.slug ? null : `/area/${r.slug}/`,
      hubLabel: `More about ${r.name}` };
  }
  const options = known.map((i) => ({ slug: rows[i].slug!, name: rows[i].name!, hub: current === rows[i].slug ? null : `/area/${rows[i].slug}/` }));
  return { kind: 'pick', head: `${zip ?? 'This ZIP code'} covers ${options.length} neighborhoods. Pick yours:`, options };
}

export function decideZip(rows: LookupRow[], raw: string, current?: string, table: ZipTable = ZIPS, minShare = ZIP_MIN_SHARE): Outcome {
  const zip = normaliseZip(raw);
  if (!zip) return { kind: 'fail', line: PICK_BELOW };
  return decide(rows, zipCandidates(zip, table, minShare), NOT_CHICAGO_ZIP, current, zip);
}

type Ring = number[][];
interface Geometry { type: string; coordinates: unknown }
export interface AreaFeatureCollection { features: Array<{ properties: { slug: string }; geometry: Geometry }> }

function inRing(lon: number, lat: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Point in a GeoJSON Polygon / MultiPolygon (holes respected). */
export function pointInGeometry(lat: number, lon: number, g: Geometry): boolean {
  const polys = (g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []) as Ring[][];
  return polys.some(([outer, ...holes]) => inRing(lon, lat, outer) && !holes.some((h) => inRing(lon, lat, h)));
}

/** The area slug a point falls in, or null (outside the city). */
export function areaAt(lat: number, lon: number, fc: AreaFeatureCollection): string | null {
  return fc.features.find((f) => pointInGeometry(lat, lon, f.geometry))?.properties.slug ?? null;
}

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = doc.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

/** Writes the outcome into [data-nl-result]; a single match moves to the top of the list. Text only, never HTML. */
function show(root: HTMLElement, o: Outcome): void {
  const doc = root.ownerDocument;
  const out = root.querySelector<HTMLElement>('[data-nl-result]')!;
  const list = root.querySelector<HTMLElement>('[data-nl-list]')!;
  const rows = [...list.querySelectorAll<HTMLElement>(':scope > [data-nl-row]')];
  rows.forEach((r) => r.classList.remove('is-match'));
  out.replaceChildren();
  if (o.kind === 'in') {
    out.append(el(doc, 'p', 'nl-head', o.head));
    if (o.hub) { const a = el(doc, 'a', 'nl-hub', o.hubLabel); a.href = o.hub; out.append(a); }
    rows[o.index].classList.add('is-match');
    list.prepend(rows[o.index]);
  } else if (o.kind === 'pick') {
    out.append(el(doc, 'p', 'nl-head', o.head));
    const ul = el(doc, 'ul', 'nl-pick');
    for (const opt of o.options) {
      const li = el(doc, 'li', '');
      if (opt.hub) { const a = el(doc, 'a', '', opt.name); a.href = opt.hub; li.append(a); } else li.append(el(doc, 'span', '', `${opt.name} (this page)`));
      ul.append(li);
    }
    out.append(ul);
  } else {
    out.append(el(doc, 'p', 'nl-line', o.line));
  }
}

const rowData = (root: HTMLElement): LookupRow[] =>
  [...root.querySelectorAll<HTMLElement>('[data-nl-list] > [data-nl-row]')].map((x) => ({ slug: x.dataset.slug, name: x.dataset.name }));

export function init(doc: Document = document): void {
  doc.querySelectorAll<HTMLElement>('[data-neighborhood-lookup]').forEach((root) => {
    const form = root.querySelector<HTMLFormElement>('[data-nl-form]');
    if (!form) return;
    form.hidden = false;
    const input = form.querySelector<HTMLInputElement>('input')!;
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      if (input.value.trim()) show(root, decideZip(rowData(root), input.value, root.dataset.current));
    });
    const locate = root.querySelector<HTMLButtonElement>('[data-nl-locate]');
    if (!locate || !('geolocation' in navigator)) return;
    locate.hidden = false;
    locate.addEventListener('click', () => {
      locate.disabled = true;
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          try {
            const fc = (await import('../../data/area-boundaries/chicago_il.json')).default as unknown as AreaFeatureCollection;
            const slug = areaAt(pos.coords.latitude, pos.coords.longitude, fc);
            show(root, decide(rowData(root), slug ? [slug] : null, OUTSIDE_CITY, root.dataset.current));
          } catch {
            show(root, { kind: 'fail', line: PICK_BELOW });
          } finally {
            locate.disabled = false;
          }
        },
        () => { locate.disabled = false; show(root, { kind: 'fail', line: PICK_BELOW }); },
        { timeout: LOCATION_TIMEOUT_MS, maximumAge: 300_000 },
      );
    });
  });
}
