import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { answerPagesFor } from '../src/config/city-answers';
import {
  isoWeekSlugForInstant, previousIsoWeekSlug, timezoneForTown, townFromHostname,
  resolveStaticGateRedirect, contactFrom, TOWN_CONTACT_SENDER, isGoneSection, isGone, resolveRetiredDigestRedirect, resolveWhatsOnDetailRedirect,
} from './_shared';

// Mirrors site/src/lib/this-week.test.ts's own isoWeekInfo coverage --
// _shared.ts's isoWeekSlugForInstant is a deliberate, self-contained
// duplicate of that file's algorithm (see this-week.ts can't be imported
// into the Worker bundle -- it transitively pulls in lib/db.ts's
// neon(import.meta.env.DATABASE_URL) module-load-time call), so both need
// their own coverage for the same edge cases rather than trusting one
// implementation's tests to stand in for the other's.
describe('isoWeekSlugForInstant', () => {
  it('a mid-year Thursday lands on its own week', () => {
    // 2026-08-27 is a Thursday in ISO week 35.
    expect(isoWeekSlugForInstant(new Date('2026-08-27T12:00:00Z'), 'UTC')).toBe('2026-w35');
  });

  it('2027-01-01 (a Friday) belongs to ISO week-numbering year 2026, not 2027', () => {
    // Verified independently via Python's date.isocalendar() before writing
    // this assertion: 2026-01-01 is itself a Thursday, so it's already
    // week 1 of 2026 -- NOT the previous-year case this test needs. A year
    // starting on Friday/Saturday/Sunday is what actually pushes Jan 1
    // into the prior ISO year; 2027-01-01 (Friday) is the nearest example.
    expect(isoWeekSlugForInstant(new Date('2027-01-01T12:00:00Z'), 'UTC')).toBe('2026-w53');
  });

  it('2026-12-31 (a Thursday) is in ISO week 53 of 2026', () => {
    expect(isoWeekSlugForInstant(new Date('2026-12-31T12:00:00Z'), 'UTC')).toBe('2026-w53');
  });

  it('2027-01-03 (a Sunday) is still the last week of 2026', () => {
    expect(isoWeekSlugForInstant(new Date('2027-01-03T12:00:00Z'), 'UTC')).toBe('2026-w53');
  });

  it('2027-01-04 (a Monday) rolls over into week 1 of 2027', () => {
    expect(isoWeekSlugForInstant(new Date('2027-01-04T12:00:00Z'), 'UTC')).toBe('2027-w01');
  });

  it('US DST spring-forward date (2026-03-08) resolves correctly in America/Denver', () => {
    // Local noon that day -- unaffected by the 2am transition itself, but
    // exercises the Intl.DateTimeFormat(timeZone=...) path across a
    // transition day rather than assuming UTC offset math would work.
    expect(isoWeekSlugForInstant(new Date('2026-03-08T19:00:00Z'), 'America/Denver')).toBe('2026-w10');
  });

  it('US DST fall-back date (2026-11-01) resolves correctly in America/Denver', () => {
    expect(isoWeekSlugForInstant(new Date('2026-11-01T19:00:00Z'), 'America/Denver')).toBe('2026-w44');
  });

  it('the same instant near midnight Sunday can land on different weeks in different timezones', () => {
    // 2026-08-31T05:30Z is 23:30 Sunday Aug 30 in America/Denver (MDT,
    // UTC-6 -- still week 35) but already 00:30 Monday Aug 31 in
    // America/Chicago (CDT, UTC-5, one hour east -- week 36). Verified via
    // Intl.DateTimeFormat directly before writing this assertion, not
    // assumed from the UTC offset alone.
    const instant = new Date('2026-08-31T05:30:00Z');
    expect(isoWeekSlugForInstant(instant, 'America/Denver')).toBe('2026-w35');
    expect(isoWeekSlugForInstant(instant, 'America/Chicago')).toBe('2026-w36');
  });
});

describe('previousIsoWeekSlug', () => {
  it('steps back one week within the same ISO year', () => {
    // Verified independently via Python's date.isocalendar() before
    // writing this assertion: 2026-w35's Monday is 2026-08-24; 7 real days
    // earlier is 2026-08-17, which is week 34.
    expect(previousIsoWeekSlug('2026-w35')).toBe('2026-w34');
  });

  it('crosses a year boundary correctly (2027-w01 -> 2026-w53)', () => {
    expect(previousIsoWeekSlug('2027-w01')).toBe('2026-w53');
  });

  it('returns null for a malformed slug rather than guessing', () => {
    expect(previousIsoWeekSlug('not-a-slug')).toBeNull();
  });
});

