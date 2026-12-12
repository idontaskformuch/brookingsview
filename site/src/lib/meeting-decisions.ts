/** Phase 7, "Decisions" -- pure display logic for meeting_decisions rows,
 *  kept out of s/[slug].astro so it's unit-testable (same pattern as
 *  lib/event-jsonld.ts). See ai_pipeline/meeting_decisions_legistar.py's
 *  module docstring for how these rows are built and verified.
 */
import { calendarDayDiff } from './time';
import { STALE_PENDING_DAYS } from './constants';
export { STALE_PENDING_DAYS };

export interface MeetingVote {
  person: string;
  value: string;
}

export interface MeetingDecision {
  id: number;
  // NULL for a non-Legistar row (e.g. AgendaLink/Broomfield) -- see
  // db/migrations/055_meeting_decisions_source_system.sql. event_item_id
  // is only ever a real Legistar EventItemId, never a cross-system key.
  event_item_id: number | null;
  agenda_number: string | null;
  title: string;
  matter_id: number | null;
  matter_file: string | null;
  matter_type: string | null;
  action_text: string | null;
  outcome: 'approved' | 'denied' | 'continued' | 'adopted' | 'received_and_filed'
    | 'tabled' | 'other' | 'pending';
  is_consent_item: boolean;
  consent_block_event_item_id: number | null;
  votes: MeetingVote[] | null;
  source_url: string | null;
}

/** Display labels for the outcome enum -- never shown for 'pending' (that's
 *  the "On the agenda" bucket, not a decided one). */
export const OUTCOME_LABELS: Record<Exclude<MeetingDecision['outcome'], 'pending'>, string> = {
  approved: 'Approved',
  denied: 'Denied',
  continued: 'Continued',
  adopted: 'Adopted',
  received_and_filed: 'Received and filed',
  tabled: 'Tabled',
  other: 'No vote recorded',
};

/** Per ärende: a decision with no official result yet is "On the agenda";
 *  anything else is "Decided". Order preserved from the input (callers pass
 *  decisions already ordered by agenda position). */
export function partitionDecisions(decisions: MeetingDecision[]): {
  onAgenda: MeetingDecision[]; decided: MeetingDecision[];
} {
  const onAgenda = decisions.filter((d) => d.outcome === 'pending');
  const decided = decisions.filter((d) => d.outcome !== 'pending');
  return { onAgenda, decided };
}

const VOTE_BUCKETS = ['Yes', 'No', 'Absent', 'Abstain'] as const;
type VoteBucket = typeof VOTE_BUCKETS[number] | 'Other';

function voteBucket(value: string): VoteBucket {
  const match = VOTE_BUCKETS.find((b) => b.toLowerCase() === value.trim().toLowerCase());
  return match ?? 'Other';
}

/** "6-0" style tally (Yes-No), the headline number readers actually want.
 *  Null when there's no real per-member roll call to tally (e.g. a voice
 *  vote or an item with no vote at all) -- never fabricated as "0-0". */
export function voteTallyText(votes: MeetingVote[] | null): string | null {
  if (!votes || votes.length === 0) return null;
  const yes = votes.filter((v) => voteBucket(v.value) === 'Yes').length;
  const no = votes.filter((v) => voteBucket(v.value) === 'No').length;
  const extras: string[] = [];
  const absent = votes.filter((v) => voteBucket(v.value) === 'Absent').length;
  const abstain = votes.filter((v) => voteBucket(v.value) === 'Abstain').length;
  if (absent) extras.push(`${absent} absent`);
  if (abstain) extras.push(`${abstain} abstaining`);
  return extras.length ? `${yes}-${no} (${extras.join(', ')})` : `${yes}-${no}`;
}

/** What the vote was actually ABOUT -- always shown alongside the roll call
 *  per the owner's design decision, never a bare tally with no motion
 *  named. Falls back to the decision's own title when there's no distinct
 *  motion narrative (action_text). */
export function motionLabel(decision: MeetingDecision): string {
  return decision.action_text || decision.title;
}

