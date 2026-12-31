// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra

import { createOwnerOnlySweep, type OwnerOnlySweep } from "@jeswr/pod-access";
import type { Quad } from "@rdfjs/types";
import { Authorization } from "@solid/object";
import { isomorphic } from "rdf-isomorphic";
import { isDirectChild } from "../../../docs/lib/model/layout";
import { projectMoveData } from "../detail/task-data";
import { inside } from "../issues/discovery";
import { isIssuesProject } from "../issues/model";
import {
  commentsOfTasks,
  isProjectComment,
  readComment,
  sameComment,
  TaskCommentStore,
} from "./comments";
import { InboxAclRecoveryError, ModelError, ProjectFolderError } from "./errors";
import {
  accessRefused,
  listContainers,
  OFFLINE_ETAG,
  RdfIO,
  type Resource,
  readEach,
  requireEtag,
} from "./io";
import { TaskMove } from "./move";
import {
  DataFactory,
  documentUrl,
  NS,
  node,
  projectFolder,
  requireProjectFolder,
  requireTitle,
  Store,
  uniqueSlug,
} from "./rdf";
import { createTask, type TaskDetails, TaskItem, taskDetails, validateTask } from "./task";
import { createTracker, TaskTracker } from "./tracker";
import { cleanupEtag, type DeletedItem, documentIn, restoredTask } from "./trash";
import {
  changeTrashState,
  createOnce,
  matchesRestore,
  refusal,
  restoreRevision,
  type SavedCopy,
  sameDocument,
  type TrashAttempts,
  type TrashContents,
  TrashStore,
} from "./trash-store";
import { type PrivateIndexAccess, type Registration, TypeIndex } from "./type-index";

const initializationState = `${NS.SCHEDULING}initializationState`;
const initializationOwner = `${NS.SCHEDULING}initializationOwner`;
const cleanupResources = `${NS.SCHEDULING}cleanupResources`;
const deletionState = `${NS.SCHEDULING}deletionState`;
/** A reply may have arrived after the thread was copied. Keep it with its
 * original comment even when the original itself is unchanged. */
function changedThread(comments: Resource[], snapshot: TrashContents["rest"]) {
  const copied = new Map(snapshot.map((doc) => [doc.url, doc]));
  return comments.some((comment) => {
    const saved = copied.get(comment.url);
    if (saved) return !sameDocument(saved, comment);
    const { kind, target } = readComment(comment);
    return kind === "reply" && copied.has(target.slice(0, -3));
  });
}

/** How long ago a task must have changed before its time of change identifies what it says. */
const SETTLED_MS = 60_000;
/**
 * Whether the tracker was only claimed since `mine` was read: a client that is setting it up saves
 * it again to take its revision, which moves `dct:modified` and says nothing new.
 */
