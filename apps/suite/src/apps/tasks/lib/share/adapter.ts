// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5

import { refuseRedirects } from "@jeswr/guarded-fetch";
import {
  type CreateNotifyOptions,
  createNotify,
  type Notify,
  shareNotification,
} from "@jeswr/pod-access/notify";
import type { AgentRef } from "@jeswr/pod-access/roles";
import { safeHttpIri } from "@jeswr/rdf-serialize";
import { peopleWac, preserveGroupWac, wacGroupIds } from "@jeswr/suite-groups";
import { NamedNodeAs, NamedNodeFrom, SetFrom } from "@rdfjs/wrapper";
import { Authorization } from "@solid/object";
import { DataFactory, Store } from "n3";
import { wacView } from "../../../../lib/wac-view";
import {
  clearInside,
  type InsideAccess,
  type InsideOptions,
} from "../../../../shell/share/inside-access";
import {
  ShareError,
  type ShareRole,
  type SharingAdapter,
  type SharingState,
} from "../../../../shell/share/types";
import { WacSharingAdapter, wacShareCapabilities } from "../../../../shell/share/wac-adapter";
import { readSharing, SharingError } from "../../../drive/lib/sharing";
import { ModelError } from "../model/errors";
import { RdfIO, type Resource, requireEtag } from "../model/io";
import { requireProjectFolder } from "../model/rdf";
import { TaskTracker } from "../model/tracker";

