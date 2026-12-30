// AUTHORED-BY GPT-6.3 Astra
/** Turn an explicit choice into the one set of effects the host may perform.
 * All destinations and all fields not shown in the review come from the log. */
import type { Appointment, Decision, HostedGuest, HostingLog, HostingPlan } from "./hosting-log.js";
import {
  changeForReview,
  type Duty,
  ensure,
  hostingId,
  type Proposal,
  payload,
  validateHostedEvent,
  validateOffer,
  validHostingWebId,
} from "./hosting-protocol.js";
import { check, type HostView, live, membersOf, type OwnerStore } from "./hosting-store.js";
import {
  EVENT_STATUS,
  type EventData,
  entities,
  type HostingActionData,
  validateInvitee,
} from "./model.js";

export type HostChange =
  | Exclude<Proposal, { operation: "accept" | "decline" | "leave" | "cancel" }>
  | { operation: "cancel" | "publish" | "withdraw" }
  | { operation: "drop" | "repair"; webId: string }
  | { operation: "offer"; webId: string; duties: Duty[] }
  | { operation: "remove"; assignmentId: string };
export interface Confirmation {
  /** Independently selected by the host, never initialized from the request. */
  webId?: string;
  grants?: boolean;
  cancel?: boolean;
}
type Evidence = NonNullable<Awaited<ReturnType<OwnerStore["request"]>>>;
export interface Review extends Evidence {
  card: HostView;
  before: HostingActionData;
  after: HostingActionData;
}
export async function review(
  store: OwnerStore,
  card: HostView,
  id: string,
): Promise<Review | undefined> {
  const evidence = await store.request(card, id);
  if (!evidence) return;
  const { request } = evidence;
  const { before, after } = changeForReview(
    card.log.event,
    payload(request),
    request.actor,
    store.now(),
  );
  if (request.operation === "leave" || request.operation === "decline")
    before.actionText = evidence.view.stage === "active" ? "Co-host" : "Invited";
  return { ...evidence, card, before, after };
}
function scheduled(log: HostingLog) {
  ensure(
    log.event.eventStatus === EVENT_STATUS.scheduled && log.event.publication === "published",
    "Publish a scheduled invitation first.",
  );
}
function guestFor(log: HostingLog, webId: string) {
  const guest = log.guests.find((g) => g.data.webId === webId);
  ensure(guest, "Choose a guest from this invitation.");
  return guest;
}
function confirmGuest(confirmation: Confirmation, webId: string) {
  ensure(
    confirmation.webId === webId && confirmation.grants === true,
    "Choose the same WebID and confirm both permissions.",
  );
}
function decide(log: HostingLog, d: Decision, next?: EventData, guest?: HostedGuest) {
  if (next) {
    next.modified = d.created;
    validateHostedEvent(next, log.event.organizer);
  }
  log.revision = hostingId();
  log.pending = { decision: d, phase: "applying", next, guest, writes: [], replies: [] };
}
export function makePlan(
  store: OwnerStore,
  card: HostView,
  input: HostChange | Proposal,
  confirmation: Confirmation,
  reviewed?: Review,
  approve = true,
) {
  const { log } = card,
    { event } = log;
  const { operation } = input;
  const created = store.now();
  ensure(!log.pending);
  const request = reviewed?.request;
  const leaving = operation === "decline" || operation === "leave";
  const d: Decision = {
    id: request && !leaving ? request.requestId : hostingId(),
    actor: request?.actor ?? store.owner,
    assignmentId: request?.assignmentId,
    operation,
    created,
    outcome: approve ? "applied" : "rejected",
    before: {},
    after: {},
  };
  if (operation === "remove") {
    const a = log.assignments.find((a) => a.id === input.assignmentId);
    ensure(a && live(a));
    d.assignmentId = a.id;
    d.before = { actionText: a.stage === "active" ? "Co-host" : "Invited", recipient: a.webId };
    d.after = { actionText: "Ended", recipient: a.webId };
    return decide(log, d, close(a, event));
  }
  if (operation === "withdraw") {
    ensure(event.publication === "published");
    d.before = { actionText: "Published" };
    d.after = { actionText: "Private" };
    for (const a of log.assignments)
      if (a.stage === "offered" || a.stage === "active") a.stage = "closing";
    return decide(log, d, {
      ...event,
      coHosts: undefined,
      publication: "draft",
      teamVersion: hostingId(),
    });
  }
  ensure(event.eventStatus === EVENT_STATUS.scheduled, "This event is cancelled.");
  if (operation === "publish") {
    ensure(event.publication === "draft" && log.guests.length, "Add a named guest first.");
    d.before = { actionText: "Private" };
    d.after = { actionText: "Published" };
    return decide(log, d, { ...event, publication: "published" });
  }
  if (operation === "offer") {
    scheduled(log);
    const duties = validateOffer(input.webId, input.duties, store.owner, membersOf(log));
    const id = hostingId();
    log.assignments.push({
      id,
      duties,
      stage: "setting-up",
      webId: input.webId,
      requestId: hostingId(),
    });
    d.assignmentId = id;
    d.after = { recipient: input.webId, allowedActions: duties, actionText: "Invited" };
    return decide(log, d);
  }
  if (operation === "drop" || operation === "repair") {
    const guest = guestFor(log, input.webId);
    d.before = {
      recipient: input.webId,
      actionText: operation === "drop" ? "Guest" : "Missing access",
    };
    d.after = { recipient: input.webId, actionText: operation === "drop" ? "Removed" : "Guest" };
    if (operation === "repair") {
      scheduled(log);
      confirmGuest(confirmation, input.webId);
      return decide(log, d, undefined, guest);
    }
    return decide(log, d, { ...event, teamVersion: hostingId() }, guest);
  }
  const diff = changeForReview(event, input, d.actor, created);
  d.before = reviewed?.before ?? diff.before;
  d.after = reviewed?.after ?? diff.after;
  if (operation === "accept" || leaving) {
    scheduled(log);
    const a = log.assignments.find((v) => v.id === d.assignmentId);
    ensure(request && a && live(a) && a.webId === d.actor);
    if (leaving || !approve) {
      ensure(!leaving || approve, "Always honour a request to leave.");
      return decide(log, d, close(a, event));
    }
    ensure(a.stage === "offered" && a.requestId === request.requestId);
    return decide(log, d, {
      ...event,
      teamVersion: hostingId(),
      coHosts: [...(event.coHosts ?? []), d.actor],
    });
  }
  if (!approve) return decide(log, d);
  if (operation === "guest") {
    const webId = input.suggestedGuest;
    ensure(
      validHostingWebId(webId) && webId !== store.owner && !membersOf(log).includes(webId),
      "Choose a new guest who isn’t a host.",
    );
    if (event.publication === "published") confirmGuest(confirmation, webId);
    const guest: HostedGuest = {
      id: hostingId(),
      data: { event: entities.Event.subject(store.url), webId, invitedAt: created },
    };
    validateInvitee(guest.data);
    return decide(log, d, undefined, guest);
  }
  if (operation === "cancel") {
    scheduled(log);
    ensure(confirmation.cancel === true, "Confirm you want to cancel the whole event.");
    for (const a of log.assignments)
      if (a.stage === "offered" || a.stage === "active") a.stage = "closing";
    diff.next.teamVersion = hostingId();
  }
  if (operation === "notice") scheduled(log);
  return decide(log, d, diff.next);
}

