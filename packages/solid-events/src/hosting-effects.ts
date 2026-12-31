// AUTHORED-BY GPT-6.3 Astra
import { briefingGraph } from "./hosting-brief.js";
import { getHostingFile } from "./hosting-documents.js";
import {
  type Appointment,
  type HostedGuest,
  type HostingPlan,
  historyGraph,
  parseHistory,
} from "./hosting-log.js";
import { recordEffects } from "./hosting-plan.js";
import { ensure, HostingError } from "./hosting-protocol.js";
import { check, type HostView, live, type OwnerStore } from "./hosting-store.js";
import { entities, type SharedAnswerData } from "./model.js";

async function existing(store: OwnerStore, url: string, kind: "invitee" | "log") {
  try {
    return await getHostingFile(store.fetch, url, kind);
  } catch (error) {
    if (error instanceof HostingError && "status" in error && error.status === 404) return;
    throw error;
  }
}

async function addGuestFile(store: OwnerStore, card: HostView, guest: HostedGuest) {
  const url = store.invitee(guest.id);
  const empty = await store.access.preparePrivate(url, store.guard(card));
  store.pin(card.log, empty, true);
  guest.etag = await store.write(
    card,
    url,
    "invitee",
    entities.Invitee.build(url, guest.data),
    empty.etag,
  );
  await store.verifyGuest(guest);
  await store.record(card);
}

/** Never infer an invitation from the mere presence of this file. Only
 * delete our own version and only after verifying absence of both grants. */
async function dropGuestFile(
  store: OwnerStore,
  card: HostView,
  guest: HostedGuest,
  unfinished: boolean,
) {
  const url = store.invitee(guest.id);
  const current = await existing(store, url, "invitee");
  if (!current) return;
  check(current.etag === (await store.access.checkPrivate(url)));
  check(
    (unfinished && !current.dataset.size) ||
      entities.Invitee.build(url, guest.data).equals(current.dataset),
  );
  if (guest.etag) check(guest.etag === current.etag);
  const rights = await store.rights(card.log);
  check(!rights.guests.some((g) => g.webId === guest.data.webId));
  await store.guard(card)({ method: "DELETE", target: url, url, ifMatch: current.etag });
  await store
    .fetch(url, { method: "DELETE", headers: { "if-match": current.etag } })
    .catch(() => undefined);
  check(!(await existing(store, url, "invitee")));
  check(!(await store.rights(card.log)).guests.some((g) => g.webId === guest.data.webId));
}

async function reconcileEvent(store: OwnerStore, card: HostView, plan: HostingPlan) {
  const { log, url } = card;
  const { dataset, etag } = await getHostingFile(store.fetch, url, "event");
  const before = entities.Event.build(url, log.event);
  const after = plan.next && entities.Event.build(url, plan.next);
  if (plan.phase === "rollback") {
    if (before.equals(dataset)) return etag;
    check(after?.equals(dataset) && plan.decision.operation === "publish");
    return store.write(card, url, "event", before, etag);
  }
  if (after?.equals(dataset)) return etag;
  check(
    etag === log.eventEtag &&
      (plan.decision.operation === "create" ? !dataset.size : before.equals(dataset)),
  );
  return after ? store.write(card, url, "event", after, etag) : etag;
}

async function closeAssignments(store: OwnerStore, card: HostView, plan: HostingPlan) {
  for (const a of card.log.assignments) {
    if (a.stage !== "closing") continue;
    await store.access.retireAssignment(a.id, store.guard(card), plan.writes);
    await store.access.checkRetired(a.id, plan.writes);
  }
}
export async function writeBriefing(
  store: OwnerStore,
  card: HostView,
  a: Appointment,
  answers: SharedAnswerData[] = [],
) {
  const { brief } = await store.assignment(card.log, a);
  const data = store.briefing(card.log, a, store.now());
  const graph = briefingGraph(brief.url, store.factory, { ...data, answers });
  const etag = await store.write(card, brief.url, "briefing", graph, brief.etag);
  check((await store.assignment(card.log, a)).brief.etag === etag);
}
async function clearAnswers(store: OwnerStore, card: HostView) {
  for (const a of card.log.assignments)
    if (a.stage === "active") await writeBriefing(store, card, a);
}

