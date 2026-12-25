import { describe, expect, it } from 'vitest';
import {
  dayRange, monthYear, tonightTitle, tonightDescription, weekendTitle, weekendDescription, whatsOnTitle, whatsOnDescription, topVenues,
  gigsTitle, gigsHeading, gigsDescription, thisWeekTitle, eveningLinks, gigsLinkLabel, inTownRows, cityShowsTitle, EVENING_TITLE_MAX,
} from './evening-meta';
import { DESCRIPTION_MAX } from './meta-description';
import { localDayNumber } from './local-day';
import type { EveningGroup } from './evening-items';

/** Real rows from Glasgow's /tonight/ build of 2026-12-04 (baseline build before this change; ids as the page's data-id). Venue = the
 *  part of the row's meta line before " · " (the area). */
const ROWS: { id: string; title: string; venue: string; group: EveningGroup }[] = [
  { id: 'tm:1AUZk8UGkdelg2u', title: 'Jools Holland and His Rhythm and Blues Orchestra Autumn Tour 2026', venue: 'SEC Armadillo', group: 'Live music' },
  { id: 'tm:17GOv0G61sDmZNU', title: 'Pa Sheehy', venue: 'McChuills', group: 'Live music' },
  { id: 'tm:1AUZko9GkemsdmC', title: 'The Highstool Prophets', venue: 'Barrowland Ballroom', group: 'Live music' },
  { id: 'tm:G5dzZbMNVGywm', title: 'The Proclaimers', venue: 'O2 Academy Glasgow', group: 'Live music' },
  { id: 'tm:G5dzZ_Alru7Mm', title: 'Dayseeker', venue: 'O2 Academy Glasgow', group: 'Live music' },
  { id: 'reg:SWG3|Strictly Bangerz Indoor Festival Takeover|2026-12-04', title: 'Strictly Bangerz Indoor Festival Takeover', venue: 'SWG3', group: 'Live music' },
  { id: 'reg:SWG3|Noise Complaint! presents: BELLAROSA, CLO, LILY|2026-12-05', title: 'Noise Complaint! presents: BELLAROSA, CLO, LILY', venue: 'SWG3', group: 'Live music' },
  { id: 'reg:The Stand Comedy Club|The Friday Show|2026-12-04', title: 'The Friday Show', venue: 'The Stand Comedy Club', group: 'Comedy & shows' },
  { id: 'reg:The Stand Comedy Club|W.I.P.lash|2026-12-04', title: 'W.I.P.lash', venue: 'The Stand Comedy Club', group: 'Comedy & shows' },
  { id: 'reg:Citizens Theatre|Cinderella|2026-12-04', title: 'Cinderella', venue: 'Citizens Theatre', group: 'Comedy & shows' },
  { id: 'tm:1AUZk4VGkdtnCYC', title: 'Glasgow Warriors v Benetton Rugby', venue: 'Scotstoun Stadium', group: 'Sport' },
];

// 2026-12-04 (a Friday) as a local day number.
const FRI_4_DEC = Date.UTC(2026, 11, 4) / 86_400_000;
const WEEKDAYS = /\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|today)\b/i;

describe('dayRange / monthYear', () => {
  it('gb puts the day first, us the month; across a month both names', () => {
    expect(dayRange(FRI_4_DEC, FRI_4_DEC + 2, 'gb')).toBe('4–6 Dec');
    expect(dayRange(FRI_4_DEC, FRI_4_DEC + 2, 'us')).toBe('Dec 4–6');
    const fri30Oct = Date.UTC(2026, 9, 30) / 86_400_000;
    expect(dayRange(fri30Oct, fri30Oct + 2, 'gb')).toBe('30 Oct–1 Nov');
    expect(dayRange(fri30Oct, fri30Oct + 2, 'us')).toBe('Oct 30–Nov 1');
    expect(monthYear(FRI_4_DEC)).toBe('December 2026');
  });
});

