// AUTHORED-BY GPT-6.3 Astra
/** Consent and edit policy. Nothing in a request can select a storage target. */
import type { DatasetCore } from "@rdfjs/types";
import {
  checkedHostingRecord,
  EVENT_STATUS,
  type EventData,
  entities,
  type HostingActionData,
  validateEvent,
  validateHttpUrl,
} from "./model.js";
import { dayDate, dayKey, eventDates, repeatOf } from "./repeat.js";

export const DUTIES = ["edit", "guest", "notice", "skip", "cancel"] as const;
export type Duty = (typeof DUTIES)[number];
export const DETAILS = ["name", "description", "location", "address"] as const;
export type Detail = (typeof DETAILS)[number];
export type Proposal =
  | { operation: "edit"; detailField: Detail; actionText: string }
  | { operation: "edit"; startDate: Date; endDate?: Date }
  | { operation: "skip"; actionDay: Date }
  | { operation: "notice"; actionText: string }
  | { operation: "guest"; suggestedGuest: string }
  | { operation: "accept" | "decline" | "leave" | "cancel" };

const envelope = [
  "actor",
  "recipient",
  "event",
  "assignmentId",
  "requestId",
  "baseVersion",
] as const;
export type HostingTurn = Required<Pick<HostingActionData, (typeof envelope)[number]>>;
export type HostingRequest = HostingTurn & Proposal;
export type OpenStage = "offered" | "active";

export class HostingError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "HostingError";
  }
}
export class HostingConflict extends HostingError {
  constructor() {
    super("Something changed. Review the latest version before trying again.");
    this.name = "HostingConflict";
  }
}
export function ensure(ok: unknown, message = "Can’t verify this hosting record."): asserts ok {
  if (!ok) throw new HostingError(message);
}

export function hostingId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
export function validId(value: string | undefined): value is string {
  return !!value && /^[a-zA-Z0-9_-]{22,128}$/.test(value);
}

export function validHostingWebId(value: string): boolean {
  try {
    const url = validateHttpUrl(value);
    return (
      value.length <= 2000 &&
      url.href === value &&
      url.protocol === "https:" &&
      !value.includes("?") &&
      !url.pathname.includes("//") &&
      !/%(?:2f|5c|25|2e|0[0-9a-f]|1[0-9a-f]|7f)/i.test(value)
    );
  } catch {
    return false;
  }
}

export function validateOffer(
  webId: string,
  duties: readonly string[],
  owner: string,
  taken: readonly string[],
): Duty[] {
  ensure(validHostingWebId(webId), "Enter a full HTTPS WebID.");
  ensure(webId !== owner, "You’re already the host.");
  ensure(!taken.includes(webId), "This person is already a guest or co-host.");
  ensure(
    duties.length &&
      duties.every((d) => DUTIES.includes(d as Duty)) &&
      duties.length === new Set(duties).size,
    "Choose at least one duty.",
  );
  return [...duties] as Duty[];
}

export function validateHostedEvent(event: EventData, owner: string): void {
  validateEvent(event, event);
  const team = event.coHosts ?? [];
  ensure(
    event.organizer === owner &&
      validHostingWebId(owner) &&
      validId(event.teamVersion) &&
      !event.guestListVisible &&
      event.visibility === "invitees" &&
      event.eventStatus !== EVENT_STATUS.postponed &&
      (!team.length ||
        (event.eventStatus === EVENT_STATUS.scheduled && event.publication === "published")) &&
      new Set(team).size === team.length &&
      team.every((w) => validHostingWebId(w) && w !== owner) &&
      (event.hostUpdate === undefined
        ? event.updateAuthor === undefined
        : !!event.hostUpdate.trim() &&
          !!event.updateAuthor &&
          validHostingWebId(event.updateAuthor)),
    "Can’t verify the host, team or guest settings.",
  );
}

/** Deliberately pick only details a host can review on the way into a new private draft. */
export function hostedDetails(source: EventData, organizer: string, now = new Date()): EventData {
  const {
    name,
    description,
    location,
    address,
    startDate,
    endDate,
    repeats,
    timeZone,
    skippedDates,
  } = source;
  return {
    name,
    ...(description && { description }),
    ...(location && { location }),
    ...(address && { address }),
    startDate,
    ...(endDate && { endDate }),
    ...(repeats && { repeats, timeZone, skippedDates }),
    organizer,
    publication: "draft",
    guestListVisible: false,
    visibility: "invitees",
    eventStatus: EVENT_STATUS.scheduled,
    created: now,
    modified: now,
    teamVersion: hostingId(),
  };
}

export function onlyFields(data: object, keys: readonly string[]) {
  ensure(
    Object.keys(data).every((k) => keys.includes(k)),
    "Unexpected information in this request.",
  );
}

const text = (s: string | undefined): s is string =>
  typeof s === "string" && !/\p{Cc}/u.test(s.replace(/[\r\n\t]/g, "")) && s.length <= 12000;