async function offer(store: OwnerStore, card: HostView, plan: HostingPlan) {
  const a = card.log.assignments.find((v) => v.id === plan.decision.assignmentId);
  ensure(a && a.stage === "setting-up");
  const guard = store.guard(card);
  const empty = await store.access.prepareAssignment(a.id, guard);
  store.pin(card.log, empty.brief, true);
  store.pin(card.log, empty.request, true);
  await store.verifyEvent(card.log);
  await store.verifyList(card.log.guests);
  store.verifyGuests(card.log, await store.rights(card.log));
  await store.access.grantAssignment(a.id, a.webId, empty, guard);
  const granted = await store.assignment(card.log, a);
  check(empty.brief.etag === granted.brief.etag);
}

async function narrow(
  store: OwnerStore,
  card: HostView,
  plan: HostingPlan,
  guests: HostedGuest[],
  viewer = false,
) {
  let rights = await store.rights(card.log);
  for (const guest of guests) {
    const webId = guest.data.webId;
    if (viewer && !rights.guests.some((g) => g.webId === webId)) continue;
    rights = await store.access.setGuestRights(
      webId,
      viewer ? "viewer" : null,
      rights,
      store.guard(card),
      plan.writes,
    );
  }
  return rights;
}
async function grant(store: OwnerStore, card: HostView, plan: HostingPlan, etag: string) {
  const { log } = card;
  const guests =
    plan.decision.operation === "guest" && plan.guest ? [...log.guests, plan.guest] : log.guests;
  await store.verifyList(guests);
  const list = plan.decision.operation === "publish" ? guests : plan.guest ? [plan.guest] : [];
  let rights = await store.rights(log);
  check(rights.invitation.etag === etag);
  const repairing = plan.decision.operation === "repair";
  const missing = store.verifyGuests(log, rights, repairing);
  if (repairing) check(plan.guest && missing.includes(plan.guest.data.webId));
  for (const guest of list) {
    check(rights.invitation.etag === etag);
    rights = await store.access.setGuestRights(
      guest.data.webId,
      "commenter",
      rights,
      store.guard(card),
    );
  }
  return rights;
}

async function rollback(store: OwnerStore, card: HostView, plan: HostingPlan) {
  const { log } = card;
  const { operation } = plan.decision;
  if (plan.phase !== "rollback") {
    plan.phase = "rollback";
    plan.decision.outcome = "stopped";
    if (operation === "offer") {
      const a = log.assignments.find((v) => v.id === plan.decision.assignmentId);
      ensure(a);
      a.stage = "closing";
    }
    await store.record(card);
  }
  if (operation === "offer") await closeAssignments(store, card, plan);
  if (operation === "publish") await narrow(store, card, plan, log.guests);
  if (plan.guest && ["guest", "repair"].includes(operation)) {
    const guest = plan.guest;
    await narrow(store, card, plan, [guest]);
    if (operation === "guest") await dropGuestFile(store, card, guest, true);
  }
  log.eventEtag = await reconcileEvent(store, card, plan);
  plan.next = undefined;
  recordEffects(log, plan, log.eventEtag);
  await store.record(card);
}

async function apply(store: OwnerStore, card: HostView, plan: HostingPlan) {
  const { log } = card;
  const { operation, outcome } = plan.decision;
  const approved = outcome === "applied";
  await closeAssignments(store, card, plan);
  if (approved && plan.next?.teamVersion && plan.next.teamVersion !== log.event.teamVersion)
    await clearAnswers(store, card);
  if (approved && operation === "offer") await offer(store, card, plan);
  if (approved && operation === "guest" && plan.guest) await addGuestFile(store, card, plan.guest);
  if (approved && operation === "drop" && plan.guest) {
    await narrow(store, card, plan, [plan.guest]);
    await dropGuestFile(store, card, plan.guest, false);
  }
  if (approved && (operation === "withdraw" || operation === "cancel")) {
    const rights = await narrow(store, card, plan, log.guests, operation === "cancel");
    check(rights.guests.every((g) => operation === "cancel" && g.role === "viewer"));
  }
  const eventEtag = await reconcileEvent(store, card, plan);
  if (operation === "create") await store.access.register(store.guard(card));
  if (
    approved &&
    (operation === "publish" ||
      operation === "repair" ||
      (operation === "guest" && log.event.publication === "published"))
  )
    await grant(store, card, plan, eventEtag);
  recordEffects(log, plan, eventEtag);
  await store.record(card);
}

