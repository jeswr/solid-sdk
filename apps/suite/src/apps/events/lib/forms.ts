// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import {
  currentDate,
  dayKey,
  EVENT_STATUS,
  type EventData,
  eventDates,
  type Invitation,
  type InviteeData,
  MAX_REPEATS,
  nextDate,
  type Repeat,
  repeatOf,
  repeatRule,
  validateEvent,
  validateInvitee,
  validateRepeat,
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
  const repeats = text("repeats");
  // One that isn't understood here is the host's all the same: it stays as it is.
  if (existing && setElsewhere(existing) && form.get("repeats") === existing.repeats) {
    Object.assign(data, repetitionOf(existing));
  } else if (repeats) {
    Object.assign(data, { repeats, timeZone: text("timeZone") });
    const skippedDates = existing?.skippedDates?.filter((date) => isDateOf(data, date));
    if (skippedDates?.length) data.skippedDates = skippedDates;
  }
  validateEvent(data, existing);
  return data;
}
/** What an event says about repeating, and nothing else of it. */
export function repetitionOf({
  repeats,
  timeZone,
  skippedDates,
}: {
  [Key in "repeats" | "timeZone" | "skippedDates"]?: EventData[Key] | undefined;
}) {
  return {
    ...(repeats && { repeats }),
    ...(timeZone && { timeZone }),
    ...(skippedDates && { skippedDates }),
  };
}
/** Whether it repeats in a way that this app can't show. */
export const setElsewhere = (event: Parameters<typeof repeatOf>[0]): boolean =>
  !!event.repeats && !repeatOf(event);
