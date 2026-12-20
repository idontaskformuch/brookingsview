/** Per-town configuration of the /city-hall/ meetings page (.claude/standards.md, Meetings). The layout code never branches on a town: everything
 *  that differs is here. A town is on the structured page only when it has an entry.
 *
 *  BODIES: exact match on the source's own organ string (whitespace collapsed). An organ that is not listed falls back to its own name, so a new
 *  body shows up rather than vanishing; the QA check "unknown organ in the database" (qa/checks.json) lists them. Different organs are never
 *  merged. Last full check against the database: 2026-11-05 (Brookings 134 rows, Broomfield 40, Moreno Valley 36, Glasgow 58). */
import type { BodyInfo, MeetingsTownConfig } from '../lib/meetings-view';
import { GLASGOW_MEETINGS } from './gb/meetings-glasgow';
import { MANCHESTER_MEETINGS } from './gb/meetings-greater-manchester';

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/* ------------------------------------------------------------ Brookings */

const BROOKINGS_BODIES: Record<string, BodyInfo> = {
  'City Council': { key: 'city-council', label: 'City Council', tone: 'council' },
  'Commission': { key: 'county-commission', label: 'County Commission', tone: 'council' },
  'Planning Commission': { key: 'planning-commission', label: 'Planning Commission', tone: 'planning' },
  'Planning & Zoning Commission': { key: 'county-planning-zoning', label: 'County Planning & Zoning Commission', tone: 'planning' },
  'Joint Board of Adjustment': { key: 'joint-board-of-adjustment', label: 'Joint Board of Adjustment', tone: 'planning' },
  'Brookings County/City of Brookings Joint Board of Adjustment': { key: 'joint-board-of-adjustment', label: 'Joint Board of Adjustment', tone: 'planning' },
  'Brookings Historic Preservation Commission': { key: 'historic-preservation', label: 'Historic Preservation Commission', tone: 'planning' },
  'Utility Board': { key: 'utility-board', label: 'Utility Board', tone: 'utilities' },
  'Airport Board': { key: 'airport-board', label: 'Airport Board', tone: 'other' },
  'Brookings Disability Awareness Committee': { key: 'disability-awareness', label: 'Disability Awareness Committee', tone: 'other' },
  'Brookings Health System Board of Trustees': { key: 'health-system-board', label: 'Health System Board of Trustees', tone: 'other' },
  'Brookings Public Arts Commission': { key: 'public-arts', label: 'Public Arts Commission', tone: 'other' },
  'Dacotah Bank Center Advisory Board': { key: 'dacotah-bank-center', label: 'Dacotah Bank Center Advisory Board', tone: 'other' },
  'East Central Communications Council (E-911)': { key: 'e911', label: 'East Central Communications Council (E-911)', tone: 'other' },
  'Human Rights Commission': { key: 'human-rights', label: 'Human Rights Commission', tone: 'other' },
  'Library Board': { key: 'library-board', label: 'Library Board', tone: 'other' },
  'Park & Recreation Advisory Board': { key: 'park-rec-board', label: 'Park & Recreation Advisory Board', tone: 'other' },
  'Sustainability Council': { key: 'sustainability-council', label: 'Sustainability Council', tone: 'other' },
  // Added 2026-11-05: in the database but missing from this table (they fell back to their own name, tone other).
  'Brookings County 765kV Transmission Line Advisory Committee': { key: 'county-transmission-line-advisory', label: 'County 765kV Transmission Line Advisory Committee', tone: 'other' },
  'Brookings County Housing & Redevelopment Commission': { key: 'county-housing-redevelopment', label: 'County Housing & Redevelopment Commission', tone: 'other' },
  'Brookings County Outdoor Adventure Center Advisory Board': { key: 'county-outdoor-adventure-center', label: 'County Outdoor Adventure Center Advisory Board', tone: 'other' },
  'Weed & Pest Board': { key: 'weed-pest-board', label: 'Weed & Pest Board', tone: 'other' },
  'Extension Board': { key: 'extension-board', label: 'Extension Board', tone: 'other' },
  'Local Emergency Planning Committee': { key: 'local-emergency-planning', label: 'Local Emergency Planning Committee', tone: 'other' },
};

/* ------------------------------------------------------------ Broomfield */

// AgendaLink names the meeting type, not the organ: every row is the City Council. One organ plus a type label.
const council = (type: string, closed = false): BodyInfo => ({ key: 'city-council', label: 'City Council', tone: 'council', type, ...(closed ? { closed: true } : {}) });
const BROOMFIELD_BODIES: Record<string, BodyInfo> = {
  'City Council Regular Meeting': council('Regular'),
  'City Council Study Session': council('Study session'),
  'City Council Special Meeting': council('Special'),
  'City Council Executive Session': council('Executive session', true),
  'City Council Transition Meeting': council('Transition'),
  'City Council Workshop': council('Workshop'),
};

/* --------------------------------------------------------- Moreno Valley */