/** Copy only finished decisions. A retry finds this exact archive by the
 * current decision ID, so a lost PUT never causes a second history entry. */
async function archive(store: OwnerStore, card: HostView, plan: HostingPlan) {
  const { log } = card;
  if (log.history.length < 16) return;
  const id = plan.decision.id;
  const url = store.archive(id);
  const graph = historyGraph(url, store.url, store.owner, store.factory, log.history);
  let file = await existing(store, url, "log");
  if (!file) {
    await store.access.preparePrivate(url, store.guard(card));
    file = await existing(store, url, "log");
  }
  check(file && file.etag === (await store.access.checkPrivate(url)));
  if (!file.dataset.size) await store.write(card, url, "log", graph, file.etag);
  const verified = await getHostingFile(store.fetch, url, "log");
  check(verified.etag === (await store.access.checkPrivate(url)) && graph.equals(verified.dataset));
  parseHistory(url, store.url, store.owner, store.factory, verified.dataset);
  log.archives.push(id);
  log.history = [];
}
async function finish(store: OwnerStore, card: HostView, plan: HostingPlan) {
  const { log } = card;
  await store.verifyEvent(log);
  const rights = await store.rights(log);
  check(rights.invitation.etag === log.eventEtag);
  const missing = store.verifyGuests(
    log,
    rights,
    ["repair", "remove", "leave", "decline", "drop"].includes(plan.decision.operation),
  );
  if (plan.decision.operation === "repair" && plan.decision.outcome === "applied")
    check(plan.guest && !missing.includes(plan.guest.data.webId));
  await store.verifyList(log.guests);
  for (const a of log.assignments) {
    if (live(a)) await writeBriefing(store, card, a);
    else if (a.id === plan.decision.assignmentId)
      await store.access.checkRetired(a.id, plan.writes);
  }
  await archive(store, card, plan);
  log.history.push(plan.decision);
  delete log.pending;
  await store.record(card);
  const saved = await store.read(card);
  // An RDF graph has no order. Keep the outcome of this exact operation last
  // for the caller, even if the pod returned older decisions after it.
  const completed = saved.log.history.findIndex((row) => row.id === plan.decision.id);
  check(completed >= 0);
  saved.log.history.push(...saved.log.history.splice(completed, 1));
  return saved;
}
export async function execute(
  store: OwnerStore,
  card: HostView,
  recovering = false,
): Promise<HostView> {
  const plan = card.log.pending;
  ensure(plan && plan.phase !== "deleting");
  const risky =
    plan.decision.outcome !== "rejected" &&
    ["offer", "publish", "guest", "repair"].includes(plan.decision.operation);
  if (plan.phase === "rollback" || (plan.phase === "applying" && risky && recovering)) {
    await rollback(store, card, plan);
  } else if (plan.phase === "applying") {
    try {
      await apply(store, card, plan);
    } catch (error) {
      if (!risky) throw error;
      // A write may already have landed. The read decides whether to unwind.
      const actual = await store.read();
      check(actual.log.pending?.decision.id === plan.decision.id);
      if (actual.log.pending.phase === "sync") return finish(store, actual, actual.log.pending);
      await rollback(store, actual, actual.log.pending);
      await finish(store, actual, actual.log.pending);
      throw new HostingError("Access was withdrawn. Review the change before trying again.", {
        cause: error,
      });
    }
  }
  return finish(store, card, plan);
}