/** Whether a day is one that the event is on, or would be if it weren't left out. */
function isDateOf(event: EventData, date: Date): boolean {
  const near = { from: new Date(+date - 2 * DAY), most: 8, skipped: true };
  return eventDates(event, near).some(({ day }) => day === dayKey(date));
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
export type RepeatPart = "interval" | "until" | "count";
export class DateFieldError extends TypeError {
  constructor(
    readonly field: DateField | RepeatPart,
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
/** The choices for repeating, from the shortest; "elsewhere" leaves a rule that isn't understood. */
export type RepeatChoice =
  | "never"
  | "day"
  | "week"
  | "fortnight"
  | "monthDate"
  | "monthWeekday"
  | "custom"
  | "elsewhere";
/** What the form's controls for repeating hold. The others keep what they had while they are out of
 * sight, so that trying another choice loses nothing. */
export interface RepeatFields {
  choice: RepeatChoice;
  every: Repeat["every"];
  interval: string;
  by: "date" | "weekday";
  ends: "never" | "until" | "count";
  /** The last day, in the event's time zone. */
  until: string;
  count: string;
}
type Often = Pick<RepeatFields, "every" | "interval" | "by">;
/** The choices that say it all by themselves. */
export const USUAL: Partial<Record<RepeatChoice, Often>> = {
  day: { every: "day", interval: "1", by: "date" },
  week: { every: "week", interval: "1", by: "date" },
  fortnight: { every: "week", interval: "2", by: "date" },
  monthDate: { every: "month", interval: "1", by: "date" },
  monthWeekday: { every: "month", interval: "1", by: "weekday" },
};
/** The time zone of the person's own device. */
export const deviceZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;
/** What the zone's clock shows then, as if it were UTC. */
const shownIn = (instant: number, timeZone: string): number =>
  Date.parse(
    `${new Date(instant).toLocaleString("sv-SE", { timeZone, dateStyle: "short", timeStyle: "medium" })}Z`,
  );
const dayIn = (date: Date, zone: string): string => dayKey(new Date(shownIn(+date, zone)));
/** The last second of a day in a zone, also on one that its clocks change on. */
function endOfDay(day: string, zone: string): Date {
  const last = Date.parse(`${day}T23:59:59Z`);
  const at = [last - DAY, last + DAY].map((near) => last - (shownIn(near, zone) - near));
  return new Date(Math.max(...at.filter((instant) => shownIn(instant, zone) <= last)));
}
/** What the controls start with. An event that is only being written has no rule to respect. */
export function repeatFields(
  from: { startDate: Date } & Parameters<typeof repetitionOf>[0],
  stored: boolean,
): RepeatFields {
  const event = { startDate: from.startDate, ...repetitionOf(from) };
  const fields: RepeatFields = {
    choice: stored && setElsewhere(event) ? "elsewhere" : "never",
    every: "week",
    interval: "1",
    by: "date",
    ends: "never",
    until: "",
    count: "10",
  };
  const repeat = repeatOf(event);
  if (!repeat) return fields;
  const { every, interval, by = "date", count, until } = repeat;
  const usual = Object.entries(USUAL).find(
    ([, often]) => often.every === every && often.interval === String(interval) && often.by === by,
  );
  return {
    choice: (usual?.[0] as RepeatChoice | undefined) ?? "custom",
    every,
    interval: String(interval),
    by,
    ends: until ? "until" : count ? "count" : "never",
    until: until ? dayIn(until, event.timeZone as string) : "",
    count: count ? String(count) : fields.count,
  };
}
const whole = (text: string, most: number) =>
  /^\d{1,4}$/.test(text) && Number(text) >= 1 && Number(text) <= most ? Number(text) : undefined;
/** The rule that the controls mean, or a `DateFieldError` for the first that is wrong. Nothing for
 * an event that doesn't repeat. */
export function readRepeat(
  fields: RepeatFields,
  { start, end }: { start: Date; end?: Date | undefined },
  timeZone: string,
): string | undefined {
  const { choice, every, by, ends } = fields;
  if (choice === "never" || choice === "elsewhere") return undefined;
  const year = start.getFullYear();
  if (year < 1001 || year > 9997)
    throw new DateFieldError("start", "Check the year. An event can't repeat from then.");
  const interval = whole(fields.interval, 99);
  if (!interval) throw new DateFieldError("interval", "Choose a whole number from 1 to 99.");
  const repeat: Repeat = { every, interval, by };
  if (ends === "until") {
    if (!fields.until) throw new DateFieldError("until", "Choose the last day it can be on.");
    if (fields.until < dayIn(start, timeZone))
      throw new DateFieldError("until", "The last day can't be before the event starts.");
    repeat.until = endOfDay(fields.until, timeZone);
  }
  if (ends === "count") {
    const count = whole(fields.count, MAX_REPEATS);
    if (!count)
      throw new DateFieldError("count", `Choose a number of dates from 1 to ${MAX_REPEATS}.`);
    repeat.count = count;
  }
  const repeats = repeatRule(repeat, start, timeZone);
  try {
    validateRepeat({ startDate: start, ...(end && { endDate: end }), repeats, timeZone });
  } catch {
    throw new DateFieldError(
      "end",
      "Each date must end before the next one starts. Choose an earlier end, or repeat it less often.",
    );
  }
  return repeats;
}
/** The rule as far as it has been written, for keeping a form: what is wrong in it is left out. */
export function unfinishedRepeat(
  fields: RepeatFields,
  start: Date,
  timeZone: string,
): string | undefined {
  const interval = whole(fields.interval, 99) ? fields.interval : "1";
  for (const attempt of [
    { ...fields, interval },
    { ...fields, interval, ends: "never" as const },
  ])
    try {
      return readRepeat(attempt, { start }, timeZone);
    } catch {
      // Its end is wrong, or the year is still being typed.
    }
  return undefined;
}
/** The details of another event to start a new one from: same weekday and time, in the future. */
export function duplicateOf(event: Invitation, now: Date): Partial<Invitation> {
  let days = 7;
  while (+daysLater(event.startDate, days) < +now + DAY) days += 7;
  const { url: _url, etag: _etag, endDate, rsvpDeadline, ...rest } = event;
  const { repeats: _repeats, timeZone, skippedDates: _skipped, ...details } = rest;
  const startDate = daysLater(event.startDate, days);
  const repeat = repeatOf(event);
  // The rule names the weekday of its first date, and may have ended.
  if (repeat?.until && repeat.until < startDate) delete repeat.until;
  return {
    ...details,
    startDate,
    ...(repeat && timeZone && { repeats: repeatRule(repeat, startDate, timeZone), timeZone }),
    ...(endDate ? { endDate: daysLater(endDate, days) } : {}),
    ...(rsvpDeadline ? { rsvpDeadline: daysLater(rsvpDeadline, days) } : {}),
  };
}
export type EventFilter = "upcoming" | "past" | "drafts" | "cancelled";
/** The events of one list, by their start; one that repeats counts from the date it is at. */
export function filterInvitations(
  events: readonly Invitation[],
  filter: EventFilter,
  now: Date,
): Invitation[] {
  return events
    .filter((e) => filterOf(e, now) === filter)
    .map((event) => ({ event, at: +currentDate(event, now).startDate }))
    .sort((a, b) => (filter === "past" ? b.at - a.at : a.at - b.at))
    .map(({ event }) => event);
}
/** The one list an event belongs to. One that repeats is past when its last date is. */
export function filterOf(event: Invitation, now: Date): EventFilter {
  if (event.eventStatus === EVENT_STATUS.cancelled) return "cancelled";
  if (event.publication === "draft") return "drafts";
  return nextDate(event, now) ? "upcoming" : "past";
}