/** The owner's explicit design decision: a consent-agenda item's block vote
 *  is labeled, never presented as if the item got its own separate roll
 *  call. */
export function consentNote(decision: MeetingDecision): string | null {
  return decision.is_consent_item ? 'Approved as part of the Consent Agenda' : null;
}

export function outcomeLabel(decision: MeetingDecision): string | null {
  if (decision.outcome === 'pending') return null;
  return OUTCOME_LABELS[decision.outcome];
}


/** Per ärende: once a meeting is more than STALE_PENDING_DAYS old, a
 *  still-'pending' item almost certainly never got a real outcome posted in
 *  Legistar (the city's own record-keeping gap, not this site's fetch
 *  window -- see legistar_v1.py's fetch-window docstring for that separate
 *  concern) and should read as "No recorded outcome" rather than the
 *  still-open "On the agenda". Display-only split of partitionDecisions()'s
 *  own `onAgenda` bucket: never rewrites `outcome` in the database, never
 *  triggers a refetch. `meetingDate` is the meeting's real date
 *  (stories.occurs_at for a meeting/meeting_followup row, NOT published_at,
 *  which is when the story was generated); `now`/`timeZone` are threaded
 *  through explicitly, same deterministic-test reason as time.ts's own
 *  calendarDayDiff(). */
export function splitOnAgenda(onAgenda: MeetingDecision[], meetingDate: Date, now: Date, timeZone: string): {
  open: MeetingDecision[]; noRecordedOutcome: MeetingDecision[];
} {
  const daysSinceMeeting = -calendarDayDiff(meetingDate, now, timeZone);
  if (daysSinceMeeting > STALE_PENDING_DAYS) return { open: [], noRecordedOutcome: onAgenda };
  return { open: onAgenda, noRecordedOutcome: [] };
}

export type MeetingOutcomesBannerVariant = 'outcomes_listed' | 'outcomes_pending' | 'outcomes_unavailable';

export interface MeetingOutcomesBanner {
  variant: MeetingOutcomesBannerVariant;
  text: string;
}

/** QA finding #1 (2026-10): the AI-written preview paragraph above a
 *  meeting's own Decisions section is written BEFORE the meeting and never
 *  rewritten after ("The council will consider..." stays in the HTML
 *  forever, even once real outcomes exist a few paragraphs below it). The
 *  owner's approved fix is a date-stamped line ABOVE that paragraph
 *  instead -- never an AI rewrite of the paragraph itself, and never shown
 *  at all before the meeting's own calendar day has passed (a future
 *  meeting's future-tense preview isn't wrong).
 *
 *  `dateText` is the caller's own formatted meeting date (db.ts's
 *  formatMeetingDate(), already town-timezone-correct) -- this module
 *  takes it as a plain string rather than re-formatting, so it never drifts
 *  from the date already shown elsewhere on the same page.
 *  `hasDecidedOutcomes` is whether partitionDecisions() found at least one
 *  real decision for this meeting. `decisionsTracked` is site-config's
 *  meetingDecisionsTracked -- false only for a town with no outcome-
 *  tracking pipeline at all (a structural gap, not a lag), which gets its
 *  own honest wording rather than implying the outcome is merely running
 *  late. */
export function meetingOutcomesBanner(
  meetingDate: Date, now: Date, timeZone: string, dateText: string,
  hasDecidedOutcomes: boolean, decisionsTracked: boolean,
): MeetingOutcomesBanner | null {
  if (calendarDayDiff(meetingDate, now, timeZone) >= 0) return null;
  if (hasDecidedOutcomes) {
    return {
      variant: 'outcomes_listed',
      text: `This meeting took place on ${dateText}. The preview below was written before the meeting; outcomes are listed under Decisions.`,
    };
  }
  if (!decisionsTracked) {
    return {
      variant: 'outcomes_unavailable',
      text: `This meeting took place on ${dateText}. Official outcomes aren't available from the city's published records yet.`,
    };
  }
  return {
    variant: 'outcomes_pending',
    text: `This meeting took place on ${dateText}. Outcomes have not been published yet.`,
  };
}