function proposal(input: HostingActionData): Proposal {
  const { operation, detailField, actionText, actionDay, startDate, endDate, suggestedGuest } =
    input;
  switch (operation) {
    case "accept":
    case "decline":
    case "leave":
    case "cancel":
      onlyFields(input, ["operation"]);
      return { operation };
    case "guest":
      onlyFields(input, ["operation", "suggestedGuest"]);
      ensure(suggestedGuest && validHostingWebId(suggestedGuest), "Enter a full HTTPS WebID.");
      return { operation, suggestedGuest };
    case "notice":
      onlyFields(input, ["operation", "actionText"]);
      ensure(text(actionText) && actionText.trim(), "Write a message for guests.");
      return { operation, actionText };
    case "skip":
      onlyFields(input, ["operation", "actionDay"]);
      ensure(
        actionDay instanceof Date &&
          Number.isFinite(+actionDay) &&
          +dayDate(dayKey(actionDay)) === +actionDay,
        "Choose a day.",
      );
      return { operation, actionDay };
    case "edit":
      if (startDate !== undefined) {
        onlyFields(input, ["operation", "startDate", "endDate"]);
        ensure(
          startDate instanceof Date &&
            Number.isFinite(+startDate) &&
            (endDate === undefined || (endDate instanceof Date && endDate > startDate)),
          "Check the start and end times.",
        );
        return { operation, startDate, ...(endDate && { endDate }) };
      }
      onlyFields(input, ["operation", "detailField", "actionText"]);
      ensure(
        DETAILS.includes(detailField as Detail) &&
          text(actionText) &&
          (detailField !== "name" || actionText.trim()),
        "Check the new detail.",
      );
      return { operation, detailField: detailField as Detail, actionText };
    default:
      throw new HostingError("Unknown request.");
  }
}

export function checkDuty({ operation }: Proposal, stage: OpenStage, duties: readonly Duty[]) {
  if (operation === "leave" || operation === "decline") return;
  ensure(
    stage === "offered" ? operation === "accept" : duties.includes(operation as Duty),
    "This isn’t one of your duties.",
  );
}

/** Make even a caller with extra JS properties use the closed wire format. */
export function requestRecord(
  turn: HostingTurn,
  input: HostingActionData,
  stage: OpenStage,
  duties: readonly Duty[],
): HostingRequest {
  const data = proposal(input);
  checkDuty(data, stage, duties);
  return { ...turn, ...data };
}

/** A reader can drop bad optional values. Require the complete graph to equal
 * the generated projection, including the original types, literals and IRIs. */
export function requestFrom(url: string, dataset: DatasetCore, turn: HostingTurn): HostingRequest {
  const a = entities.HostingAction;
  const data = a.parse(url, dataset);
  ensure(data);
  const canonical = a.build(url, data);
  ensure(canonical.size === dataset.size && [...canonical].every((q) => dataset.has(q)));
  const { actor, recipient, event, assignmentId, requestId, baseVersion, ...rest } = data;
  ensure(
    actor === turn.actor &&
      recipient === turn.recipient &&
      event === turn.event &&
      assignmentId === turn.assignmentId &&
      validId(assignmentId) &&
      validId(requestId) &&
      validId(baseVersion),
  );
  return { actor, recipient, event, assignmentId, requestId, baseVersion, ...proposal(rest) };
}
export function currentRequest(request: HostingRequest, turn: HostingTurn) {
  return (
    request.operation === "decline" ||
    request.operation === "leave" ||
    (request.baseVersion === turn.baseVersion && request.requestId === turn.requestId)
  );
}
export function payload(data: HostingRequest): Proposal {
  const { actor, recipient, event, assignmentId, requestId, baseVersion, ...rest } = data;
  return rest;
}

export type Change = {
  next: EventData;
  before: HostingActionData;
  after: HostingActionData;
};
/** No access, storage, notification or calendar side effects. */
export function changeForReview(
  event: EventData,
  input: HostingActionData,
  author: string,
  now: Date,
): Change {
  const p = proposal(input);
  const next = { ...event };
  let before: HostingActionData = {};
  let after: HostingActionData = {};
  switch (p.operation) {
    case "edit":
      if ("detailField" in p) {
        const { detailField, actionText } = p;
        before = { detailField, actionText: event[detailField] ?? "" };
        after = { detailField, actionText };
        next[detailField] = actionText;
      } else {
        ensure(!event.repeats, "Only a one-off event’s times can change here.");
        before = { startDate: event.startDate, endDate: event.endDate };
        after = { startDate: p.startDate, endDate: p.endDate };
        next.startDate = p.startDate;
        next.endDate = p.endDate;
      }
      validateEvent(next, event);
      break;
    case "notice":
      before = { actionText: event.hostUpdate ?? "" };
      after = { actionText: p.actionText };
      next.hostUpdate = p.actionText;
      next.updateAuthor = author;
      break;
    case "skip": {
      const day = dayKey(p.actionDay);
      const date = repeatOf(event) && eventDates(event, { only: new Set([day]) })[0];
      ensure(
        date && date.day === day && !date.skipped && date.start > now,
        "Choose a future date that’s still on.",
      );
      before = { actionDay: p.actionDay, actionText: "Scheduled" };
      after = { actionDay: p.actionDay, actionText: "Skipped" };
      next.skippedDates = [...(event.skippedDates ?? []), p.actionDay];
      validateEvent(next, event);
      break;
    }
    case "cancel":
      before = { actionText: "Scheduled" };
      after = { actionText: "Cancelled" };
      next.eventStatus = EVENT_STATUS.cancelled;
      delete next.coHosts;
      break;
    case "guest":
      after = { suggestedGuest: p.suggestedGuest };
      break;
    case "accept":
    case "decline":
    case "leave":
      before = { actionText: p.operation === "leave" ? "Co-host" : "Invited" };
      after = { actionText: p.operation === "accept" ? "Co-host" : "Ended" };
  }
  return { next, before, after };
}

export function actionGraph(url: string, data: HostingActionData) {
  const a = entities.HostingAction;
  ensure(checkedHostingRecord(a, url, data));
  return a.build(url, data);
}
