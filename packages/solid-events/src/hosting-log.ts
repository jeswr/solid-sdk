// AUTHORED-BY GPT-6.3 Astra
/** One private CAS record owns the invitation. All references to files are
 * evidence only. Writers derive every destination from the event and local IDs. */
import type { DataFactory, DatasetCore } from "@rdfjs/types";
import type { HostingWrite } from "./hosting-access.js";
import type { Receipt } from "./hosting-brief.js";
import { hostingDocument, hostingReader, validator } from "./hosting-documents.js";
import {
  type Duty,
  ensure,
  validateHostedEvent,
  validateOffer,
  validHostingWebId,
  validId,
} from "./hosting-protocol.js";
import { type EventData, entities, type HostingActionData, type InviteeData } from "./model.js";

type Writer = ReturnType<typeof hostingDocument>;
type Reader = ReturnType<typeof hostingReader>;
const action = entities.HostingAction;

export interface Appointment {
  id: string;
  webId: string;
  stage: "setting-up" | "offered" | "active" | "closing" | "ended";
  duties: Duty[];
  requestId: string;
  last?: Receipt;
}
export interface HostedGuest {
  id: string;
  data: InviteeData & { webId: string };
  etag?: string;
}
export interface Decision {
  id: string;
  actor: string;
  assignmentId?: string;
  operation: string;
  created: Date;
  outcome: "applied" | "rejected" | "stopped";
  before: HostingActionData;
  after: HostingActionData;
}
export interface HostingPlan {
  decision: Decision;
  phase: "applying" | "rollback" | "sync" | "deleting";
  next?: EventData;
  guest?: HostedGuest;
  writes: HostingWrite[];
  replies: string[];
}
export interface HostingLog {
  revision: string;
  event: EventData;
  eventEtag: string;
  model: "wac" | "acp";
  controls: { url: string; control: string }[];
  guests: HostedGuest[];
  assignments: Appointment[];
  history: Decision[];
  archives: string[];
  pending?: HostingPlan;
}
const stages = ["setting-up", "offered", "active", "closing", "ended"];
const phases = ["applying", "rollback", "sync", "deleting"];
const operations = [
  "create",
  "publish",
  "offer",
  "accept",
  "decline",
  "leave",
  "remove",
  "edit",
  "guest",
  "drop",
  "notice",
  "skip",
  "cancel",
  "withdraw",
  "delete",
  "repair",
  "refresh",
];

function writeDecision(doc: Writer, owner: string, d: Decision) {
  const { id, actor, assignmentId, operation, created, outcome } = d;
  doc.add(`decision-${id}`, action, {
    requestId: id,
    actor,
    recipient: owner,
    assignmentId,
    operation,
    created,
    stage: outcome,
  });
  doc.add(`before-${id}`, action, d.before);
  doc.add(`after-${id}`, action, d.after);
}
function readDecision(reader: Reader, owner: string, id: string): Decision {
  const { actor, recipient, assignmentId, operation, requestId, created, stage } = reader.take(
    `decision-${id}`,
    action,
  );
  ensure(
    requestId === id &&
      validId(id) &&
      recipient === owner &&
      actor &&
      validHostingWebId(actor) &&
      (assignmentId === undefined || validId(assignmentId)) &&
      operation &&
      operations.includes(operation) &&
      created &&
      (stage === "applied" || stage === "rejected" || stage === "stopped"),
  );
  return {
    id,
    actor,
    assignmentId,
    operation,
    created,
    outcome: stage,
    before: reader.take(`before-${id}`, action),
    after: reader.take(`after-${id}`, action),
  };
}
function writeGuest(doc: Writer, prefix: string, { id, data, etag }: HostedGuest) {
  doc.add(prefix + id, entities.Invitee, data);
  if (etag) doc.add(`version-${prefix}${id}`, action, { baseVersion: etag });
}
function readGuest(reader: Reader, event: string, prefix: string, id: string): HostedGuest {
  const data = reader.take(prefix + id, entities.Invitee);
  ensure(validId(id) && data.event === event && data.webId && validHostingWebId(data.webId));
  const key = `version-${prefix}${id}`;
  const etag = reader.has(key)
    ? validator(reader.take(key, action).baseVersion ?? null)
    : undefined;
  return { id, data: { ...data, webId: data.webId }, etag };
}

