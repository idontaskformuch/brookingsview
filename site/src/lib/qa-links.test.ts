import { describe, it, expect } from 'vitest';
import { linksToday, linkPart, inPart, registerVerdict, registerFinding } from '../../../qa/web/links.mjs';
import parks from './fixtures/park-sports-2026-12-27.json';

// 4-6 Jan 2027 = Monday to Wednesday
const DAYS = ['2027-01-04', '2027-01-05', '2027-01-06'].map((d) => new Date(`${d}T06:00:00Z`));
const register: string[] = [...new Set(JSON.stringify(parks).match(/http:\/\/apm\.activecommunities\.com\/[^"]+/g))];
// other addresses: the same rows' numbers on a host the exception does not name (only the host changed)
const others = register.map((u) => u.replace('apm.activecommunities.com', 'www.ticketmaster.com'));
const DEAD = 'http://apm.activecommunities.com/chicagoparkdistrict/Activity_Search/999999999';
const LIVE = 'http://apm.activecommunities.com/chicagoparkdistrict/Activity_Search/594858';
// where the two landed, read 30 Dec 2026 (evidence/register-links-2026-12-30)
const LANDED = 'https://anc.apm.activecommunities.com/chicagoparkdistrict/activity/search/detail/594858?onlineSiteId=0&from_original_cui=true&locale=en-US';
const SEARCH = 'https://anc.apm.activecommunities.com/chicagoparkdistrict/activity/search?onlineSiteId=0&from_original_cui=true&locale=en-US';

describe('links outside the sitemap (owner 30 Dec 2026)', () => {
  it('Monday to Wednesday read every link once, also when the list is in another order the next day', () => {
    expect(DAYS.map(linkPart)).toEqual([0, 1, 2]);
    const read = DAYS.flatMap((d, i) => linksToday(i % 2 ? [...others].reverse() : others, d).read);
    expect([...read].sort()).toEqual([...others].sort());
    for (const u of others) expect([0, 1, 2].filter((p) => inPart(u, p))).toHaveLength(1);
  });
  it('the registration site: 20 at random on Mondays, none on the other days, never all', () => {
    expect(register.length).toBeGreaterThan(20);
    const [mon, tue, wed] = DAYS.map((d) => linksToday([...register, ...others], d));
    expect(new Set(mon.register).size).toBe(20);
    expect([...tue.register, ...wed.register]).toEqual([]);
    for (const d of [mon, tue, wed]) expect(d.read.filter((u: string) => u.includes('activecommunities'))).toEqual([]);
    let n = 0;
    expect(linksToday(register, DAYS[0], () => -(n++)).register).not.toEqual(linksToday(register, DAYS[0], () => n++).register);
  });
  it('right = the page of the same number; the plain search page or another number = wrong; an error says nothing', () => {
    expect(registerVerdict(LIVE, 200, LANDED)).toBe('ok');
    expect(registerVerdict(DEAD, 200, SEARCH)).toBe('wrong');
    expect(registerVerdict(DEAD, 200, LANDED)).toBe('wrong');
    expect(registerVerdict(LIVE, 503, LANDED)).toBe('unread');
    expect(registerVerdict(LIVE, 0, '')).toBe('unread');
  });
  it('the alarm: at 3 of 20, not at 2', () => {
    const sample = (wrong: number) => Array.from({ length: 20 }, (_, i) => ({ url: i < wrong ? DEAD : LIVE, from: '/sports/floor-hockey/', verdict: i < wrong ? 'wrong' : 'ok' }));
    expect(registerFinding('chicago_il', 'https://thechicagoview.com', sample(2))).toBeNull();
    expect(registerFinding('chicago_il', 'https://thechicagoview.com', sample(3))).toMatchObject({ check: 'web.register-links', message: expect.stringMatching(/^3 of 20 /) });
  });
});
