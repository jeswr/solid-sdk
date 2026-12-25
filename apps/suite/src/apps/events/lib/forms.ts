// AUTHORED-BY Codex (GPT-6.1 Sol)
import {
  EVENT_STATUS,
  type EventData,
  type Invitation,
  type InviteeData,
  validateEvent,
  validateInvitee,
} from "@jeswr/solid-events";
import { shortWebId } from "@/lib/profile/display-name";

export function invitationForm(
  form: FormData,
  owner: string,
  existing?: Invitation,
  now = new Date(),
): EventData {
  // Who can open it is settled once it is published. Until then the form says.
  const settled = existing?.publication === "published" ? existing : undefined;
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
    visibility: settled?.visibility ?? (text("visibility") === "link" ? "link" : "invitees"),
    guestListVisible: settled?.guestListVisible ?? form.get("guestListVisible") === "on",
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
/** The people in a pasted list of account IDs, one to a line or with commas between them.
 * Undefined unless it is two or more of them and nothing else. */
export function pastedPeople(text: string): string[] | undefined {
  const words = text.split(/[\s,;]+/).filter(Boolean);
  if (words.length < 2 || !words.every((word) => /^https?:\/\//i.test(word) && URL.canParse(word)))
    return undefined;
  return [...new Set(words)];
}
/** The most people one event takes in one go. Those who are on its list already don't count. */
export const MAX_INVITED = 50;
/** People chosen in the guest picker, or pasted into it as WebIDs, as guest records. */
export function inviteesFrom(
  people: readonly { webId: string; displayName?: string | undefined }[],
  now = new Date(),
  listed: ReadonlySet<string | undefined> = new Set(),
): InviteeData[] {
  const chosen = [...new Map(people.map((person) => [person.webId, person])).values()];
  if (chosen.filter(({ webId }) => !listed.has(webId)).length > MAX_INVITED)
    throw new TypeError(`Invite up to ${MAX_INVITED} people at a time`);
  return chosen.map(({ webId, displayName }) => {
    const invitee = {
      webId,
      // The host's name stands in for one that isn't known, and isn't theirs.
      ...(displayName?.trim() && displayName !== shortWebId(webId)
        ? { displayName: displayName.trim() }
        : {}),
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
function followStart(end: Date, from: Date, to: Date): Date {
  if (end <= from) return end <= to ? new Date(+to + 3 * HOUR) : end;
  return new Date(+end + (+to - +from));
}
/** A date and time input's values, in local time. Either is empty until it is filled in. */
export interface DateFields {
  day: string;
  time: string;
}
const two = (value: number) => String(value).padStart(2, "0");
export function dateFields(date: Date | undefined | null): DateFields {
  if (!date) return { day: "", time: "" };
  return {
    day: `${String(date.getFullYear()).padStart(4, "0")}-${two(date.getMonth() + 1)}-${two(date.getDate())}`,
    time: `${two(date.getHours())}:${two(date.getMinutes())}`,
  };
}
/** What two inputs mean; undefined while they are empty. `original` is what they started from:
 * untouched, they keep it exactly, with any seconds and the second of two equal clock times. */
export function readDate(
  { day, time }: DateFields,
  what: string,
  original?: Date,
): Date | undefined {
  if (!day && !time) return undefined;
  if (!time) throw new TypeError(`Add a time to ${what}.`);
  if (!day) throw new TypeError(`Add a date to ${what}.`);
  const first = dateFields(original);
  if (original && first.day === day && first.time === time) return original;
  return new Date(`${day}T${time}`);
}
/** Which of a form's dates is wrong, so that the message can be shown and read beside it. */
export type DateField = "start" | "end" | "deadline";
export class DateFieldError extends TypeError {
  constructor(
    readonly field: DateField,
    message: string,
  ) {
    super(message);
  }
}
const WHAT = { start: "the start", end: "the end", deadline: "the reply date" } as const;
/** All of a form's dates, or a `DateFieldError` for the first that is wrong. */
export function readDates(
  fields: Record<DateField, DateFields>,
  original: Partial<Record<DateField, Date | undefined>>,
): { start: Date; end: Date | undefined; deadline: Date | undefined } {
  const read = (field: DateField) => {
    try {
      return readDate(fields[field], WHAT[field], original[field]);
    } catch (error) {
      throw new DateFieldError(field, (error as Error).message);
    }
  };
  const start = read("start");
  if (!start) throw new DateFieldError("start", "Choose when the event starts.");
  const end = read("end");
  if (end && end <= start) throw new DateFieldError("end", "The end must be after the start.");
  const deadline = read("deadline");
  if (deadline && deadline > start)
    throw new DateFieldError("deadline", "Replies must be due before the event starts.");
  return { start, end, deadline };
}
/** Change the start. The end moves with it, by `last`, the start before it was cleared to type
 * another, so that the event keeps its length. */
export function moveStart(
  start: DateFields,
  end: DateFields,
  last: Date,
): { end: DateFields; last: Date } {
  if (!start.day || !start.time) return { end, last };
  const next = new Date(`${start.day}T${start.time}`);
  const until = end.day && end.time ? new Date(`${end.day}T${end.time}`) : null;
  return { end: until ? dateFields(followStart(until, last, next)) : end, last: next };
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