function onlyClaimed(mine: Resource, latest: Resource): boolean {
  const [before, after] = [mine, latest].map((resource) => {
    const dataset = new Store([...resource.dataset]);
    const tracker = node(`${mine.url}#this`, dataset);
    const claimed = tracker.date(`${NS.DCT}modified`)?.getTime();
    // A tracker being cleaned up is on its way out, whatever it says.
    const leaving = tracker.text(initializationState) === "cleanup";
    for (const kept of [initializationState, initializationOwner, `${NS.DCT}modified`])
      tracker.clear(kept);
    return { claimed, leaving, quads: [...dataset] };
  }) as [Claim, Claim];
  return (
    !after.leaving && before.claimed !== after.claimed && isomorphic(before.quads, after.quads)
  );
}
interface Claim {
  claimed: number | undefined;
  leaving: boolean;
  quads: Quad[];
}
interface ProjectCleanup {
  resource: Resource;
  resources: Pick<Resource, "url" | "etag">[];
  title: string;
  inbox: boolean;
}
export interface StoredTask extends Resource {
  task: TaskItem;
}
export interface StoredProject extends Resource {
  tracker: TaskTracker;
  /** This restore kept a comment edited since the backup. */
  keptNewerComments?: boolean;
}
/** Kept by one create operation, including when a PUT commits without a response. */
export interface ProjectCreation {
  owner: string;
  reservation?: { name: string; dataset: Store } | undefined;
}
export interface DeletionOptions {
  trash?: boolean;
  projectTitle?: string | undefined;
  onSkipped?: (status: number) => void;
  /** Check a retried project's scope against what the person confirmed. */
  checkTasks?: (tasks: readonly StoredTask[], uncopied: boolean) => void;
  /** A failed check after a lost DELETE must stop dependent deletions until a fresh read. */
  onUnconfirmed?: () => void;
  onProjectCopy?: (copy: Pick<Resource, "url" | "etag">) => void;
}
export type TrashAudience = "owner" | "others" | "unknown";
export interface StoreOptions {
  storage: string;
  webId: string;
  /** Scope-guarded authenticated fetch supplied by the caller, never a global fallback. */
  fetch: typeof globalThis.fetch;
  now?: () => Date;
  uuid?: () => string;
  typeIndex?: boolean;
  /**
   * Required for project initialization, even without a Type Index. Confirm
   * owner-only effective ACL/ACP access at each supplied URL, including private
   * inheritance for containers. For absent resources, check the policy they will
   * inherit before creation. The empty Tasks root may need a policy established.
   * Check only the target and its effective inheritance/overrides; do not require
   * privacy across its descendants or remove deliberate grants on other projects.
   * Return true only when confirmed; unreadable/unsupported policy fails closed.
   */
  ensurePrivateTasksAccess?: PrivateIndexAccess;
  readTrashAudience?: (folder: string) => Promise<TrashAudience>;
  trashAttempts?: TrashAttempts;
  /** Required for registration; verify/establish effective owner-only ACL/ACP access. */
  ensurePrivateIndexAccess?: PrivateIndexAccess;
}
/** Hook-free port of Pod Manager's one-resource-per-item productivity store. */
export class TaskStore {
  comments(project: StoredProject, task: StoredTask): TaskCommentStore {
    this.taskFolder(project);
    return new TaskCommentStore(project, task, this.options.webId, this.options.fetch);
  }
  readonly projects: string;
  private readonly io: RdfIO;
  private readonly index: TypeIndex;
  private readonly now: () => Date;
  private readonly uuid: () => string;
  private readonly trash: TrashStore;
  private readonly pendingCleanup = new Map<string, ProjectCleanup>();
  constructor(private readonly options: StoreOptions) {
    this.projects = new URL("tasks/projects/", options.storage).href;
    this.io = new RdfIO(options.fetch);
    this.index = new TypeIndex(
      this.io,
      options.storage,
      options.webId,
      options.ensurePrivateIndexAccess,
    );
    this.now = options.now ?? (() => new Date());
    this.uuid = options.uuid ?? (() => crypto.randomUUID());
    this.trash = new TrashStore(
      this.io,
      this.projects,
      options.webId,
      this.now,
      this.uuid,
      (target) => this.protectTasks(target),
      options.trashAttempts,
    );
  }
  /**
   * The folder this project's tasks live in. A tracker can be written by everyone who may edit
   * the project, so its `wf:stateStore` is only ever accepted when it is the folder named after
   * the tracker. An Issues container must be a strict child of its tracker's own directory, away
   * from Tasks data.
   */
  protected taskFolder(project: StoredProject): string {
    const container = project.tracker.stateStore;
    if (!isIssuesProject(project)) {
      try {
        return requireProjectFolder(project.url, container);
      } catch (cause) {
        throw new ProjectFolderError(project, cause);
      }
    }
    const directory = new URL("./", project.url).href;
    if (
      !container?.endsWith("/") ||
      container === directory ||
      !inside(container, directory) ||
      inside(container, this.projects) ||
      inside(this.projects, container)
    )
      throw new ModelError(400, container ?? project.url);
    return container;
  }
  private async trackerAt(url: string, previous?: StoredProject): Promise<StoredProject> {
    const resource = await this.io.read(documentUrl(url), previous);
    const tracker = new TaskTracker(`${resource.url}#this`, resource.dataset, DataFactory);
    if (!tracker.isTracker) throw new TypeError("Expected a wf:Tracker.");
    return { ...resource, tracker };
  }
  /** Fails with `ProjectFolderError`, which carries the project, when its task folder is not its own. */
  async readProject(url: string, previous?: StoredProject): Promise<StoredProject> {
    const project = await this.trackerAt(url, previous);
    // Issues trackers may have no `wf:stateStore`; IssuesTaskStore resolves and checks theirs.
    if (!isIssuesProject(project)) this.taskFolder(project);
    return project;
  }
  /** Whether `repairProjectFolder` applies: only the app's own projects folder fixes the location. */
  canRepairProjectFolder(url: string): boolean {
    try {
      requireProjectFolder(url, projectFolder(url), this.projects);
      return true;
    } catch {
      return false;
    }
  }
  /** Point the tracker back at its own task folder, over the revision just read. */
  async repairProjectFolder(url: string): Promise<StoredProject> {
    const folder = requireProjectFolder(url, projectFolder(url), this.projects);
    const project = await this.trackerAt(url);
    if (project.tracker.stateStore === folder) return project;
    return this.updateProject(project, (tracker) => {
      tracker.stateStore = folder;
    });
  }
  async listProjects(
    onError?: (url: string, error: unknown) => void,
    { strict = false, collection }: { strict?: boolean; collection?: string } = {},
  ): Promise<StoredProject[]> {
    // Family mutations need only the collection whose trackers can share parent links.
    const root = collection ?? this.projects;
    const members = this.io.list(root, { strict });
    const registered =
      this.options.typeIndex === false
        ? Promise.resolve([])
        : this.index.locations(`${NS.WF}Tracker`);
    registered.catch(() => {});
    const urls = new Set(
      (await members).filter(
        (url) => url.endsWith(".ttl") && (!collection || new URL("./", url).href === collection),
      ),
    );
    const registrations = await registered;
    // The projects folder is itself registered: it has just been listed.
    const listings = await listContainers(collection ? [] : registrations, (url) =>
      url === root ? members : this.io.list(url, { strict }),
    );
    for (const reg of registrations) {
      if (reg.kind === "instance") {
        // Directly registered trackers need not end in .ttl; keep those in this family.
        const url = documentUrl(reg.location);
        if (!collection || new URL("./", url).href === collection) urls.add(url);
      } else if (!collection) {
        const listed = listings.get(reg.location) as PromiseSettledResult<string[]>;
        if (listed.status === "fulfilled") {
          for (const url of listed.value) if (url.endsWith(".ttl")) urls.add(url);
        } else {
          if (!onError) throw listed.reason;
          onError(reg.location, listed.reason);
        }
      }
    }
    const projects: StoredProject[] = [];
    const candidates = [...urls];
    const reads = await readEach(candidates, async (url) => {
      const resource = strict ? await this.io.read(url) : await this.readListedResource(url);
      if (!resource) return undefined;
      const tracker = new TaskTracker(`${resource.url}#this`, resource.dataset, DataFactory);
      if (!tracker.isTracker) return undefined;
      const project = { ...resource, tracker };
      if (!isIssuesProject(project)) this.taskFolder(project);
      return project;
    });
    for (const [index, read] of reads.entries()) {
      if (read.status === "fulfilled") {
        if (read.value) projects.push(read.value);
      } else {
        if (onError) onError(candidates[index] as string, read.reason);
        // One project that needs repair must not stop work in the others.
        else if (strict || !(read.reason instanceof ProjectFolderError)) throw read.reason;
      }
    }
    return projects.sort((a, b) => (a.tracker.position ?? 0) - (b.tracker.position ?? 0));
  }
  private async readListedResource(
    url: string,
    previous?: Resource,
  ): Promise<Resource | undefined> {
    try {
      return await this.io.read(url, previous);
    } catch (error) {
      // Registrations and container listings can outlive the resources they name.
      if (error instanceof ModelError && [404, 410].includes(error.status)) return undefined;
      throw error;
    }
  }
  private registrations(stateStore: string): Registration[] {
    return [
      { forClass: `${NS.WF}Tracker`, location: this.projects, kind: "instanceContainer" },
      { forClass: `${NS.WF}Task`, location: stateStore, kind: "instanceContainer" },
    ];
  }
  private async register(stateStore: string): Promise<void> {
    if (this.options.typeIndex === false) return;
    await this.index.register(this.registrations(stateStore));
  }
  /** Before anything is created or repaired: the app's folder exists, and both are the owner's alone. */
  private async protectFolders(): Promise<void> {
    const root = new URL("tasks/", this.options.storage).href;
    if (!this.options.ensurePrivateTasksAccess)
      throw new TypeError("A Tasks ACL/ACP access verifier is required.");
    // Only an empty app root may be created before protection is established.
    await this.io.folder(root);
    // Two whole checks, neither with a sweep, side by side. The first refusal is reported.
    for (const check of await readEach([root, this.projects], (url) => this.protectTasks(url)))
      if (check.status === "rejected") throw check.reason;
  }
  private async protectTasks(target: string, sweep?: OwnerOnlySweep): Promise<void> {
    const verify = this.options.ensurePrivateTasksAccess;
    if (!verify) throw new TypeError("A Tasks ACL/ACP access verifier is required.");
    const { webId } = this.options;
    const confirmed = await (sweep ? verify(target, webId, sweep) : verify(target, webId));
    if (confirmed !== true) throw new ModelError(403, target);
  }
  /** Whether the lists on screen stand in for ones the pod has not answered for yet. */
  get unread(): boolean {
    return false;
  }
  /**
   * Reopen an Inbox whose creation finished, with reads and access checks alone. Only a tracker
   * marked ready qualifies: no creator is still working on it, so there is nothing to fence and
   * nothing to repair. Undefined means `bootstrapInbox` has to create, adopt or repair it.
   */
  private async openInbox(): Promise<StoredProject | undefined> {
    const url = `${this.projects}inbox.ttl`;
    const stateStore = `${this.projects}inbox/`;
    // One observation that writes nothing: creating, adopting or repairing checks again without it.
    const sweep = createOwnerOnlySweep();
    const registering =
      this.options.typeIndex === false
        ? Promise.resolve(true)
        : this.index.registered(this.registrations(stateStore), sweep);
    registering.catch(() => {});
    const [existing, members] = await Promise.all([
      this.io.optional(url),
      this.io.list(this.projects),
    ]);
    if (!existing || !members.includes(stateStore)) return undefined;
    const tracker = new TaskTracker(`${url}#this`, existing.dataset, DataFactory);
    const state = node(tracker.id, existing.dataset);
    if (
      !tracker.isTracker ||
      tracker.stateStore !== stateStore ||
      state.text(initializationState) !== "ready" ||
      state.text(deletionState) === "pending"
    )
      return undefined;
    const root = new URL("tasks/", this.options.storage).href;
    // Every policy is confirmed before the Inbox is returned; the first refusal is reported.
    // Tasks are written into the stateStore next, so its check is a whole walk of its
    // own, sharing nothing with the others.
    for (const check of await readEach([root, this.projects, url, stateStore], (target) =>
      this.protectTasks(target, target === stateStore ? createOwnerOnlySweep() : sweep),
    ))
      if (check.status === "rejected") throw check.reason;
    return (await registering) ? { ...existing, tracker } : undefined;
  }
  /**
   * The Inbox, made or repaired if need be. With `later`, a new Inbox is returned as soon as tasks
   * can be saved in it. Adding it to the Type Index, which only helps other apps find it, is then
   * still going on, and `later` receives the finished Inbox or why that failed. Until it has
   * finished, the next open goes through the repair above, which registers it.
   */
  async bootstrapInbox(
    later?: (finishing: Promise<StoredProject>) => void,
  ): Promise<StoredProject> {
    if (!this.pendingCleanup.has(`${this.projects}inbox.ttl`)) {
      const ready = await this.openInbox();
      if (ready) return ready;
    }
    await this.protectFolders();
    await this.retryCleanup("Inbox", true);
    const url = `${this.projects}inbox.ttl`;
    for (let attempt = 0; ; attempt++) {
      try {
        // The client that won may have finished meanwhile: claiming its Inbox again would only
        // take the revision it holds away from it.
        const ready = attempt > 0 ? await this.openInbox() : undefined;
        if (ready) return ready;
        const existing = await this.io.optional(url);
        if (existing) {
          await this.protectTasks(url);
          if (
            node(`${existing.url}#this`, existing.dataset).text(initializationState) === "cleanup"
          ) {
            await this.resumeCleanup(existing, "Inbox", true);
            continue;
          }
          const project = await this.readProject(url);
          const stateStore = this.taskFolder(project);
          await this.protectTasks(stateStore);
          // The tracker coordinates adoption and cleanup; existing LDP containers
          // cannot be replaced with PUT on Community Solid Server.
          let resource = await this.claimResource(project, project.tracker.id);
          await this.openTaskFolder(stateStore, true);
          // Finished: the next open can skip these fences.
          resource = await this.claimResource(resource, project.tracker.id, true);
          return {
            ...resource,
            tracker: new TaskTracker(project.tracker.id, resource.dataset, DataFactory),
          };
        }
        // The folders were checked just above; a later attempt checks them again.
        return attempt === 0
          ? await this.startProject("Inbox", true, undefined, later)
          : await this.createProject("Inbox", true);
      } catch (error) {
        // A concurrent first-use client won the reservation. Re-read and repair it.
        if (!(error instanceof ModelError && error.status === 412 && attempt < 2)) throw error;
      }
    }
  }
  async createProject(
    title: string,
    inbox = false,
    operation: ProjectCreation = { owner: crypto.randomUUID() },
  ): Promise<StoredProject> {
    requireTitle(title);
    await this.protectFolders();
    return this.startProject(title, inbox, operation);
  }
  /** Create a project; the caller has just called `protectFolders()`. */
  private async startProject(
    title: string,
    inbox: boolean,
    operation: ProjectCreation = { owner: crypto.randomUUID() },
    later?: (finishing: Promise<StoredProject>) => void,
  ): Promise<StoredProject> {
    // Retry recoverable failures only for this project, never block unrelated titles.
    await this.retryCleanup(title, inbox);
    // A folder this call has just made holds nothing yet.
    const made = await this.io.folder(this.projects);
    const used = (made ? [] : await this.io.list(this.projects)).map((url) => {
      const path = url.replace(/\/$/, "");
      return path.slice(path.lastIndexOf("/") + 1).replace(/\.ttl$/, "");
    });
    // Inbox has a fixed address. Opening it must work even if Trash is unavailable.
    const deleted = inbox ? [] : await this.trash.projectNames();
    if (operation.reservation && deleted.includes(operation.reservation.name))
      throw new ModelError(409, this.trash.folder);
    used.push(...deleted);
    candidates: for (let attempt = 0; attempt < 100; attempt++) {
      const reservation = operation.reservation;
      const name = reservation?.name ?? (inbox ? "inbox" : uniqueSlug(title, used));
      const url = `${this.projects}${name}.ttl`;
      const stateStore = `${this.projects}${name}/`;
      // Auxiliary documents can outlive a deleted project. Never adopt their old grants.
      const targets = [url, stateStore];
      const leftover = await readEach(targets, (resource) => this.io.optional(`${resource}.acl`));
      for (const [index, read] of leftover.entries()) {
        if (read.status === "rejected") throw read.reason;
        const acl = read.value;
        const resource = targets[index] as string;
        if (!acl) continue;
        if (reservation) throw new ModelError(409, acl.url, acl.etag);
        if (inbox) await this.repairInboxAcl(resource, acl);
        else {
          used.push(name);
          continue candidates;
        }
      }
      // Two whole checks, neither with a sweep, side by side. The first refusal is reported.
      for (const check of await readEach([url, stateStore], (target) => this.protectTasks(target)))
        if (check.status === "rejected") throw check.reason;
      let intended = reservation;
      if (!intended) {
        const { dataset } = createTracker(url, title, stateStore, [this.options.webId], this.now());
        node(`${url}#this`, dataset).setText(initializationOwner, operation.owner);
        intended = { name, dataset };
        operation.reservation = intended;
      }
      let resource = reservation ? await this.io.optional(url) : undefined;
      if (resource) {
        const tracker = new TaskTracker(`${url}#this`, resource.dataset, DataFactory);
        if (
          !tracker.isTracker ||
          tracker.stateStore !== stateStore ||
          node(tracker.id, resource.dataset).text(initializationOwner) !== operation.owner
        )
          throw new ModelError(412, url, resource.etag);
        if (node(tracker.id, resource.dataset).text(initializationState) === "ready")
          return { ...resource, tracker };
      } else {
        try {
          resource = await this.io.write(url, intended.dataset, { create: true });
        } catch (error) {
          // Only a definite collision before acquiring a reservation may choose a new slug.
          if (!(error instanceof ModelError && error.status === 412) || inbox || reservation)
            throw error;
          operation.reservation = undefined;
          used.push(name);
          continue;
        }
      }
      let container: Resource | undefined;
      try {
        if (later) {
          await this.taskContainer(stateStore);
          const finishing = this.finishInbox(url, stateStore);
          // Whoever asked for it reports a failure.
          finishing.catch(() => {});
          later(finishing);
          const tracker = new TaskTracker(`${url}#this`, resource.dataset, DataFactory);
          return { ...resource, tracker };
        }
        await this.openTaskFolder(stateStore, inbox, (made) => {
          container = made;
        });
        // Finalize only while this attempt still owns its tracker revision.
        resource = await this.claimResource(resource, `${url}#this`, true);
      } catch (error) {
        const cleanup = { resource, resources: container ? [container] : [], title, inbox };
        this.pendingCleanup.set(resource.url, cleanup);
        try {
          await this.cleanupProject(cleanup);
        } catch (cleanupError) {
          throw new AggregateError([error, cleanupError], "Project creation and cleanup failed.");
        }
        throw error;
      }
      return {
        ...resource,
        tracker: new TaskTracker(`${url}#this`, resource.dataset, DataFactory),
      };
    }
    throw new ModelError(409, this.projects);
  }
  private async repairInboxAcl(resource: string, acl: Resource): Promise<void> {
    try {
      await this.protectTasks(resource);
    } catch (cause) {
      throw new InboxAclRecoveryError(resource, cause);
    }
    const dataset = new Store();
    const subject = `${acl.url}#owner`;
    const rule = new Authorization(subject, dataset, DataFactory);
    const namespace = "http://www.w3.org/ns/auth/acl#";
    rule.type.add(`${namespace}Authorization`);
    rule.agent.add(this.options.webId);
    for (const mode of ["Read", "Write", "Control"]) rule.mode.add(namespace + mode);
    node(subject, dataset).setIri(`${namespace}accessTo`, resource);
    if (resource.endsWith("/")) node(subject, dataset).setIri(`${namespace}default`, resource);
    await this.io.write(acl.url, dataset, { etag: acl.etag });
  }
  /** Change representation bytes so even content-based strong validators advance. */
  private async claimResource(
    resource: Resource,
    subject: string,
    ready = false,
  ): Promise<Resource> {
    const dataset = new Store([...resource.dataset]);
    const value = node(subject, dataset);
    if (value.text(initializationState) === "cleanup" || value.text(deletionState) === "pending")
      throw new ModelError(412, resource.url, resource.etag);
    if (ready) value.setText(initializationState, "ready");
    const previous = value.date(`${NS.DCT}modified`)?.getTime() ?? -Infinity;
    value.setDate(`${NS.DCT}modified`, new Date(Math.max(this.now().getTime(), previous + 1)));
    return this.io.write(resource.url, dataset, { etag: resource.etag });
  }
  private async retryCleanup(title: string, inbox: boolean): Promise<void> {
    for (const cleanup of this.pendingCleanup.values())
      if (cleanup.title === title && cleanup.inbox === inbox) await this.cleanupProject(cleanup);
  }
  private async taskContainer(url: string): Promise<Resource | undefined> {
    const dataset = new Store();
    // Distinguish generations on servers that preserve client container metadata;
    // CSS ignores PUT bodies and generates its own creation/modification metadata.
    node(url, dataset).setText(initializationOwner, crypto.randomUUID());
    return this.io.container(url, dataset);
  }
  /**
   * Make a project's task folder and register it. The Inbox always has the same folder, so what
   * registering it adds stays right even if making the folder fails and is tried again; both are
   * then done at once. Any other project is registered only once its folder is there.
   */
  private async openTaskFolder(
    stateStore: string,
    inbox: boolean,
    onMade?: (container: Resource | undefined) => void,
  ): Promise<void> {
    const making = this.taskContainer(stateStore).then(onMade);
    if (!inbox) await making;
    // Neither is left running when the other fails: a clean-up would race with it.
    for (const step of await Promise.allSettled([making, this.register(stateStore)]))
      if (step.status === "rejected") throw step.reason;
  }
  /** Register an Inbox that is already in use, then mark it ready over whatever it says by now. */
  private async finishInbox(url: string, stateStore: string): Promise<StoredProject> {
    await this.register(stateStore);
    for (let attempt = 0; ; attempt++) {
      try {
        const resource = await this.claimResource(await this.io.read(url), `${url}#this`, true);
        const tracker = new TaskTracker(`${url}#this`, resource.dataset, DataFactory);
        return { ...resource, tracker };
      } catch (error) {
        if (!(error instanceof ModelError && error.status === 412 && attempt < 2)) throw error;
      }
    }
  }
  private async resumeCleanup(resource: Resource, title: string, inbox: boolean): Promise<void> {
    const marker = node(`${resource.url}#this`, resource.dataset);
    if (!marker.text(initializationOwner)) throw new ModelError(412, resource.url, resource.etag);
    const tracker = new TaskTracker(marker.value, resource.dataset, DataFactory);
    const resources = [...marker.iris(cleanupResources)].map((url) => {
      // A malformed marker must never authorize deleting an unrelated resource.
      if (url !== projectFolder(resource.url) || url !== tracker.stateStore)
        throw new ModelError(412, resource.url, resource.etag);
      return { url, etag: requireEtag(node(url, resource.dataset).text(cleanupEtag) ?? null) };
    });
    const cleanup = { resource, resources, title, inbox };
    this.pendingCleanup.set(resource.url, cleanup);
    if (!(await this.cleanupProject(cleanup)))
      throw new ModelError(412, resource.url, resource.etag);
  }
  private async cleanupProject(cleanup: ProjectCleanup): Promise<boolean> {
    try {
      const dataset = new Store([...cleanup.resource.dataset]);
      const marker = node(`${cleanup.resource.url}#this`, dataset);
      marker.setText(initializationState, "cleanup");
      marker.setText(initializationOwner, crypto.randomUUID());
      marker.iris(cleanupResources).clear();
      for (const resource of cleanup.resources) {
        marker.iris(cleanupResources).add(resource.url);
        node(resource.url, dataset).setText(cleanupEtag, requireEtag(resource.etag));
      }
      // Persist the recovery record and conditionally claim its ownership before
      // every deletion pass. Stale creators/recoverers cannot acquire this fence.
      cleanup.resource = await this.io.write(cleanup.resource.url, dataset, {
        etag: cleanup.resource.etag,
      });
      for (const resource of cleanup.resources) {
        try {
          await this.io.remove(resource.url, resource.etag);
        } catch (error) {
          if (!(error instanceof ModelError && [404, 412].includes(error.status))) throw error;
        }
      }
      cleanup.resources = [];
      await this.io.remove(cleanup.resource.url, cleanup.resource.etag);
    } catch (error) {
      // Ownership loss is terminal. Retrying with an obsolete validator can never
      // succeed and must never remove an adopted project or its container.
      if (!(error instanceof ModelError && [404, 412].includes(error.status))) throw error;
      this.pendingCleanup.delete(cleanup.resource.url);
      return false;
    }
    this.pendingCleanup.delete(cleanup.resource.url);
    return true;
  }
  async updateProject(
    project: StoredProject,
    change: (tracker: TaskTracker) => void,
  ): Promise<StoredProject> {
    if (node(project.tracker.id, project.dataset).text(deletionState) === "pending")
      throw new ModelError(412, project.url, project.etag);
    const save = async (current: Resource): Promise<StoredProject> => {
      const dataset = new Store([...current.dataset]);
      const tracker = new TaskTracker(`${project.url}#this`, dataset, DataFactory);
      change(tracker);
      requireTitle(tracker.title);
      tracker.modified = this.now();
      const resource = await this.io.write(project.url, dataset, { etag: current.etag });
      return { ...resource, tracker };
    };
    try {
      return await save(project);
    } catch (error) {
      if (!(error instanceof ModelError && error.status === 412)) throw error;
      // Another tab opening a new pod for the first time claims the same Inbox, which moves its
      // revision without changing what it says. That is not somebody else's edit.
      const latest = await this.io.optional(project.url);
      if (!latest || !onlyClaimed(project, latest)) throw error;
      return await save(latest);
    }
  }
  async readTask(url: string): Promise<StoredTask> {
    const resource = await this.io.read(documentUrl(url));
    const task = new TaskItem(`${resource.url}#it`, resource.dataset, DataFactory);
    if (!task.isTask) throw new TypeError("Expected a wf:Task.");
    return { ...resource, task };
  }
  /** Strict reads fail on missing/unreadable resources; membership cleanup can skip invalid tasks. */
  async listTasks(
    stateStore: string,
    {
      strict = false,
      skipInvalid = false,
      reuse = false,
      onInvalid,
    }: {
      strict?: boolean;
      /** Take tasks whose time of change in the listing is as it was from what is already read. */
      reuse?: boolean;
      skipInvalid?: boolean;
      /** Parsed documents rejected by task validation, for narrowly scoped membership cleanup. */
      onInvalid?: (resource: Resource) => Promise<void>;
    } = {},
  ): Promise<StoredTask[]> {
    if (reuse) return this.listKnownTasks(stateStore);
    const tasks: StoredTask[] = [];
    const members = (await this.io.list(stateStore, { strict })).filter((url) =>
      isTaskMember(url, stateStore),
    );
    for (const read of await readEach(members, (url) =>
      strict ? this.io.read(url) : this.readListedResource(url),
    )) {
      if (read.status === "rejected") {
        if (skipInvalid && read.reason instanceof TypeError) continue;
        throw read.reason;
      }
      const resource = read.value;
      if (!resource) continue;
      if (strict) {
        try {
          const data = taskDetails(resource.url, resource.dataset);
          if (!data) throw new TypeError("Expected a wf:Task.");
          validateTask(data);
        } catch (error) {
          if (skipInvalid) {
            await onInvalid?.(resource);
            continue;
          }
          throw error;
        }
      }
      const task = new TaskItem(`${resource.url}#it`, resource.dataset, DataFactory);
      if (task.isTask) tasks.push({ ...resource, task });
    }
    return tasks;
  }
  /** Tasks as last read, with the time of change their folder gave then. */
  private readonly known = new Map<string, { item: StoredTask; modified?: number }>();
  /** A folder that was refused must be read afresh if access returns. */
  forgetTaskList(folder: string) {
    for (const url of this.known.keys()) if (url.startsWith(folder)) this.known.delete(url);
  }
  /**
   * A task is read again only when its folder gives it another time of change than when it was
   * last read. Servers give that time in whole seconds, so one within the last minute says
   * nothing yet: the task may change again in the same second. Without a reliable
   * date, check each document's own version every time, even if the folder is unchanged.
   */
  private async listKnownTasks(stateStore: string): Promise<StoredTask[]> {
    const members = (await this.io.members(stateStore)).filter(({ url }) =>
      isTaskMember(url, stateStore),
    );
    const listed = new Set(members.map(({ url }) => url));
    for (const url of this.known.keys())
      if (url.startsWith(stateStore) && !listed.has(url)) this.known.delete(url);
    const settled = this.now().getTime() - SETTLED_MS;
    const read = async ({ url, modified }: (typeof members)[number]) => {
      const dated = modified !== undefined && modified < settled;
      const known = this.known.get(url);
      if (dated && known?.modified === modified) return known.item;
      const saved = dated
        ? await this.savedMember(url, modified).catch(() => undefined)
        : undefined;
      const resource = saved ?? (await this.readListedResource(url, known?.item));
      this.known.delete(url);
      if (!resource) return undefined;
      const item =
        resource === known?.item
          ? known.item
          : {
              ...resource,
              task: new TaskItem(`${resource.url}#it`, resource.dataset, DataFactory),
            };
      if (!item.task.isTask) return undefined;
      // A change that has yet to reach the pod is not what the folder's time describes.
      if (!resource.etag?.startsWith(OFFLINE_ETAG)) {
        if (!dated) this.known.set(url, { item });
        else if (saved || this.keepMember(url, modified)) this.known.set(url, { item, modified });
      }
      return item;
    };
    const tasks: StoredTask[] = [];
    let failure: PromiseRejectedResult | undefined;
    for (const result of await readEach(members, read)) {
      if (result.status === "rejected") {
        // A transient failure can leave the list visible. A refusal anywhere in it cannot.
        if (accessRefused(result.reason)) throw result.reason;
        failure ??= result;
      } else if (result.value) tasks.push(result.value);
    }
    if (failure) throw failure.reason;
    return tasks;
  }
  /** This device's own copy of a task that has not changed since `modified`, if it keeps any. */
  protected async savedMember(_url: string, _modified: number): Promise<Resource | undefined> {
    return undefined;
  }
  /** Whether the task just read is what its folder describes: false for an old copy of it. */
  protected keepMember(_url: string, _modified: number): boolean {
    return true;
  }
  /** Remove only the revoked member's assignee triple, even if other task fields are invalid. */
  async unassignInvalidTask(resource: Resource, webId: string): Promise<boolean> {
    const dataset = new Store([...resource.dataset]);
    const task = node(`${resource.url}#it`, dataset);
    if (!task.nodes(`${NS.RDF}type`).has(node(`${NS.WF}Task`, dataset))) return false;
    if (!task.nodes(`${NS.WF}assignee`).delete(node(webId, dataset))) return false;
    try {
      await this.io.write(resource.url, dataset, { etag: resource.etag });
    } catch (error) {
      // As with validated tasks, a lost PUT response may already have removed the assignment.
      const current = await this.io.read(resource.url);
      if (
        node(`${resource.url}#it`, current.dataset)
          .nodes(`${NS.WF}assignee`)
          .has(node(webId, current.dataset))
      )
        throw error;
    }
    return true;
  }
  async createTask(
    project: StoredProject,
    data: TaskDetails,
    id = this.uuid(),
    /** Capture the exact payload before a possibly ambiguous write, for ownership checks. */
    onReserved?: (resource: Resource) => void,
  ): Promise<StoredTask> {
    const container = this.taskFolder(project);
    if (!/^[a-zA-Z0-9-]+$/.test(id)) throw new TypeError("Invalid task identifier.");
    const url = `${container}${id}.ttl`;
    const now = this.now();
    const dataset = createTask(url, {
      ...data,
      project: project.tracker.id,
      created: data.created ?? now,
      modified: now,
    });
    onReserved?.({ url, dataset: new Store([...dataset]), etag: null });
    const resource = await this.io.write(url, dataset, { create: true });
    return { ...resource, task: new TaskItem(`${url}#it`, resource.dataset, DataFactory) };
  }
  async updateTask(item: StoredTask, change: (task: TaskItem) => void): Promise<StoredTask> {
    const dataset = new Store([...item.dataset]);
    const task = new TaskItem(`${item.url}#it`, dataset, DataFactory);
    change(task);
    task.modified = this.now();
    const data = taskDetails(item.url, dataset);
    if (!data) throw new TypeError("Expected a wf:Task.");
    validateTask(data);
    this.known.delete(item.url);
    const resource = await this.io.write(item.url, dataset, { etag: item.etag });
    return { ...resource, task };
  }
  /**
   * Requests that belong together. A store that queues writes keeps theirs in order across
   * resources, from each `start` on, and leaves every other request alone.
   */
  protected ordered(): {
    fetch: typeof globalThis.fetch;
    start: (queueCopy?: boolean) => void;
    queued?: () => boolean;
    bindTrash?: (url: string) => void;
  } {
    return { fetch: this.options.fetch, start: () => {} };
  }
  /** Prepare once so Retry uses the same data, destination and reference revisions. */
  prepareTaskMove(
    item: StoredTask,
    source: StoredProject,
    target: StoredProject,
    id = this.uuid(),
  ): TaskMove {
    this.taskFolder(source);
    const container = this.taskFolder(target);
    if (!/^[a-zA-Z0-9-]+$/.test(id)) throw new TypeError("Invalid task identifier.");
    const url = `${container}${id}.ttl`;
    const now = this.now();
    const dataset = createTask(url, {
      ...projectMoveData(item, source, target),
      created: item.task.created ?? now,
      modified: now,
    });
    const ordered = this.ordered();
    const move = new TaskMove(
      new RdfIO(ordered.fetch),
      item,
      { url, dataset },
      async () => {
        // Children and occurrences (including reopened copies) may remain in other projects.
        const projects = new Map(
          [source, target, ...(await this.listProjects())].map((project) => [project.url, project]),
        );
        const references = new Map<string, StoredTask>();
        for (const project of projects.values())
          for (const child of await this.listTasks(project.tracker.stateStore as string))
            if (child.task.parent === item.task.id || child.task.clonedFrom === item.task.id)
              references.set(child.url, child);
        return [...references.values()];
      },
      now,
      (previous) =>
        this.comments(source, item).prepareMove(`${container}comments/`, `${url}#it`, previous),
    );
    const run = move.run.bind(move);
    move.run = () => {
      ordered.start();
      return run();
    };
    return move;
  }
  /** Create, remap child/occurrence links, then delete, reconciling before compensation. */
  async moveTaskToProject(
    item: StoredTask,
    source: StoredProject,
    target: StoredProject,
    id = this.uuid(),
  ): Promise<StoredTask> {
    if (source.url === target.url) return item;
    return this.prepareTaskMove(item, source, target, id).run();
  }
  /** Only the offline store may defer checking the folder until the copy is delivered. */
  protected queueTrash(_item: StoredTask) {
    return false;
  }
  /** A retry may confirm an absent task without issuing another DELETE. */
  async confirmTaskDeletion(url: string) {
    await this.trash.confirmMissing(url);
    this.invalidateTrash();
  }
  async deleteTask(item: StoredTask, options: DeletionOptions = {}): Promise<void> {
    if (options.trash && item.url.startsWith(this.projects)) {
      const ordered = this.ordered();
      const queued = this.queueTrash(item);
      ordered.start(queued);
      const io = new RdfIO(ordered.fetch);
      // An unreadable thread stays where it is. The remaining threads travel with the task.
      const comments = await this.commentStore(item)
        .snapshot([], "trash")
        .catch(() => []);
      const copy = await this.trash.save(
        item,
        comments,
        item.task.title,
        options.projectTitle,
        io,
        queued,
      );
      ordered.bindTrash?.(copy.url);
      try {
        await io.remove(item.url, item.etag);
      } catch (error) {
        // A queued copy has no pod revision to tidy up yet.
        if (queued || ordered.queued?.()) throw error;
        // Only one check after a lost reply. If it fails, retain the retry details
        // and stop dependent deletes until the user retries with a fresh view.
        const remaining = await this.readListedResource(item.url).catch((failure: unknown) => {
          options.onUnconfirmed?.();
          throw failure;
        });
        if (remaining) {
          await this.trash.unused(item, copy, error, remaining).catch(() => {});
          throw error;
        }
        copy.fresh = false;
      }
      if (queued || ordered.queued?.()) {
        this.trash.finish(item.url);
        return;
      }
      // A second client can see the copy immediately, but cannot take it until
      // the last conditional comment removal has settled.
      for (const comment of comments)
        await this.removeIfPresent(comment.url, comment.etag).catch((error: unknown) => {
          if (!refusal(error)) copy.fresh = false;
        });
      await this.trash.complete(copy, item.url);
      this.sweepTrash();
      return;
    }
    await this.io.remove(item.url, item.etag);
    // A project on another pod is explicitly outside this account's Trash.
    if (options.trash) options.onSkipped?.(403);
    // The task is gone: its comments must not outlive it. A failure here never undoes or
    // blocks the delete; it stays queued and is retried on the next delete or retry call.
    try {
      this.pendingCommentCleanup.set(item.url, this.commentStore(item));
    } catch (error) {
      console.warn("Tasks: cannot locate comments of a deleted task.", error);
    }
    await this.retryCommentCleanup();
  }
  private commentStore(item: Pick<StoredTask, "url" | "task">) {
    const folder = item.url.slice(0, item.url.lastIndexOf("/") + 1);
    return new TaskCommentStore(
      { tracker: { stateStore: folder } },
      item,
      this.options.webId,
      // A flushed pending delete can run as Tasks unmounts: keepalive reads outlive it too.
      (input, init) => this.options.fetch(input, { ...init, keepalive: true }),
    );
  }
  private readonly pendingCommentCleanup = new Map<string, TaskCommentStore>();
  /** Task URLs whose comments could not be removed yet. */
  get commentCleanupPending(): string[] {
    return [...this.pendingCommentCleanup.keys()];
  }
  /** Retry removing comments of deleted tasks. Failures are warned about and stay queued. */
  async retryCommentCleanup(): Promise<void> {
    for (const [url, comments] of [...this.pendingCommentCleanup]) {
      try {
        await comments.removeAll();
        this.pendingCommentCleanup.delete(url);
      } catch (error) {
        console.warn("Tasks: could not remove comments of a deleted task; will retry.", error);
      }
    }
  }
  /** Each resource keeps its own read validator; a conflict stops further removal. */
  async deleteSection(project: StoredProject, id: string): Promise<StoredProject> {
    const folder = this.taskFolder(project);
    if (!project.tracker.sections.some((section) => section.id === id))
      throw new TypeError("Unknown section.");
    for (const item of await this.listTasks(folder)) {
      if (item.task.types.has(id)) {
        await this.updateTask(item, (task) => task.types.delete(id));
      }
    }
    return this.updateProject(project, (tracker) => tracker.removeSection(id));
  }
  /**
   * Reserve the tracker before removing anything; the persisted marker permits recovery after a
   * restart. Only the project's own folder is removed, whatever folder its tracker names.
   */
  async deleteProject(project: StoredProject, options: DeletionOptions = {}): Promise<void> {
    const container = requireProjectFolder(project.url, projectFolder(project.url), this.projects);
    const current = await this.io.optional(project.url);
    if (!current) {
      await this.removeAcl(container);
      await this.removeAcl(project.url);
      await this.trash.confirmMissing(project.url);
      return;
    }
    const dataset = new Store([...current.dataset]);
    const marker = node(project.tracker.id, dataset);
    const pending = marker.text(deletionState) === "pending";
    if (!pending && current.etag !== project.etag)
      throw new ModelError(412, project.url, current.etag);
    requireEtag(current.etag);
    // The suffix identifies the copy across restarts. A numeric suffix from
    // an older client records a refusal, never permission to skip the backup.
    const previous = pending ? marker.text(initializationOwner)?.split(":")[1] : undefined;
    let tasks: StoredTask[] | undefined;
    let threads: Awaited<ReturnType<TaskStore["projectComments"]>> | undefined;
    let copy: SavedCopy | undefined;
    const resuming = previous?.endsWith(".ttl");
    if (options.trash || previous) {
      tasks = await this.listTasks(container);
      options.checkTasks?.(tasks, pending && !resuming);
      threads = await this.projectComments(container);
      if (resuming) {
        const saved = await this.trash.read(this.trash.folder + previous);
        if (saved.main.url !== project.url) throw new ModelError(409, project.url);
        // A newer revision was never copied. Leave it alone, even on a new device.
        const copied = (doc: Resource) => saved.rest.some((part) => sameDocument(doc, part));
        if (!tasks.every(copied)) throw new ModelError(412, project.url);
        if (!threads.items.every(copied)) threads.complete = false;
        threads.items = threads.items.filter(copied);
        copy = await this.trash.resume(saved);
      } else {
        const included = commentsOfTasks(threads.items, tasks);
        if (included.length !== threads.items.length) threads.complete = false;
        threads.items = included;
        copy = await this.trash.save(
          current,
          [...tasks, ...threads.items],
          project.tracker.title || "Untitled",
        );
      }
    }
    marker.setText(deletionState, "pending");
    const claim = crypto.randomUUID();
    marker.setText(
      initializationOwner,
      copy ? `${claim}:${copy.url.slice(this.trash.folder.length)}` : claim,
    );
    let reserved: Resource | undefined;
    try {
      reserved = await this.io.write(project.url, dataset, { etag: current.etag });
      // The creator may still have an unacknowledged clean-up in flight.
      // Only the winner of the tracker claim can renew the copy. Change
      // its bytes so even content-based validators fence that clean-up.
      if (copy?.recovered)
        copy = await changeTrashState(this.io, copy, { phase: "deleting", claim });
    } catch (error) {
      try {
        if (copy && reserved) {
          // No DELETE ran. If the creator removed the unused copy first,
          // release our own claim. Otherwise keep the link for Retry.
          const saved = await this.io.optional(copy.url);
          if (!saved) await this.io.write(project.url, current.dataset, { etag: reserved.etag });
          else {
            // Both the renewal reply and its first read-back can be lost.
            // Release only our version, never a concurrent restore.
            const record = node(copy.url, saved.dataset);
            if (
              saved.etag === copy.etag ||
              (record.text(deletionState) === "deleting" &&
                record.text(initializationOwner) === claim)
            )
              await this.trash.interrupt(saved);
          }
        } else if (copy) {
          // Never interrupt a competing tab just because our mark lost.
          const latest = await this.io.optional(project.url);
          if (
            latest &&
            node(project.tracker.id, latest.dataset).text(initializationOwner) ===
              marker.text(initializationOwner)
          )
            await this.trash.interrupt(copy);
          else if (latest?.etag === current.etag && !copy.recovered)
            await this.trash.unused(current, copy, error, latest);
        }
      } catch {
        // Preserve the original failure when the pod is still unavailable.
      }
      throw error;
    }
    try {
      for (const item of tasks ?? (await this.listTasks(container)))
        await this.removeIfPresent(item.url, item.etag);
      await this.removeProjectComments(container, threads);
      // Removing an own ACL first falls back to the private projects container.
      await this.removeAcl(project.url);
      try {
        await this.removeIfPresent(project.url, reserved.etag);
      } catch (error) {
        // A missing tracker confirms a committed delete even when its response was lost.
        if (!copy || (await this.io.optional(project.url))) throw error;
      }
    } catch (error) {
      if (copy) await this.trash.interrupt(copy).catch(() => {});
      throw error;
    }
    if (copy) {
      const saved = await this.trash.complete(copy, project.url);
      options.onProjectCopy?.({ url: saved.url, etag: saved.etag });
      this.sweepTrash();
    }
  }

