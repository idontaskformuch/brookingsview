/** /events/free/ "Kids & families" chip (lib/free-family-filter.ts): pressed, only the event cells marked data-family stay; "All free events"
 *  shows every cell again. The page opened at #families starts with the filter on. Nothing is stored. */
export function init(doc: Document = document, hash: string = location.hash): void {
  const nav = doc.querySelector<HTMLElement>('[data-free-chips]');
  if (!nav) return;
  const cells = [...doc.querySelectorAll<HTMLElement>('[data-free-cell]')];
  const chips = [...nav.querySelectorAll<HTMLButtonElement>('[data-free-chip]')];
  const apply = (familyOnly: boolean) => {
    for (const c of chips) c.setAttribute('aria-pressed', String((c.dataset.freeChip !== '') === familyOnly));
    for (const cell of cells) cell.hidden = familyOnly && !cell.hasAttribute('data-family');
  };
  for (const c of chips) c.addEventListener('click', () => apply(c.dataset.freeChip !== ''));
  if (hash === '#families') apply(true);
}