describe('townFromHostname', () => {
  it('resolves broomfieldview.com to broomfield_co', () => {
    expect(townFromHostname('https://broomfieldview.com/this-week/')).toBe('broomfield_co');
  });

  it('resolves www.brookingsview.com to brookings_sd', () => {
    expect(townFromHostname('https://www.brookingsview.com/')).toBe('brookings_sd');
  });

  it('falls back to devFallback for an unknown hostname (e.g. localhost)', () => {
    expect(townFromHostname('http://localhost:8787/', 'moreno_valley_ca')).toBe('moreno_valley_ca');
  });

  it('returns null for an unknown hostname with no devFallback', () => {
    expect(townFromHostname('http://localhost:8787/')).toBeNull();
  });
});

describe('timezoneForTown', () => {
  it('returns each town\'s real IANA zone', () => {
    expect(timezoneForTown('broomfield_co')).toBe('America/Denver');
    expect(timezoneForTown('brookings_sd')).toBe('America/Chicago');
    expect(timezoneForTown('moreno_valley_ca')).toBe('America/Los_Angeles');
  });

  it('falls back to Brookings\' zone for an unknown/null town', () => {
    expect(timezoneForTown(null)).toBe('America/Chicago');
  });
});

describe('resolveStaticGateRedirect', () => {
  // QA finding #6 (2026-10) -- mirrors each listed .astro page's own
  // Astro.redirect() condition exactly (verified by reading each file
  // directly, not re-derived).
  it('redirects a route unavailable for this town (sports for brookings_sd)', () => {
    expect(resolveStaticGateRedirect('/sports/', 'brookings_sd')).toEqual({ to: '/', status: 302 });
  });

  it('matches with or without a trailing slash', () => {
    expect(resolveStaticGateRedirect('/sports', 'brookings_sd')).toEqual({ to: '/', status: 302 });
  });

  it('returns null for a route this town actually serves (sports for moreno_valley_ca)', () => {
    expect(resolveStaticGateRedirect('/sports/', 'moreno_valley_ca')).toBeNull();
  });

  it('returns null for an unrelated path', () => {
    expect(resolveStaticGateRedirect('/events/', 'brookings_sd')).toBeNull();
  });

  it('returns null for a null/unknown town rather than guessing', () => {
    expect(resolveStaticGateRedirect('/sports/', null)).toBeNull();
  });

  it('every gate redirect is a 302 (retired sections are 410 instead, see isGoneSection)', () => {
    expect(resolveStaticGateRedirect('/jackrabbits/', 'moreno_valley_ca')).toEqual({ to: '/', status: 302 });
    expect(resolveStaticGateRedirect('/reviews/', 'moreno_valley_ca')).toBeNull();
  });

  it('closures only redirects for broomfield_co (the only town without Closure Watch configured)', () => {
    expect(resolveStaticGateRedirect('/closures/', 'broomfield_co')).toEqual({ to: '/', status: 302 });
    expect(resolveStaticGateRedirect('/closures/', 'brookings_sd')).toBeNull();
    expect(resolveStaticGateRedirect('/closures/', 'moreno_valley_ca')).toBeNull();
  });

  it('workplace-watch only redirects for brookings_sd (the only town without it)', () => {
    expect(resolveStaticGateRedirect('/workplace-watch/', 'brookings_sd')).toEqual({ to: '/', status: 302 });
    expect(resolveStaticGateRedirect('/workplace-watch/', 'moreno_valley_ca')).toBeNull();
    expect(resolveStaticGateRedirect('/workplace-watch/', 'broomfield_co')).toBeNull(); // 410 there instead (isGone, A3)
  });

  it('month only exists for moreno_valley_ca', () => {
    expect(resolveStaticGateRedirect('/month/', 'brookings_sd')).toEqual({ to: '/', status: 302 });
    expect(resolveStaticGateRedirect('/month/', 'broomfield_co')).toEqual({ to: '/', status: 302 });
    expect(resolveStaticGateRedirect('/month/', 'moreno_valley_ca')).toBeNull();
  });

  it('new-in-town redirects for every town (hasNewInTown is unset everywhere today)', () => {
    expect(resolveStaticGateRedirect('/new-in-town/', 'brookings_sd')).toEqual({ to: '/', status: 302 });
    expect(resolveStaticGateRedirect('/new-in-town/', 'moreno_valley_ca')).toEqual({ to: '/', status: 302 });
    expect(resolveStaticGateRedirect('/new-in-town/', 'broomfield_co')).toEqual({ to: '/', status: 302 });
  });

  it('vail-resorts is no gate redirect in any town (it is 410 everywhere, owner 3 dec (10) A3)', () => {
    for (const town of ['brookings_sd', 'moreno_valley_ca', 'broomfield_co', 'glasgow']) {
      expect(resolveStaticGateRedirect('/vail-resorts/', town), town).toBeNull();
    }
  });

  // glasgow-deploy failed 19-20 Nov (verify_stub_redirects: "/how-do-i/"): the Fas 3 hub (06802739) redirects in a town with no
  // answer pages, but Glasgow had no Worker entry. The Worker list must follow config/city-answers for every town.
  it('/how-do-i/ redirects exactly in the towns without answer pages', () => {
    for (const town of ['brookings_sd', 'moreno_valley_ca', 'broomfield_co', 'glasgow']) {
      const hasHub = answerPagesFor(town).length > 0;
      expect(resolveStaticGateRedirect('/how-do-i/', town), town).toEqual(hasHub ? null : { to: '/', status: 302 });
    }
    expect(answerPagesFor('glasgow')).toEqual([]);
  });

  // Fas 5 source 2 (2026-11-20): /projects/ is built only where siteConfig.capitalProjects is set; everywhere else the Worker
  // must answer its redirect stub with the 302 (verify_stub_redirects checks the built stubs against this).
  it('/projects/ redirects in every town without capitalProjects', () => {
    for (const town of ['brookings_sd', 'moreno_valley_ca', 'glasgow']) {
      expect(resolveStaticGateRedirect('/projects/', town), town).toEqual({ to: '/', status: 302 });
    }
    expect(resolveStaticGateRedirect('/projects/', 'broomfield_co')).toBeNull();
  });
});

