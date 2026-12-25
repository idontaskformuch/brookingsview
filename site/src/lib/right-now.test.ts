/** QA data.no-empty-latest-check (owner 24 Dec 2026): Broomfield /today/ showed the heading "Latest check" with nothing under it on
 *  Christmas Eve, when the City Hall line stays hidden (holiday guard) and the heat widget draws nothing. */
import { describe, expect, it } from 'vitest';
import { syncRightNow } from './client/right-now';

type El = Parameters<typeof syncRightNow>[0];
const el = (tagName: string, text: string, children: El[] = [], hidden = false, attr = ''): El =>
  ({ tagName, hidden, textContent: text + children.map((c) => c.textContent).join(''), children, hasAttribute: (n) => n === attr });
const label = () => el('P', 'Latest check', [], false, 'data-right-now-label');
const block = (...rest: El[]) => el('DIV', '', [label(), ...rest]);

describe('the Right now block', () => {
  it('hidden when the only line is hidden and the rest is a noscript note', () => {
    const b = block(el('UL', ' ', [el('LI', '', [], true)]), el('NOSCRIPT', 'City Hall hours'));
    syncRightNow(b);
    expect(b.hidden).toBe(true);
  });
  it('shown again once the City Hall line is filled', () => {
    const li = el('LI', 'City Hall open — closes 5 PM', [], true);
    const b = block(el('UL', ' ', [li]));
    syncRightNow(b);
    expect(b.hidden).toBe(true);
    li.hidden = false;
    syncRightNow(b);
    expect(b.hidden).toBe(false);
  });
});