  /** A comment that can't be read remains where it is, along with its folder. */
  private async projectComments(folder: string) {
    const container = `${folder}comments/`;
    const items: Resource[] = [];
    let failure: unknown;
    try {
      const urls = (await this.io.list(container)).filter((url) => documentIn(url, container));
      for (const read of await readEach(urls, (url) => this.readListedResource(url))) {
        if (read.status === "rejected") failure = read.reason;
        else if (read.value) {
          if (isProjectComment(read.value, folder)) items.push(read.value);
          else failure = new TypeError("Unrecognised document in the comments folder.");
        }
      }
    } catch (error) {
      failure = error;
    }
    return { items, complete: !failure, failure };
  }

  private async removeProjectComments(
    container: string,
    threads?: { items: Resource[]; complete: boolean },
  ) {
    const comments = `${container}comments/`;
    if (threads) {
      for (const comment of threads.items) {
        await this.removeAcl(comment.url);
        await this.removeIfPresent(comment.url, comment.etag);
      }
    } else {
      for (const url of await this.io.list(comments)) {
        // Never follow foreign or nested entries advertised by an untrusted listing.
        if (!isDirectChild(url, comments)) continue;
        const comment = await this.io.optional(url);
        if (!comment) continue;
        await this.removeAcl(url);
        await this.removeIfPresent(url, comment.etag);
      }
    }
    await this.removeAcl(comments);
    if (!threads || threads.complete) {
      const commentContainer = await this.io.optional(comments);
      if (commentContainer) await this.removeIfPresent(comments, commentContainer.etag);
    }
    // Auxiliary ACLs are listed by some pods; remove them before the folder DELETE.
    await this.removeAcl(container);
    if (!threads || threads.complete) {
      const resource = await this.io.optional(container);
      if (resource) await this.removeIfPresent(container, resource.etag);
    }
  }
  async trashAudience(): Promise<TrashAudience> {
    if (this.options.readTrashAudience) return this.options.readTrashAudience(this.trash.folder);
    return this.protectTasks(this.trash.folder).then(
      () => "owner" as const,
      () => "unknown" as const,
    );
  }