describe('isGoneSection', () => {
  it('is true for each retired section in every town, with or without trailing slash', () => {
    for (const town of ['brookings_sd', 'moreno_valley_ca', 'broomfield_co', 'glasgow']) {
      for (const p of ['/recipes/', '/reviews/', '/columns/', '/editorials/']) {
        expect(isGoneSection(p, town)).toBe(true);
        expect(isGoneSection(p.slice(0, -1), town)).toBe(true);
      }
    }
  });

  it('is false for live pages, nested paths and an unknown town', () => {
    expect(isGoneSection('/events/', 'broomfield_co')).toBe(false);
    expect(isGoneSection('/recipes/x/', 'broomfield_co')).toBe(false);
    expect(isGoneSection('/recipes/', null)).toBe(false);
    expect(isGoneSection('/recipes/', 'unknown_town')).toBe(false);
  });
});

// Owner 3 dec (10), A1: an old Swedish-prefixed slug was a 301 to the English slug, which was 404 (a 301 -> 404 chain).
// Real rows from the stories table (slug, town in the comment). Every retired prefix now answers 410 directly.
describe('isGone (retired story prefixes, A1)', () => {
  const REAL_RETIRED_SLUGS = [
    'culture_essay-2026-07-26', // moreno_valley_ca
    'editorial-2026-07-21', // brookings_sd
    'kvick_essa-2026-07-25', // moreno_valley_ca
    'media_recension-2026-07-22', // brookings_sd
    'quick-essay-2026-10-03', // broomfield_co
    'recipe-2026-08-27', // broomfield_co
    'review-2026-10-07', // broomfield_co
    'science-column-2026-10-02', // broomfield_co
    'vardagsmiddag-2026-07-23', // brookings_sd
    'vetenskap_kronika-2026-07-24', // moreno_valley_ca
  ];
  it('answers 410 for every retired prefix in every town, with and without trailing slash', () => {
    for (const town of ['brookings_sd', 'moreno_valley_ca', 'broomfield_co', 'glasgow']) {
      for (const slug of REAL_RETIRED_SLUGS) {
        expect(isGone(`/s/${slug}/`, town), `${town} ${slug}`).toBe(true);
        expect(isGone(`/s/${slug}`, town), `${town} ${slug}`).toBe(true);
      }
    }
  });
  it('keeps the retired sections and leaves live story paths alone', () => {
    expect(isGone('/recipes/', 'brookings_sd')).toBe(true);
    expect(isGone('/s/meeting-2026-08-27-11040/', 'brookings_sd')).toBe(false);
    expect(isGone('/s/event-163864/', 'broomfield_co')).toBe(false);
    expect(isGone('/reviews-and-more/', 'brookings_sd')).toBe(false);
    expect(isGone('/s/recipe-2026-08-27/', null)).toBe(false);
  });
  it('the 301 layer for old prefixes is gone', () => {
    expect(existsSync(new URL('./content-slug-redirects.ts', import.meta.url))).toBe(false);
  });
});

