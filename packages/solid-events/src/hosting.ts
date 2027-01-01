// AUTHORED-BY GPT-6.3 Astra
import { readContainerMembers } from "@jeswr/ldp-container";
import { hostingPaths } from "./hosting-access.js";
import { privateReplies, refreshAnswers } from "./hosting-answers.js";
import { getHostingFile } from "./hosting-documents.js";
import { execute } from "./hosting-effects.js";
import { type Decision, parseHistory } from "./hosting-log.js";
import {
  type Confirmation,
  type HostChange,
  makePlan,
  type Review,
  review,
} from "./hosting-plan.js";
import {
  ensure,
  hostedDetails,
  hostingId,
  payload,
  validateHostedEvent,
  validHostingWebId,
  validId,
} from "./hosting-protocol.js";
import {
  check,
  freshTransport,
  type HostOptions,
  type HostView,
  OwnerStore,
  sameReviewed,
} from "./hosting-store.js";
import { type EventData, entities, validateEvent } from "./model.js";

export type { Appointment, Decision, HostedGuest, HostingLog, HostingPlan } from "./hosting-log.js";
export type { Confirmation, HostChange, Review } from "./hosting-plan.js";
export type { HostOptions, HostView } from "./hosting-store.js";

async function archiveAt(store: OwnerStore, url: string, expected?: string | null) {
  const verified = await store.access.checkPrivate(url);
  const { dataset, etag } = await getHostingFile(store.fetch, url, "log");
  check(verified === etag && (expected === undefined || expected === etag));
  return parseHistory(url, store.url, store.owner, store.factory, dataset);
}

async function deletion(store: OwnerStore, card: HostView) {
  const { log } = card;
  const pending = log.pending;
  ensure(
    pending?.phase === "deleting" &&
      pending.decision.operation === "delete" &&
      log.event.publication === "draft" &&
      log.assignments.every((a) => a.stage === "ended"),
  );
  const replies = new Set(pending.replies);
  const archives = new Set(log.archives.map((id) => store.archive(id)));
  const guests = new Map(log.guests.map((guest) => [store.invitee(guest.id), guest]));
  await store.access.deleteHostedEvent(
    {
      logEtag: card.etag,
      invitationEtag: log.eventEtag,
      assignmentIds: log.assignments.map((a) => a.id),
      inviteeUrls: [...guests.keys()],
      replyUrls: pending.replies,
      historyUrls: [...archives],
    },
    async (write) => {
      store.session();
      if (write.url === store.paths.hosting || write.url === store.paths.folder) return;
      if (write.method === "DELETE") {
        if (replies.has(write.url)) await privateReplies(store, [write.url], write.ifMatch);
        if (archives.has(write.url)) await archiveAt(store, write.url, write.ifMatch);
        const guest = guests.get(write.url);
        if (guest) {
          check(guest.etag === write.ifMatch);
          await store.verifyGuest(guest);
        }
      }
      await store.current(card);
    },
  );
  store.session();
}
async function planDeletion(store: OwnerStore, card: HostView) {
  const { log } = card;
  ensure(log.event.publication === "draft", "Withdraw guest access before deleting this event.");
  await store.snapshot(card);
  for (const a of log.assignments) {
    ensure(a.stage === "ended");
    await store.access.checkRetired(a.id);
  }
  const replies = await store.members(store.paths.replies);
  await privateReplies(store, replies);
  for (const id of log.archives) await archiveAt(store, store.archive(id));
  log.revision = hostingId();
  log.pending = {
    phase: "deleting",
    writes: [],
    replies,
    decision: {
      id: hostingId(),
      operation: "delete",
      actor: store.owner,
      created: store.now(),
      outcome: "applied",
      before: { name: log.event.name },
      after: {},
    },
  };
  await store.record(card);
  await deletion(store, card);
}