  private listing: ReturnType<TrashStore["load"]> | undefined;
  /** A pod notification or local change must not reuse an older, unfinished read. */
  invalidateTrash() {
    this.listing = undefined;
  }
  async loadTrash() {
    this.listing ??= this.trash.load((copy) => this.clearComments(copy));
    const reading = this.listing;
    try {
      return await reading;
    } finally {
      if (this.listing === reading) this.listing = undefined;
    }
  }

  /** Expire old copies even if the person never opens Trash. At most once a day per store. */
  private swept = Number.NEGATIVE_INFINITY;
  private sweepTrash() {
    this.invalidateTrash();
    const now = +this.now();
    if (now - this.swept < 86_400_000) return;
    this.swept = now;
    void this.loadTrash().catch(() => {
      this.swept = Number.NEGATIVE_INFINITY;
    });
  }

  async deleteForever(items: readonly DeletedItem[]) {
    let remaining = 0;
    let forbidden: ModelError | undefined;
    for (const item of items) {
      try {
        await this.trash.purge(item, (copy) => this.clearComments(copy));
      } catch (error) {
        remaining++;
        if (error instanceof ModelError && error.status === 403) forbidden = error;
      }
    }
    this.invalidateTrash();
    if (forbidden) throw forbidden;
    return remaining;
  }