const MORENO_BODIES: Record<string, BodyInfo> = {
  'City Council Regular Meeting': council('Regular'),
  'Closed Session City Council Meeting': council('Closed session', true),
  'Study Session City Council Meeting': council('Study session'),
  'City Council Special Meeting': council('Special'),
  'Planning Commission': { key: 'planning-commission', label: 'Planning Commission', tone: 'planning' },
};

/* --------------------------------------------------------------- Chicago */

// The organ strings the City Clerk's eLMS API used Sep-Dec 2026 (evidence .claude/evidence/chicago-c0/clerk-elms-meeting.json, 100 rows),
// verbatim; a new committee falls back to its own name (QA meetings.unknown-organ lists it).
const chicagoCommittee = (name: string, tone: BodyInfo['tone'] = 'other'): [string, BodyInfo] => [name, { key: slug(name), label: name, tone }];
const CHICAGO_BODIES: Record<string, BodyInfo> = Object.fromEntries([
  ['City Council', { key: 'city-council', label: 'City Council', tone: 'council' }],
  chicagoCommittee('Committee on Zoning, Landmarks and Building Standards', 'planning'),
  ...[
    'Committee on Aviation', 'Committee on Budget and Government Operations', 'Committee on Contracting Oversight and Equity',
    'Committee on Economic, Capital and Technology Development', 'Committee on Education and Child Development',
    'Committee on Environmental Protection and Energy', 'Committee on Ethics and Government Oversight', 'Committee on Finance',
    'Committee on Health and Human Relations', 'Committee on Housing and Real Estate', 'Committee on Immigrant and Refugee Rights',
    'Committee on License and Consumer Protection', 'Committee on Pedestrian and Traffic Safety', 'Committee on Police and Fire',
    'Committee on Public Safety', 'Committee on Special Events, Cultural Affairs and Recreation', 'Committee on Transportation and Public Way',
    'Committee on Workforce Development', 'Joint Committee: License and Consumer Protection; Workforce Development',
    'Joint Committee: Public Safety; Police and Fire',
  ].map((n) => chicagoCommittee(n)),
]);

/* ---------------------------------------------------------------- towns */

export const MEETINGS_TOWNS: Record<string, MeetingsTownConfig> = {
  brookings_sd: {
    bodies: BROOKINGS_BODIES,
    hidden: [],
    groupRules: [],
    collapsedGroups: [],
    topicLabels: true,
    locale: 'us',
    comment: { href: '/how-city-council-works/', bodyKeys: ['city-council'] },
    place: { locality: 'Brookings', region: 'SD', country: 'US' },
    authority: 'City of Brookings',
    portal: null,
    extraLinks: [
      { lead: 'New to following the council?', href: '/how-city-council-works/', label: 'How it works, how to watch and how to speak →' },
      { lead: 'Garbage, recycling and yard waste:', href: '/trash-recycling/', label: 'pickup days and what goes where →' },
    ],
  },
  broomfield_co: {
    bodies: BROOMFIELD_BODIES,
    hidden: [],
    groupRules: [],
    collapsedGroups: [],
    topicLabels: true,
    locale: 'us',
    comment: null,
    place: { locality: 'Broomfield', region: 'CO', country: 'US' },
    authority: 'City and County of Broomfield',
    // The city's own public page for council agendas (it points to the agenda portal). AgendaLink's own API only returns a sandbox host, which the
    // site never links (lib/sandbox-url.ts); verified 2026-11-05 with one read of this page.
    portal: { href: 'https://broomfield.org/4079/Broomfield-Council-Meetings', label: 'Council agendas on broomfield.org' },
    extraLinks: [],
  },
  moreno_valley_ca: {
    bodies: MORENO_BODIES,
    hidden: [],
    groupRules: [],
    collapsedGroups: [],
    topicLabels: true,
    locale: 'us',
    comment: null,
    place: { locality: 'Moreno Valley', region: 'CA', country: 'US' },
    authority: 'City of Moreno Valley',
    portal: { href: 'https://pub-morenovalley.escribemeetings.com/', label: 'Meetings and agendas on eSCRIBE' },
    extraLinks: [],
  },
  glasgow: GLASGOW_MEETINGS,
  // Chicago C3 (owner 19 Dec 2026): City Council + committees from the City Clerk's eLMS API (scrapers/parsers/chicago_elms_v1.py), LINK-ONLY:
  // each meeting links its own page on the clerk's site; agendas are never stored or shown. Portal = the clerk's public meetings page
  // (read 19 Dec, evidence .claude/evidence/chicago-c3-meetings/elms-meetings.html).
  chicago_il: {
    bodies: CHICAGO_BODIES,
    hidden: [],
    groupRules: [],
    collapsedGroups: [],
    topicLabels: true,
    locale: 'us',
    comment: null,
    place: { locality: 'Chicago', region: 'IL', country: 'US' },
    authority: 'City of Chicago',
    meetingPageLabel: "Meeting page on the City Clerk's site",
    portal: { href: 'https://chicityclerkelms.chicago.gov/Meetings/', label: "All meetings on the City Clerk's site" },
    extraLinks: [],
  },
  greater_manchester: MANCHESTER_MEETINGS,
};