async function reserve(store: OwnerStore, data: EventData): Promise<HostView> {
  const now = store.now();
  const event = hostedDetails(data, store.owner, now);
  validateEvent(event);
  validateHostedEvent(event, store.owner);
  const bytes = new TextEncoder().encode(
    await entities.Event.serialize(store.url, event),
  ).byteLength;
  ensure(bytes <= 256 * 1024, "Shorten the event details before saving.");
  const probe = await store.fetch(store.paths.log, {
    method: "HEAD",
    headers: { accept: "text/turtle" },
  });
  ensure(probe.status === 404 || probe.status === 200, "Can’t check the draft address.");
  const prepared =
    probe.status === 404 ? await store.access.prepareEvent(store.session) : undefined;
  const tag = prepared?.log.etag ?? (await store.access.checkPrivate(store.paths.log));
  const actual = await getHostingFile(store.fetch, store.paths.log, "log");
  check(actual.etag === tag);
  if (actual.dataset.size) {
    const card = await store.read();
    const stored = card.log.event;
    check(
      entities.Event.build(store.url, {
        ...event,
        created: stored.created,
        modified: stored.modified,
        teamVersion: stored.teamVersion,
      }).equals(entities.Event.build(store.url, stored)),
    );
    if (!card.log.pending) return card;
    ensure(card.log.pending.decision.operation === "create");
    return execute(store, card, true);
  }
  const invitation = prepared?.invitation ?? (await store.access.guestRights()).invitation;
  check(
    invitation.url === store.url &&
      invitation.etag === (await store.access.checkPrivate(store.url)),
  );
  const empty = await getHostingFile(store.fetch, store.url, "event");
  check(empty.etag === invitation.etag && !empty.dataset.size);
  const card: HostView = {
    url: store.url,
    etag: tag,
    log: {
      revision: hostingId(),
      event,
      eventEtag: invitation.etag,
      model: invitation.model,
      controls: [],
      guests: [],
      assignments: [],
      history: [],
      archives: [],
      pending: {
        phase: "applying",
        writes: [],
        replies: [],
        next: event,
        decision: {
          id: hostingId(),
          operation: "create",
          actor: store.owner,
          created: now,
          outcome: "applied",
          before: {},
          after: { name: event.name },
        },
      },
    },
  };
  if (prepared) store.pin(card.log, prepared.log, true);
  store.pin(card.log, invitation, true);
  store.verifyGuests(card.log, await store.rights(card.log, true));
  await store.verifyList([]);
  await store.record(card);
  return execute(store, card);
}