  /** Keep the only complete revision while a project deletion is unfinished. Never remove
   * comments from a restored task or a replacement at the same address. */
  private async clearComments({ item, main, rest }: TrashContents) {
    const back = await this.io.optional(main.url);
    if (back) {
      // The only safe copy of a task can still be the one in Trash.
      if (
        item.kind === "task" &&
        !item.settled &&
        main.etag &&
        (!back.etag || back.etag === main.etag)
      )
        throw new ModelError(409, main.url);
      if (
        item.kind === "project" &&
        node(`${main.url}#this`, back.dataset).text(deletionState) === "pending"
      )
        throw new ModelError(409, main.url);
      return;
    }
    if (item.kind === "task") {
      const task = new TaskItem(`${main.url}#it`, main.dataset, DataFactory);
      const comments = await this.commentStore({ task, url: main.url }).snapshot();
      // The same task may have been deleted again offline. Its only threads
      // can still be here. Leave a changed conversation intact, replies included.
      if (!comments.length || (await this.trash.needsComments(item))) return;
      if (!changedThread(comments, rest) && !(await this.io.optional(main.url)))
        for (const comment of comments) await this.removeIfPresent(comment.url, comment.etag);
      return;
    }
    const folder = projectFolder(main.url);
    // A replacement project may already be taking shape. Do not touch its comments.
    if ((await this.io.list(folder)).some((url) => documentIn(url, folder))) return;
    const threads = await this.projectComments(folder);
    if (!threads.complete) throw threads.failure;
    if (
      threads.items.length &&
      ((await this.trash.needsComments(item)) || changedThread(threads.items, rest))
    )
      return;
    if (!(await this.io.optional(main.url))) await this.removeProjectComments(folder, threads);
  }

