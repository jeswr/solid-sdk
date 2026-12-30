// AUTHORED-BY GPT-6.3 Astra
import type { DataFactory, DatasetCore } from "@rdfjs/types";
import { publicName } from "./guest-list.js";
import { type HostedTarget, hostedTarget, hostingPaths } from "./hosting-access.js";
import {
  getHostingFile,
  hostingDocument,
  hostingReader,
  putHostingFile,
} from "./hosting-documents.js";
import {
  actionGraph,
  changeForReview,
  currentRequest,
  type Duty,
  ensure,
  HostingConflict,
  type HostingRequest,
  type HostingTurn,
  type OpenStage,
  type Proposal,
  requestFrom,
  requestRecord,
  validateOffer,
  validHostingWebId,
  validId,
} from "./hosting-protocol.js";
import {
  EVENT_STATUS,
  type EventData,
  entities,
  type SharedAnswerData,
  validateEvent,
} from "./model.js";

export interface HostingContact {
  owner: string;
  webId: string;
  eventUrl: string;
  assignmentId: string;
  brief: string;
  request: string;
}

/** Only call with a publicly verified host or from the owner's own log. */
export function hostingContact(
  target: HostedTarget & { owner: string },
  webId: string,
): HostingContact {
  const { owner, eventUrl, assignmentId } = target;
  ensure(
    validId(assignmentId) &&
      validHostingWebId(webId) &&
      validHostingWebId(owner) &&
      owner !== webId,
  );
  const paths = hostingPaths(target.storageRoot, target.eventId);
  ensure(paths.eventUrl === eventUrl);
  const { brief, request } = paths.assignment(assignmentId);
  return { owner, webId, eventUrl, assignmentId, brief, request };
}
function checkContact(c: HostingContact) {
  const target = hostedTarget(c.brief);
  ensure(target);
  const expected = hostingContact({ ...target, owner: c.owner }, c.webId);
  ensure(
    c.brief === expected.brief &&
      c.request === expected.request &&
      c.assignmentId === expected.assignmentId &&
      c.eventUrl === expected.eventUrl,
  );
}

export interface Receipt {
  requestId: string;
  stage: "applied" | "rejected" | "reviewed";
  operation: string;
}
export interface Briefing {
  turn: HostingTurn;
  stage: OpenStage;
  duties: Duty[];
  name: string;
  startDate: Date;
  modified: Date;
  event?: EventData;
  answers: SharedAnswerData[];
  last?: Receipt;
}

/** Whitelist details. A guest's response is a separate type with three fields. */
function forTeam(event: EventData): EventData {
  const {
    name,
    startDate,
    endDate,
    description,
    location,
    address,
    organizer,
    repeats,
    timeZone,
    skippedDates,
    created,
    modified,
  } = event;
  return {
    name,
    startDate,
    endDate,
    description,
    location,
    address,
    organizer,
    repeats,
    timeZone,
    skippedDates,
    created,
    modified,
    eventStatus: EVENT_STATUS.scheduled,
    publication: "published",
    visibility: "invitees",
    guestListVisible: false,
  };
}

export function briefingGraph(url: string, factory: DataFactory, briefing: Briefing) {
  const { turn, stage, name, startDate, modified, event, last, answers, duties } = briefing;
  const { graph, add } = hostingDocument(url, factory, {
    actor: turn.recipient,
    recipient: turn.actor,
    event: turn.event,
    assignmentId: turn.assignmentId,
    requestId: turn.requestId,
    baseVersion: turn.baseVersion,
    operation: "offer",
    stage,
    allowedActions: duties,
    name,
    startDate,
    modified,
  });
  if (last) {
    ensure(last.operation !== "guest" || last.stage === "reviewed");
    add("last", entities.HostingAction, {
      requestId: last.requestId,
      operation: last.operation,
      stage: last.stage,
    });
  }
  if (stage === "active") {
    ensure(event);
    add("event", entities.Event, forTeam(event));
    answers.forEach(({ name, response, answerDay }, i) => {
      ensure(response);
      add(`row-${i + 1}`, entities.SharedAnswer, { name: publicName(name), response, answerDay });
    });
  }
  return graph;
}

