/** Designrunda d (owner 2026-12-03): the meeting pages as digest + one featured card + compact rows, every town.
 *  - /city-hall/: the next meeting stays the full MeetingCard; the rest are grouped by week (Monday first, "Week of Mon, Dec 7"),
 *    each week opening with a digest ("3 meetings · 1 council · agenda out for 2"), then one compact row per meeting: organ, date,
 *    time, chips for agenda / minutes / summary, and the agenda titles behind a tap.
 *  - /city-hall/archive/ and "Recent meetings": month by month, compact rows from the meeting stories, with the organ and the
 *    agenda/minutes links of the meeting row the story is about, and a month digest ("8 meetings · 3 council · minutes for 5").
 *  No relative words at build ("this week" would go stale): the week is named by its Monday. Pure and DB-free. */
import { formatYmd, meetingWhen, normalizeBody, type MeetingView, type MeetingsTownConfig, type Tone } from './meetings-view';

export interface RowChip { label: string; href: string; external: boolean }

export interface MeetingRowData {
  /** Anchor id ("meeting-123": the front page links to /city-hall/#meeting-123). */
  id: string | null;
  href: string | null;
  organ: string;
  pills: { text: string; tone: 'neutral' | 'warn' | 'alert' }[];
  /** "Dec 14" / "14 Dec" */
  day: string;
  /** "Mon" */
  weekday: string;
  time: string | null;
  location: string | null;
  /** "Written public comment deadline: Fri, Dec 18, 9:00 AM" (MeetingView.commentDeadline), else null */
  deadline?: string | null;
  chips: RowChip[];
  /** Agenda titles, verbatim (behind a tap). */
  items: string[];
  /** For the organ filter and the browser's "over" check (MeetingsUpcoming's script). */
  organKey: string | null;
  ymd: string | null;
  endMs: number | null;
}

function dayParts(ymd: string, locale: 'us' | 'gb'): { day: string; weekday: string } {
  const label = formatYmd(ymd, false, locale); // "Tue, Nov 10" / "Tue 10 Nov"
  const [weekday, ...rest] = label.replace(',', '').split(' ');
  return { weekday, day: rest.join(' ') };
}

const isPdf = (u: string) => /\.pdf(\?|$)/i.test(u);

/** An upcoming meeting as a compact row. The portal link stands in for an agenda only where the card would offer it (MeetingCard). */
export function upcomingRow(m: MeetingView, locale: 'us' | 'gb', portal: { href: string; label: string } | null, summaryHref: (slug: string) => string): MeetingRowData {
  const pills: MeetingRowData['pills'] = [];
  if (m.quorumNotice) pills.push({ text: 'Quorum notice', tone: 'neutral' });
  else if (m.typeLabel) pills.push({ text: m.typeLabel, tone: 'neutral' });
  if (m.cancelled) pills.push({ text: 'Cancelled', tone: 'alert' });
  else if (m.postponed) pills.push({ text: 'Postponed', tone: 'warn' });
  const chips: RowChip[] = [];
  if (m.agendaUrl) chips.push({ label: isPdf(m.agendaUrl) ? 'Agenda (PDF)' : 'Agenda', href: m.agendaUrl, external: true });
  else if (portal && !m.closed && m.items.length > 0) chips.push({ label: portal.label, href: portal.href, external: true });
  if (m.minutesUrl) chips.push({ label: 'Minutes', href: m.minutesUrl, external: true });
  if (m.meetingPage) chips.push({ label: m.meetingPage.label, href: m.meetingPage.href, external: true });
  if (m.storySlug) chips.push({ label: 'Summary', href: summaryHref(m.storySlug), external: false });
  return {
    id: `meeting-${m.id}`, href: null, organ: m.bodyLabel, pills, ...dayParts(m.ymd, locale), time: m.time, location: m.location,
    deadline: m.commentDeadline ? `Written public comment deadline: ${m.commentDeadline}` : null, chips, items: m.items, organKey: m.chipLabel, ymd: m.ymd, endMs: m.startMs != null ? m.startMs + 3 * 3_600_000 : null,
  };
}

export interface MeetingWeek { start: string; label: string; digest: string | null; meetings: MeetingView[] }

/** The Monday of the week a "YYYY-MM-DD" falls in. */
export function mondayOf(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
  return t.toISOString().slice(0, 10);
}

/** "3 meetings · 1 council · agenda out for 2 · 1 cancelled". Council only when the week mixes organs; agenda out = a meeting that
 *  will take place and has an agenda link or agenda lines. null for a week of one meeting (the row says it all). */