export function historyGraph(
  url: string,
  eventUrl: string,
  owner: string,
  factory: DataFactory,
  decisions: Decision[],
) {
  const doc = hostingDocument(url, factory, {
    actor: owner,
    event: entities.Event.subject(eventUrl),
    operation: "history",
  });
  for (const decision of decisions) writeDecision(doc, owner, decision);
  return doc.graph;
}
export function parseHistory(
  url: string,
  eventUrl: string,
  owner: string,
  factory: DataFactory,
  dataset: DatasetCore,
) {
  const reader = hostingReader(url, factory, dataset);
  const head = reader.take("it", action);
  ensure(
    head.actor === owner &&
      head.event === entities.Event.subject(eventUrl) &&
      head.operation === "history",
  );
  const result = reader.ids("decision-").map((id) => readDecision(reader, owner, id));
  reader.done();
  return result;
}

export function logGraph(url: string, eventUrl: string, factory: DataFactory, log: HostingLog) {
  const { event, revision, pending, model } = log;
  const owner = event.organizer;
  const doc = hostingDocument(url, factory, {
    actor: owner,
    event: entities.Event.subject(eventUrl),
    operation: "hosting",
    baseVersion: revision,
    stage: pending?.phase ?? "ready",
    requestId: pending?.decision.id,
  });
  doc.add("event", entities.Event, event);
  doc.add("invitation", action, { operation: model, baseVersion: log.eventEtag });
  log.controls.forEach(({ url, control }, index) => {
    doc.add(`control-${index}`, action, { event: url, actionText: control });
  });
  for (const guest of log.guests) writeGuest(doc, "guest-", guest);
  for (const { id, webId, requestId, stage, duties, last } of log.assignments) {
    doc.add(`assignment-${id}`, action, {
      assignmentId: id,
      recipient: webId,
      requestId,
      stage,
      allowedActions: duties,
    });
    if (last) doc.add(`last-${id}`, action, last);
  }
  for (const decision of log.history) writeDecision(doc, owner, decision);
  for (const archive of log.archives) doc.add(`archive-${archive}`, action, { requestId: archive });
  if (pending) {
    writeDecision(doc, owner, pending.decision);
    if (pending.next) doc.add("next", entities.Event, pending.next);
    if (pending.guest) writeGuest(doc, "planned-", pending.guest);
    pending.writes.forEach(({ method, target, url, grant, ifMatch }, i) => {
      doc.add(`effect-${i}`, action, {
        operation: method,
        event: target,
        actionText: url,
        stage: grant ?? "conditional",
        baseVersion: ifMatch ?? "*",
      });
    });
    pending.replies.forEach((reply, i) => {
      doc.add(`reply-${i}`, action, { event: reply });
    });
  }
  return doc.graph;
}

