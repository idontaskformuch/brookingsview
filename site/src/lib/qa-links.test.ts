import { describe, it, expect } from 'vitest';
import { linksToday, linkPart, inPart, neverRead, isRefusal, readLink, NEVER_READ } from '../../../qa/web/links.mjs';
import parks from './fixtures/park-sports-2026-12-27.json';

// 4-6 Jan 2027 = Monday to Wednesday
const DAYS = ['2027-01-04', '2027-01-05', '2027-01-06'].map((d) => new Date(`${d}T06:00:00Z`));
const register: string[] = [...new Set(JSON.stringify(parks).match(/http:\/\/apm\.activecommunities\.com\/[^"]+/g))];
// other addresses: the same rows' numbers on a host the exception does not name (only the host changed)
const others = register.map((u) => u.replace('apm.activecommunities.com', 'www.ticketmaster.com'));

describe('links outside the sitemap (owner 30 Dec 2026)', () => {
  it('Monday to Wednesday read every link once, also when the list is in another order the next day', () => {
    expect(DAYS.map(linkPart)).toEqual([0, 1, 2]);
    const read = DAYS.flatMap((d, i) => linksToday(i % 2 ? [...others].reverse() : others, d).read);
    expect([...read].sort()).toEqual([...others].sort());
    for (const u of others) expect([0, 1, 2].filter((p) => inPart(u, p))).toHaveLength(1);
  });
  it('the registration site is never read here: chicago_park_status.py looks its activities up (owner 31 Dec 2026)', () => {
    expect(register.length).toBeGreaterThan(20);
    for (const d of DAYS.map((x) => linksToday([...register, ...others], x))) {
      expect(d.read.filter((u: string) => u.includes('activecommunities'))).toEqual([]);
      expect(d.registerTotal).toBe(register.length);
    }
  });
  it('a site on never-read-hosts.json is never read: the county page the owner reads by hand (place 76, 1 Jan 2027), the court, Kaiser', () => {
    const dpss = 'https://rivcodpss.org/office-locations/more-locations';
    for (const d of DAYS) expect(linksToday([dpss, dpss.replace('//', '//www.'), ...others], d).read.filter((u: string) => u.includes('rivcodpss'))).toEqual([]);
    for (const h of ['riverside.courts.ca.gov', 'healthy.kaiserpermanente.org', 'www.chicago.gov']) expect(neverRead(`https://${h}/x/`), h).toBe(true);
    for (const e of NEVER_READ) expect(e).toMatch(/^(?!www\.)[a-z0-9.-]+(\/[a-z./]+)?$/);
  });
  it('an entry with a path covers only that path; another host of the same domain is its own', () => {
    expect(neverRead('https://www.broomfield.org/calendar.aspx?CID=14')).toBe(true);
    expect(neverRead('https://www.broomfield.org/243/Rent-the-Auditorium')).toBe(false);
    expect(neverRead('https://data.cityofchicago.org/')).toBe(false);
  });
  it('a site that answered 403 is not asked again; 401 and 429 are no refusals', () => {
    const now = DAYS.find((d) => inPart(others[0], linkPart(d)))!;
    expect(linksToday(others, now).read).toContain(others[0]);
    expect(linksToday(others, now, ['ticketmaster.com']).read).toEqual([]);
    const none = new Headers();
    expect([403, 401, 429, 404].map((s) => isRefusal(s, none))).toEqual([true, false, false, false]);
    expect(isRefusal(503, new Headers({ 'cf-mitigated': 'challenge' }))).toBe(true);
  });
  it('a redirect to a site on the list is not followed, a 403 comes back as a refusal', async () => {
    const asked: string[] = [];
    const answers: Record<string, Response> = {
      'https://moval.org/a': new Response(null, { status: 301, headers: { location: 'https://rivcodpss.org/office-locations/more-locations' } }),
      'https://moval.org/b': new Response(null, { status: 302, headers: { location: '/c' } }),
      'https://moval.org/c': new Response('no', { status: 403 }),
    };
    const get = (async (u: string) => { asked.push(u); return answers[u]; }) as unknown as typeof fetch;
    expect(await readLink('https://moval.org/a', { userAgent: 'ViewMediaQA/1.0', get })).toBeNull();
    expect(await readLink('https://moval.org/b', { userAgent: 'ViewMediaQA/1.0', get })).toEqual({ status: 403, at: 'https://moval.org/c', refused: true });
    expect(await readLink('https://moval.org/b', { userAgent: 'ViewMediaQA/1.0', get, refused: ['moval.org'] })).toBeNull();
    expect(asked).toEqual(['https://moval.org/a', 'https://moval.org/b', 'https://moval.org/c']);
  });
});