  async restoreFromTrash(item: DeletedItem, target?: StoredProject): Promise<StoredProject> {
    const copy = await this.trash.read(item.url, item);
    requireEtag(copy.resource.etag);
    const { phase } = copy.item;
    if (phase === "deleting" || phase === "purging") throw new ModelError(409, item.url);
    const destination =
      copy.item.kind === "project" ? copy.main.url : (target?.url ?? copy.item.projectUrl);
    if (copy.item.destination && copy.item.destination !== destination)
      throw new ModelError(409, item.url);
    let reserved = copy.resource;
    const begin = async () => {
      reserved = await this.trash.restoring(copy.resource, item, destination);
      this.invalidateTrash();
    };
    const { project, remaining } =
      copy.item.kind === "project"
        ? { project: await this.restoreProject(copy, begin), remaining: [] }
        : await this.restoreTask(copy, destination, begin);
    // Keep the original set of comment addresses intact across retries. Their
    // order determines the restored addresses until the copy has gone.
    await this.trash.drop(reserved);
    this.invalidateTrash();
    if (remaining.length) {
      try {
        if (
          !(await this.trash.needsComments(copy.item)) &&
          !(await this.io.optional(copy.main.url))
        )
          for (const comment of remaining) await this.removeIfPresent(comment.url, comment.etag);
      } catch {
        // All threads are already in the chosen project. Leave spare copies in place.
      }
    }
    return project;
  }