function readAssignment(reader: Reader, owner: string, id: string): Appointment {
  const { assignmentId, recipient, requestId, stage, allowedActions } = reader.take(
    `assignment-${id}`,
    action,
  );
  ensure(
    id === assignmentId &&
      validId(id) &&
      validId(requestId) &&
      recipient &&
      stage &&
      stages.includes(stage) &&
      allowedActions,
  );
  const duties = validateOffer(recipient, allowedActions, owner, []);
  let last: Receipt | undefined;
  if (reader.has(`last-${id}`)) {
    const result = reader.take(`last-${id}`, action);
    ensure(
      validId(result.requestId) &&
        result.operation &&
        result.stage &&
        ["applied", "reviewed", "rejected"].includes(result.stage) &&
        (result.operation !== "guest" || result.stage === "reviewed"),
    );
    last = {
      operation: result.operation,
      stage: result.stage as Receipt["stage"],
      requestId: result.requestId,
    };
  }
  return { id, webId: recipient, requestId, duties, stage: stage as Appointment["stage"], last };
}
function readWrite(reader: Reader, index: string): HostingWrite {
  const { operation, event, actionText, stage, baseVersion } = reader.take(
    `effect-${index}`,
    action,
  );
  ensure(
    (operation === "PUT" || operation === "DELETE") &&
      event &&
      actionText &&
      baseVersion &&
      (stage === "conditional" ||
        stage === "viewer" ||
        stage === "editor" ||
        stage === "commenter"),
  );
  return {
    method: operation,
    target: event,
    url: actionText,
    ifMatch: baseVersion === "*" ? null : validator(baseVersion),
    ...(stage !== "conditional" && { grant: stage }),
  };
}
function sequence(reader: Reader, prefix: string) {
  return reader.ids(prefix).map((_, index) => String(index));
}
function readPlan(
  reader: Reader,
  event: string,
  owner: string,
  stage: string,
  id: string,
): HostingPlan {
  ensure(phases.includes(stage));
  const decision = readDecision(reader, owner, id);
  const [guestId] = reader.ids("planned-");
  const next = reader.has("next") ? reader.take("next", entities.Event) : undefined;
  if (next) validateHostedEvent(next, owner);
  const replies = sequence(reader, "reply-").map((i) => {
    const url = reader.take(`reply-${i}`, action).event;
    ensure(url);
    return url;
  });
  return {
    phase: stage as HostingPlan["phase"],
    decision,
    next,
    replies,
    guest: guestId ? readGuest(reader, event, "planned-", guestId) : undefined,
    writes: sequence(reader, "effect-").map((i) => readWrite(reader, i)),
  };
}

export function parseLog(
  url: string,
  eventUrl: string,
  owner: string,
  factory: DataFactory,
  dataset: DatasetCore,
): HostingLog {
  const reader = hostingReader(url, factory, dataset);
  const {
    actor,
    event: subject,
    operation,
    stage,
    requestId,
    baseVersion: revision,
  } = reader.take("it", action);
  ensure(
    actor === owner &&
      subject === entities.Event.subject(eventUrl) &&
      validId(revision) &&
      operation === "hosting" &&
      stage,
  );
  ensure(stage === "ready" ? requestId === undefined : validId(requestId));
  const event = reader.take("event", entities.Event);
  validateHostedEvent(event, owner);
  const { operation: model, baseVersion } = reader.take("invitation", action);
  ensure(model === "acp" || model === "wac");
  const eventEtag = validator(baseVersion ?? null);
  const controls = sequence(reader, "control-").map((i) => {
    const { event: url, actionText: control } = reader.take(`control-${i}`, action);
    ensure(url && control);
    return { url, control };
  });
  const guests = reader.ids("guest-").map((id) => readGuest(reader, subject, "guest-", id));
  const assignments = reader.ids("assignment-").map((id) => readAssignment(reader, owner, id));
  const people = [
    owner,
    ...guests.map((g) => g.data.webId),
    ...assignments.filter((a) => a.stage !== "ended").map((a) => a.webId),
  ];
  ensure(new Set(people).size === people.length && guests.every((g) => g.etag));
  const active = assignments.filter(
    (a) => a.stage === "active" || (a.stage === "closing" && event.coHosts?.includes(a.webId)),
  );
  ensure(
    active.length === (event.coHosts?.length ?? 0) &&
      active.every((a) => event.coHosts?.includes(a.webId)),
  );
  const pending = requestId ? readPlan(reader, subject, owner, stage, requestId) : undefined;
  const history = reader.ids("decision-").map((id) => readDecision(reader, owner, id));
  const archives = reader.ids("archive-");
  for (const id of archives)
    ensure(validId(id) && reader.take(`archive-${id}`, action).requestId === id);
  reader.done();
  const result: HostingLog = {
    revision,
    event,
    eventEtag,
    model,
    controls,
    guests,
    assignments,
    history,
    archives,
    pending,
  };
  const canonical = logGraph(url, eventUrl, factory, result);
  ensure(canonical.size === dataset.size && [...canonical].every((q) => dataset.has(q)));
  return result;
}