describe('/whats-on/ in Chicago: the month in the title is the city\'s own (owner 25 Dec 2026)', () => {
  const at = (iso: string) => cityShowsTitle('Chicago', localDayNumber(new Date(iso), 'America/Chicago'), 'The Chicago View');
  it('December until midnight in Chicago on 31 Dec, then January 2027', () => {
    expect(at('2026-12-25T18:00:00Z')).toContain('Concerts and shows in Chicago, December 2026');
    expect(at('2027-01-01T05:59:00Z')).toContain('December 2026');
    expect(at('2027-01-01T06:00:00Z')).toContain('Concerts and shows in Chicago, January 2027');
  });
});

describe('topVenues', () => {
  it('ranks venues by their number of rows in the group, ties by name', () => {
    expect(topVenues(ROWS, 3, ['Live music'])).toEqual(['O2 Academy Glasgow', 'SWG3', 'Barrowland Ballroom']);
    expect(topVenues(ROWS, 1, ['Comedy & shows'])).toEqual(['The Stand Comedy Club']);
  });
});

describe('inTownRows (QA logic.meta-venue-in-town, battery 2026-12-04)', () => {
  // Real Glasgow rows; the ONE changed field per row is named. Before the fix Moreno Valley's meta read "Tonight in Moreno Valley: live music
  // at Yaamava Theater and Morongo Casino Resort and Spa" (venues 20-40 miles away in another city).
  const base = { distanceMiles: null as number | null, venueCity: null as string | null };
  const o2 = { ...ROWS[3], ...base };
  const swg3 = { ...ROWS[5], ...base };
  const otherCity = { ...ROWS[4], ...base, venueCity: 'Highland' }; // changed: venueCity
  const far = { ...ROWS[2], ...base, distanceMiles: 25 }; // changed: distanceMiles
  const sameCity = { ...ROWS[1], ...base, venueCity: 'Glasgow' }; // changed: venueCity = the town
  it('keeps rows in the town, drops a venue in another city or beyond 5 miles', () => {
    expect(inTownRows([o2, swg3, otherCity, far, sameCity], 'Glasgow').map((r) => r.venue)).toEqual(['O2 Academy Glasgow', 'SWG3', 'McChuills']);
  });
  it('a description never names the dropped venues', () => {
    const d = tonightDescription('Glasgow', 'gb', inTownRows([otherCity, far, otherCity], 'Glasgow'));
    expect(d).not.toMatch(/O2 Academy|Barrowland/);
  });
});

describe('/tonight/ (owner 4 dec 2026: no count, no date in title or description)', () => {
  it('Glasgow: the owner\'s title', () => {
    const t = tonightTitle('Glasgow', 'gb', 'Glasgow Loop');
    expect(t).toBe("What's on in Glasgow tonight: gigs, comedy and theatre");
    expect(t.length).toBeLessThanOrEqual(EVENING_TITLE_MAX);
  });

  it('US wording; over 60 characters "theater" is dropped', () => {
    expect(tonightTitle('Broomfield', 'us', 'Broomfield View')).toBe("What's on in Broomfield tonight: live music and comedy");
    expect(tonightTitle('Moreno Valley', 'us', 'Moreno Valley View')).toBe("What's on in Moreno Valley tonight: live music and comedy");
  });

  it('names the venues with the most rows, never a number or a weekday', () => {
    const d = tonightDescription('Glasgow', 'gb', ROWS);
    expect(d).toBe('Tonight in Glasgow: gigs at O2 Academy Glasgow, SWG3 and Barrowland Ballroom; comedy at The Stand Comedy Club. Start times and venues for each.');
    expect(d.length).toBeLessThanOrEqual(DESCRIPTION_MAX);
    // venue names may hold digits ("O2", "SWG3"); a count may not
    expect(d).not.toMatch(/\b\d+\s+(things?|listings?|events?|gigs?|shows?)\b/i);
    expect(d).not.toMatch(WEEKDAYS);
  });

  it('with no rows: a fixed sentence', () => {
    expect(tonightDescription('Glasgow', 'gb', [])).toBe('Things to do in Glasgow tonight: gigs, comedy, quiz nights and more, with start times and venues for each.');
  });
});