const ACL = "http://www.w3.org/ns/auth/acl#";
export const tasksShareCapabilities = {
  ...wacShareCapabilities,
  publicLinks: false,
  notifyAgents: false,
  accessRequests: false,
};
class Grant extends Authorization {
  values(predicate: string) {
    return SetFrom.subjectPredicate(
      this,
      ACL + predicate,
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
  }
}
/** A complete, restricted ACL. Owners always retain Read, Write and Control. */
function policy(folder: string, people: SharingState["people"]) {
  const dataset = new Store();
  for (const person of people) {
    const grant = new Grant(DataFactory.blankNode(), dataset, DataFactory);
    grant.type.add(`${ACL}Authorization`);
    grant.values("accessTo").add(folder);
    if (folder.endsWith("/")) grant.values("default").add(folder);
    grant.values("agent").add(person.webId);
    grant.mode.add(`${ACL}Read`);
    if (person.role !== "viewer") grant.mode.add(`${ACL}Write`);
    if (person.role === "owner") grant.mode.add(`${ACL}Control`);
  }
  return dataset;
}
interface Options {
  fetch: typeof fetch;
  webId: string;
  trackerUrl: string;
  folderUrl: string;
  projectsContainer?: string | undefined;
  /** The user's own storage, which holds the project when it is theirs. */
  storageUrl: string;
  ensurePrivate: (url: string, owner: string) => Promise<boolean>;
  syncMembers: (webId: string, granted: boolean) => Promise<void>;
  /**
   * Share dialog "Notify people" (06-tasks §5.7): present only on sessions that can reach
   * other people's inboxes. `publicFetch` must carry no session credentials, because inbox
   * discovery and delivery go to the recipients' sites.
   */
  announce?: {
    publicFetch: typeof fetch;
    senderName: string;
    notifier?: (options: CreateNotifyOptions) => Notify;
  };
}
/** The longest personal message a share notice carries. */
export const SHARE_MESSAGE_LIMIT = 500;
/** An array narrows too, then widens the folder for these people alone. */
type Reconcile = "none" | "narrow" | "settle" | readonly string[];
type People = SharingState["people"];
/**
 * Named grants only: narrow folder → tracker → folder; re-read to recover partial writes.
 * Loading may narrow the folder to the tracker's people but never widens it: someone with less
 * access to the folder is reported as `behind`, and only `setPerson` for that person or
 * `matchAccess` gives it back.
 */
export class TasksSharingAdapter implements SharingAdapter {
  readonly caps: typeof tasksShareCapabilities;
  readonly supportsCommenter = false;
  readonly supportsGeneralCommenter = false;
  /** Tasks are in the project's folder, not in the shared tracker itself. */
  readonly contents: string;
  private readonly fetch: typeof fetch;
  private readonly io: RdfIO;
  private readonly tracker: WacSharingAdapter;
  private tail: Promise<unknown> = Promise.resolve();
  // A failed write may still commit. Keep access narrow until its intent is confirmed.
  private unconfirmedChange = false;
  private pendingEtag: string | undefined;
  private pendingPeople: People | undefined;
  // Status of the tracker's last PUT response, to tell a definite rejection from a lost one.
  private lastPutStatus: number | undefined;
  private folderChanged = false;
  constructor(private readonly options: Options) {
    this.caps = { ...tasksShareCapabilities, notifyAgents: options.announce !== undefined };
    this.contents = options.folderUrl;
    this.fetch = refuseRedirects(wacView(options.fetch, options.storageUrl));
    this.io = new RdfIO(this.fetch);
    this.tracker = new WacSharingAdapter({
      fetch: async (input, init) => {
        if (init?.method === "PUT") this.lastPutStatus = undefined;
        const response = await this.fetch(input, init);
        if (init?.method === "PUT") this.lastPutStatus = response.status;
        return response;
      },
      webId: options.webId,
    });
  }
  private validate(url: string) {
    const { trackerUrl, folderUrl, webId } = this.options;
    for (const value of [trackerUrl, folderUrl, webId]) {
      if (safeHttpIri(value) !== value) throw new ShareError("unsupported");
      const parsed = new URL(value);
      if (parsed.username || parsed.password || parsed.search) throw new ShareError("unsupported");
    }
    if (url !== trackerUrl) throw new ShareError("unsupported");
    try {
      requireProjectFolder(trackerUrl, folderUrl, this.options.projectsContainer);
    } catch {
      throw new ShareError("unsupported");
    }
  }
  private async acl(resource: string, signal: AbortSignal) {
    const response = await this.fetch(resource, { method: "HEAD", signal });
    if (!response.ok) throw new ShareError(response.status === 403 ? "forbidden" : "network");
    // Limit direct ACL writes to the conventional, same-resource auxiliary document.
    const links = [...(response.headers.get("link") ?? "").matchAll(/<([^>]+)>\s*;\s*rel="acl"/g)];
    const target = links[0]?.[1];
    if (links.length !== 1 || !target || new URL(target, resource).href !== `${resource}.acl`)
      throw new ShareError("unsupported");
    return this.io.optional(`${resource}.acl`);
  }
  private state(resource: string, document: Resource): SharingState {
    requireEtag(document.etag);
    const current = readSharing({
      access: {
        resource,
        documents: [
          {
            model: "wac",
            dataset: peopleWac(document.dataset),
            source: document.url,
            governingResource: resource,
            inherited: false,
          },
        ],
      },
    });
    if (current.link !== "none") throw new ShareError("unsupported");
    const groups = wacGroupIds(document.dataset, resource, document.url);
    return {
      ...(groups.length ? { groups } : {}),
      people: current.people.map(({ webId, role }) => ({ webId, role })),
      general: { mode: "restricted" },
      canManage: current.people.some(
        (person) => person.webId === this.options.webId && person.role === "owner",
      ),
    };
  }
  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const pending = this.tail.then(operation).catch((error: unknown) => {
      throw this.error(error);
    });
    this.tail = pending.catch(() => undefined);
    return pending;
  }
  load(url: string, signal: AbortSignal): Promise<SharingState> {
    return this.enqueue(() =>
      this.readState(url, signal, this.unconfirmedChange ? "settle" : "narrow", false, true),
    );
  }
  private async readState(
    url: string,
    signal: AbortSignal,
    reconcile: Reconcile,
    forceFolderWrite = false,
    warnOnMembersFailure = false,
  ): Promise<SharingState> {
    this.validate(url);
    try {
      const document = await this.io.read(url);
      const tracker = new TaskTracker(`${url}#this`, document.dataset, DataFactory);
      if (!tracker.isTracker) throw new ShareError("unsupported");
      // Access always covers the project's own folder, never one its tracker names instead, so
      // an owner can take access away while the tracker needs repair. The member list and the
      // tasks' assignees follow on the first load after the repair.
      this.folderChanged = tracker.stateStore !== this.options.folderUrl;
      const acl = await this.acl(url, signal);
      const folder = await this.acl(this.options.folderUrl, signal);
      const folderState = folder ? this.state(this.options.folderUrl, folder) : undefined;
      if (
        !folder &&
        !(await this.options.ensurePrivate(this.options.folderUrl, this.options.webId))
      )
        throw new ShareError("unsupported");
      if (!acl) {
        if (
          !(await this.options.ensurePrivate(url, this.options.webId)) ||
          folderState?.people.some((person) => person.webId !== this.options.webId)
        )
          throw new ShareError("unsupported");
        signal.throwIfAborted();
        await this.io.write(
          `${url}.acl`,
          policy(url, [{ webId: this.options.webId, role: "owner" }]),
          { create: true },
        );
      } else this.state(url, acl);
      const state = await this.tracker.load(url, signal);
      // A newer revision makes the outstanding PUT's If-Match stale, so the marker settles
      // whatever the people set now is.
      if (
        reconcile === "settle" &&
        this.unconfirmedChange &&
        acl?.etag &&
        acl.etag !== this.pendingEtag
      )
        this.unconfirmedChange = false;
      if (reconcile === "settle") reconcile = "narrow";
      let behind: SharingState["behind"];
      const result = () => ({
        ...state,
        ...(behind ? { behind } : {}),
        pendingAccess: this.unconfirmedChange,
      });
      if (reconcile !== "none" && state.canManage && !state.readOnly) {
        const existing = this.intersect(state.people, this.folderState(folder).people);
        const widen = reconcile === "narrow" ? [] : reconcile;
        const people = state.people
          .filter(
            (person) =>
              !widen.includes(person.webId) &&
              !existing.some((entry) => entry.webId === person.webId && entry.role === person.role),
          )
          .map((person) => person.webId);
        // An unconfirmed change is reported as pending, not as something to match.
        if (people.length && !this.unconfirmedChange)
          behind = { people, resource: "the project's tasks" };
        try {
          await this.reconcile(
            state,
            folder,
            tracker.groupMembers,
            signal,
            widen,
            forceFolderWrite,
          );
        } catch (error) {
          if (
            !(warnOnMembersFailure && error instanceof ShareError && error.code === "members-sync")
          )
            throw error;
          return { ...result(), warning: "members-sync" };
        }
      }
      return result();
    } catch (error) {
      throw this.error(error);
    }
  }
  private folderState(folder: Resource | undefined): SharingState {
    return folder
      ? this.state(this.options.folderUrl, folder)
      : {
          people: [{ webId: this.options.webId, role: "owner" }],
          general: { mode: "restricted" },
          canManage: true,
        };
  }
  private requireFolderControl(existing: SharingState, tracker: SharingState) {
    if (!existing.canManage) throw new ShareError("forbidden");
    // A folder-only Control holder cannot be reconstructed from tracker grants.
    if (
      existing.people.some(
        (person) =>
          person.role === "owner" &&
          !tracker.people.some((entry) => entry.webId === person.webId && entry.role === "owner"),
      )
    )
      throw new ShareError("conflict");
  }
  /** Intersection never introduces another owner's Control before the tracker commits. */
  private intersect(people: People, existing: People, next: People = people): People {
    return people.flatMap((person) => {
      const after = next.find((entry) => entry.webId === person.webId);
      const old = existing.find((entry) => entry.webId === person.webId);
      if (person.role === "owner")
        return person.webId === this.options.webId || old?.role === "owner" ? [person] : [];
      if (!after || !old) return [];
      return [
        {
          ...person,
          role:
            person.role === "editor" && after.role === "editor" && old.role === "editor"
              ? ("editor" as const)
              : ("viewer" as const),
        },
      ];
    });
  }
  private samePeople(left: People, right: People): boolean {
    return (
      left.length === right.length &&
      left.every((person) =>
        right.some((entry) => entry.webId === person.webId && entry.role === person.role),
      )
    );
  }
  /** A change that only removes or downgrades one person cannot widen access. */
  private narrows(current: SharingState | undefined, webId: string, role: ShareRole | null) {
    const existing = current?.people.find((person) => person.webId === webId);
    if (role === null) return !!existing && existing.role !== "owner";
    return role === "viewer" && existing?.role === "editor";
  }
  private async reconcile(
    state: SharingState,
    folder: Resource | undefined,
    members: string[],
    signal: AbortSignal,
    widen: readonly string[],
    forceFolderWrite: boolean,
  ) {
    if (state.general.mode !== "restricted") throw new ShareError("forbidden");
    const folderUrl = this.options.folderUrl;
    const existing = this.folderState(folder);
    this.requireFolderControl(existing, state);
    const lower = this.intersect(state.people, existing.people);
    signal.throwIfAborted();
    if (folder && !this.samePeople(lower, existing.people)) {
      folder = await this.io.write(
        `${folderUrl}.acl`,
        preserveGroupWac(policy(folderUrl, lower), folder.dataset),
        {
          etag: folder.etag,
        },
      );
    }
    try {
      // Only an owner reaches this path. A failed change repairs revocations without widening.
      const people = state.people.flatMap((person) =>
        widen.includes(person.webId)
          ? [person]
          : lower.filter((entry) => entry.webId === person.webId),
      );
      if (forceFolderWrite || !this.samePeople(lower, people)) {
        await this.io.write(
          `${folderUrl}.acl`,
          folder
            ? preserveGroupWac(policy(folderUrl, people), folder.dataset)
            : policy(folderUrl, people),
          folder ? { etag: folder.etag } : { create: true },
        );
      }
    } finally {
      // Once narrowed, membership must converge even if widening conflicts or loses its response.
      await this.syncMembers(state.people, members);
    }
  }
  private async syncMembers(people: People, members: string[]) {
    if (this.folderChanged) return;
    try {
      const desired = new Set(people.map((person) => person.webId));
      for (const member of members)
        if (!desired.has(member)) await this.options.syncMembers(member, false);
      for (const member of desired)
        if (!members.includes(member)) await this.options.syncMembers(member, true);
    } catch {
      throw new ShareError("members-sync");
    }
  }
  setPerson(
    url: string,
    webId: string,
    role: ShareRole | null,
    opts?: { expires?: Date; purpose?: string },
  ): Promise<void> {
    return this.enqueue(async () => {
      this.validate(url);
      if (
        safeHttpIri(webId) !== webId ||
        (role !== null && role !== "viewer" && role !== "editor") ||
        opts?.expires ||
        opts?.purpose
      )
        throw new ShareError("unsupported");
      const signal = new AbortController().signal;
      let retrying = false;
      if (this.unconfirmedChange) {
        // A members-sync failure must not block the ACL change that follows.
        await this.readState(url, signal, "settle", false, true);
        if (this.unconfirmedChange) {
          const acl = await this.acl(url, signal);
          const current = acl && this.state(url, acl);
          const retry = current?.people.filter((person) => person.webId !== webId);
          if (role) retry?.push({ webId, role });
          // An unchanged base allows the same mutation to retry conditionally. If the
          // original PUT is still in flight, only one can win its If-Match. Other
          // mutations remain blocked, and loads stay narrow until a write is confirmed.
          if (
            acl?.etag === this.pendingEtag &&
            retry &&
            this.pendingPeople &&
            this.samePeople(retry, this.pendingPeople)
          )
            retrying = true;
          else if (!this.narrows(current, webId, role)) throw new ShareError("network");
        }
      }
      // Reading for a change must not widen the folder before its narrowing step.
      const before = await this.readState(url, signal, "none");
      if (!before.canManage || before.readOnly) throw new ShareError("forbidden");
      if (before.people.some((person) => person.webId === webId && person.role === "owner"))
        throw new ShareError("forbidden");
      const next = before.people.filter((person) => person.webId !== webId);
      if (role) next.push({ webId, role });
      const folderUrl = this.options.folderUrl;
      const folder = await this.acl(folderUrl, signal);
      if (!folder && !(await this.options.ensurePrivate(folderUrl, this.options.webId)))
        throw new ShareError("unsupported");
      const existing = this.folderState(folder);
      this.requireFolderControl(existing, before);
      // Intersect *all* principals so a pre-existing mismatch cannot survive a failed tracker write.
      const lower = this.intersect(before.people, existing.people, next);
      try {
        await this.io.write(
          `${folderUrl}.acl`,
          folder
            ? preserveGroupWac(policy(folderUrl, lower), folder.dataset)
            : policy(folderUrl, lower),
          folder ? { etag: folder.etag } : { create: true },
        );
        const trackerAcl = await this.acl(url, signal);
        if (!trackerAcl) throw new ShareError("conflict");
        const etag = requireEtag(trackerAcl.etag);
        if (retrying) {
          // Keep the original base revision, so a later read still recognises the original
          // PUT if it commits after this point. If it has already committed, settle against
          // it rather than retrying over it.
          if (etag !== this.pendingEtag) {
            await this.readState(url, signal, "settle");
            if (this.unconfirmedChange) throw new ShareError("network");
            const settled = await this.readState(url, signal, [webId], true);
            if (!settled.canManage || settled.readOnly) throw new ShareError("forbidden");
            return;
          }
        } else {
          this.pendingEtag = etag;
          this.pendingPeople = next;
          this.unconfirmedChange = true;
        }
        try {
          await this.tracker.setPerson(url, webId, role, opts);
        } catch (error) {
          // Rejecting a retry does not settle the original outstanding PUT.
          if (
            !retrying &&
            error instanceof ShareError &&
            ["conflict", "forbidden"].includes(error.code)
          )
            this.unconfirmedChange = false;
          // Any other definite HTTP 4xx proves the write was not applied.
          const status = this.lastPutStatus;
          if (
            error instanceof ShareError &&
            error.code === "network" &&
            status !== undefined &&
            status >= 400 &&
            status < 500
          ) {
            if (!retrying) this.unconfirmedChange = false;
            throw new ShareError("unsupported");
          }
          throw error;
        }
        const confirmed = await this.readState(url, signal, [webId], true);
        if (!confirmed.canManage || confirmed.readOnly) throw new ShareError("forbidden");
        this.unconfirmedChange = false;
      } catch (error) {
        // A lost tracker response may still have committed. Re-read before syncing members;
        // leave any failed recovery for the next load, while preserving the original error.
        await this.readState(url, signal, "narrow").catch(() => undefined);
        throw error;
      }
    });
  }
  /** Take copies of the access just removed off tasks that have their own access document. */
  async clearInside(folder: string, agent: AgentRef, opts?: InsideOptions): Promise<InsideAccess> {
    const { storageUrl, folderUrl, trackerUrl, webId } = this.options;
    this.validate(trackerUrl);
    if (folder !== folderUrl) throw new ShareError("unsupported");
    return clearInside([folderUrl], agent, { fetch: this.fetch, webId, storageUrl }, opts);
  }
  /** Give these people the same access to the task folder as they have to the project. */
  matchAccess(url: string, webIds: readonly string[]): Promise<void> {
    return this.enqueue(async () => {
      const signal = new AbortController().signal;
      if (this.unconfirmedChange) await this.readState(url, signal, "settle", false, true);
      if (this.unconfirmedChange) throw new ShareError("network");
      const state = await this.readState(url, signal, [...webIds]);
      if (!state.canManage || state.readOnly) throw new ShareError("forbidden");
    });
  }
  /**
   * Announce a share to the people just given access. Only people the project's own access
   * rules grant right now are told, so a caller cannot use this to message arbitrary people
   * or announce a grant that did not land; nobody else is contacted and access never
   * changes. Throws when any notice could not be delivered (the access stays saved).
   */
  async notify(url: string, webIds: string[], message?: string): Promise<void> {
    const announce = this.options.announce;
    if (!announce) throw new ShareError("unsupported");
    const wanted = new Set(webIds.filter((webId) => webId !== this.options.webId));
    if (!wanted.size) return;
    const { people, title } = await this.enqueue(() =>
      this.readGrantees(url, new AbortController().signal),
    );
    const granted = people.filter((person) => wanted.has(person.webId));
    const content = message?.trim().slice(0, SHARE_MESSAGE_LIMIT);
    const notify = (announce.notifier ?? createNotify)({
      webId: this.options.webId,
      fetch: announce.publicFetch,
      ownStorageRoots: [this.options.storageUrl],
    });
    let failed = granted.length < wanted.size;
    for (const person of granted) {
      const role = person.role;
      const result = await notify(person.webId, {
        ...shareNotification(this.options.trackerUrl, role),
        summary: `${announce.senderName || "Someone"} shared '${title}' with you as ${role}`,
        ...(content ? { content } : {}),
        actor: this.options.webId,
      }).catch(() => ({ delivered: false }));
      if (!result.delivered) failed = true;
    }
    if (failed) throw new ShareError("network");
  }
  /**
   * Whether `webId` holds a grant on the project right now, for the assignment notice
   * (06-tasks §5.7). `#members` lives in the tracker, which every Editor can write, so it
   * cannot decide who may be told about a task. Undefined when this account cannot read the
   * access rules (it is not a manager of the project); false when they could not be read.
   * Read-only, like `notify`.
   */
  async granted(webId: string): Promise<boolean | undefined> {
    try {
      const { people } = await this.enqueue(() =>
        this.readGrantees(this.options.trackerUrl, new AbortController().signal),
      );
      return people.some((person) => person.webId === webId);
    } catch (error) {
      return error instanceof ShareError && error.code === "forbidden" ? undefined : false;
    }
  }
  /**
   * Who the project is shared with, for `notify`: a strictly read-only path. Unlike
   * `readState` it never creates an access document or tightens the folder, so a
   * notice can never change access, even on a project whose access was never set.
   */
  private async readGrantees(url: string, signal: AbortSignal) {
    this.validate(url);
    const document = await this.io.read(url);
    const tracker = new TaskTracker(`${url}#this`, document.dataset, DataFactory);
    if (!tracker.isTracker || tracker.stateStore !== this.options.folderUrl)
      throw new ShareError("unsupported");
    const title = tracker.title?.trim() || "a project";
    const acl = await this.acl(url, signal);
    // No access document: the project is shared with nobody, so there is nobody to tell.
    if (!acl) return { people: [] as People, title };
    this.state(url, acl);
    return { people: (await this.tracker.load(url, signal)).people, title };
  }
  async setGeneral(): Promise<void> {
    throw new ShareError("unsupported");
  }
  private error(error: unknown): ShareError {
    if (error instanceof ShareError) return error;
    if (error instanceof SharingError) return new ShareError("unsupported");
    if (error instanceof ModelError)
      return new ShareError(
        error.status === 412 ? "conflict" : error.status === 403 ? "forbidden" : "network",
        { cause: error },
      );
    return new ShareError(error instanceof TypeError ? "unsupported" : "network", { cause: error });
  }
}
