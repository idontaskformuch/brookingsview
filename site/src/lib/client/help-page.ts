/** /help/ in the browser (spec Phase 3). Everything here only reorders or marks what the HTML already holds; without JavaScript all
 *  cards are shown, by name. Nothing is stored (no storage, no cookie).
 *   - today: the town-local weekday (<html data-timezone>) marks the day in each card's week strip and its hours line, and writes
 *     "N open today" into [data-help-today] (hidden when none: no empty-state text).
 *   - collapse: a list longer than COLLAPSE_AT shows the first ones and a "Show all N" button.
 *   - by area: [data-help-group] regroups each list under postal-district headings ("G40 · Bridgeton" when the row has an area name);
 *     press again = back to the current order.
 *   - postcode ([data-help-postcode] form, towns with help.postcodeSearch): ONE lookup at postcodes.io (open data) of the visitor's
 *     postcode only; the cards carry their own lat/lon (data-lat/data-lon, scrapers/help_geocode.py). Nearest first, with the distance. When the lookup fails: the
 *     visitor's outcode first, then the same postcode area (help-view outcodeOrder).
 *   - ZIP (the same form with a [data-help-zip-points] list, towns with help.zipSearch): the point is looked up in the page, no request at all.
 *     A ZIP that is not in the list keeps the order and says so. Places that only take other ZIP codes (data-zips) come last. */
import { distanceKm, outcodeOrder, sortByDistance } from '../help-geo';
import { HELP_COLLAPSE_AT as COLLAPSE_AT } from '../constants';
export { COLLAPSE_AT };

const API = 'https://api.postcodes.io/postcodes';

export function townWeekday(now: Date, tz: string): number {
  const w = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: tz }).format(now);
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(w);
}