// Owner 3 dec (10), A2: Home Sales answers 410 in every town. Before: Moreno served the pages (200 noindex) and a parcel the
// render window dropped got a 301 to /home-sales/; the other three towns answered /home-sales/ with a 302 to /.
// Real rows: property_sales id 2609 (15601 LASSELLE ST #10, MORENO VALLEY 92551, sale 2025-10-31) and the digests
// home-sales-digest-2024-01 / home-sales-digest-2026-12 (the first and last moreno_valley_ca rows).
describe('isGone (Home Sales, A2)', () => {
  const PATHS = [
    '/home-sales/', '/home-sales', '/home-sales/archive/', '/home-sales/zip/92551/', '/home-sales/15601-lasselle-st-10/',
    '/s/home-sales-digest-2024-01/', '/s/home-sales-digest-2026-12/',
  ];
  it('answers 410 in every town and no town redirects it any more', () => {
    for (const town of ['brookings_sd', 'moreno_valley_ca', 'broomfield_co', 'glasgow']) {
      for (const p of PATHS) expect(isGone(p, town), `${town} ${p}`).toBe(true);
      expect(resolveStaticGateRedirect('/home-sales/', town), town).toBeNull();
    }
  });
  it('does not catch a path that only starts with the same letters', () => {
    expect(isGone('/home-salesx/', 'moreno_valley_ca')).toBe(false);
  });
});

// Owner 27 Dec 2026. Real rows: the first and the last of the 11 moreno_valley_ca recaps.
describe("weekly sports recaps from MLB's data", () => {
  it('answer 410, and /sports/ stays', () => {
    for (const p of ['/s/sports-digest-2026-w32/', '/s/sports-digest-2026-w42']) expect(isGone(p, 'moreno_valley_ca'), p).toBe(true);
    expect(isGone('/sports/', 'moreno_valley_ca')).toBe(false);
    expect(resolveStaticGateRedirect('/sports/', 'moreno_valley_ca')).toBeNull();
  });
});

// Owner 3 dec (10), A3. Before: Broomfield's /workplace-watch/ and its 12 digests answered 200 noindex, Moreno's 25 digests
// 200 noindex, /vail-resorts/ 200 noindex in Broomfield and a 302 elsewhere. Real rows (stories, source_type
// workplace_watch_digest): broomfield_co workplace-watch-ball-corporation-2026-09 .. workplace-watch-vail-resorts-2026-12,
// moreno_valley_ca workplace-watch-aldi-2026-08 .. workplace-watch-skechers-2026-12.
describe('Worker Pulse and Vail Resorts (A3)', () => {
  it('Broomfield: the page and every digest answer 410', () => {
    for (const p of ['/workplace-watch/', '/workplace-watch', '/s/workplace-watch-ball-corporation-2026-09/', '/s/workplace-watch-vail-resorts-2026-12/']) {
      expect(isGone(p, 'broomfield_co'), p).toBe(true);
      expect(resolveRetiredDigestRedirect(p, 'broomfield_co'), p).toBeNull();
    }
  });
  it('Moreno Valley: the page stays, every digest is a 301 to it', () => {
    expect(isGone('/workplace-watch/', 'moreno_valley_ca')).toBe(false);
    expect(resolveRetiredDigestRedirect('/workplace-watch/', 'moreno_valley_ca')).toBeNull();
    for (const slug of ['workplace-watch-aldi-2026-08', 'workplace-watch-skechers-2026-12']) {
      expect(resolveRetiredDigestRedirect(`/s/${slug}/`, 'moreno_valley_ca')).toBe('/workplace-watch/');
      expect(isGone(`/s/${slug}/`, 'moreno_valley_ca')).toBe(false);
    }
  });
  it('/vail-resorts/ answers 410 in every town', () => {
    for (const town of ['brookings_sd', 'moreno_valley_ca', 'broomfield_co', 'glasgow']) {
      expect(isGone('/vail-resorts/', town), town).toBe(true);
      expect(isGone('/vail-resorts', town), town).toBe(true);
    }
  });
});