describe('/this-weekend/', () => {
  it('title carries the weekend\'s dates (Friday 4 Dec 2026: 4–6 Dec)', () => {
    expect(weekendTitle('Glasgow', FRI_4_DEC, 'gb', 'Glasgow Loop')).toBe("What's on in Glasgow this weekend (4–6 Dec) | Glasgow Loop");
    expect(weekendTitle('Moreno Valley', FRI_4_DEC, 'us', 'Moreno Valley View')).toBe("What's on in Moreno Valley this weekend (Dec 4–6)");
  });

  it('description: the dates and venues, no count', () => {
    const d = weekendDescription('Glasgow', FRI_4_DEC, 'gb', ROWS);
    expect(d).toBe('Things to do in Glasgow this weekend, 4–6 Dec: gigs at O2 Academy Glasgow, SWG3 and Barrowland Ballroom, plus comedy, markets and family events.');
    expect(d.length).toBeLessThanOrEqual(DESCRIPTION_MAX);
  });
});

describe('/this-week/ (current week)', () => {
  it('"This week in <town>, <Mon–Sun>" (week 2026-w49: Monday 30 Nov to Sunday 6 Dec)', () => {
    const mon30Nov = Date.UTC(2026, 10, 30) / 86_400_000;
    expect(thisWeekTitle('Glasgow', mon30Nov, 'gb', 'Glasgow Loop')).toBe('This week in Glasgow, 30 Nov–6 Dec | Glasgow Loop');
    expect(thisWeekTitle('Brookings', mon30Nov, 'us', 'Brookings View')).toBe('This week in Brookings, Nov 30–Dec 6 | Brookings View');
  });
});

describe('/whats-on/', () => {
  it('"Events in <town>" with the month and year; venues named while they fit; no count', () => {
    expect(whatsOnTitle('Glasgow', FRI_4_DEC, 'Glasgow Loop')).toBe('Events in Glasgow: concerts & shows, December 2026');
    const d = whatsOnDescription('Glasgow', FRI_4_DEC, 'gb', ['O2 Academy Glasgow', 'SWG3', 'Barrowland Ballroom'], 75);
    expect(d).toBe('Events in Glasgow in December 2026: concerts, theatre and touring shows at O2 Academy Glasgow and SWG3, within 75 miles, with dates and venues.');
    expect(d.length).toBeLessThanOrEqual(DESCRIPTION_MAX);
  });
});

describe('front-page links (ctr point 5)', () => {
  it('link texts match the searches; each link only where its page is live/built', () => {
    expect(eveningLinks('Glasgow', 'gb', { evening: true, gigs: true })).toEqual([
      { href: '/tonight/', label: "What's on in Glasgow tonight" },
      { href: '/this-weekend/', label: 'Things to do in Glasgow this weekend' },
      { href: '/gigs/', label: 'Gigs in Glasgow' },
    ]);
    expect(eveningLinks('Broomfield', 'us', { evening: true, gigs: false }).map((l) => l.href)).toEqual(['/tonight/', '/this-weekend/']);
    expect(eveningLinks('Brookings', 'us', { evening: false, gigs: false })).toEqual([]);
    expect(gigsLinkLabel('Broomfield', 'us')).toBe('gigs in Broomfield & nearby');
  });
});

describe('/gigs/', () => {
  it('title and description within the limits, venues from the Live music rows only', () => {
    expect(gigsTitle('Glasgow', 'gb', 'Glasgow Loop').length).toBeLessThanOrEqual(EVENING_TITLE_MAX);
    // owner 5 dec p3
    expect(gigsTitle('Broomfield', 'us', 'Broomfield View')).toBe('Gigs in Broomfield & nearby | Broomfield View');
    expect(gigsHeading('Broomfield', 'us')).toBe('Gigs in Broomfield & nearby');
    const d = gigsDescription('Glasgow', 'gb', ROWS);
    expect(d.length).toBeLessThanOrEqual(DESCRIPTION_MAX);
    expect(d).toContain('O2 Academy Glasgow');
    expect(d).not.toContain('The Stand Comedy Club');
  });
});