export function townDate(now: Date, tz: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** The point of a ZIP code ("60640", "60640-1234") from the page's own list; null when it is not in it. */
export function zipPoint(points: Record<string, number[]>, zip: string): { lat: number; lon: number } | null {
  const p = points[zip.trim().slice(0, 5)];
  return p ? { lat: p[0], lon: p[1] } : null;
}

/** The places that take people from `zip` (or from anywhere) first, those that only take other ZIP codes last; the order inside each stays. */
export function otherZipsLast<T>(items: T[], zipsOf: (item: T) => string | undefined, zip: string): T[] {
  const takes = (it: T) => { const z = zipsOf(it); return !z || z.split(',').includes(zip.trim().slice(0, 5)); };
  return [...items.filter(takes), ...items.filter((it) => !takes(it))];
}

const days = (s: string | undefined) => (s ? s.split(',').filter(Boolean).map(Number) : []);

/** `today` (YYYY-MM-DD): a place closed that day, or one that says nothing about a holiday (both in data-closed), is not marked and not counted. */
export function markToday(root: ParentNode, weekday: number, today = ''): number {
  let open = 0;
  root.querySelectorAll<HTMLElement>('[data-help-card]').forEach((card) => {
    card.querySelectorAll('.is-today').forEach((el) => el.classList.remove('is-today'));
    if (!days(card.dataset.openDays).includes(weekday) || (today && card.dataset.closed?.split(',').includes(today))) return;
    open += 1;
    card.querySelector(`.help-day[data-weekday="${weekday}"]`)?.classList.add('is-today');
    card.querySelectorAll<HTMLElement>('[data-weekdays]').forEach((li) => { if (days(li.dataset.weekdays).includes(weekday)) li.classList.add('is-today'); });
  });
  const out = root.querySelector<HTMLElement>('[data-help-today]');
  if (out) { out.textContent = open ? `${open} open today` : ''; out.hidden = open === 0; }
  return open;
}

function cardsOf(list: HTMLElement): HTMLElement[] {
  return [...list.querySelectorAll<HTMLElement>(':scope > [data-help-card]')];
}

function collapse(list: HTMLElement): void {
  const cards = cardsOf(list);
  const btn = list.parentElement?.querySelector<HTMLButtonElement>('[data-help-more]');
  const all = list.dataset.expanded === '1' || cards.length <= COLLAPSE_AT;
  cards.forEach((c, i) => { c.hidden = !all && i >= COLLAPSE_AT; });
  if (btn) { btn.hidden = all; btn.textContent = `Show all ${cards.length}`; }
}

/** A group's heading: the cards' common label ("G40 · Bridgeton"); the district alone when they lie in different areas (60612: Near West Side and
 *  East Garfield Park). */
export function groupLabel(key: string, labels: string[]): string {
  const named = [...new Set(labels.filter((l) => l && l !== key))];
  return named.length === 1 ? named[0] : key || 'Other areas';
}

function render(list: HTMLElement, order: HTMLElement[], byArea: boolean): void {
  list.querySelectorAll(':scope > .help-group-head').forEach((h) => h.remove());
  let ordered = order;
  if (byArea) {
    const area = (c: HTMLElement) => c.dataset.area || '￿';
    ordered = [...order].sort((a, b) => area(a).localeCompare(area(b), 'en', { numeric: true }));
  }
  let last: string | undefined;
  for (const c of ordered) {
    if (byArea && c.dataset.area !== last) {
      last = c.dataset.area;
      const h = document.createElement('li');
      h.className = 'help-group-head';
      h.textContent = groupLabel(last ?? '', ordered.filter((x) => x.dataset.area === last).map((x) => x.dataset.areaLabel ?? ''));
      list.append(h);
    }
    list.append(c);
  }
  if (byArea) { list.dataset.expanded = '1'; }
  collapse(list);
}

type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;
/** The visitor's postcode -> lat/lon, ONE request to postcodes.io (owner 2026-11-28: the cards carry their own coordinates); null on any
 *  failure (the page then falls back to the outcode order). */
export async function locateVisitor(postcode: string, fetchFn: FetchFn = (u, i) => fetch(u, i)): Promise<{ lat: number; lon: number } | null> {
  const pc = postcode.trim().toUpperCase().replace(/\s+/g, ' ');
  try {
    const res = await fetchFn(`${API}/${encodeURIComponent(pc)}`);
    if (!res.ok) return null;
    const r = ((await res.json()) as { result?: { latitude?: number; longitude?: number } | null }).result;
    return r && r.latitude != null && r.longitude != null ? { lat: r.latitude, lon: r.longitude } : null;
  } catch {
    return null;
  }
}

/** A card's point from its data-lat/data-lon; both must be finite numbers, else no point (owner 2026-12-01: such a card sorts last). */
export function cardPoint(d: { lat?: string; lon?: string }): { lat: number | null; lon: number | null } {
  const lat = d.lat ? Number(d.lat) : NaN, lon = d.lon ? Number(d.lon) : NaN;
  return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : { lat: null, lon: null };
}

const fmtDistance = (km: number) => `${(km / 1.609).toFixed(km < 16 ? 1 : 0)} mi`;

export function init(doc: Document = document): void {
  const tz = doc.documentElement.dataset.timezone || 'UTC';
  const tick = () => markToday(doc, townWeekday(new Date(), tz), townDate(new Date(), tz));
  tick();
  setInterval(tick, 60_000);
  const lists = [...doc.querySelectorAll<HTMLElement>('[data-help-list]')];
  const byName = new Map(lists.map((l) => [l, cardsOf(l)]));
  let current = new Map(byName);
  let byArea = false;
  lists.forEach((l) => collapse(l));
  doc.querySelectorAll<HTMLButtonElement>('[data-help-more]').forEach((b) => b.addEventListener('click', () => {
    const list = b.parentElement?.querySelector<HTMLElement>('[data-help-list]');
    if (list) { list.dataset.expanded = '1'; collapse(list); }
  }));
  const group = doc.querySelector<HTMLButtonElement>('[data-help-group]');
  if (group) {
    group.hidden = false;
    group.addEventListener('click', () => {
      byArea = !byArea;
      group.setAttribute('aria-pressed', String(byArea));
      lists.forEach((l) => render(l, current.get(l) ?? [], byArea));
    });
  }
  const form = doc.querySelector<HTMLFormElement>('[data-help-postcode]');
  if (!form) return;
  form.hidden = false;
  const status = form.querySelector<HTMLElement>('[data-help-postcode-status]');
  const list = form.querySelector('[data-help-zip-points]')?.textContent;
  const zips = list ? (JSON.parse(list) as Record<string, number[]>) : null;
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const input = form.querySelector<HTMLInputElement>('input')!;
    const pc = input.value.trim().toUpperCase();
    if (!pc) return;
    const from = zips ? zipPoint(zips, pc) : await locateVisitor(pc);
    if (zips && !from) {
      if (status) status.textContent = `${pc} is not a ZIP code in this city`;
      return;
    }
    current = new Map(lists.map((l) => {
      const cards = byName.get(l) ?? [];
      cards.forEach((c) => c.querySelector('[data-help-distance]')?.remove());
      if (from) {
        const pts = cards.map((c) => ({ c, ...cardPoint(c.dataset) }));
        const sorted = sortByDistance(pts, from);
        for (const p of sorted) {
          if (p.lat == null || p.lon == null) continue;
          const d = distanceKm(from, { lat: p.lat, lon: p.lon });
          const el = doc.createElement('span');
          el.dataset.helpDistance = '';
          el.className = 'help-distance';
          el.textContent = fmtDistance(d);
          p.c.querySelector('.help-name')?.after(el);
        }
        const order = sorted.map((p) => p.c);
        return [l, zips ? otherZipsLast(order, (c) => c.dataset.zips, pc) : order];
      }
      return [l, outcodeOrder(cards.map((c) => c.dataset.district || null), pc).map((i) => cards[i])];
    }));
    if (status) status.textContent = from ? `Nearest to ${pc} first` : `Couldn't look up ${pc}: same postcode district first`;
    lists.forEach((l) => render(l, current.get(l) ?? [], byArea));
  });
}

