// AUTHORED-BY Claude Opus 5.6
import type {
  EventDate,
  Invitation,
  InviteeData,
  Reply,
  RsvpSummary,
  RsvpTally,
} from "@jeswr/solid-events";
import {
  dayKey,
  entities,
  onDate,
  RSVP_RESPONSE,
  repliesOn,
  summariseRsvps,
} from "@jeswr/solid-events";

/** One response's replies, with names that were checked kept apart from those that were not. */
export interface ReplyGroup {
  response: Reply["response"];
  label: string;
  verified: Reply[];
  unverified: Reply[];
}
/** What an organiser wants to know first: how many, who, and who has not answered. */
export interface ReplyOverview {
  /**
   * The headline counts. Checked and unchecked replies are never added together: when any reply
   * is checked these are the checked ones, and `unchecked` holds the rest.
   */
  tally: RsvpTally;
  checked: boolean;
  unchecked: RsvpTally | null;
  groups: ReplyGroup[];
  /** Invited people with no reply in their name; null while some replies are still unread. */
  waiting: InviteeData[] | null;
  replies: number;
}
const LABELS = [
  [RSVP_RESPONSE.yes, "Going"],
  [RSVP_RESPONSE.maybe, "Maybe"],
  [RSVP_RESPONSE.no, "Can't go"],
] as const;

export function replyOverview(
  summary: RsvpSummary,
  invitees: readonly InviteeData[],
  complete: boolean,
): ReplyOverview {
  const checked = summary.latest.length > 0;
  const current = [...summary.latest, ...summary.unverified];
  const answered = new Set(current.map((reply) => reply.agent));
  return {
    tally: checked ? summary : summary.unverifiedTally,
    checked,
    unchecked: checked && summary.unverified.length ? summary.unverifiedTally : null,
    groups: LABELS.map(([response, label]) => ({
      response,
      label,
      verified: summary.latest.filter((reply) => reply.response === response),
      unverified: summary.unverified.filter((reply) => reply.response === response),
    })),
    waiting: complete
      ? invitees.filter((invitee) => invitee.webId && !answered.has(invitee.webId))
      : null,
    replies: current.length,
  };
}

/** "5 going" for each date of an event that repeats, as the panel for that date counts them. */
export function goingOn(
  event: Invitation,
  replies: readonly Reply[],
  dates: readonly EventDate[],
): ReadonlyMap<string, string> {
  const going = (day: string, date: EventDate) => {
    const summary = summariseRsvps(repliesOn(replies, day), {
      ...onDate(event, date),
      url: entities.Event.subject(event.url),
    });
    return `${replyOverview(summary, [], false).tally.attending} going`;
  };
  // Most dates have no reply of their own, and those all have the same count.
  const own = new Set(replies.flatMap((reply) => (reply.onDate ? dayKey(reply.onDate) : [])));
  let usual: string | undefined;
  return new Map(
    dates.map((date) => {
      if (own.has(date.day)) return [date.day, going(date.day, date)];
      usual ??= going(date.day, date);
      return [date.day, usual];
    }),
  );
}

/** How many people replies speak for: whoever comes can bring others. */
export function peopleIn(
  response: Reply["response"],
  replies: readonly Reply[],
): { people: number; extra: number } {
  const extra =
    response === RSVP_RESPONSE.yes
      ? replies.reduce((sum, { additionalGuests }) => sum + additionalGuests, 0)
      : 0;
  return { people: replies.length + extra, extra };
}

/** "5 going, 1 maybe, 1 can't go", leaving out what nobody answered. */
export function tallyText({ attending, maybe, no }: RsvpTally): string {
  return [attending && `${attending} going`, maybe && `${maybe} maybe`, no && `${no} can't go`]
    .filter(Boolean)
    .join(", ");
}