  private async restoreProject({ item, main, rest }: TrashContents, begin: () => Promise<void>) {
    const { url } = main;
    const folder = projectFolder(url);
    const current = await this.io.optional(url);
    const claim = current && node(`${url}#this`, current.dataset);
    // Only this copy's own interrupted deletion can be cancelled. Its remaining
    // documents may have changed or been added since the original snapshot.
    const cancel =
      claim?.text(deletionState) === "pending" &&
      claim.text(initializationOwner)?.split(":")[1] === item.url.slice(this.trash.folder.length);
    const dataset = new Store([...(cancel && current ? current.dataset : main.dataset)]);
    const tracker = new TaskTracker(`${url}#this`, dataset, DataFactory);
    tracker.stateStore = folder;
    tracker.archivedAt = undefined;
    tracker.setGroupMembers([this.options.webId]);
    const marker = node(tracker.id, dataset);
    marker.clear(deletionState);
    marker.setText(initializationState, "ready");
    marker.setText(initializationOwner, item.url);
    if (current && !cancel && !sameDocument(current, { url, dataset }))
      throw new ModelError(409, url);
    // An unfinished restore can have made some of these tasks. Never claim another
    // project's tasks just because it has no tracker yet.
    if (!cancel) {
      const documents = new Map(rest.map((doc) => [doc.url, doc]));
      for (const child of await this.io.list(folder)) {
        if (!documentIn(child, folder)) continue;
        const expected = documents.get(child);
        if (
          !expected ||
          !matchesRestore(
            await this.io.read(child),
            expected,
            restoreRevision(expected, item.deletedAt),
          )
        )
          throw new ModelError(409, url);
      }
    }
    await this.protectFolders();
    await this.protectTasks(url);
    await this.protectTasks(folder);
    await begin();
    await this.openTaskFolder(folder, false);
    await this.protectTasks(folder);
    if (item.comments) {
      await this.protectTasks(`${folder}comments/`);
      if (await this.io.folder(`${folder}comments/`)) await this.protectTasks(`${folder}comments/`);
    }
    // Each resource can have its own access rules. Never re-use a former sharing grant.
    let keptNewerComments = false;
    for (const doc of rest) {
      await this.protectTasks(doc.url);
      const revision = restoreRevision(doc, item.deletedAt);
      if (cancel && documentIn(doc.url, folder)) {
        const existing = await this.io.optional(doc.url);
        if (existing && existing.etag !== revision?.etag) continue;
      }
      if (documentIn(doc.url, `${folder}comments/`)) {
        const latest = await this.io.optional(doc.url);
        if (
          latest &&
          !matchesRestore(latest, doc, revision) &&
          isProjectComment(latest, folder) &&
          sameComment(doc, latest)
        ) {
          keptNewerComments = true;
          continue;
        }
      }
      await createOnce(this.io, doc, revision);
    }
    // Publish the tracker last. Never overwrite another project's claim.
    const resource =
      cancel && current
        ? await this.io.write(url, dataset, { etag: current.etag })
        : await createOnce(this.io, { url, dataset });
    return {
      ...resource,
      tracker: new TaskTracker(tracker.id, resource.dataset, DataFactory),
      ...(keptNewerComments && { keptNewerComments }),
    };
  }

