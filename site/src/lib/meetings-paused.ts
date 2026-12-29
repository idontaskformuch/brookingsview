/** /city-hall/ while the council meetings source is paused (owner 2026-12-18: Brookings city_meetings, Legistar answered 403).
 *  The meeting list stops updating, so the page says when it was last updated and links to the City's own calendar. The link is
 *  link-only: it is never fetched (CLAUDE.md 13). Nothing is shown while the source runs, and the date only when a successful
 *  read exists (scrape_runs, db.getLastOkRun). */
export interface PausedMeetingsNotice {
  /** The City's own public meeting calendar. */
  href: string;
  /** "December 5, 2026" in the town's zone, or null when no successful read is known. */
  lastUpdated: string | null;
}

/** The public calendar for a council source's platform: Legistar's own Calendar.aspx, else the source's base_url. */
export function publicCalendarUrl(block: any): string | null {
  const base = typeof block?.base_url === 'string' ? block.base_url.replace(/\/+$/, '') : '';
  if (!base) return null;
  return block.type === 'legistar' ? `${base}/Calendar.aspx` : base;
}

export function pausedMeetingsNotice(config: any, lastOkFinishedAt: string | Date | null, timezone: string): PausedMeetingsNotice | null {
  const block = config?.data_sources?.city_meetings;
  if (!block || block.enabled !== true || !block.paused) return null;
  const href = publicCalendarUrl(block);
  if (!href) return null;
  const when = lastOkFinishedAt ? new Date(lastOkFinishedAt) : null;
  const lastUpdated = when && !Number.isNaN(when.getTime())
    ? new Intl.DateTimeFormat('en-US', { timeZone: timezone, month: 'long', day: 'numeric', year: 'numeric' }).format(when)
    : null;
  return { href, lastUpdated };
}

/** Only the paused source stopped: the county's meetings on the same page are still read, so the sentence names whose meetings the date is about
 *  (owner 29 Dec 2026: "Our meeting list was last updated" read as if the county's were old too). */
export function lastUpdatedSentence(authority: string, lastUpdated: string): string {
  return `${authority} meetings were last updated ${lastUpdated}.`;
}