export function weekDigest(ms: MeetingView[], cfg: MeetingsTownConfig | null = null): string | null {
  if (ms.length < 2) return null;
  const parts = [`${ms.length} meetings`];
  const council = ms.filter((m) => isCouncil(m.bodyKey, m.tone, cfg)).length;
  if (council > 0 && council < ms.length) parts.push(`${council} council`);
  const agenda = ms.filter((m) => !m.cancelled && !m.postponed && !m.quorumNotice && !m.closed && (m.agendaUrl || m.items.length > 0)).length;
  if (agenda > 0) parts.push(`agenda out for ${agenda}`);
  const cancelled = ms.filter((m) => m.cancelled).length;
  if (cancelled > 0) parts.push(`${cancelled} cancelled`);
  return parts.join(' · ');
}

/** "council" in a digest: the town's digestCouncil organs, else every organ with tone 'council'. */
export function isCouncil(key: string, tone: Tone, cfg: MeetingsTownConfig | null): boolean {
  return cfg?.digestCouncil ? cfg.digestCouncil.includes(key) : tone === 'council';
}

/** Meetings grouped by week, soonest first, in the order given. */
export function meetingWeeks(ms: MeetingView[], cfg: MeetingsTownConfig): MeetingWeek[] {
  const locale = cfg.locale;
  const byWeek = new Map<string, MeetingView[]>();
  for (const m of ms) {
    const k = mondayOf(m.ymd);
    if (!byWeek.has(k)) byWeek.set(k, []);
    byWeek.get(k)!.push(m);
  }
  return [...byWeek.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([start, list]) => ({
    start, label: `Week of ${formatYmd(start, false, locale)}`, digest: weekDigest(list, cfg), meetings: list,
  }));
}

/** The meeting row a story is about (stories.meeting_id), for the archive. */
export interface StoryMeeting { body: string | null; meeting_date: string | Date; agenda_url: string | null; minutes_url: string | null; raw_data: Record<string, any> | null }

export interface ArchiveStory { slug: string; title: string; source_type: string; occurs_at: string | Date | null }

export interface ArchiveRow extends MeetingRowData { council: boolean; hasMinutes: boolean }

/** A meeting story as a compact archive row: the organ, date, time and links of its meeting row when it has one, else the story's
 *  own title and date. `href` is the story page (null when the story is withheld, lib/ai-text.ts linkTarget). */
export function archiveRow(
  s: ArchiveStory, href: string | null, meeting: StoryMeeting | null, cfg: MeetingsTownConfig | null, tz: string, hasTime: boolean,
  dayKey: string | null,
): ArchiveRow {
  const locale = cfg?.locale ?? 'us';
  const when = meeting ? meetingWhen({ id: 0, ...meeting }, tz, hasTime, locale) : null;
  const ymd = when?.ymd ?? dayKey;
  const body = meeting && cfg ? normalizeBody(meeting.body, cfg) : null;
  const chips: RowChip[] = [];
  if (meeting?.agenda_url) chips.push({ label: isPdf(meeting.agenda_url) ? 'Agenda (PDF)' : 'Agenda', href: meeting.agenda_url, external: true });
  if (meeting?.minutes_url) chips.push({ label: 'Minutes', href: meeting.minutes_url, external: true });
  const pills: MeetingRowData['pills'] = [];
  if (body?.type) pills.push({ text: body.type, tone: 'neutral' });
  if (s.source_type === 'meeting_followup') pills.push({ text: 'Follow-up', tone: 'neutral' });
  return {
    id: null, href, organ: body?.label ?? s.title, pills, ...(ymd ? dayParts(ymd, locale) : { day: 'Undated', weekday: '' }),
    time: when?.time ?? null, location: null, chips, items: [], organKey: null, ymd, endMs: null,
    council: body ? isCouncil(body.key, body.tone, cfg) : false, hasMinutes: !!meeting?.minutes_url,
  };
}

/** "8 meetings · 3 council · minutes for 5" for a month of the archive; null for a month of one row. */
export function monthDigest(rows: ArchiveRow[]): string | null {
  if (rows.length < 2) return null;
  const parts = [`${rows.length} meetings`];
  const council = rows.filter((r) => r.council).length;
  if (council > 0 && council < rows.length) parts.push(`${council} council`);
  const minutes = rows.filter((r) => r.hasMinutes).length;
  if (minutes > 0) parts.push(`minutes for ${minutes}`);
  return parts.join(' · ');
}
