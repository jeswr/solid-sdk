// AUTHORED-BY GPT-6.3 Astra
/** Owner-only reads and the conditional decision file. No URLs from requests
 * or history are used to find a resource, even when resuming an operation. */
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { containedResources, parseContainerMembers } from "@jeswr/ldp-container";
import type { DataFactory } from "@rdfjs/types";
import {
  createHostingAccess,
  type GuestRights,
  type HostedFile,
  type HostingAccess,
  type HostingWrite,
  hostedTarget,
  hostingPaths,
} from "./hosting-access.js";
import { type Briefing, briefingGraph, hostingContact, openBriefing } from "./hosting-brief.js";
import {
  getHostingFile,
  type HostingGraph,
  putHostingFile,
  responseAt,
  validator,
} from "./hosting-documents.js";
import {
  type Appointment,
  type HostedGuest,
  type HostingLog,
  logGraph,
  parseLog,
} from "./hosting-log.js";
import { checkDuty, currentRequest, ensure, HostingConflict, validId } from "./hosting-protocol.js";
import { EVENT_STATUS, entities } from "./model.js";
import type { EventsRepositoryOptions } from "./repository.js";

export type HostOptions = EventsRepositoryOptions & {
  factory: DataFactory;
  /** Throws once this account session ends. Also guard the injected transport. */
  sessionGuard: () => void;
  lock?: <T>(url: string, work: () => Promise<T>) => Promise<T>;
  now?: () => Date;
};
export interface HostView {
  url: string;
  etag: string;
  log: HostingLog;
}

export function freshTransport(
  options: Pick<HostOptions, "fetch" | "sessionGuard">,
  base: string,
): typeof globalThis.fetch {
  const scoped = createPodScopedFetch(base, { fetch: options.fetch, maxRedirects: 0 });
  return async (input, init) => {
    options.sessionGuard();
    const result = await scoped(input, { ...init, cache: "no-store", redirect: "error" });
    options.sessionGuard();
    responseAt(input instanceof Request ? input.url : String(input), result);
    return result;
  };
}

export function live(a: Appointment): a is Appointment & { stage: "active" | "offered" } {
  return a.stage === "active" || a.stage === "offered";
}
export function membersOf(log: HostingLog) {
  return [
    ...log.guests.map((g) => g.data.webId),
    ...log.assignments.filter((a) => a.stage !== "ended").map((a) => a.webId),
  ];
}
export function sameReviewed(a: unknown, b: unknown) {
  function encode(input: unknown) {
    return JSON.stringify(input, (_, v) =>
      v && typeof v === "object" && !Array.isArray(v)
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, v[k]]),
          )
        : v,
    );
  }
  return encode(a) === encode(b);
}
export function check(ok: unknown): asserts ok {
  if (!ok) throw new HostingConflict();
}

