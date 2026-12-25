/** The "Right now" / "Latest check" block of /today/ (components/TodayBlock.astro): hidden while nothing under its label shows. Its lines
 *  are filled or left hidden in the browser (City Hall on a holiday, Met Office warnings) and its widgets draw nothing on an ordinary
 *  day, so the build cannot tell (owner 24 Dec 2026: Broomfield showed the heading "Latest check" over nothing). */
interface Part { tagName: string; hidden: boolean; textContent: string | null; children: ArrayLike<Part>; hasAttribute(name: string): boolean }

const SILENT = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE']);

export function saysSomething(el: Part): boolean {
  if (el.hidden || SILENT.has(el.tagName)) return false;
  const parts = Array.from(el.children);
  return parts.length === 0 ? (el.textContent ?? '').trim() !== '' : parts.some(saysSomething) || hasOwnText(el);
}

function hasOwnText(el: Part): boolean {
  const inner = Array.from(el.children).reduce((n, c) => n + (c.textContent ?? '').trim().length, 0);
  return (el.textContent ?? '').replace(/\s+/g, '').length > inner;
}

export function syncRightNow(block: Part): void {
  block.hidden = !Array.from(block.children).some((c) => !c.hasAttribute('data-right-now-label') && saysSomething(c));
}

/** Now, and after every change under the block. */
export function watchRightNow(doc: Document): void {
  const block = doc.querySelector<HTMLElement>('[data-right-now]');
  if (!block) return;
  const sync = () => syncRightNow(block as unknown as Part);
  sync();
  for (const el of Array.from(block.children)) {
    if (!el.hasAttribute('data-right-now-label')) new MutationObserver(sync).observe(el, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden'] });
  }
}
