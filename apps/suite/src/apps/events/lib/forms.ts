// AUTHORED-BY Codex (GPT-6.1 Sol)
import {
  EVENT_STATUS,
  type EventData,
  guestListAvailable,
  type Invitation,
  type InviteeData,
  validateEvent,
  validateInvitee,
} from "@jeswr/solid-events";

export function invitationForm(
  form: FormData,
  owner: string,
  existing?: Invitation,
  now = new Date(),
): EventData {
  const text = (key: string) => String(form.get(key) ?? "").trim();
  const fields = {
    name: text("name"),
    description: text("description") || undefined,
    startDate: new Date(text("startDate")),
    endDate: text("endDate") ? new Date(text("endDate")) : undefined,
    location: text("location") || undefined,
    address: text("address") || undefined,
    onlineUrl: text("onlineUrl") || undefined,
    image: text("image") || undefined,
    organizer: owner,
    eventStatus: existing?.eventStatus ?? EVENT_STATUS.scheduled,
    capacity: text("capacity") ? Number(text("capacity")) : undefined,
    rsvpDeadline: text("rsvpDeadline") ? new Date(text("rsvpDeadline")) : undefined,
    visibility: existing?.visibility ?? (text("visibility") === "link" ? "link" : "invitees"),
    // Only invitation-only events can show a guest list; a link holder never reads raw replies.
    guestListVisible:
      existing?.guestListVisible ??
      guestListAvailable({
        visibility: text("visibility") === "link" ? "link" : "invitees",
        guestListVisible: form.get("guestListVisible") === "on",
      }),
    publication: existing
      ? existing.publication === "draft" && text("publication") === "published"
        ? "published"
        : existing.publication
      : text("publication") === "draft"
        ? "draft"
        : "published",
    created: existing?.created ?? now,
    modified: now,
  };
  const data = Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  ) as unknown as EventData;
  validateEvent(data);
  return data;
}
/** The most people one event takes in one go. */
export const MAX_INVITED = 50;
/** People chosen in the guest picker, or pasted into it as WebIDs, as guest records. */
export function inviteesFrom(
  people: readonly { webId: string; displayName?: string | undefined }[],
  now = new Date(),
): InviteeData[] {
  const chosen = [...new Map(people.map((person) => [person.webId, person])).values()];
  if (chosen.length > MAX_INVITED)
    throw new TypeError(`Invite up to ${MAX_INVITED} people at a time`);
  return chosen.map(({ webId, displayName }) => {
    const invitee = {
      webId,
      ...(displayName?.trim() ? { displayName: displayName.trim() } : {}),
      // The repository replaces this with the event's own address when it saves the record.
      event: "https://invitation.example/pending#it",
      invitedAt: now,
    };
    validateInvitee(invitee);
    return invitee;
  });
}

const DAY = 86_400_000;
const HOUR = 3_600_000;
/** The same wall-clock time `days` later, whatever the clocks do in between. */
function daysLater(date: Date, days: number): Date {
  const moved = new Date(date);
  moved.setDate(moved.getDate() + days);
  return moved;
}
/** Where a new event starts: Saturday at 19:00 for three hours, at least two days away. */
export function defaultTimes(now: Date): { start: Date; end: Date } {
  const start = daysLater(now, 2);
  start.setDate(start.getDate() + ((6 - start.getDay() + 7) % 7));
  start.setHours(19, 0, 0, 0);
  return { start, end: new Date(+start + 3 * HOUR) };
}
/** The end that keeps an event's length when its start moves. */
export function followStart(end: Date | null, from: Date | null, to: Date): Date | null {
  if (!end || !from || end <= from) return end && end <= to ? new Date(+to + 3 * HOUR) : end;
  return new Date(+end + (+to - +from));
}
/** The details of another event to start a new one from: same weekday and time, in the future. */
export function duplicateOf(event: Invitation, now: Date): Partial<Invitation> {
  let days = 7;
  while (+daysLater(event.startDate, days) < +now + DAY) days += 7;
  const { url: _url, etag: _etag, endDate, rsvpDeadline, ...details } = event;
  return {
    ...details,
    startDate: daysLater(event.startDate, days),
    ...(endDate ? { endDate: daysLater(endDate, days) } : {}),
    ...(rsvpDeadline ? { rsvpDeadline: daysLater(rsvpDeadline, days) } : {}),
  };
}
export type EventFilter = "upcoming" | "past" | "drafts" | "cancelled";
export function filterInvitations(
  events: readonly Invitation[],
  filter: EventFilter,
  now: Date,
): Invitation[] {
  return events
    .filter((e) => filterOf(e, now) === filter)
    .sort((a, b) =>
      filter === "past" ? +b.startDate - +a.startDate : +a.startDate - +b.startDate,
    );
}
/** The one list an event belongs to. */
export function filterOf(event: Invitation, now: Date): EventFilter {
  if (event.eventStatus === EVENT_STATUS.cancelled) return "cancelled";
  if (event.publication === "draft") return "drafts";
  return (event.endDate ?? event.startDate) < now ? "past" : "upcoming";
}