function close(a: Appointment, event: EventData) {
  const active = a.stage === "active";
  a.stage = "closing";
  if (!active) return;
  const team = event.coHosts?.filter((w) => w !== a.webId);
  return { ...event, coHosts: team?.length ? team : undefined, teamVersion: hostingId() };
}

export function recordEffects(log: HostingLog, plan: HostingPlan, eventEtag: string) {
  const { decision: d, guest } = plan;
  if (plan.next) {
    log.event = plan.next;
    log.eventEtag = eventEtag;
  }
  if (guest && d.outcome === "applied") {
    if (d.operation === "guest") {
      check(guest.etag);
      log.guests.push(guest);
    }
    if (d.operation === "drop") log.guests = log.guests.filter((g) => g.id !== guest.id);
  }
  for (const a of log.assignments) {
    if (a.stage === "closing") a.stage = "ended";
    if (a.id !== d.assignmentId || a.stage === "ended") continue;
    if (d.operation === "offer") {
      ensure(a.stage === "setting-up" && d.outcome === "applied");
      a.stage = "offered";
    } else if (d.actor === a.webId) {
      if (d.operation === "accept") a.stage = "active";
      a.last = {
        requestId: d.id,
        operation: d.operation,
        stage:
          d.operation === "guest" ? "reviewed" : d.outcome === "applied" ? "applied" : "rejected",
      };
    }
  }
  for (const a of log.assignments) if (live(a)) a.requestId = hostingId();
  plan.phase = "sync";
}