// Owner 4 dec (1), point 3: Adzuna off in every town. Before: /jobs/ and /jobs/category/<slug>/ answered 200 (noindex) in
// Brookings, Moreno Valley and Broomfield, and Glasgow's /jobs/ was a 302 to /. The category slugs are two of the parser's own
// categories (scrapers/parsers/jobs_v1.py: "Warehouse & Logistics", "Healthcare & Nursing"), slugified as lib/jobs.ts did.
describe('/jobs/ (owner 4 dec (1))', () => {
  it('answers 410 in every town, the hub and every category page, and no town redirects it', () => {
    for (const town of ['brookings_sd', 'moreno_valley_ca', 'broomfield_co', 'glasgow']) {
      for (const p of ['/jobs/', '/jobs', '/jobs/category/warehouse-logistics/', '/jobs/category/healthcare-nursing/']) {
        expect(isGone(p, town), `${town} ${p}`).toBe(true);
      }
      expect(resolveStaticGateRedirect('/jobs/', town), town).toBeNull();
    }
  });
  it('does not catch a path that only starts with the same letters', () => {
    expect(isGone('/jobsite/', 'brookings_sd')).toBe(false);
  });
});

describe('resolveWhatsOnDetailRedirect (SPEC Fas 13a)', () => {
  // A real detail path from the Brookings build of 2026-11-16 (Casey Donahew, Ticketmaster id Z7r9jZ1A7q3eb), before the pages were removed.
  it('sends an old Ticketmaster detail address to the listing, with or without the trailing slash', () => {
    expect(resolveWhatsOnDetailRedirect('/whats-on/casey-donahew-Z7r9jZ1A7q3eb/')).toBe('/whats-on/');
    expect(resolveWhatsOnDetailRedirect('/whats-on/casey-donahew-Z7r9jZ1A7q3eb')).toBe('/whats-on/');
  });
  it('leaves the listing itself and anything deeper alone', () => {
    expect(resolveWhatsOnDetailRedirect('/whats-on/')).toBeNull();
    expect(resolveWhatsOnDetailRedirect('/whats-on')).toBeNull();
    expect(resolveWhatsOnDetailRedirect('/whats-on/a/b/')).toBeNull();
    expect(resolveWhatsOnDetailRedirect('/events/')).toBeNull();
  });
});

describe('contact-form sender per site (owner 19 Dec 2026)', () => {
  it('the three US sites are unchanged: "Contact form" from their own verified domains', () => {
    expect(contactFrom('brookings_sd')).toBe('Contact form <contact@brookingsview.com>');
    expect(contactFrom('moreno_valley_ca')).toBe('Contact form <contact@morenovalleyview.com>');
    expect(contactFrom('broomfield_co')).toBe('Contact form <contact@broomfieldview.com>');
  });
  it('Chicago and Glasgow send from the verified broomfieldview.com under their own site name (their domains are not verified)', () => {
    expect(contactFrom('chicago_il')).toBe('The Chicago View contact form <contact@broomfieldview.com>');
    expect(contactFrom('glasgow')).toBe('Glasgow Loop contact form <contact@broomfieldview.com>');
  });
  it('every town has a sender (no town falls through to undefined)', () => {
    expect(contactFrom('greater_manchester')).toBe('Manchester View contact form <contact@broomfieldview.com>'); // owner 20 Dec 2026
    expect(Object.keys(TOWN_CONTACT_SENDER).sort()).toEqual(['brookings_sd', 'broomfield_co', 'chicago_il', 'glasgow', 'greater_manchester', 'moreno_valley_ca']);
  });
});