export function createHostingRepository(options: HostOptions) {
  const { storageRoot, owner } = options;
  ensure(validHostingWebId(owner));
  const base = hostingPaths(storageRoot, hostingId()).base;
  const transport = freshTransport(options, base);
  const store = (url: string) => new OwnerStore(options, url);
  const lock = options.lock ?? ((_url, work) => work());
  async function open(url: string) {
    return store(url).read();
  }
  async function list() {
    const files = await readContainerMembers(transport, base, {
      scope: base,
      maxBytes: 2 * 1024 * 1024,
      maxQuads: 20000,
    });
    const events: HostView[] = [],
      emptyFolders: string[] = [],
      unavailable: string[] = [];
    for (const child of files ?? []) {
      const id = child.url.slice(base.length, -1);
      if (!child.container || !validId(id)) continue;
      const paths = hostingPaths(storageRoot, id);
      if (paths.folder !== child.url) continue;
      try {
        events.push(await open(paths.eventUrl));
      } catch {
        options.sessionGuard();
        try {
          await store(paths.eventUrl).access.emptyFolders();
          emptyFolders.push(paths.eventUrl);
        } catch {
          options.sessionGuard();
          unavailable.push(paths.eventUrl);
        }
      }
    }
    options.sessionGuard();
    return { events, unavailable, ...(emptyFolders.length ? { emptyFolders } : {}) };
  }
  function finishDeletion(url: string) {
    const s = store(url);
    return lock(url, async () => {
      s.session();
      await s.access.emptyFolders(s.session);
      s.session();
    });
  }
  function create(source: EventData, id = hostingId()) {
    ensure(validId(id));
    const data = structuredClone(source);
    const url = hostingPaths(storageRoot, id).eventUrl;
    return lock(url, () => reserve(store(url), data));
  }
  function change(shown: HostView, action: HostChange, confirmation: Confirmation = {}) {
    const [expected, input, choice] = structuredClone([shown, action, confirmation] as const);
    return lock(expected.url, async () => {
      const s = store(expected.url);
      const card = await s.read(expected);
      if (input.operation === "remove") {
        const previous = card.log.pending;
        if (previous) {
          if (
            previous.decision.operation === "offer" &&
            previous.decision.assignmentId === input.assignmentId &&
            previous.phase !== "sync"
          )
            return execute(s, card, true);
          // In sync, the effect and its new version are already in the log.
          // A broken briefing must never block revocation of that very file.
          ensure(
            previous.phase === "sync",
            "Finish the recorded change before removing this co-host.",
          );
          if (previous.decision.operation !== "refresh") card.log.history.push(previous.decision);
          delete card.log.pending;
        }
        await s.verifyEvent(card.log);
      } else {
        const rights = await s.snapshot(
          card,
          ["repair", "drop", "withdraw"].includes(input.operation),
        );
        if (input.operation === "repair")
          check(s.verifyGuests(card.log, rights, true).includes(input.webId));
      }
      makePlan(s, card, input, choice);
      await s.record(card);
      return execute(s, card);
    });
  }
  async function missingGuests(shown: HostView) {
    const s = store(shown.url);
    const card = await s.read(shown);
    return s.verifyGuests(card.log, await s.snapshot(card, true), true);
  }
  /** An explicit host selection, checked separately from the earlier change.
   * No caller-supplied contacts, claims or notification addresses are returned. */
  async function recipients(shown: HostView, selection: readonly string[]) {
    const expected = structuredClone(shown),
      ids = [...selection];
    ensure(ids.length && new Set(ids).size === ids.length);
    const s = store(expected.url);
    const card = await s.read(expected);
    ensure(card.log.event.publication === "published");
    const selected = ids.map((webId) => {
      const match = card.log.guests.find((g) => g.data.webId === webId);
      ensure(match, "Choose guests from this event.");
      return match.data;
    });
    await s.snapshot(card);
    return selected;
  }
  async function preview(shown: HostView, assignmentId: string) {
    const s = store(shown.url);
    return review(s, await s.read(shown), assignmentId);
  }
  function decide(shown: Review, confirmation: Confirmation & { approve: boolean }) {
    const [expected, choice] = structuredClone([shown, confirmation] as const);
    return lock(expected.card.url, async () => {
      const s = store(expected.card.url);
      const card = await s.read(expected.card);
      const fresh = await review(s, card, expected.request.assignmentId);
      check(fresh && sameReviewed(fresh, expected));
      makePlan(s, card, payload(fresh.request), choice, fresh, choice.approve);
      await s.record(card);
      return execute(s, card);
    });
  }
  function refresh(shown: HostView) {
    const expected = structuredClone(shown);
    return lock(expected.url, async () => {
      const s = store(expected.url);
      return refreshAnswers(s, await s.read(expected));
    });
  }
  function recover(shown: HostView) {
    const expected = structuredClone(shown);
    return lock(expected.url, async () => {
      const s = store(expected.url);
      const card = await s.read(expected);
      if (card.log.pending?.decision.operation === "refresh")
        return (await refreshAnswers(s, card, true)).card;
      if (card.log.pending?.phase === "deleting") {
        await deletion(s, card);
        return;
      }
      return execute(s, card, true);
    });
  }
  function removeEvent(shown: HostView) {
    const expected = structuredClone(shown);
    return lock(expected.url, async () => {
      const s = store(expected.url);
      await planDeletion(s, await s.read(expected));
    });
  }
  async function history(shown: HostView) {
    const s = store(shown.url);
    const { log } = await s.read(shown);
    const all: Decision[] = [];
    for (const id of log.archives) all.push(...(await archiveAt(s, s.archive(id))));
    return [...all, ...log.history];
  }
  return {
    list,
    open,
    create,
    change,
    missingGuests,
    recipients,
    refresh,
    preview,
    decide,
    recover,
    delete: removeEvent,
    finishDeletion,
    history,
  };
}
export type HostingRepository = ReturnType<typeof createHostingRepository>;
