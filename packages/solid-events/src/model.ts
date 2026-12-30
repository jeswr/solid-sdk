// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)

import type {
  EventData,
  HostingActionData,
  InviteeData,
  RsvpData,
  SharedAnswerData,
} from "./generated/model.js";
import { entities } from "./generated/model.js";
import { repeatOf, validateRepeat } from "./repeat.js";

export type { EventData, HostingActionData, InviteeData, RsvpData, SharedAnswerData };
export { entities };
export const EVENT_STATUS = {
  scheduled: "https://schema.org/EventScheduled",
  cancelled: "https://schema.org/EventCancelled",
  postponed: "https://schema.org/EventPostponed",
} as const;
export const RDF = { type: "http://www.w3.org/1999/02/22-rdf-syntax-ns#type" } as const;
export const RSVP_RESPONSE = {
  yes: "https://schema.org/RsvpResponseYes",
  no: "https://schema.org/RsvpResponseNo",
  maybe: "https://schema.org/RsvpResponseMaybe",
} as const;

/** Shared lexical HTTP(S) validation for event, WebID and image URLs. */
export function validateHttpUrl(value: string): URL {
  const url = new URL(value);
  if (
    !/^https?:$/.test(url.protocol) ||
    url.username ||
    url.password ||
    /[\s\p{Cc}<>"{}|^`\\]/u.test(value)
  )
    throw new TypeError("Use an http(s) URL without credentials");
  return url;
}

/** The most a picture kept inside an event may take: every reader of the event downloads it. */
export const MAX_PICTURE_BYTES = 120 * 1024;
const PICTURE = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

/**
 * Whether an event's image is a picture kept in the event itself (see `picture.ts`), given as a
 * small `data:` URL. Only raster formats count, up to `MAX_PICTURE_BYTES`.
 */
export function isEventPicture(image: string): boolean {
  return image.length <= Math.ceil(MAX_PICTURE_BYTES / 3) * 4 + 32 && PICTURE.test(image);
}

/** Retain document identity while removing the generated entity fragment. */
export function eventDocumentUrl(value: string): string {
  const url = validateHttpUrl(value);
  if (url.search) throw new TypeError("Use an event URL without a query");
  url.hash = "";
  return url.href;
}

/**
 * Whether other guests may read replies. Only named, invited WebIDs can: a link-visible
 * invitation grants the public Append only, never Read on raw replies, whatever
 * `guestListVisible` says. What its guests can see instead is `showsGuestList`.
 */
export function guestListAvailable(
  event: Pick<EventData, "visibility" | "guestListVisible">,
): boolean {
  return event.guestListVisible && event.visibility === "invitees";
}

/**
 * Whether everyone with the link may read a list of who is coming. That list is a document of its
 * own which the organiser writes, with names and answers and nothing else; raw replies are never
 * shown to link holders.
 */
export function showsGuestList(event: Pick<EventData, "visibility" | "guestListVisible">): boolean {
  return event.guestListVisible && event.visibility === "link";
}

/** Older schedules can overlap at a clock change. Keep them readable and cancellable,
 * but check every new or changed schedule. An unfamiliar rule stays opaque. */
function keepsStoredRule(data: EventData, stored?: EventData): boolean {
  if (!stored?.repeats || stored.repeats !== data.repeats || stored.timeZone !== data.timeZone)
    return false;
  if (repeatOf(stored))
    return (
      !!repeatOf(data) &&
      +stored.startDate === +data.startDate &&
      stored.endDate?.getTime() === data.endDate?.getTime()
    );
  if (repeatOf(data)) return false;
  const days = (event: EventData) => (event.skippedDates ?? []).map(Number).sort().join(",");
  return days(stored) === days(data);
}

/**
 * Give the stored version only when reading or editing. A new event must use a supported rule.
 * The order of the dates is checked here, not in the model: a rule in the model would refuse a whole
 * event whose stored end or deadline can't be read, where parsing leaves that value out.
 */
export function validateEvent(data: EventData, stored?: EventData): void {
  const parsed = entities.Event.parse(
    "https://validation.invalid/event",
    entities.Event.build("https://validation.invalid/event", data),
  );
  if (!parsed || !data.name.trim())
    throw new TypeError("An event needs a name, start time and invitation settings");
  if (data.endDate && (!Number.isFinite(data.endDate.getTime()) || data.endDate <= data.startDate))
    throw new TypeError("The end must be after the start");
  if (
    data.rsvpDeadline &&
    (!Number.isFinite(data.rsvpDeadline.getTime()) || data.rsvpDeadline > data.startDate)
  )
    throw new TypeError("The reply deadline must be before the event starts");
  if (!keepsStoredRule(data, stored)) validateRepeat(data);
  if (
    data.capacity !== undefined &&
    (!Number.isSafeInteger(data.capacity) || data.capacity < 0 || data.capacity > 1000000)
  )
    throw new TypeError("Capacity must be a whole number between 0 and 1000000");
  for (const value of [data.organizer, data.onlineUrl])
    if (value !== undefined) validateHttpUrl(value);
  if (data.image !== undefined && !isEventPicture(data.image)) validateHttpUrl(data.image);
}

export function validateRsvp(reply: RsvpData): void {
  const parsed = entities.Rsvp.parse(
    "https://validation.invalid/reply",
    entities.Rsvp.build("https://validation.invalid/reply", reply),
  );
  if (!parsed || (!reply.agent && (!reply.displayName?.trim() || !reply.guestKey?.trim())))
    throw new TypeError("A reply needs a WebID or a guest name and guest key");
  if (reply.additionalGuests !== parsed.additionalGuests || reply.agent !== parsed.agent)
    throw new TypeError("Invalid guest count or WebID");
}

export function validateInvitee(invitee: InviteeData): void {
  if (
    (!invitee.webId && !invitee.displayName?.trim()) ||
    !entities.Invitee.parse(
      "https://validation.invalid/invitee",
      entities.Invitee.build("https://validation.invalid/invitee", invitee),
    )
  )
    throw new TypeError("An invitee needs a WebID or name");
  if (invitee.webId) eventDocumentUrl(invitee.webId);
}

/**
 * The generator omits invalid optional properties. Hosting requires every
 * supplied field to survive, including exact WebIDs and each allowed action.
 */
export function checkedHostingRecord<T extends HostingActionData | SharedAnswerData>(
  entity: {
    build(url: string, data: T): ReturnType<typeof entities.HostingAction.build>;
    parse(url: string, dataset: ReturnType<typeof entities.HostingAction.build>): T | undefined;
  },
  url: string,
  data: T,
): T | undefined {
  const parsed = entity.parse(url, entity.build(url, data));
  if (!parsed) return;
  for (const [key, value] of Object.entries(data)) {
    const actual = parsed[key as keyof T];
    if (value instanceof Date) {
      if (!(actual instanceof Date) || +actual !== +value) return;
    } else if (Array.isArray(value)) {
      if (
        !Array.isArray(actual) ||
        value.length !== actual.length ||
        value.some((item, i) => item !== actual[i])
      )
        return;
    } else if (actual !== value) return;
  }
  return parsed;
}