export class OwnerStore {
  readonly access: HostingAccess;
  readonly fetch: typeof globalThis.fetch;
  readonly paths;
  readonly factory;
  readonly owner;
  readonly now;
  readonly session;
  constructor(
    options: HostOptions,
    readonly url: string,
  ) {
    const target = hostedTarget(url);
    ensure(
      target &&
        !target.assignmentId &&
        target.storageRoot === options.storageRoot &&
        target.eventUrl === url &&
        validId(target.eventId),
    );
    const paths = hostingPaths(options.storageRoot, target.eventId);
    ensure(paths.eventUrl === url);
    this.paths = paths;
    this.access = createHostingAccess(options, url);
    this.fetch = freshTransport(options, paths.folder);
    this.owner = options.owner;
    this.factory = options.factory;
    this.now = options.now ?? (() => new Date());
    this.session = options.sessionGuard;
  }
  invitee(id: string) {
    ensure(validId(id));
    return `${this.paths.invitees}guest-${id}.ttl`;
  }
  archive(id: string) {
    ensure(validId(id));
    return `${this.paths.hosting}history-${id}.ttl`;
  }
  contact(a: Appointment) {
    const target = hostedTarget(this.url);
    ensure(target);
    return hostingContact({ ...target, owner: this.owner, assignmentId: a.id }, a.webId);
  }
  async read(expected?: HostView) {
    this.session();
    const { log: url } = this.paths;
    const verified = await this.access.checkPrivate(url);
    const { dataset, etag } = await getHostingFile(this.fetch, url, "log");
    check(verified === etag);
    const log = parseLog(url, this.url, this.owner, this.factory, dataset);
    if (expected)
      check(
        expected.url === this.url &&
          expected.etag === etag &&
          logGraph(url, this.url, this.factory, expected.log).equals(dataset),
      );
    this.session();
    return { url: this.url, etag, log };
  }
  async current(card: HostView) {
    this.session();
    const result = await this.fetch(this.paths.log, {
      method: "HEAD",
      headers: { accept: "text/turtle" },
    });
    check(result.status === 200 && validator(result.headers.get("etag")) === card.etag);
    this.session();
  }
  /** A guard has one mutable cursor. An older tab cannot continue once any
   * other decision or recovery has moved this cursor. */
  async record(card: HostView) {
    this.session();
    const url = this.paths.log;
    const graph = logGraph(url, this.url, this.factory, card.log);
    const plan = card.log.pending;
    // Keep the remainder for withdrawal, receipts and conditional effect records.
    if (
      plan &&
      !plan.writes.length &&
      ["create", "edit", "guest", "notice", "offer", "publish", "accept", "skip"].includes(
        plan.decision.operation,
      )
    ) {
      const bytes = new TextEncoder().encode(
        await entities.HostingAction.storeToTurtle(graph),
      ).byteLength;
      ensure(
        graph.size <= 12000 && bytes <= 1280 * 1024,
        "This event is too large to add more. You can still remove people or withdraw it.",
      );
      if (plan.next)
        ensure(
          new TextEncoder().encode(await entities.Event.serialize(this.url, plan.next))
            .byteLength <=
            256 * 1024,
          "Shorten the event details before saving.",
        );
    }
    parseLog(url, this.url, this.owner, this.factory, graph);
    card.etag = await putHostingFile(this.fetch, url, "log", graph, card.etag, async () => {
      this.session();
    });
    this.session();
  }
  guard(card: HostView) {
    return async (write: HostingWrite) => {
      this.session();
      const pending = card.log.pending;
      ensure(pending && pending.phase !== "deleting");
      if (write.ifMatch !== null) validator(write.ifMatch);
      if (write.grant)
        ensure(
          pending.phase === "applying" &&
            ["guest", "publish", "offer", "repair"].includes(pending.decision.operation),
        );
      if (!pending.writes.some((w) => sameReviewed(w, write))) {
        pending.writes.push(write);
        await this.record(card);
      } else {
        ensure(!write.grant, "This grant has already been tried.");
        await this.current(card);
      }
      this.session();
    };
  }
  async write(
    card: HostView,
    url: string,
    kind: "event" | "invitee" | "briefing" | "log",
    graph: HostingGraph,
    etag: string,
  ) {
    return putHostingFile(this.fetch, url, kind, graph, etag, () =>
      this.guard(card)({ method: "PUT", target: url, url, ifMatch: etag }),
    );
  }
  pin(log: HostingLog, file: HostedFile, add = false) {
    const known = log.controls.find((p) => p.url === file.url);
    check(log.model === file.model);
    if (add && !known) log.controls.push({ url: file.url, control: file.control });
    else check(known?.control === file.control);
  }
  async rights(log: HostingLog, add = false) {
    const rights = await this.access.guestRights();
    this.pin(log, rights.invitation, add);
    this.pin(log, rights.replies, add);
    check(rights.invitation.url === this.url && rights.replies.url === this.paths.replies);
    return rights;
  }
  verifyGuests(log: HostingLog, rights: GuestRights, allowMissing = false) {
    const expected = log.event.publication === "draft" ? [] : log.guests.map((g) => g.data.webId);
    const actual = rights.guests;
    const role = log.event.eventStatus === EVENT_STATUS.scheduled ? "commenter" : "viewer";
    check(new Set(actual.map((g) => g.webId)).size === actual.length);
    check(
      actual.every((g) => expected.includes(g.webId) && (g.role === role || g.role === "viewer")),
    );
    const missing = expected.filter((w) => !actual.some((g) => g.webId === w && g.role === role));
    check(!missing.length || allowMissing);
    return missing;
  }
  async members(folder: string) {
    const { dataset } = await getHostingFile(this.fetch, folder, "log");
    const all = containedResources(dataset, folder),
      valid = parseContainerMembers(dataset, folder, { scope: folder, allowRoot: false });
    check(
      all.length === valid.length &&
        valid.every(({ url, container }) => !container && !url.slice(folder.length).includes("/")),
    );
    return valid.map((m) => m.url).sort();
  }
  async verifyGuest(guest: HostedGuest) {
    const url = this.invitee(guest.id);
    const checked = await this.access.checkPrivate(url);
    const { dataset, etag } = await getHostingFile(this.fetch, url, "invitee");
    check(
      checked === etag &&
        guest.etag === etag &&
        entities.Invitee.build(url, guest.data).equals(dataset),
    );
  }
  async verifyList(guests: HostedGuest[]) {
    await this.access.checkPrivate(this.paths.invitees);
    const names = await this.members(this.paths.invitees);
    check(sameReviewed(names, guests.map((g) => this.invitee(g.id)).sort()));
    for (const guest of guests) await this.verifyGuest(guest);
  }
  async verifyEvent(log: HostingLog) {
    const event = await getHostingFile(this.fetch, this.url, "event");
    check(
      event.etag === log.eventEtag &&
        entities.Event.build(this.url, log.event).equals(event.dataset),
    );
  }
  async snapshot(card: HostView, allowMissing = false) {
    const { log } = card;
    ensure(!log.pending, "Finish the previous change first.");
    ensure(log.assignments.every((a) => live(a) || a.stage === "ended"));
    await this.verifyEvent(log);
    const rights = await this.rights(log);
    check(rights.invitation.etag === log.eventEtag);
    this.verifyGuests(log, rights, allowMissing);
    await this.verifyList(log.guests);
    await this.current(card);
    return rights;
  }
  async assignment(log: HostingLog, a: Appointment) {
    const rights = await this.access.assignmentRights(a.id, a.webId);
    this.pin(log, rights.brief);
    this.pin(log, rights.request);
    const { brief, request } = this.paths.assignment(a.id);
    check(rights.brief.url === brief && rights.request.url === request);
    return rights;
  }
  briefing(log: HostingLog, a: Appointment, modified: Date): Briefing {
    ensure(live(a));
    return {
      turn: {
        actor: a.webId,
        recipient: this.owner,
        event: entities.Event.subject(this.url),
        assignmentId: a.id,
        requestId: a.requestId,
        baseVersion: log.revision,
      },
      stage: a.stage,
      duties: a.duties,
      name: log.event.name,
      startDate: log.event.startDate,
      modified,
      event: a.stage === "active" ? log.event : undefined,
      last: a.last,
      answers: [],
    };
  }
  async request(card: HostView, id: string) {
    const guestRights = await this.snapshot(card);
    const { log } = card;
    const a = log.assignments.find((v) => v.id === id);
    ensure(
      a &&
        live(a) &&
        log.event.publication === "published" &&
        log.event.eventStatus === EVENT_STATUS.scheduled,
    );
    const rights = await this.assignment(log, a);
    const view = await openBriefing(this.fetch, this.contact(a), this.factory);
    check(view.briefEtag === rights.brief.etag && view.requestEtag === rights.request.etag);
    const base = this.briefing(log, a, view.modified);
    const graph = briefingGraph(view.contact.brief, this.factory, {
      ...base,
      answers: view.answers,
    });
    check(graph.equals(briefingGraph(view.contact.brief, this.factory, view)));
    const request = view.request;
    if (!request || !currentRequest(request, base.turn)) return;
    checkDuty(request, a.stage, a.duties);
    await this.current(card);
    return { request, rights, guestRights, view };
  }
}
