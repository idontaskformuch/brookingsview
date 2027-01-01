/** /sports/<sport>/ in the browser (lib/park-sports-page.ts): only hides and reorders the rows the HTML already holds; without JavaScript all are shown.
 *   - an activity, a line of it or a single day whose last session is past (data-last) is hidden, also between two builds;
 *   - age: a choice shows the rows for that age and those for all ages; pressed again, every row;
 *     on /sports/open-swim/ also within a pool (data-ps-group);
 *   - ZIP: the point is looked up in the page's own list, no request, nothing stored; each section nearest first, with the distance;
 *   - a link to one row (data-ps-to, or the address's #) opens its section first;
 *   - a section shows PARK_SPORTS_SHOWN rows and "Show all N"; one without rows is hidden with its link. */
import { distanceKm, sortByDistance } from '../help-geo';
import { PARK_SPORTS_SHOWN } from '../constants';
import { cardPoint, townDate, zipPoint } from './help-page';

export const matchesAge = (ages: string | undefined, choice: string | null): boolean => !choice || (ages ?? '').split(',').some((a) => a === choice || a === 'all');

export function init(doc: Document = document): void {
  const root = doc.querySelector<HTMLElement>('[data-park-sport]');
  if (!root) return;
  const tz = doc.documentElement.dataset.timezone || 'UTC';
  let age: string | null = null;
  const sections = [...root.querySelectorAll<HTMLElement>('[data-ps-section]')].map((el) => ({
    el, list: el.querySelector<HTMLElement>('ul')!, more: el.querySelector<HTMLButtonElement>('[data-ps-more]')!, open: false,
    rows: [...el.querySelectorAll<HTMLElement>('[data-ps]')],
  }));
  const draw = () => {
    const today = townDate(new Date(), tz);
    root.querySelectorAll<HTMLElement>('[data-ps] [data-last]').forEach((el) => { el.hidden = el.dataset.last! < today || (el.dataset.psGroup !== undefined && !matchesAge(el.dataset.ages, age)); });
    for (const s of sections) {
      const on = s.rows.filter((r) => (r.dataset.last ?? '') >= today && matchesAge(r.dataset.ages, age));
      const shown = new Set(s.open ? on : on.slice(0, PARK_SPORTS_SHOWN));
      s.rows.forEach((r) => { r.hidden = !shown.has(r); });
      s.more.hidden = shown.size === on.length;
      s.more.textContent = `Show all ${on.length}`;
      s.el.hidden = on.length === 0;
      const jump = root.querySelector<HTMLElement>(`[data-ps-jump="${s.el.id}"]`);
      if (jump) jump.hidden = on.length === 0;
    }
  };
  sections.forEach((s) => s.more.addEventListener('click', () => { s.open = true; draw(); }));

  const show = (id: string | undefined) => {
    const s = id ? sections.find((x) => x.rows.some((r) => r.id === id)) : undefined;
    if (s && !s.open) { s.open = true; draw(); }
  };
  root.querySelectorAll<HTMLElement>('[data-ps-to]').forEach((a) => a.addEventListener('click', () => show(a.dataset.psTo)));

  const ages = root.querySelector<HTMLElement>('[data-ps-ages]');
  if (ages) {
    ages.hidden = false;
    const buttons = [...ages.querySelectorAll<HTMLButtonElement>('button')];
    buttons.forEach((b) => b.addEventListener('click', () => {
      age = age === b.dataset.age ? null : b.dataset.age!;
      buttons.forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.age === age)));
      draw();
    }));
  }

  const form = root.querySelector<HTMLFormElement>('[data-ps-zip]');
  if (form) {
    form.hidden = false;
    const zips = JSON.parse(form.querySelector('[data-ps-zip-points]')!.textContent!) as Record<string, number[]>;
    const status = form.querySelector<HTMLElement>('[data-ps-status]')!;
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const zip = form.querySelector('input')!.value.trim();
      if (!zip) return;
      const from = zipPoint(zips, zip);
      status.textContent = from ? `Nearest to ${zip} first` : `${zip} is not a ZIP code in this city`;
      if (!from) return;
      for (const s of sections) {
        s.rows = sortByDistance(s.rows.map((el) => ({ el, ...cardPoint(el.dataset) })), from).map(({ el, lat, lon }) => {
          el.querySelector('[data-ps-distance]')?.remove();
          if (lat != null && lon != null) {
            const d = doc.createElement('span');
            d.dataset.psDistance = '';
            d.className = 'ps-distance';
            d.textContent = `${(distanceKm(from, { lat, lon }) / 1.609).toFixed(1)} mi · `;
            el.querySelector('[data-ps-place]')?.prepend(d);
          }
          s.list.append(el);
          return el;
        });
      }
      draw();
    });
  }
  draw();
  const at = decodeURIComponent(doc.location?.hash ?? '').slice(1);
  show(at);
  if (at) sections.flatMap((s) => s.rows).find((r) => r.id === at)?.scrollIntoView();
}