  private async restoreTask(
    { item, main, rest }: TrashContents,
    url: string,
    begin: () => Promise<void>,
  ) {
    const folder = requireProjectFolder(url, projectFolder(url), this.projects);
    const project = await this.readProject(url);
    if (
      project.tracker.archivedAt ||
      node(project.tracker.id, project.dataset).text(deletionState) === "pending"
    )
      throw new ModelError(409, url);
    let task = main;
    let comments = rest;
    let remaining: Resource[] = [];
    if (url !== item.projectUrl) {
      const name = item.url.slice(this.trash.folder.length);
      if (!/^[a-zA-Z0-9_-]+[.]ttl$/.test(name)) throw new ModelError(400, item.url);
      task = restoredTask(main, folder + name, project.tracker.id);
      const original = new TaskItem(`${main.url}#it`, main.dataset, DataFactory);
      const threads = this.commentStore({ task: original, url: main.url });
      // A queued deletion did not necessarily have the comments on this device.
      // A failed read must leave the copy and destination untouched.
      remaining = await threads.snapshot();
      const all = new Map([...rest, ...remaining].map((doc) => [doc.url, doc]));
      comments = threads.restored(
        [...all.values()].sort((a, b) => (a.url < b.url ? -1 : 1)),
        task.url,
      );
    }
    const current = await this.io.optional(task.url);
    const revision = restoreRevision(task, item.deletedAt);
    if (current && !matchesRestore(current, task, revision)) throw new ModelError(409, task.url);
    await begin();
    await createOnce(this.io, task, revision);
    if (comments.length) await this.io.folder(`${folder}comments/`);
    for (const comment of comments)
      await createOnce(this.io, comment, restoreRevision(comment, item.deletedAt));
    return { project, remaining };
  }

  private async removeAcl(resource: string): Promise<void> {
    const acl = await this.io.optional(`${resource}.acl`);
    if (acl) await this.removeIfPresent(acl.url, acl.etag);
  }
  private async removeIfPresent(url: string, etag: string | null): Promise<void> {
    try {
      await this.io.remove(url, etag);
    } catch (error) {
      if (!(error instanceof ModelError && error.status === 404)) throw error;
    }
  }
}

/** The suite app has no ldp-container dependency. Keep this stricter task-resource policy local. */
function isTaskMember(value: string, container: string): boolean {
  try {
    const scope = new URL(container);
    const member = new URL(value);
    const child = member.pathname.slice(scope.pathname.length);
    return (
      ["http:", "https:"].includes(scope.protocol) &&
      scope.pathname.endsWith("/") &&
      !/[?#]/.test(container) &&
      member.origin === scope.origin &&
      !member.username &&
      !member.password &&
      !/[?#]/.test(value) &&
      member.pathname.startsWith(scope.pathname) &&
      !/[/\\]/.test(decodeURIComponent(child)) &&
      child.endsWith(".ttl") &&
      child.length > 4
    );
  } catch {
    return false;
  }
}