export function parseBriefing(
  contact: HostingContact,
  factory: DataFactory,
  dataset: DatasetCore,
): Briefing {
  checkContact(contact);
  const { owner, webId, eventUrl, assignmentId, brief } = contact;
  const reader = hostingReader(brief, factory, dataset);
  const offer = reader.take("it", entities.HostingAction);
  const { actor, recipient, event, requestId, baseVersion, stage, name, startDate, modified } =
    offer;
  ensure(
    offer.assignmentId === assignmentId &&
      actor === owner &&
      recipient === webId &&
      event === entities.Event.subject(eventUrl) &&
      validId(requestId) &&
      validId(baseVersion) &&
      (stage === "active" || stage === "offered") &&
      typeof name === "string" &&
      name.trim() &&
      startDate &&
      modified &&
      offer.operation === "offer" &&
      offer.allowedActions,
  );
  const duties = validateOffer(webId, offer.allowedActions, owner, []);
  const result: Briefing = {
    turn: { actor: webId, recipient: owner, event, assignmentId, requestId, baseVersion },
    stage,
    duties,
    name,
    startDate,
    modified,
    answers: [],
  };
  if (reader.has("last")) {
    const last = reader.take("last", entities.HostingAction);
    ensure(
      validId(last.requestId) &&
        last.operation &&
        ["applied", "rejected", "reviewed"].includes(last.stage ?? ""),
    );
    result.last = {
      requestId: last.requestId,
      operation: last.operation,
      stage: last.stage as Receipt["stage"],
    };
  }
  if (stage === "active") {
    const data = reader.take("event", entities.Event);
    ensure(data.name === name && +data.startDate === +startDate && data.organizer === owner);
    validateEvent(data, data);
    result.event = data;
    for (let i = 1; reader.has(`row-${i}`); i++)
      result.answers.push(reader.take(`row-${i}`, entities.SharedAnswer));
  }
  reader.done();
  const built = briefingGraph(brief, factory, result);
  ensure(built.size === dataset.size && [...built].every((q) => dataset.has(q)));
  return result;
}

export interface CoHostView extends Briefing {
  contact: HostingContact;
  briefEtag: string;
  requestEtag: string;
  request?: HostingRequest;
  waiting: boolean;
}

export async function openBriefing(
  fetch: typeof globalThis.fetch,
  contact: HostingContact,
  factory: DataFactory,
): Promise<CoHostView> {
  const bound = { ...contact };
  checkContact(bound);
  const offer = await getHostingFile(fetch, bound.brief, "briefing");
  const briefing = parseBriefing(bound, factory, offer.dataset);
  const file = await getHostingFile(fetch, bound.request, "request");
  const request = file.dataset.size
    ? requestFrom(bound.request, file.dataset, briefing.turn)
    : undefined;
  return {
    ...briefing,
    contact: bound,
    briefEtag: offer.etag,
    requestEtag: file.etag,
    request,
    waiting: !!request && currentRequest(request, briefing.turn),
  };
}

/** One conditional send to the original request file. Never clear a live request.
 * A departure may cross activation, but may not overwrite an unseen edit. */
export async function sendProposal(
  fetch: typeof globalThis.fetch,
  view: CoHostView,
  factory: DataFactory,
  input: Proposal,
  replace = false,
) {
  const proposal = structuredClone(input);
  const fresh = await openBriefing(fetch, view.contact, factory);
  const leaving = proposal.operation === "leave" || proposal.operation === "decline";
  if (
    fresh.requestEtag !== view.requestEtag ||
    JSON.stringify(fresh.request) !== JSON.stringify(view.request) ||
    (!leaving &&
      (fresh.briefEtag !== view.briefEtag ||
        !briefingGraph(view.contact.brief, factory, fresh).equals(
          briefingGraph(view.contact.brief, factory, view),
        )))
  )
    throw new HostingConflict();
  ensure(!fresh.waiting || (leaving && replace), "A request is already waiting for the host.");
  const request = requestRecord(fresh.turn, proposal, fresh.stage, fresh.duties);
  if (fresh.event) changeForReview(fresh.event, proposal, fresh.contact.webId, new Date());
  const url = fresh.contact.request;
  const requestEtag = await putHostingFile(
    fetch,
    url,
    "request",
    actionGraph(url, request),
    fresh.requestEtag,
  );
  return { ...fresh, requestEtag, request, waiting: true };
}
