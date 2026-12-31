// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra

import { isomorphic } from "rdf-isomorphic";
import { isStrongEtag } from "@/lib/strong-etag";
import { missingLabels } from "../lib/compose/planning";
import { projectMoveData } from "../lib/detail/task-data";
import { isIssuesProject } from "../lib/issues/model";
import { ModelError, ProjectFolderError, ProjectMembersSyncError } from "../lib/model/errors";
import { accessRefused, type Resource, readEach } from "../lib/model/io";
import type { TaskMove } from "../lib/model/move";
import {
  DataFactory,
  isSharedTrackerUrl,
  NS,
  projectFolder,
  requireProjectFolder,
} from "../lib/model/rdf";
import type { ProjectCreation, StoredProject, StoredTask, TaskStore } from "../lib/model/store";
import { createTask, type TaskDetails, TaskItem } from "../lib/model/task";
import { createTracker, type SavedViewDef, type TaskTracker } from "../lib/model/tracker";
import { type DeletedItem, trashFolder } from "../lib/model/trash";
import { canMoveProject, projectHierarchy, storedProjectDescendants } from "../lib/projects/tree";
import { archivedFamily, archivedProjects } from "../lib/views/archived";
import { runBulk } from "../lib/views/bulk";
import { completedHistoryToKeep, completedParentsToKeep } from "../lib/views/clear-completed";
import { type CompletionPlan, planComplete, planUndo } from "../lib/views/completion";
import { type AnyFilter, serializeFilterQuery } from "../lib/views/filter-query";
import { type DropPosition, positionForDrop } from "../lib/views/positions";
import { projectColour } from "../lib/views/project-colours";
import { compareTasks } from "../lib/views/project-groups";
import { applySkip, planSkip, type SkipPlan, skipMatches } from "../lib/views/skip";
import { type TaskView, toTaskView } from "../lib/views/types";
import type { ArchiveJournal } from "./archive-journal";
import { changeProject, changeTask, moveItem, optimisticValue, sortedProjects } from "./mutations";
import { notInTrash } from "./trash";

export interface TaskLoad {
  status: "loading" | "ready" | "error";
  items: StoredTask[];
  /** Cached rows stay visible, but this load is incomplete until revalidation settles. */
  refreshing?: boolean;
  /** Invalid RDF tasks skipped while projecting this project's last load. */
  warningCount?: number;
  error?: unknown;
}
export interface TasksSnapshot {
  status: "loading" | "ready" | "error";
  error?: unknown;
  projects: StoredProject[];
  /** Includes failed tracker reads and registered-container listings.
   * Entries are keyed by tracker or container URL. Resources retain their URL and ETag. */
  tasks: Record<string, TaskLoad>;
  saving: string[];
  views: TaskView[];
  /** Archived trackers (`prov:invalidatedAtTime`), hidden from `projects` (06-tasks §5.2). */
  archived?: StoredProject[];
  projectFamilyConfirmation?: ProjectFamilyConfirmation | undefined;
}
interface ProjectFamilyConfirmation {
  project: StoredProject;
  kind: "archive" | "delete";
  children: "cascade" | "promote";
  projects: StoredProject[];
  addedTasks?: string[];
  taskScope?: ReadonlyMap<string, readonly string[]>;
}
export interface NewTask extends Omit<TaskDetails, "state"> {
  state?: TaskDetails["state"];
  sectionId?: string | undefined;
  due?: Date | undefined;
  allDay?: string | undefined;
  position?: number | undefined;
  priority?: TaskDetails["priority"];
  recurrence?: TaskDetails["recurrence"];
  reminders?: TaskDetails["reminders"];
  labelIds?: string[] | undefined;
}
type Patch = (state: TasksSnapshot) => TasksSnapshot;
/** A stored task never changes in place, so its view is read from RDF once per task and project. */
const projected = new WeakMap<StoredTask, { project: StoredProject; view: TaskView }>();
function viewOf(item: StoredTask, project: StoredProject): TaskView {
  const known = projected.get(item);
  if (known?.project === project) return known.view;
  const view = toTaskView(item, project);
  projected.set(item, { project, view });
  return view;
}
function projectTasks(project: StoredProject, items: StoredTask[]) {
  const valid: StoredTask[] = [];
  const views: TaskView[] = [];
  let warningCount = 0;
  for (const item of items) {
    try {
      views.push(viewOf(item, project));
      valid.push(item);
    } catch {
      warningCount++;
    }
  }
  return { items: valid, views, warningCount };
}
/** Missing or weak validators alone cannot say whether the task or tracker changed. */
function sameVersion(before: Resource, current: Resource) {
  return (
    before === current ||
    (before.etag === current.etag &&
      (isStrongEtag(current.etag) || isomorphic([...before.dataset], [...current.dataset])))
  );
}
/** A task read again with nothing changed stays the object it was, so nothing redraws for it. */
function sameItems(previous: StoredTask[] | undefined, items: StoredTask[]): StoredTask[] {
  const before = new Map(previous?.map((item) => [item.url, item]));
  return items.map((item) => {
    const known = before.get(item.url);
    return known && sameVersion(known, item) ? known : item;
  });
}
interface Pending {
  apply: Patch;
  urls: string[];
}
interface UndoRepair {
  run: () => Promise<boolean | undefined>;
  supersede: (current: StoredTask) => boolean;
}
export type MutationFailure = (error: unknown, retry: () => void) => void;
/** One filter editor keeps its last submission until the pod confirms the save. */
export interface FilterSubmission {
  intended?: SavedViewDef;
  error?: unknown;
}
export interface TaskMoveMapping {
  from: string;
  to: string;
}
/** Shared projects read per background poll; the rest wait for later polls. */
const SHARED_POLL_LIMIT = 4;
/** Projects whose tasks are read at the same time, when none of them is on screen. */
const PROJECTS_AT_ONCE = 4;
const LOADING_REPORT_MS = 200;
const replaceProject = (state: TasksSnapshot, project: StoredProject): TasksSnapshot => ({
  ...state,
  projects: [...state.projects.filter((item) => item.url !== project.url), project],
});
/** A project just made has no tasks to wait for, so it can be typed into at once. */
const newProject = (state: TasksSnapshot, project: StoredProject): TasksSnapshot => {
  const load = state.tasks[project.url];
  return {
    ...replaceProject(state, project),
    tasks: {
      ...state.tasks,
      // A list read again meanwhile may have found it, and be reading its empty folder.
      [project.url]:
        load && load.status !== "loading" ? load : { items: [], ...load, status: "ready" },
    },
  };
};
function replaceTask(
  state: TasksSnapshot,
  projectUrl: string,
  url: string,
  task?: StoredTask,
): TasksSnapshot {
  const previous = state.tasks[projectUrl];
  return {
    ...state,
    tasks: {
      ...state.tasks,
      [projectUrl]: {
        status: "ready",
        refreshing: previous?.refreshing ?? false,
        warningCount: previous?.warningCount ?? 0,
        items: [
          ...(previous?.items ?? []).filter((item) => item.url !== url),
          ...(task ? [task] : []),
        ],
      },
    },
  };
}
/** Framework-free cache. Writes serialize; pending transforms replay over the confirmed baseline.
 * Reads are generation-fenced and notification refreshes wait for writes to settle. */
export class TasksCache {
  private baseline: TasksSnapshot = {
    status: "loading",
    projects: [],
    tasks: {},
    saving: [],
    views: [],
  };
  private snapshot = this.baseline;
  private pending: Pending[] = [];
  private listeners = new Set<() => void>();
  private moveListeners = new Set<(mapping: TaskMoveMapping) => void>();
  private tail: Promise<unknown> = Promise.resolve();
  private refused = false;
  private started: { opening: Promise<void>; all: Promise<void> } | undefined;
  private epoch = 0;
  private reads = new Map<string, Promise<void>>();
  private dirtyReads = new Set<string>();
  private projectRead = 0;
  /** Removing a shared project drops any read of the projects under way: read them again. */
  private projectReadDropped = false;
  private taskReadGenerations = new Map<string, number>();
  private projectFailures = new Map<string, unknown>();
  /** Keep the original URL reserved across failures and repeated completion actions. */
  private unresolvedCompletions = new Map<string, () => Promise<CompletionPlan | undefined>>();
  /** A project move keeps one TaskMove per task until it succeeds, so every Retry reuses it. */
  private unresolvedMoves = new Map<
    string,
    { target: string; run: () => Promise<StoredTask | undefined> }
  >();
  /** Where each task moved by this session went (original URL → its copy's URL). */
  private movedTasks = new Map<string, string>();
  private hiddenTasks = new Set<string>();
  /** Deleted on screen, with its Undo still open. */
  isHidden(url: string): boolean {
    return this.hiddenTasks.has(url);
  }
  /** Failed commit-time reads block queued completed deletes until an explicit strict refresh. */
  private completedDeletionBlocked = true;
  private undoOperations = new WeakMap<CompletionPlan, () => Promise<boolean | undefined>>();
  private readonly offlineReceipts = new Map<string, string>();
  /** Only an acknowledged create may replace an offline validator in an undo ownership check. */
  readonly confirmOfflineWrite = (url: string, local: string, remote: string | null) => {
    if (remote) this.offlineReceipts.set(`${url}\u0000${local}`, remote);
  };
  private completionCopies = new WeakMap<CompletionPlan, StoredTask>();
  private undoRepairs = new Map<string, UndoRepair>();
  private sharedProjects = new Map<string, string>();
  /** Shared projects the current snapshot holds from a successful read. */
  private sharedRead = new Set<string>();
  /** Where the next shared-project poll starts, so every project is reached in turn. */
  private pollCursor = 0;
  private ownProjects = new Set<string>();
  private removedSharedProjects = new Set<string>();
  /** Bumped when a shared project is forgotten, so a read already in flight is dropped. */
  private sharedGenerations = new Map<string, number>();
  private removedAssignments = new Map<string, Map<string, Map<string, string | null>>>();
  readonly inboxUrl: string;
  isOwnProject(url: string) {
    return this.ownProjects.has(url) || url.startsWith(this.store.projects);
  }
  async setSharedProjects(projects: readonly { url: string; title: string }[]) {
    const next = new Map(
      projects
        .filter((project) => isSharedTrackerUrl(project.url))
        .map((project) => [project.url, project.title]),
    );
    for (const url of this.sharedProjects.keys()) if (!next.has(url)) this.forgetSharedProject(url);
    for (const url of next.keys()) this.removedSharedProjects.delete(url);
    this.sharedProjects = next;
    await this.opened();
    if (this.baseline.status === "error") return;
    // Opening reads the list it was given meanwhile; every render hands over an equal one.
    if (!this.projectReadDropped && [...next.keys()].every((url) => this.sharedRead.has(url)))
      return;
    await this.refreshProjects().catch((error: unknown) => {
      this.onFailure(error, () => {
        void this.setSharedProjects(projects);
      });
    });
  }
  hasSharedProject(url: string): boolean {
    return this.sharedProjects.has(url);
  }
  forgetSharedProject(url: string) {
    this.removedSharedProjects.add(url);
    this.sharedGenerations.set(url, (this.sharedGenerations.get(url) ?? 0) + 1);
    this.sharedProjects.delete(url);
    this.sharedRead.delete(url);
    this.unopened.delete(url);
    this.projectFailures.delete(url);
    ++this.projectRead;
    this.projectReadDropped = true;
    this.taskReadGenerations.set(url, (this.taskReadGenerations.get(url) ?? 0) + 1);
    const tasks = { ...this.baseline.tasks };
    delete tasks[url];
    this.baseline = {
      ...this.baseline,
      projects: this.baseline.projects.filter((project) => project.url !== url),
      tasks,
    };
    this.emit();
  }
  private validateSharedProject(project: StoredProject) {
    if (!isSharedTrackerUrl(project.url)) throw new ModelError(400, project.url);
    requireProjectFolder(project.url, project.tracker.stateStore);
  }
  /**
   * The user navigated to this project: a project removed from Shared with me may be opened
   * again. Background re-renders and retries on the same route keep it removed.
   */
  allowSharedProject(url: string) {
    this.removedSharedProjects.delete(url);
    this.left.delete(url);
  }
  /** Projects of others that could not be opened, with the reason on screen. */
  private readonly unopened = new Set<string>();
  /** Projects whose page has closed since: a read still under way then leaves no failure behind. */
  private readonly left = new Set<string>();
  /**
   * The page of this project has closed. One that could not be opened goes with it: elsewhere it
   * would show as a failure, and stop completed tasks being cleared.
   */
  leaveProject(url: string): void {
    this.left.add(url);
    if (this.unopened.has(url)) this.dropUnopened(url);
  }
  private dropUnopened(url: string): void {
    this.unopened.delete(url);
    const { [url]: _left, ...tasks } = this.baseline.tasks;
    this.baseline = { ...this.baseline, tasks };
    this.emit();
  }
  /**
   * Read a project that isn't one of the user's own. Until it answers, one that could not be opened
   * keeps saying why: the page may hold a request for access that is being written.
   */
  async openProject(url: string): Promise<StoredProject | undefined> {
    if (!isSharedTrackerUrl(url) || this.removedSharedProjects.has(url)) return undefined;
    const generation = this.sharedGenerations.get(url) ?? 0;
    const stale = () => (this.sharedGenerations.get(url) ?? 0) !== generation;
    await this.opened();
    if (stale()) return undefined;
    const existing = this.baseline.projects.find((project) => project.url === url);
    if (existing) return existing;
    if (!this.unopened.has(url) || !this.baseline.tasks[url]) {
      this.baseline = {
        ...this.baseline,
        tasks: { ...this.baseline.tasks, [url]: { status: "loading", items: [] } },
      };
      this.emit();
    }
    try {
      const project = await this.store.readProject(url);
      this.validateSharedProject(project);
      if (stale()) return undefined;
      this.sharedProjects.set(url, project.tracker.title ?? "Project");
      this.unopened.delete(url);
      this.baseline = replaceProject(this.baseline, project);
      this.projectFailures.delete(url);
      this.emit();
      return project;
    } catch (error) {
      if (stale()) return undefined;
      if (this.left.has(url)) {
        this.dropUnopened(url);
        return undefined;
      }
      this.unopened.add(url);
      this.baseline = {
        ...this.baseline,
        tasks: { ...this.baseline.tasks, [url]: { status: "error", items: [], error } },
      };
      this.emit();
      return undefined;
    }
  }
  constructor(
    readonly store: TaskStore,
    private readonly onFailure: MutationFailure,
    private readonly webId: string,
    private readonly onNotice: (message: string, undo?: () => Promise<void>) => void = () => {},
    /** Unconfirmed archives, resumed on the next start (sst-9w43). */
    private readonly archives?: ArchiveJournal,
  ) {
    this.inboxUrl = `${store.projects}inbox.ttl`;
  }
  readonly getSnapshot = () => this.snapshot;
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  /** Successful moves, including toast retries, share one route-independent notification. */
  readonly subscribeTaskMoves = (listener: (mapping: TaskMoveMapping) => void) => {
    this.moveListeners.add(listener);
    return () => {
      this.moveListeners.delete(listener);
    };
  };
  private emitTimer: ReturnType<typeof setTimeout> | undefined;
  /**
   * Projects loading in the background report together. Each report draws the page again, and one
   * for every step of forty projects kept it busy for seconds after its tasks were on screen.
   */
  private emitSoon() {
    this.emitTimer ??= setTimeout(() => this.emit(), LOADING_REPORT_MS);
  }
  private emit() {
    clearTimeout(this.emitTimer);
    this.emitTimer = undefined;
    const visible = optimisticValue(
      this.baseline,
      this.pending.map((entry) => entry.apply),
    );
    const tasks = { ...visible.tasks };
    const views: TaskView[] = [];
    const projects = sortedProjects(visible.projects, this.inboxUrl);
    for (const project of projects) {
      const load = tasks[project.url];
      if (!load) continue;
      if (this.projectFailures.has(project.url)) {
        tasks[project.url] = {
          status: "error",
          items: [],
          error: this.projectFailures.get(project.url),
        };
        continue;
      }
      const projected = projectTasks(
        project,
        load.items.filter((item) => !this.hiddenTasks.has(item.url)),
      );
      tasks[project.url] = {
        ...load,
        items: projected.items,
        warningCount: (load.warningCount ?? 0) + projected.warningCount,
      };
      views.push(...projected.views);
    }
    this.snapshot = {
      ...visible,
      tasks,
      views,
      projects,
      archived: visible.projects.filter((project) => project.tracker.archivedAt),
      saving: this.pending.flatMap((entry) => entry.urls),
    };
    for (const listener of this.listeners) listener();
  }
  /** Open Tasks. Resolves once everything is done, a new Inbox's registration included. */
  start(): Promise<void> {
    if (!this.started) {
      let finished = Promise.resolve();
      const opening = this.bootstrap((rest) => {
        finished = this.finishFirstUse(rest);
      });
      this.started = { opening, all: opening.then(() => finished) };
    }
    return this.started.all;
  }
  /** Open Tasks, and wait only until its projects can be used. */
  private opened(): Promise<void> {
    void this.start();
    return (this.started as NonNullable<typeof this.started>).opening;
  }
  private async bootstrap(finish: (rest: Promise<unknown>) => void) {
    try {
      // Read beside the Inbox checks, but publish nothing until they pass. A listing that does
      // not hold the Inbox they returned (first use, a repair, a failed read) is read again.
      const ahead = this.listProjects().catch(() => undefined);
      let finishing: Promise<unknown> | undefined;
      const inbox = await this.store
        .bootstrapInbox((rest) => {
          finishing = rest;
        })
        .catch((error: unknown) => {
          // The Inbox is listed with the repair it needs; every other project still works.
          if (!(error instanceof ProjectFolderError)) throw error;
          return undefined;
        });
      const listed = await ahead;
      const before = listed?.projects.find((project) => project.url === inbox?.url);
      const current = before && before.etag !== null && before.etag === inbox?.etag;
      // On the first use of Tasks the listing found no project at all, and the Inbox was made since.
      const first = inbox && listed && !listed.projects.length && !listed.failures.size;
      await this.refreshProjects(
        false,
        undefined,
        current ? listed : first ? { ...listed, projects: [inbox] } : undefined,
      );
      this.resumeArchives();
      if (finishing) finish(finishing);
    } catch (error) {
      this.refuse(error);
    }
  }
  private refuse(error: unknown) {
    this.baseline = { ...this.baseline, status: "error", error };
    this.emit();
  }
  /**
   * A new Inbox is used while it is still being registered, which gives its tracker a new
   * revision. Registering only helps other apps find it, so a lost connection or a busy server
   * takes nothing away: the Inbox is not marked finished, and the next open registers it. When
   * the pod's private index is refused, Tasks refuses, as it would on every later open.
   */
  private async finishFirstUse(finishing: Promise<unknown>) {
    const { started } = this;
    try {
      await finishing;
    } catch (error) {
      if (started !== this.started || !(error instanceof ModelError && error.status === 403))
        return;
      this.refused = true;
      this.refuse(error);
      return;
    }
    // A failed read leaves the project as it was; saving over the old revision copes.
    await this.refreshProjects().catch(() => {});
  }
  /**
   * An archive or restore the page left before confirming runs again, unless the pod already
   * holds it. Entries another live tab still runs are left to that tab (sst-3bcb).
   */
  private resumeArchives() {
    this.archives?.resume((entry) => {
      const project = this.baseline.projects.find((item) => item.url === entry.url);
      if (!project || !project.tracker.archivedAt !== (entry.kind === "archive")) return undefined;
      return entry.kind === "archive"
        ? this.changeProjectFamily(project, "archive", entry.children, entry.scope, false)
        : this.restoreFamily(project, false);
    });
  }
  readonly retry = () => {
    this.started = undefined;
    this.refused = false;
    this.baseline = { ...this.baseline, status: "loading" };
    this.emit();
    void this.start();
  };
  private async listProjects(strict = false, collection?: string) {
    const failures = new Map<string, unknown>();
    const projects = await this.store.listProjects((url, error) => failures.set(url, error), {
      strict,
      ...(collection ? { collection } : {}),
    });
    return { projects, failures };
  }
  async refreshProjects(
    strict = false,
    collection?: string,
    listed?: Awaited<ReturnType<TasksCache["listProjects"]>>,
  ): Promise<void> {
    const epoch = this.epoch;
    const generation = ++this.projectRead;
    this.projectReadDropped = false;
    const inScope = (url: string) => !collection || new URL("./", url).href === collection;
    const { projects, failures } =
      listed ??
      (await this.listProjects(strict, collection).catch((error: unknown) => {
        this.completedDeletionBlocked = true;
        throw error;
      }));
    // A tracker opened from a link or an address is someone else's: it is listed, never owned.
    const opened = (this.store as { isOpenedTracker?: (url: string) => boolean }).isOpenedTracker;
    // A project whose tracker names another task folder stays listed, so it can still be shared,
    // repaired or deleted. Its tasks are not read, and `project()` refuses every other change.
    for (const error of failures.values())
      if (error instanceof ProjectFolderError) projects.push(error.project);
    const ownProjects = new Set(
      projects.map((project) => project.url).filter((url) => !opened?.call(this.store, url)),
    );
    const listedShared = [...this.sharedProjects.keys()].filter(inScope);
    const shared = listedShared.filter((url) => !ownProjects.has(url));
    const reads = await readEach(shared, async (url) => {
      const project = await this.store.readProject(url);
      this.validateSharedProject(project);
      return project;
    });
    for (const [index, read] of reads.entries())
      if (read.status === "fulfilled") projects.push(read.value);
      else failures.set(shared[index] as string, read.reason);
    if (failures.size) this.completedDeletionBlocked = true;
    if (epoch !== this.epoch || generation !== this.projectRead) {
      if (strict) throw new ModelError(412, this.store.projects);
      return;
    }
    if (collection) {
      // Keep unrelated projects and their errors visible while refreshing this family.
      projects.push(...this.baseline.projects.filter((project) => !inScope(project.url)));
      for (const [url, error] of this.projectFailures) if (!inScope(url)) failures.set(url, error);
    } else this.ownProjects = ownProjects;
    for (const url of listedShared)
      if (failures.has(url)) this.sharedRead.delete(url);
      else this.sharedRead.add(url);
    const tasks = { ...this.baseline.tasks };
    for (const project of projects) {
      if (!inScope(project.url)) continue;
      const previous = this.baseline.projects.find((item) => item.url === project.url);
      if (
        this.projectFailures.has(project.url) ||
        (previous && previous.tracker.stateStore !== project.tracker.stateStore)
      ) {
        tasks[project.url] = { status: "loading", items: [] };
        this.dirtyReads.add(project.url);
        this.taskReadGenerations.set(
          project.url,
          (this.taskReadGenerations.get(project.url) ?? 0) + 1,
        );
      }
    }
    this.projectFailures = failures;
    for (const [url, error] of failures) {
      tasks[url] = { status: "error", items: [], error };
      const previous = this.baseline.projects.find((project) => project.url === url);
      if (previous && accessRefused(error)) this.store.forgetTaskList(this.ownFolder(previous));
      if (previous && !projects.some((project) => project.url === url)) projects.push(previous);
    }
    for (const url of Object.keys(tasks))
      if (!projects.some((project) => project.url === url) && !failures.has(url)) {
        const load = tasks[url];
        if (load && this.unopened.has(url)) tasks[url] = { ...load, refreshing: true };
        else delete tasks[url];
      }
    this.baseline = {
      ...this.baseline,
      projects,
      tasks,
      // A refused index stays refused until Tasks is opened again, whatever is read meanwhile.
      ...(this.refused ? {} : { status: "ready", error: undefined }),
    };
    this.emit();
  }
  async retryProject(url: string): Promise<void> {
    this.unopened.delete(url);
    await this.refreshProjects();
    const project =
      this.baseline.projects.find((item) => item.url === url) ??
      (url.endsWith("/") ? undefined : await this.openProject(url));
    if (project && !this.projectFailures.has(url)) await this.loadTasks(project, true);
  }
  loadTasks(project: StoredProject, force = false, background = false): Promise<void> {
    const current = this.baseline.projects.find((item) => item.url === project.url);
    if (current) project = current;
    if (this.projectFailures.has(project.url)) {
      if (!force) return Promise.resolve();
      return this.retryProject(project.url);
    }
    if (!current) return Promise.resolve();
    const existing = this.reads.get(project.url);
    if (existing) {
      if (force) this.dirtyReads.add(project.url);
      // Someone is waiting for this project now, so its report does not wait for the others.
      return background
        ? existing
        : existing.then(() => {
            if (this.emitTimer !== undefined) this.emit();
            // The read this caller asked for is the one that starts when the other ends.
            if (force) return this.reads.get(project.url);
          });
    }
    if (
      !force &&
      this.baseline.tasks[project.url] &&
      this.baseline.tasks[project.url]?.status !== "loading"
    )
      return Promise.resolve();
    this.dirtyReads.delete(project.url);
    const request = this.readTasks(project, false, background).finally(() => {
      this.reads.delete(project.url);
      const dirty = this.dirtyReads.has(project.url);
      if (!this.pending.length && (dirty || this.baseline.tasks[project.url]?.status === "loading"))
        void this.loadTasks(project, true);
    });
    this.reads.set(project.url, request);
    return request;
  }
  private loadingEvery = false;
  /**
   * Load what no view has asked for yet, a few projects at a time. All at once, no project was
   * complete, and Today showed nothing, until the last task of the last project had arrived.
   */
  async loadEveryProject(): Promise<void> {
    if (this.loadingEvery) return;
    this.loadingEvery = true;
    const tried = new Set<string>();
    // The projects can change meanwhile, so each turn looks again.
    const next = () =>
      this.snapshot.projects.find(
        ({ url }) =>
          !tried.has(url) &&
          (!this.baseline.tasks[url] || this.baseline.tasks[url].status === "loading"),
      );
    const work = async () => {
      for (let project = next(); project; project = next()) {
        tried.add(project.url);
        await this.loadTasks(project, false, true);
      }
    };
    try {
      await Promise.all(Array.from({ length: PROJECTS_AT_ONCE }, work));
    } finally {
      this.loadingEvery = false;
      if (this.emitTimer !== undefined) this.emit();
    }
  }
  /** Projects whose list could not be read again, and still shows what it had. */
  private readonly failedReads = new Set<string>();
  /** Reads those lists once the connection is back. */
  readFailedAgain(): void {
    for (const project of this.baseline.projects)
      if (this.failedReads.has(project.url)) void this.loadTasks(project, true);
  }
  /**
   * {@link loadTasks}, until the answer counts. A read that a write overtook is dropped and done
   * again, so after a single wait the list may still be on its way.
   */
  async settleTasks(project: StoredProject, force = false): Promise<void> {
    const { url } = project;
    await this.loadTasks(project, force);
    const waiting = () => {
      const load = this.baseline.tasks[url];
      return (
        (load?.status === "loading" || load?.refreshing) &&
        !this.projectFailures.has(url) &&
        this.baseline.projects.some((item) => item.url === url)
      );
    };
    while (waiting()) {
      if (this.pending.length) await this.tail;
      await this.loadTasks(project, !this.reads.has(url));
    }
  }
  private async readTasks(project: StoredProject, strict = false, background = false) {
    const epoch = this.epoch;
    const generation = this.taskReadGenerations.get(project.url);
    const stateStore = project.tracker.stateStore as string;
    const isCurrent = () =>
      !this.projectFailures.has(project.url) &&
      generation === this.taskReadGenerations.get(project.url) &&
      this.baseline.projects.some(
        (item) => item.url === project.url && item.tracker.stateStore === stateStore,
      );
    const previous = this.baseline.tasks[project.url];
    this.baseline = {
      ...this.baseline,
      tasks: {
        ...this.baseline.tasks,
        [project.url]: {
          status: previous?.status === "ready" ? "ready" : "loading",
          refreshing: true,
          warningCount: previous?.warningCount ?? 0,
          items: previous?.items ?? [],
        },
      },
    };
    if (background) this.emitSoon();
    else this.emit();
    try {
      const items = sameItems(
        this.baseline.tasks[project.url]?.items,
        await this.store.listTasks(stateStore, { strict, reuse: !strict }),
      );
      if (!isCurrent()) return;
      if (epoch !== this.epoch) {
        this.dirtyReads.add(project.url);
        return;
      }
      this.baseline = {
        ...this.baseline,
        tasks: {
          ...this.baseline.tasks,
          [project.url]: { status: "ready", ...projectTasks(project, items) },
        },
      };
      this.failedReads.delete(project.url);
    } catch (error) {
      this.completedDeletionBlocked = true;
      if (!isCurrent()) return;
      if (epoch !== this.epoch) {
        this.dirtyReads.add(project.url);
        return;
      }
      // A connection that drops while the list is read again leaves the list there to work with.
      if (accessRefused(error)) this.store.forgetTaskList(stateStore);
      const kept =
        previous?.status === "ready" && error instanceof ModelError && error.status === 0;
      this.baseline = {
        ...this.baseline,
        tasks: {
          ...this.baseline.tasks,
          // Also when an overtaken read had marked it: nothing is on its way any more.
          [project.url]: kept
            ? { ...previous, refreshing: false }
            : { status: "error", items: [], error },
        },
      };
      if (kept) this.failedReads.add(project.url);
    }
    if (background) this.emitSoon();
    else this.emit();
  }
  /** Include remembered remote projects even when the last tracker read failed. */
  sharedProjectUrls(): string[] {
    const urls = new Set(this.sharedProjects.keys());
    for (const { url, tracker } of this.baseline.projects) {
      if (tracker.archivedAt) urls.delete(url);
      else if (tracker.groupMembers.some((member) => member !== this.webId)) urls.add(url);
    }
    return [...urls];
  }
  /** Refresh tracker discovery once for a batch of changes, then reload affected task lists. */
  async invalidate(change: string | readonly string[]): Promise<void> {
    if (this.pending.length) {
      await this.tail;
    }
    try {
      const urls = typeof change === "string" ? [change] : change;
      const bin = trashFolder(this.store.projects);
      if (
        urls.some(
          (url) =>
            url !== bin &&
            ((url.startsWith(bin) && !url.startsWith(`${bin}.clock-`)) || bin.startsWith(url)),
        )
      ) {
        this.store.invalidateTrash();
        this.trashChanged();
      }
      const matches = (project: StoredProject) => {
        const folder = this.ownFolder(project);
        return urls.some(
          (url) => url.startsWith(folder) || folder.startsWith(url) || url === project.url,
        );
      };
      const affected = new Set(
        this.baseline.projects.filter(matches).map((project) => project.url),
      );
      // A change inside a known project's task folder changes only its task list.
      const taskOnly = (url: string) =>
        this.baseline.projects.some((project) => {
          const folder = this.ownFolder(project);
          return url !== folder && url.startsWith(folder) && !this.projectFailures.has(project.url);
        });
      if (
        urls.some(
          (url) =>
            !taskOnly(url) &&
            (url.startsWith(this.store.projects) ||
              this.store.projects.startsWith(url) ||
              affected.has(url) ||
              this.sharedProjects.has(url)),
        )
      )
        await this.refreshProjects();
      await Promise.all(
        this.baseline.projects
          .filter(
            (project) =>
              (affected.has(project.url) || matches(project) || this.dirtyReads.has(project.url)) &&
              !this.projectFailures.has(project.url),
          )
          .map((project) => this.loadTasks(project, true)),
      );
    } catch (error) {
      this.onFailure(error, () => {
        void this.invalidate(change);
      });
    }
  }
  /**
   * One background poll of shared projects, taking at most `limit` of them in turn. Own projects
   * with other members reload only their tasks. A foreign tracker is re-read, and project
   * discovery runs only when its validator changed or the read failed. Resolves false when any
   * read failed, or any shared project is still failing from an earlier poll, so the caller
   * keeps backing off.
   */
  async pollShared(limit = SHARED_POLL_LIMIT): Promise<boolean> {
    if (this.pending.length) await this.tail;
    const urls = this.sharedProjectUrls();
    if (!urls.length) return true;
    const start = this.pollCursor % urls.length;
    const batch = [...urls.slice(start), ...urls.slice(0, start)].slice(0, limit);
    this.pollCursor = start + batch.length;
    const known = (url: string) => this.baseline.projects.find((project) => project.url === url);
    try {
      const changed = await Promise.all(
        batch
          .filter((url) => this.sharedProjects.has(url) || this.projectFailures.has(url))
          .map(async (url) => {
            const previous = known(url);
            if (!previous || this.projectFailures.has(url)) return true;
            const latest = await this.store.readProject(url, previous).catch(() => undefined);
            return !latest || !sameVersion(previous, latest);
          }),
      );
      if (changed.includes(true)) await this.refreshProjects();
      await Promise.all(
        batch
          .map(known)
          .filter(
            (project): project is StoredProject =>
              project !== undefined && !this.projectFailures.has(project.url),
          )
          .map((project) => this.loadTasks(project, true)),
      );
      // Any shared project still failing, polled now or earlier, keeps the caller backing off:
      // batches without it must not reset the delay (review F6).
      return urls.every(
        (url) =>
          !this.projectFailures.has(url) &&
          !this.failedReads.has(url) &&
          this.baseline.tasks[url]?.status !== "error",
      );
    } catch {
      return false;
    }
  }
  /**
   * Look for other people's changes in the shared project that is open. Nothing is redrawn unless
   * something did change. A lost connection leaves the list in place, a refusal hides it immediately.
   * Resolves false when a read
   * failed. Issues are read one by one each time, so they wait for the slower poll of all projects.
   */
  async pollOpen(url: string): Promise<boolean> {
    if (this.pending.length) await this.tail;
    const known = () => this.baseline.projects.find((project) => project.url === url);
    const project = known();
    const load = this.baseline.tasks[url];
    if (
      !project ||
      isIssuesProject(project) ||
      load?.status !== "ready" ||
      this.projectFailures.has(url) ||
      this.reads.has(url) ||
      !this.sharedProjectUrls().includes(url)
    )
      return true;
    const generation = this.taskReadGenerations.get(url);
    try {
      const latest = await this.store.readProject(url, project);
      if (!sameVersion(project, latest) && known() === project) await this.refreshProjects();
      const { items } = projectTasks(
        project,
        await this.store.listTasks(project.tracker.stateStore as string, { reuse: true }),
      );
      const before = this.baseline.tasks[url]?.items ?? [];
      const versions = new Map(before.map((item) => [item.url, item]));
      const current = known();
      // Read once more through the fences that keep it from undoing a change made here meanwhile.
      if (
        current &&
        (items.length !== before.length ||
          items.some((item) => {
            const previous = versions.get(item.url);
            return !previous || !sameVersion(previous, item);
          }))
      )
        await this.loadTasks(current, true);
      return true;
    } catch (error) {
      if (accessRefused(error) && known() && this.taskReadGenerations.get(url) === generation) {
        // An older discovery or list read must not put the tasks back. As with an access
        // failure during discovery, Retry and the next background poll check the tracker first.
        ++this.projectRead;
        this.projectReadDropped = true;
        this.sharedRead.delete(url);
        this.projectFailures.set(url, error);
        this.completedDeletionBlocked = true;
        this.taskReadGenerations.set(url, (generation ?? 0) + 1);
        this.store.forgetTaskList(this.ownFolder(project));
        this.baseline = {
          ...this.baseline,
          tasks: { ...this.baseline.tasks, [url]: { status: "error", items: [], error } },
        };
        this.emit();
      }
      return false;
    }
  }
  /** Where a project's tasks live. A tracker that names another folder says nothing about that one. */
  private ownFolder({ url, tracker }: StoredProject): string {
    return this.projectFailures.get(url) instanceof ProjectFolderError || !tracker.stateStore
      ? projectFolder(url)
      : tracker.stateStore;
  }
  private project(url: string): StoredProject {
    if (this.projectFailures.has(url)) throw this.projectFailures.get(url);
    const project = this.baseline.projects.find((item) => item.url === url);
    if (!project) throw new ModelError(404, url);
    return project;
  }
  /** Archiving, promoting and deleting never use the folder a tracker names. */
  private familyProject(url: string): StoredProject {
    const failure = this.projectFailures.get(url);
    if (!(failure instanceof ProjectFolderError)) return this.project(url);
    return this.baseline.projects.find((item) => item.url === url) ?? failure.project;
  }
  /** Whether this project's task folder can be put back with `repairProject`. */
  canRepairProject(url: string): boolean {
    return this.isOwnProject(url) && this.store.canRepairProjectFolder(url);
  }
  /** Point a project back at its own task folder, then load its tasks from there. */
  repairProject(project: StoredProject): Promise<StoredProject | undefined> {
    return this.mutate(
      (state) => state,
      async () => {
        const result = await this.store.repairProjectFolder(project.url);
        await this.refreshProjects();
        return { result, commit: (state) => state };
      },
      () => {
        void this.repairProject(project);
      },
      [project.url],
    );
  }
  private task(projectUrl: string, url: string): StoredTask {
    const task = this.baseline.tasks[projectUrl]?.items.find((item) => item.url === url);
    if (!task) throw new ModelError(404, url);
    return task;
  }
  private mutate<T>(
    apply: Patch,
    write: () => Promise<{ result: T; commit: Patch }>,
    retry: () => void,
    urls: string[] = [],
    onFailure: MutationFailure = this.onFailure,
    signal?: AbortSignal,
    strictReconciliation = false,
  ): Promise<T | undefined> {
    const entry = { apply, urls };
    this.pending.push(entry);
    ++this.epoch;
    this.emit();
    const run = this.tail.then(async () => {
      try {
        // Cancellation can happen while this operation waits behind another mutation.
        if (signal?.aborted) return undefined;
        const { result, commit } = await write();
        this.baseline = commit(this.baseline);
        return result;
      } catch (error) {
        // A section/project operation can partially succeed; reconcile its confirmed resources.
        try {
          await this.refreshProjects(strictReconciliation);
          for (const project of this.baseline.projects)
            if (this.baseline.tasks[project.url] && !this.baseline.tasks[project.url]?.error)
              await this.readTasks(project, strictReconciliation);
          if (this.completedDeletionIncomplete()) this.completedDeletionBlocked = true;
        } catch {
          this.completedDeletionBlocked = true;
          /* The baseline plus the remaining queue is still safe to render. */
        }
        await onFailure(error, retry);
        return undefined;
      } finally {
        this.pending = this.pending.filter((item) => item !== entry);
        ++this.epoch;
        this.emit();
        // Reads invalidated during a write must not leave a permanent loading state.
        if (!this.pending.length)
          for (const project of this.baseline.projects) {
            if (
              this.baseline.tasks[project.url]?.status === "loading" ||
              this.dirtyReads.has(project.url)
            )
              void this.loadTasks(project, true);
          }
      }
    });
    this.tail = run;
    return run;
  }
  private readonly savedAddresses = new Map<string, string>();
  /** Where a project is now: a new one moves to its own address once it is saved. */
  addressOf(url: string): string {
    return this.savedAddresses.get(url) ?? url;
  }
  /** The address a project of this session had first, which names it before and after its save. */
  firstAddressOf(url: string): string {
    for (const [first, saved] of this.savedAddresses) if (saved === url) return first;
    return url;
  }
  /** Projects this tab has started to create, by the address each has until it is saved. */
  private readonly creating = new Map<string, Promise<StoredProject | undefined>>();
  /**
   * The project as the pod has it. A new project is on screen before it is saved, under an
   * address of its own that never exists in the pod, so writes into it wait for the real one.
   */
  async savedProject(project: StoredProject): Promise<StoredProject | undefined> {
    const creating = this.creating.get(project.url);
    if (!creating) return project;
    const saved = await creating;
    return saved && this.project(saved.url);
  }
  createTask(project: StoredProject, data: NewTask): Promise<StoredTask | undefined> {
    if (this.creating.has(project.url))
      return this.savedProject(project).then((saved) => saved && this.createTask(saved, data));
    return this.prepareTaskCreate(project, data)();
  }
  /** One queue reservation protects an import while independent task documents write four at a time.
   * Project-scoped source identities make task creation idempotent across retries. */
  importTasks(
    project: StoredProject,
    entries: readonly { id: string; sourceId: string; parentId: string | null; data: NewTask }[],
    signal: AbortSignal,
    onProgress: (completed: number) => void,
  ) {
    return this.mutate(
      (state) => state,
      async () => {
        const current = this.project(project.url);
        const outcomes = new Map<string, Promise<StoredTask | undefined>>();
        const confirmed: StoredTask[] = [];
        let failed = 0;
        let completed = 0;
        await runBulk(entries, (entry) => {
          const run = async (): Promise<StoredTask | undefined> => {
            if (signal.aborted) return;
            const parent = entry.parentId ? await outcomes.get(entry.parentId) : undefined;
            if (signal.aborted) return;
            try {
              // Keep the forest intact when a parent failed; unrelated rows still import.
              if (entry.parentId && !parent) throw new Error("The parent could not be imported");
              const data = entry.data;
              const hash = await crypto.subtle.digest(
                "SHA-256",
                new TextEncoder().encode(JSON.stringify([current.url, entry.sourceId])),
              );
              if (signal.aborted) return;
              const id = `import-${Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
              const url = `${current.tracker.stateStore}${id}.ttl`;
              let reserved: StoredTask | undefined;
              let task: StoredTask;
              try {
                task = await this.store.createTask(
                  current,
                  {
                    ...data,
                    state: data.state ?? "open",
                    creator: data.creator ?? this.webId,
                    ...(data.allDay
                      ? { dueDate: new Date(`${data.allDay}T00:00:00`) }
                      : data.due
                        ? { dueDate: data.due }
                        : {}),
                    rank: data.position,
                    ...(parent ? { parent: parent.task.id } : {}),
                    categoryTypes: [
                      ...(data.labelIds ?? []),
                      ...(data.sectionId ? [data.sectionId] : []),
                    ],
                  },
                  id,
                  (resource) => {
                    reserved = {
                      ...resource,
                      task: new TaskItem(`${url}#it`, resource.dataset, DataFactory),
                    };
                  },
                );
              } catch (error) {
                // A 412 means this stable URL was already imported. Never overwrite it.
                // Reconcile an ambiguous response only against this attempt's exact payload.
                const existing = await this.optionalTask(url);
                if (
                  !existing ||
                  (!(error instanceof ModelError && error.status === 412) &&
                    (!reserved || !isomorphic([...reserved.dataset], [...existing.dataset])))
                )
                  throw error;
                task = existing;
              }
              confirmed.push(task);
              return task;
            } catch {
              failed++;
              return undefined;
            } finally {
              onProgress(++completed);
            }
          };
          const outcome = run();
          outcomes.set(entry.id, outcome);
          return outcome;
        });
        return {
          result: { imported: confirmed.length, failed },
          commit: (state: TasksSnapshot): TasksSnapshot => {
            const previous = state.tasks[project.url];
            const items = new Map((previous?.items ?? []).map((task) => [task.url, task]));
            for (const task of confirmed) items.set(task.url, task);
            return {
              ...state,
              tasks: {
                ...state.tasks,
                [project.url]: { ...previous, status: "ready", items: [...items.values()] },
              },
            };
          },
        };
      },
      () => {},
      [project.url],
      () => {},
    );
  }
  /** One reservation and captured draft shared by every retry, including batch-owned toasts. */
  prepareTaskCreate(
    project: StoredProject,
    data: NewTask,
    onRetry?: () => void,
    /** Stable import identity; a matching UID on 412 belongs to another import. */
    reservation?: { id: string; onConflict: () => void },
  ): () => Promise<StoredTask | undefined> {
    const id = reservation?.id ?? crypto.randomUUID();
    if (!/^[a-zA-Z0-9-]+$/.test(id)) throw new TypeError("Invalid task identifier.");
    const url = `${project.tracker.stateStore}${id}.ttl`;
    const details: TaskDetails = {
      ...data,
      title: data.title.trim(),
      project: project.tracker.id,
      creator: data.creator ?? this.webId,
      state: data.state ?? "open",
      created: data.created ?? new Date(),
      ...(data.allDay
        ? { dueDate: new Date(`${data.allDay}T00:00:00`) }
        : data.due
          ? { dueDate: data.due }
          : {}),
      allDay: data.allDay,
      rank: this.appendPosition(project, data).position,
      categoryTypes: [
        ...new Set([
          ...(data.categoryTypes ?? []),
          ...(data.sectionId ? [data.sectionId] : []),
          ...(data.labelIds ?? []),
        ]),
      ],
    };
    const dataset = createTask(url, details);
    const optimistic = {
      url,
      dataset,
      task: new TaskItem(`${url}#it`, dataset, DataFactory),
      etag: null,
    };
    const attempt = (reconcile = false): Promise<StoredTask | undefined> =>
      this.mutate(
        (state) => {
          // Reconciliation may already have loaded a create whose response was lost.
          if (state.tasks[project.url]?.items.some((item) => item.url === url)) return state;
          const placement = this.appendPosition(project, data, state);
          let next = state;
          for (const patch of placement.renumber ?? []) {
            const sibling = next.tasks[project.url]?.items.find((item) => item.url === patch.url);
            if (sibling)
              next = replaceTask(
                next,
                project.url,
                sibling.url,
                changeTask(sibling, (task) => {
                  task.rank = patch.position;
                }),
              );
          }
          return replaceTask(
            next,
            project.url,
            url,
            changeTask(optimistic, (task) => {
              task.rank = placement.position;
            }),
          );
        },
        async () => {
          const current = this.project(project.url);
          if (`${current.tracker.stateStore}${id}.ttl` !== url) throw new ModelError(409, url);
          const existing = reconcile ? await this.optionalTask(url) : undefined;
          if (existing && reservation && existing.task.calendarUid !== data.calendarUid)
            throw new ModelError(412, url);
          if (existing)
            return {
              result: existing,
              commit: (state) => replaceTask(state, project.url, url, existing),
            };
          const placement = this.appendPosition(current, data, this.baseline);
          details.rank = placement.position;
          const updated: StoredTask[] = [];
          for (const patch of placement.renumber ?? [])
            updated.push(
              await this.store.updateTask(this.task(project.url, patch.url), (task) => {
                task.rank = patch.position;
              }),
            );
          let task: StoredTask;
          try {
            task = await this.store.createTask(current, details, id);
          } catch (error) {
            if (!reservation || !(error instanceof ModelError) || error.status !== 412) throw error;
            const raced = await this.optionalTask(url);
            if (!raced || !data.calendarUid || raced.task.calendarUid !== data.calendarUid)
              throw error;
            reservation.onConflict();
            task = raced;
          }
          return {
            result: task,
            commit: (state) => {
              let next = state;
              for (const sibling of updated)
                next = replaceTask(next, project.url, sibling.url, sibling);
              return replaceTask(next, project.url, task.url, task);
            },
          };
        },
        onRetry ?? (() => void run()),
        [url],
      );
    let attempted = false;
    let saved: StoredTask | undefined;
    let running: Promise<StoredTask | undefined> | undefined;
    const run = (): Promise<StoredTask | undefined> => {
      if (saved) return Promise.resolve(saved);
      if (running) return running;
      const reconcile = attempted;
      attempted = true;
      running = attempt(reconcile)
        .then((task) => {
          saved = task;
          return task;
        })
        .finally(() => {
          running = undefined;
        });
      return running;
    };
    return run;
  }
  private async optionalTask(url: string): Promise<StoredTask | undefined> {
    try {
      return await this.store.readTask(url);
    } catch (error) {
      if (error instanceof ModelError && [404, 410].includes(error.status)) return undefined;
      throw error;
    }
  }
  private appendPosition(
    project: StoredProject,
    data: NewTask,
    snapshot = this.snapshot,
  ): DropPosition {
    const position = data.position ?? data.rank;
    if (position !== undefined) return { position };
    const sectionId =
      data.sectionId ??
      project.tracker.sections.find((section) => data.categoryTypes?.includes(section.id))?.id;
    const siblings = projectTasks(project, snapshot.tasks[project.url]?.items ?? [])
      .views.filter((task) => task.sectionId === sectionId && task.parentId === data.parent)
      .sort(compareTasks("manual"));
    return siblings.length ? positionForDrop(siblings, siblings.length) : { position: 1 };
  }
  /** Serialize tracker writes with other mutations, rechecking names against the latest baseline. */
  ensureLabels(
    project: StoredProject,
    names: readonly string[],
    onRetry?: () => void,
    onFailure?: MutationFailure,
    signal?: AbortSignal,
  ): Promise<StoredProject | undefined> {
    const current = this.baseline.projects.find((item) => item.url === project.url);
    if (!this.pending.length && current && !missingLabels(current, names).length)
      return Promise.resolve(current);
    const define = (tracker: TaskTracker) => {
      for (const name of missingLabels({ ...project, tracker }, names)) {
        const source = this.snapshot.projects
          .flatMap((item) => item.tracker.labels)
          .find((label) => label.name.toLowerCase() === name.toLowerCase());
        tracker.defineCategory("Label", name, undefined, source?.color);
      }
    };
    return this.updateProject(project, define, onRetry, onFailure, signal);
  }
  updateTask(
    item: StoredTask,
    change: (task: TaskItem) => void,
    /** Composite operations retry their complete intent rather than this write alone. */
    onRetry?: () => void,
  ): Promise<StoredTask | undefined> {
    return this.updateTaskRevision(item, change, onRetry).then((revision) => revision?.after);
  }
  /**
   * {@link updateTask}, also returning the cached revision the change was applied to. That can be
   * newer than the caller's `item` (a remote refresh may land in between), so diffs against it
   * describe only this edit.
   */
  updateTaskRevision(
    item: StoredTask,
    change: (task: TaskItem) => void,
    onRetry?: () => void,
  ): Promise<{ before: StoredTask; after: StoredTask } | undefined> {
    const project = this.snapshot.projects.find((project) =>
      this.snapshot.tasks[project.url]?.items.some((task) => task.url === item.url),
    );
    // The tracker link is optional RDF. Container membership determines ownership.
    // A removed/archived record also makes a late UI callback a harmless no-op.
    if (!project) return Promise.resolve(undefined);
    const apply: Patch = (state) => {
      const current = state.tasks[project.url]?.items.find((task) => task.url === item.url);
      return current
        ? replaceTask(state, project.url, item.url, changeTask(current, change))
        : state;
    };
    return this.mutate(
      apply,
      async () => {
        const before = this.task(project.url, item.url);
        const task = await this.store.updateTask(before, change);
        this.undoRepairs.get(item.url)?.supersede(task);
        return {
          result: { before, after: task },
          commit: (state) => replaceTask(state, project.url, item.url, task),
        };
      },
      onRetry ??
        (() => {
          void this.updateTask(item, change);
        }),
      [item.url],
    );
  }
  /**
   * Several task edits as ONE optimistic patch and one serialized write, so a
   * renumbering drop never shows, or persists, a half-applied order. Writes go
   * in order (callers order them so every prefix is safe), each conditional; a
   * lost response counts once the read-back holds exactly our revision. When a
   * write definitely did not land, the confirmed writes are reverted newest
   * first, stopping at the first failed revert so the pod always holds a
   * prefix of the writes. When its outcome is unknown, the forward prefix
   * stays. Either way `onRetry` replays the whole intent.
   */
  updateTasks(
    edits: readonly { item: StoredTask; change: (task: TaskItem) => void }[],
    onRetry: () => void,
  ): Promise<StoredTask[] | undefined> {
    const owned = edits.map((edit) => ({
      ...edit,
      project: this.snapshot.projects.find((project) =>
        this.snapshot.tasks[project.url]?.items.some((task) => task.url === edit.item.url),
      ),
    }));
    if (!owned.length || owned.some((edit) => !edit.project)) return Promise.resolve(undefined);
    const apply: Patch = (state) => {
      let next = state;
      for (const { item, change, project } of owned) {
        const url = (project as StoredProject).url;
        const current = next.tasks[url]?.items.find((task) => task.url === item.url);
        if (current) next = replaceTask(next, url, item.url, changeTask(current, change));
      }
      return next;
    };
    return this.mutate(
      apply,
      async () => {
        const written: { before: StoredTask; after: StoredTask; projectUrl: string }[] = [];
        for (const { item, change, project } of owned) {
          const projectUrl = (project as StoredProject).url;
          const before = this.task(projectUrl, item.url);
          const outcome = await this.writeChange(before, change);
          if ("error" in outcome) {
            if (!outcome.unknown) await this.revertWrites(written);
            throw outcome.error;
          }
          written.push({ before, after: outcome.after, projectUrl });
        }
        for (const { after } of written) this.undoRepairs.get(after.url)?.supersede(after);
        return {
          result: written.map(({ after }) => after),
          commit: (state) =>
            written.reduce(
              (next, { after, projectUrl }) => replaceTask(next, projectUrl, after.url, after),
              state,
            ),
        };
      },
      onRetry,
      owned.map((edit) => edit.item.url),
    );
  }
  /**
   * One conditional write. Without a response the read-back decides: our exact
   * revision (apart from dct:modified) landed; the original ETag did not land;
   * anything else (no read, or another writer's revision) is unknown.
   */
  private async writeChange(
    before: StoredTask,
    change: (task: TaskItem) => void,
  ): Promise<{ after: StoredTask } | { error: unknown; unknown: boolean }> {
    try {
      return { after: await this.store.updateTask(before, change) };
    } catch (error) {
      // A 4xx is a definite rejection; only a lost or failed response may have landed.
      if (error instanceof ModelError && error.status >= 400 && error.status < 500)
        return { error, unknown: false };
      let current: StoredTask | undefined;
      try {
        current = await this.optionalTask(before.url);
      } catch {
        return { error, unknown: true };
      }
      if (current?.etag === before.etag) return { error, unknown: false };
      const stamp = new Date(0);
      const ours = changeTask(before, (task) => {
        change(task);
        task.modified = stamp;
      });
      if (!current) return { error, unknown: true };
      const read = changeTask(current, (task) => {
        task.modified = stamp;
      });
      return isomorphic([...read.dataset], [...ours.dataset])
        ? { after: current }
        : { error, unknown: true };
    }
  }
  /**
   * Restore confirmed writes newest first, each over our own revision only.
   * The first failure stops: older writes stay, so the pod keeps a prefix.
   */
  private async revertWrites(written: readonly { before: StoredTask; after: StoredTask }[]) {
    for (const { before, after } of written.toReversed()) {
      try {
        await this.store.updateTask({ ...before, etag: after.etag }, () => {});
      } catch {
        return; // The failure refresh shows what remains; Retry re-plans from it.
      }
    }
  }
  /** The URL a task moved to in this session, or undefined if it has not moved. */
  movedTo(url: string): string | undefined {
    return this.movedTasks.get(url);
  }
  moveTaskToProject(item: StoredTask, target: StoredProject): Promise<StoredTask | undefined> {
    // A retained move (destination possibly written) must not become a second copy.
    const retained = this.unresolvedMoves.get(item.url);
    if (retained?.target === target.url) return retained.run();
    const source = this.snapshot.projects.find((project) =>
      this.snapshot.tasks[project.url]?.items.some((task) => task.url === item.url),
    );
    if (!source) return Promise.resolve(undefined);
    if (isIssuesProject(source)) {
      this.onFailure(new Error("Issues cannot be moved between projects."), () => {});
      return Promise.resolve(undefined);
    }
    if (source.url === target.url) return Promise.resolve(item);
    const id = crypto.randomUUID();
    const url = `${target.tracker.stateStore}${id}.ttl`;
    let operation: TaskMove | undefined;
    let settled: StoredTask | undefined;
    let notified = false;
    const relocate = (state: TasksSnapshot, moved: StoredTask, confirmed = false) => {
      let next = replaceTask(replaceTask(state, source.url, item.url), target.url, url, moved);
      for (const project of state.projects)
        for (const child of state.tasks[project.url]?.items ?? []) {
          const saved = confirmed ? operation?.references.get(child.url) : undefined;
          if (saved || child.task.parent === item.task.id || child.task.clonedFrom === item.task.id)
            next = replaceTask(
              next,
              project.url,
              child.url,
              saved ??
                changeTask(child, (task) => {
                  if (task.parent === item.task.id) task.parent = moved.task.id;
                  if (task.clonedFrom === item.task.id) task.clonedFrom = moved.task.id;
                }),
            );
        }
      return next;
    };
    const attempt = (): Promise<StoredTask | undefined> =>
      this.mutate(
        (state) => {
          const current = state.tasks[source.url]?.items.find((task) => task.url === item.url);
          const from = state.projects.find((project) => project.url === source.url);
          const to = state.projects.find((project) => project.url === target.url);
          if (!current || !from || !to) return state;
          const dataset = createTask(url, projectMoveData(current, from, to));
          return relocate(state, {
            url,
            dataset,
            etag: null,
            task: new TaskItem(`${url}#it`, dataset, DataFactory),
          });
        },
        async () => {
          if (settled) return { result: settled, commit: (state) => state };
          // Once compensated, plan afresh: new references, source revision and data.
          if (operation?.canReplan) operation = undefined;
          operation ??= this.store.prepareTaskMove(
            this.task(source.url, item.url),
            this.project(source.url),
            this.project(target.url),
            id,
          );
          let moved: StoredTask;
          const running = operation;
          try {
            moved = await running.run();
          } catch (error) {
            // The task moved; only its comments are still moving. The move stays committed
            // and a Retry finishes the comments (int10 590-F9).
            if (!running.moved) throw error;
            moved = running.moved;
            this.onFailure(error, () => {
              void running.run().catch(() => {});
            });
          }
          settled = moved;
          return { result: moved, commit: (state) => relocate(state, moved, true) };
        },
        () => {
          void run();
        },
        [item.url, url],
      ).then((moved) => {
        if (moved && !notified) {
          notified = true;
          this.movedTasks.set(item.url, moved.url);
          for (const listener of this.moveListeners) listener({ from: item.url, to: moved.url });
        }
        return moved;
      });
    const run = (): Promise<StoredTask | undefined> =>
      attempt().then((moved) => {
        if (moved && this.unresolvedMoves.get(item.url)?.run === run)
          this.unresolvedMoves.delete(item.url);
        return moved;
      });
    this.unresolvedMoves.set(item.url, { target: target.url, run });
    return run();
  }
  /** Include hidden rows: Undo visibility must never change recurrence or ancestry planning. */
  completedDeletionPlan(candidates?: ReadonlySet<string>) {
    const tasks = Object.values(this.baseline.tasks).flatMap((load) =>
      load.items.map(({ task }) => ({
        id: task.id,
        parentId: task.parent,
        state: task.state === "closed" ? ("closed" as const) : ("open" as const),
        derivedFrom: task.clonedFrom,
      })),
    );
    const history = completedHistoryToKeep(tasks, candidates);
    return { ...completedParentsToKeep(tasks, candidates, history), history };
  }
  private completedDeletionIncomplete(tasks = this.baseline.tasks): boolean {
    return (
      this.baseline.status !== "ready" ||
      this.projectFailures.size > 0 ||
      this.baseline.projects.some((project) => !tasks[project.url]) ||
      Object.values(tasks).some(
        (load) => load.status !== "ready" || load.refreshing || (load.warningCount ?? 0) > 0,
      )
    );
  }
  /** Projects that stop completed tasks being cleared until their task folder is repaired. */
  projectsToRepair(): string[] {
    return this.baseline.projects.flatMap(({ url, tracker }) =>
      this.projectFailures.get(url) instanceof ProjectFolderError
        ? [tracker.title?.trim() || "Untitled project"]
        : [],
    );
  }
  /** Strict refresh shares the write queue; failed reads cannot authorize destructive planning. */
  refreshCompletedDeletion(): Promise<TaskView[] | undefined> {
    return this.mutate(
      (state) => state,
      async () => {
        this.completedDeletionBlocked = true;
        const tasks = { ...this.baseline.tasks };
        const views: TaskView[] = [];
        for (const project of this.baseline.projects) {
          const current = this.project(project.url);
          const items = await this.store.listTasks(current.tracker.stateStore as string, {
            strict: true,
          });
          const projected = projectTasks(current, items);
          tasks[current.url] = { status: "ready", ...projected };
          views.push(...projected.views);
        }
        if (this.completedDeletionIncomplete(tasks))
          throw new Error("Couldn't refresh tasks before deletion");
        this.completedDeletionBlocked = false;
        return { result: views, commit: (state) => ({ ...state, tasks }) };
      },
      () => {},
      [],
      () => {},
      undefined,
      true,
    );
  }
  private readonly trashListeners = new Set<() => void>();
  /** A copy delivered from the outbox can arrive after the page has reconnected. */
  subscribeTrash(refresh: () => void) {
    this.trashListeners.add(refresh);
    return () => {
      this.trashListeners.delete(refresh);
    };
  }
  private trashChanged() {
    for (const refresh of this.trashListeners) refresh();
  }
  async loadTrash() {
    await this.tail;
    return this.store.loadTrash();
  }
  trashAudience() {
    return this.store.trashAudience();
  }
  async restoreFromTrash(item: DeletedItem, target?: StoredProject): Promise<StoredProject> {
    let failure: unknown;
    const restored = await this.mutate(
      (state) => state,
      async () => {
        const project = await this.store.restoreFromTrash(item, target);
        return { result: project, commit: (state) => replaceProject(state, project) };
      },
      () => {},
      [item.url],
      (error) => {
        failure = error;
      },
    );
    this.trashChanged();
    if (!restored) throw failure;
    await this.loadTasks(restored, true);
    return restored;
  }
  async deleteForever(items: DeletedItem[]): Promise<number> {
    // Serialise with restores and task changes, including the final check for a task back in place.
    const removing = this.tail
      .then(() => this.store.deleteForever(items))
      .finally(() => this.trashChanged());
    this.tail = removing.catch(() => {});
    return removing;
  }
  private notKept(title: string, status: number) {
    this.onNotice(notInTrash(title, status));
  }
  deleteTask(
    item: StoredTask,
    options: {
      completedOnly?: boolean;
      trash?: boolean;
      /** A batch reports refusals together with the other results. */
      onFailure?: MutationFailure;
      onSkipped?: (status: number) => void;
    } = {},
  ): Promise<boolean | undefined> {
    const project = this.baseline.projects.find(
      (project) =>
        this.baseline.tasks[project.url]?.items.some((task) => task.url === item.url) ||
        item.url.startsWith(this.ownFolder(project)),
    );
    if (!project) return Promise.resolve(undefined);
    const remove: Patch = (state) => replaceTask(state, project.url, item.url);
    return this.mutate(
      remove,
      async () => {
        if (
          options.completedOnly &&
          (this.completedDeletionBlocked || this.completedDeletionIncomplete())
        ) {
          this.completedDeletionBlocked = true;
          throw new Error("Couldn't revalidate tasks before deletion. Retry to refresh them.");
        }
        const optionalTask = (url: string) =>
          this.optionalTask(url).catch((error: unknown) => {
            this.completedDeletionBlocked = true;
            throw error;
          });
        const current = this.baseline.tasks[project.url]?.items.find(
          (task) => task.url === item.url,
        );
        const trash = options.trash && !isIssuesProject(project);
        const onSkipped =
          options.onSkipped ??
          ((status: number) => this.notKept((current ?? item).task.title, status));
        // Retry may follow reconciliation of a committed DELETE whose response was lost.
        if (!current) {
          if (await optionalTask(item.url)) throw new ModelError(409, item.url);
          if (trash) {
            await this.store.confirmTaskDeletion(item.url);
            this.trashChanged();
          }
          return { result: true, commit: remove };
        }
        if (options.completedOnly) {
          // Descendants settle first. Any remaining child (including a failed DELETE)
          // protects its ancestors, as does all recurring-task history.
          if (
            current.task.state !== "closed" ||
            Object.values(this.baseline.tasks).some((load) =>
              load.items.some(({ task }) => task.parent === current.task.id),
            ) ||
            this.completedDeletionPlan(new Set([current.task.id])).history.has(current.task.id)
          )
            return { result: false, commit: (state) => state };
        }
        if (trash) {
          // The store confirms a lost DELETE itself. A second check here could hide a
          // failed first read and let the rest of a batch run on an incomplete snapshot.
          await this.store
            .deleteTask(current, {
              trash: true,
              projectTitle: project.tracker.title,
              onSkipped,
              onUnconfirmed: () => {
                this.completedDeletionBlocked = true;
              },
            })
            .finally(() => this.trashChanged());
        } else {
          try {
            await this.store.deleteTask(current);
          } catch (error) {
            if (await optionalTask(current.url)) throw error;
          }
        }
        if (this.store.commentCleanupPending.includes(current.url)) this.reportCommentCleanup();
        return { result: true, commit: remove };
      },
      () => {
        void this.deleteTask(item, options);
      },
      [item.url],
      options.onFailure,
      undefined,
      options.completedOnly,
    );
  }
  private commentCleanupReported = false;
  /**
   * The task is deleted but its comments are not (sst-fz69): say so once, with a Retry, instead
   * of only a console warning. The store also retries on the next delete.
   */
  private reportCommentCleanup() {
    if (this.commentCleanupReported) return;
    this.commentCleanupReported = true;
    this.onFailure(new Error("Couldn't remove the comments of a deleted task"), () => {
      this.commentCleanupReported = false;
      void this.store.retryCommentCleanup().then(() => {
        if (this.store.commentCleanupPending.length) this.reportCommentCleanup();
      });
    });
  }
  /** Temporary visibility owned by the delayed-delete controller, independent of pod writes. */
  hideTask(url: string, hidden: boolean) {
    if (hidden) this.hiddenTasks.add(url);
    else this.hiddenTasks.delete(url);
    this.emit();
  }
  /** Views of the rows a pending delete-with-Undo hides: they are absent from `views`. */
  hiddenTaskViews(): TaskView[] {
    if (!this.hiddenTasks.size) return [];
    const visible = optimisticValue(
      this.baseline,
      this.pending.map((entry) => entry.apply),
    );
    return visible.projects.flatMap(
      (project) =>
        projectTasks(
          project,
          (visible.tasks[project.url]?.items ?? []).filter((item) =>
            this.hiddenTasks.has(item.url),
          ),
        ).views,
    );
  }
  /** Recover committed completions first; the skip itself never creates completion history. */
  async skipTask(item: StoredTask, now = new Date()): Promise<SkipPlan | undefined> {
    let current = Object.values(this.snapshot.tasks)
      .flatMap((load) => load.items)
      .find((task) => task.url === item.url);
    if (!current) return undefined;
    const unresolved = this.unresolvedCompletions.get(item.url);
    const recovery = unresolved ? unresolved() : this.recoverPersistedCompletion(current, now);
    if (recovery) {
      if (!(await recovery)) {
        this.onNotice("Couldn't check this task's history. Try again.");
        return undefined;
      }
      current = Object.values(this.snapshot.tasks)
        .flatMap((load) => load.items)
        .find((task) => task.url === item.url);
      if (!current) return undefined;
    }
    const plan = planSkip(current, this.snapshot.views, now);
    if (!plan) return undefined;
    return this.updateOccurrence(current, plan.original, plan.previous).then((result) =>
      result ? plan : undefined,
    );
  }
  undoSkip(item: StoredTask, plan: SkipPlan): Promise<StoredTask | undefined> {
    return this.updateOccurrence(item, plan.previous, plan.original);
  }
  private updateOccurrence(
    item: StoredTask,
    target: TaskDetails,
    expected: TaskDetails,
  ): Promise<StoredTask | undefined> {
    const project = this.snapshot.projects.find((project) =>
      this.snapshot.tasks[project.url]?.items.some((task) => task.url === item.url),
    );
    if (!project) return Promise.resolve(undefined);
    const accepts = (task: TaskItem) => skipMatches(task, expected) || skipMatches(task, target);
    const current = this.snapshot.tasks[project.url]?.items.find((task) => task.url === item.url);
    if (!current || !accepts(current.task)) {
      this.onNotice("The occurrence was changed by a newer action");
      return Promise.resolve(undefined);
    }
    return this.mutate(
      (state) => {
        const current = state.tasks[project.url]?.items.find((task) => task.url === item.url);
        return current && accepts(current.task)
          ? replaceTask(
              state,
              project.url,
              item.url,
              changeTask(current, (task) => applySkip(task, target)),
            )
          : state;
      },
      async () => {
        const current = this.task(project.url, item.url);
        if (!accepts(current.task)) throw new Error("The occurrence was changed by a newer action");
        const task = await this.store.updateTask(current, (task) => applySkip(task, target));
        this.undoRepairs.get(item.url)?.supersede(task);
        return { result: task, commit: (state) => replaceTask(state, project.url, item.url, task) };
      },
      () => {
        void this.updateOccurrence(item, target, expected);
      },
      [item.url],
    );
  }
  completeTask(
    item: StoredTask,
    now = new Date(),
    options: { forever?: boolean } = {},
  ): Promise<CompletionPlan | undefined> {
    const unresolved = this.unresolvedCompletions.get(item.url);
    if (unresolved) return unresolved();
    const recovery = this.recoverPersistedCompletion(item, now);
    if (recovery) return recovery;
    const plan = planComplete(item, this.snapshot.views, now, options);
    if (plan.kind === "advance") return this.advanceTask(item, plan);
    return this.updateTask(item, (task) => {
      task.state = "closed";
      task.endedAt = now;
    }).then((task) => (task ? plan : undefined));
  }
  private recoverPersistedCompletion(
    item: StoredTask,
    now: Date,
  ): Promise<CompletionPlan | undefined> | undefined {
    const project = this.snapshot.projects.find((project) =>
      this.snapshot.tasks[project.url]?.items.some((task) => task.url === item.url),
    );
    const orphans = (project && this.snapshot.tasks[project.url]?.items)?.filter(
      (copy) =>
        copy.task.state === "closed" &&
        copy.task.clonedFrom === item.task.id &&
        copy.task.completionOperations.has(copy.url) &&
        !item.task.completionOperations.has(copy.url),
    );
    if (project && orphans?.length) return this.recoverCompletion(project, item, orphans, now);
  }
  /** Undo retains occurrence ownership across lost responses and retries each write conditionally. */
  undoCompletion(item: StoredTask, plan: CompletionPlan): Promise<boolean | undefined> {
    const existing = this.undoOperations.get(plan);
    if (existing) return existing();
    const repair = this.undoRepairs.get(item.url);
    if (repair) return repair.run();
    const project = this.snapshot.projects.find((project) =>
      this.snapshot.tasks[project.url]?.items.some((task) => task.url === item.url),
    );
    if (!project) return Promise.resolve(undefined);
    const undo = planUndo(plan);
    const restore = (task: TaskItem) => {
      if (undo.kind === "reopen") {
        task.state = "open";
        task.endedAt = undefined;
      } else {
        task.dueDate = undo.original.dueDate;
        task.allDay = undo.original.allDay;
        task.reminders = undo.original.reminders ?? [];
      }
    };
    const matches = (task: StoredTask) => {
      const intended = changeTask(task, restore);
      return isomorphic([...task.dataset], [...intended.dataset]);
    };
    const copyUrl = plan.kind === "advance" ? plan.copyUrl : undefined;
    const reservedCopy = this.completionCopies.get(plan);
    let finished = false;
    let superseded = false;
    // Once confirmed, Retry owns only copy cleanup, never another scheduling restore.
    let restored: StoredTask | undefined;
    let restorePending = false;
    let running: Promise<boolean | undefined> | undefined;
    const repairOperation: UndoRepair = {
      run: () => run(),
      supersede: (current) => {
        if (
          finished ||
          !restored ||
          (current.etag === restored.etag &&
            isomorphic([...current.dataset], [...restored.dataset]))
        )
          return false;
        finished = true;
        superseded = true;
        restorePending = false;
        this.undoRepairs.delete(item.url);
        this.onNotice("Undo was overtaken by a newer change");
        return true;
      },
    };
    const copyMatches = (copy: StoredTask) =>
      !!reservedCopy?.etag &&
      copy.etag ===
        (this.offlineReceipts.get(`${copy.url}\u0000${reservedCopy.etag}`) ?? reservedCopy.etag) &&
      isomorphic([...copy.dataset], [...reservedCopy.dataset]);
    const forward = (task: TaskItem) => {
      if (plan.kind !== "advance") return;
      task.dueDate = plan.original.dueDate;
      task.allDay = plan.original.allDay;
      task.reminders = plan.original.reminders ?? [];
    };
    const rejectChangedCopy = async (compensate: boolean) => {
      // A copy can change between the preflight read and its conditional DELETE.
      // Compensate only our scheduling restore, preserving unrelated concurrent edits.
      if (restorePending && compensate) {
        let current = await this.store.readTask(item.url);
        if (matches(current)) {
          try {
            current = await this.store.updateTask(current, forward);
          } catch (error) {
            current = await this.store.readTask(item.url);
            if (!isomorphic([...current.dataset], [...changeTask(current, forward).dataset]))
              throw error;
          }
        }
      }
      restorePending = false;
      this.undoRepairs.delete(item.url);
      throw new Error("Couldn't undo: the completed copy was changed elsewhere");
    };
    const attempt = (cleanupOnly = !!restored): Promise<boolean | undefined> =>
      this.mutate(
        (state) => {
          if (cleanupOnly || finished) return state;
          const current = state.tasks[project.url]?.items.find((task) => task.url === item.url);
          let next = current
            ? replaceTask(state, project.url, item.url, changeTask(current, restore))
            : state;
          if (copyUrl) next = replaceTask(next, project.url, copyUrl);
          return next;
        },
        async () => {
          if (finished) return { result: !superseded, commit: (state) => state };
          let current = await this.store.readTask(item.url);
          if (repairOperation.supersede(current))
            return {
              result: false,
              commit: (state) => replaceTask(state, project.url, item.url, current),
            };
          if (!restored && plan.kind === "advance" && !matches(current)) {
            const expected = changeTask(current, (task) => {
              task.dueDate = plan.original.dueDate;
              task.allDay = plan.original.allDay;
              task.reminders = plan.original.reminders ?? [];
            });
            if (
              !current.task.completionOperations.has(copyUrl as string) ||
              !isomorphic([...current.dataset], [...expected.dataset])
            )
              throw new ModelError(409, item.url);
          }
          let copy: StoredTask | undefined;
          if (copyUrl) {
            copy = await this.optionalTask(copyUrl);
            if (copy && !copyMatches(copy)) await rejectChangedCopy(false);
          }
          if (!restored && !matches(current)) {
            if (copyUrl) {
              restorePending = true;
              this.undoRepairs.set(item.url, repairOperation);
            }
            try {
              current = await this.store.updateTask(current, restore);
            } catch (error) {
              const reconciled = await this.store.readTask(item.url);
              if (!matches(reconciled)) {
                restorePending = false;
                this.undoRepairs.delete(item.url);
                throw error;
              }
              current = reconciled;
            }
          }
          // The original is confirmed restored before the irreversible copy removal.
          restored = current;
          if (copy) {
            restorePending = true;
            this.undoRepairs.set(item.url, repairOperation);
            try {
              await this.store.deleteTask(copy);
            } catch (error) {
              const reconciled = await this.optionalTask(copy.url);
              if (reconciled) {
                if (!copyMatches(reconciled)) await rejectChangedCopy(!cleanupOnly);
                throw error;
              }
            }
          }
          restorePending = false;
          this.undoRepairs.delete(item.url);
          finished = true;
          const original = current;
          return {
            result: true,
            commit: (state) => {
              const next = replaceTask(state, project.url, item.url, original);
              return copyUrl ? replaceTask(next, project.url, copyUrl) : next;
            },
          };
        },
        () => {
          void run();
        },
        [item.url, ...(copyUrl ? [copyUrl] : [])],
      );
    const run = (): Promise<boolean | undefined> => {
      if (finished) return Promise.resolve(!superseded);
      const repair = this.undoRepairs.get(item.url);
      if (repair && repair !== repairOperation) return repair.run();
      if (copyUrl) this.undoRepairs.set(item.url, repairOperation);
      running ??= attempt().finally(() => {
        running = undefined;
        if (!restorePending && this.undoRepairs.get(item.url) === repairOperation)
          this.undoRepairs.delete(item.url);
      });
      return running;
    };
    this.undoOperations.set(plan, run);
    return run();
  }
  /** A persisted occurrence without its original's marker is the same completion after reload. */
  private recoverCompletion(
    project: StoredProject,
    item: StoredTask,
    orphans: StoredTask[],
    now: Date,
  ): Promise<CompletionPlan | undefined> {
    const recent = orphans.toSorted(
      (a, b) => (b.task.endedAt?.getTime() ?? 0) - (a.task.endedAt?.getTime() ?? 0),
    );
    const orphan =
      recent.find((copy) =>
        item.task.allDay !== undefined
          ? copy.task.allDay === item.task.allDay
          : copy.task.allDay === undefined &&
            copy.task.dueDate?.getTime() === item.task.dueDate?.getTime(),
      ) ?? (recent[0] as StoredTask);
    const excluded = new Set(orphans.map((copy) => copy.url));
    const replan = (current: StoredTask, views: readonly TaskView[]): CompletionPlan => ({
      ...planComplete(
        current,
        views.filter((view) => !excluded.has(view.url)),
        now,
      ),
      copyUrl: orphan.url,
    });
    let plan = replan(
      item,
      this.snapshot.views.filter((view) => view.projectUrl === project.url),
    );
    const change = (task: TaskItem) => {
      if (plan.kind === "advance") {
        task.dueDate = plan.original.dueDate;
        task.allDay = plan.original.allDay;
        task.reminders = plan.original.reminders ?? [];
      } else {
        task.state = "closed";
        task.endedAt = now;
      }
      task.completionOperations.add(orphan.url);
    };
    let running: Promise<CompletionPlan | undefined> | undefined;
    const run = (refresh = false): Promise<CompletionPlan | undefined> => {
      running ??= this.mutate(
        (state) => {
          const current = state.tasks[project.url]?.items.find((task) => task.url === item.url);
          return current && !current.task.completionOperations.has(orphan.url)
            ? replaceTask(state, project.url, item.url, changeTask(current, change))
            : state;
        },
        async () => {
          this.project(project.url);
          let current = refresh
            ? await this.store.readTask(item.url)
            : this.task(project.url, item.url);
          if (refresh && !current.task.completionOperations.has(orphan.url)) {
            // A conflict means the task changed; plan from its fresh scheduling inputs.
            const currentProject = this.project(project.url);
            const siblings = await this.store.listTasks(
              currentProject.tracker.stateStore as string,
            );
            plan = replan(current, projectTasks(currentProject, siblings).views);
          }
          if (!current.task.completionOperations.has(orphan.url)) {
            try {
              current = await this.store.updateTask(current, change);
            } catch (error) {
              if (!(error instanceof ModelError && [409, 412].includes(error.status))) throw error;
              const latest = await this.store.readTask(item.url);
              if (!latest.task.completionOperations.has(orphan.url)) throw error;
              current = latest;
            }
          }
          return {
            result: plan,
            commit: (state) => replaceTask(state, project.url, item.url, current),
          };
        },
        () => {
          void resume();
        },
        [item.url, orphan.url],
      ).then((result) => {
        running = undefined;
        if (result && this.unresolvedCompletions.get(item.url) === resume)
          this.unresolvedCompletions.delete(item.url);
        return result;
      });
      return running;
    };
    const resume = () => run(true);
    this.unresolvedCompletions.set(item.url, resume);
    return run();
  }
  /** Retain the copy reservation until both writes or its compensation are confirmed. */
  advanceTask(
    item: StoredTask,
    initial: Extract<CompletionPlan, { kind: "advance" }>,
  ): Promise<CompletionPlan | undefined> {
    const unresolved = this.unresolvedCompletions.get(item.url);
    if (unresolved) return unresolved();
    const project = this.snapshot.projects.find((project) =>
      this.snapshot.tasks[project.url]?.items.some((task) => task.url === item.url),
    );
    if (!project) return Promise.resolve(undefined);
    const id = crypto.randomUUID();
    const url = `${project.tracker.stateStore}${id}.ttl`;
    initial.copyUrl = url;
    let plan: CompletionPlan = initial;
    const now = initial.copy.endedAt as Date;
    let copyPending = false;
    let compensating = false;
    let replan = false;
    let reservedCopy: StoredTask | undefined;
    let settled: { result: CompletionPlan; commit: Patch } | undefined;
    const finish = (original: StoredTask, copy?: StoredTask) => {
      this.undoRepairs.get(item.url)?.supersede(original);
      if (reservedCopy) this.completionCopies.set(plan, reservedCopy);
      settled = {
        result: plan,
        commit: (state) =>
          replaceTask(replaceTask(state, project.url, url, copy), project.url, item.url, original),
      };
      return settled;
    };
    const wasAdvanced = (original: StoredTask) => original.task.completionOperations.has(url);
    const isOccurrence = (copy: StoredTask) =>
      copy.task.clonedFrom === item.task.id && copy.task.completionOperations.has(url);
    const confirmCopy = (copy: StoredTask) => {
      // A read validator proves ownership only with the exact reserved payload.
      // Never replace a known write validator with a newer client's revision.
      if (
        reservedCopy &&
        !reservedCopy.etag &&
        isomorphic([...copy.dataset], [...reservedCopy.dataset])
      )
        reservedCopy = { ...reservedCopy, etag: copy.etag };
    };
    const requireOwnedCopy = (copy: StoredTask) => {
      confirmCopy(copy);
      if (
        !reservedCopy?.etag ||
        copy.etag !== reservedCopy.etag ||
        !isomorphic([...copy.dataset], [...reservedCopy.dataset])
      )
        throw new ModelError(409, url);
    };
    const dataset = createTask(url, { ...initial.copy, completionOperations: [url] });
    const copy = {
      url,
      dataset,
      etag: null,
      task: new TaskItem(`${url}#it`, dataset, DataFactory),
    };
    const advance = (task: TaskItem, completion: Extract<CompletionPlan, { kind: "advance" }>) => {
      task.dueDate = completion.original.dueDate;
      task.allDay = completion.original.allDay;
      task.reminders = completion.original.reminders ?? [];
      // Earlier clients may still need their marker to reconcile a lost response.
      task.completionOperations.add(url);
    };
    const attempt = (retry = false): Promise<CompletionPlan | undefined> =>
      this.mutate(
        (state) => {
          if (retry) return state;
          const current = state.tasks[project.url]?.items.find((task) => task.url === item.url);
          return current
            ? replaceTask(
                replaceTask(state, project.url, url, copy),
                project.url,
                item.url,
                changeTask(current, (task) => advance(task, initial)),
              )
            : state;
        },
        async () => {
          if (settled) return { result: settled.result, commit: (state) => state };
          const currentProject = this.project(project.url);
          let current = retry
            ? await this.store.readTask(item.url)
            : this.task(project.url, item.url);
          let existingCopy: StoredTask | undefined;
          if (copyPending) {
            const existing = await this.optionalTask(url);
            if (wasAdvanced(current)) {
              if (existing && !isOccurrence(existing)) throw new ModelError(409, url);
              if (existing) confirmCopy(existing);
              return finish(current, existing);
            }
            if (existing) {
              if (!isOccurrence(existing)) throw new ModelError(409, url);
              confirmCopy(existing);
              if (compensating) {
                // Only a definite rejection authorizes compensation, never a lost response.
                requireOwnedCopy(existing);
                await this.store.deleteTask(existing);
              } else existingCopy = existing;
            }
            copyPending = !!existingCopy;
            compensating = false;
          }
          if (`${currentProject.tracker.stateStore}${id}.ttl` !== url)
            throw new ModelError(409, url);
          if (retry && replan) {
            const siblings = await this.store.listTasks(
              currentProject.tracker.stateStore as string,
            );
            plan = planComplete(current, projectTasks(currentProject, siblings).views, now);
            replan = false;
          } else if (!retry && current.etag !== item.etag) {
            // A queued edit changed the scheduling inputs before this write started.
            plan = planComplete(
              current,
              this.snapshot.views.filter((view) => view.url !== url),
              now,
            );
          }
          if (plan.kind === "close") {
            if (current.task.state !== "closed")
              current = await this.store.updateTask(current, (task) => {
                task.state = "closed";
                task.endedAt = now;
              });
            return finish(current);
          }
          plan.copyUrl = url;
          copyPending = true; // The PUT can commit even when its response is lost.
          const copy =
            existingCopy ??
            (await this.store.createTask(
              currentProject,
              { ...plan.copy, completionOperations: [url] },
              id,
              (resource) => {
                reservedCopy = {
                  ...resource,
                  task: new TaskItem(`${url}#it`, resource.dataset, DataFactory),
                };
              },
            ));
          confirmCopy(copy);
          const completion = plan;
          try {
            const original = await this.store.updateTask(current, (task) =>
              advance(task, completion),
            );
            return finish(original, copy);
          } catch (error) {
            // A rejected precondition proves this update did not commit.
            if (error instanceof ModelError && error.status >= 400 && error.status < 500) {
              compensating = true;
              replan = true;
            }
            // Reconcile an ambiguous update before deleting its occurrence.
            const original = await this.store.readTask(item.url);
            if (wasAdvanced(original)) return finish(original, copy);
            if (!compensating) throw error;
            requireOwnedCopy(copy);
            await this.store.deleteTask(copy);
            copyPending = false;
            compensating = false;
            throw error;
          }
        },
        () => {
          void resume();
        },
        [item.url, url],
      );
    let running: Promise<CompletionPlan | undefined> | undefined;
    const run = (retry: boolean): Promise<CompletionPlan | undefined> => {
      running ??= attempt(retry).then((result) => {
        running = undefined;
        if (result && this.unresolvedCompletions.get(item.url) === resume)
          this.unresolvedCompletions.delete(item.url);
        return result;
      });
      return running;
    };
    const resume = () => run(true);
    this.unresolvedCompletions.set(item.url, resume);
    return run(false);
  }
  createProject(title: string): Promise<StoredProject | undefined> {
    return this.prepareProjectCreate(title)();
  }
  /** Retain project ownership and its reservation when a composite submission retries. */
  prepareProjectCreate(
    title: string,
    onRetry?: () => void,
    onFailure?: MutationFailure,
    signal?: AbortSignal,
    /** When provided, keep the created project usable even if saving sidebar order fails. */
    onPositionFailure?: () => void,
  ): (signal?: AbortSignal) => Promise<StoredProject | undefined> {
    const url = `${this.store.projects}pending-${crypto.randomUUID()}.ttl`;
    const { tracker, dataset } = createTracker(url, title, `${url}/`, [this.webId], new Date());
    const optimistic = { url, tracker, dataset, etag: null };
    let created: StoredProject | undefined;
    const operation: ProjectCreation = { owner: crypto.randomUUID() };
    const position = this.snapshot.projects.length;
    const attempt = (
      retry: boolean,
      attemptSignal?: AbortSignal,
    ): Promise<StoredProject | undefined> =>
      this.mutate(
        (state) => {
          if (created && this.savedAddresses.has(url)) return newProject(state, created);
          // Its first address stays until the pages showing it can follow to the new one: without
          // a project there they closed the form being typed in. One list never shows it twice.
          const projects = state.projects.filter((item) => item.url !== created?.url);
          return newProject({ ...state, projects }, optimistic);
        },
        async () => {
          created ??= await this.store.createProject(title, false, operation);
          const current = retry ? await this.store.readProject(created.url) : created;
          let project = current;
          try {
            if (current.tracker.position !== position)
              project = await this.store.updateProject(current, (tracker) => {
                tracker.position = position;
              });
          } catch (error) {
            // Import can continue in this project even when sidebar ordering could not be saved.
            if (!onPositionFailure) throw error;
            onPositionFailure();
          } finally {
            // Not before: a task entered while its place is being saved waits for the project.
            this.savedAddresses.set(url, created.url);
          }
          // Its empty folder is read after all, so that there is a copy of it offline.
          this.dirtyReads.add(project.url);
          return {
            result: project,
            commit: (state) => newProject(state, project),
          };
        },
        onRetry ?? (() => void run()),
        [url],
        onFailure,
        attemptSignal,
      );
    let attempted = false;
    let saved: StoredProject | undefined;
    let running: Promise<StoredProject | undefined> | undefined;
    const run = (attemptSignal = signal): Promise<StoredProject | undefined> => {
      if (saved) return Promise.resolve(saved);
      if (running) return running;
      const retry = attempted;
      attempted = true;
      running = attempt(retry, attemptSignal)
        .then((project) => {
          saved = project;
          return project;
        })
        .finally(() => {
          running = undefined;
        });
      this.creating.set(url, running);
      return running;
    };
    return run;
  }
  /** Personal filters always live on the user's Inbox, including when a shared project is open. */
  saveFilter(
    name: string,
    query: AnyFilter,
    iri?: string,
    original?: SavedViewDef,
    submission?: FilterSubmission,
  ) {
    const payload = serializeFilterQuery(query);
    if (submission) submission.error = undefined;
    const inbox = this.snapshot.projects.find((project) => project.url === this.inboxUrl);
    if (!inbox) return Promise.resolve(undefined);
    // Editors retain their opening definition; Retry must keep the same precondition.
    const expected = original ?? inbox.tracker.savedViews.find((view) => view.iri === iri);
    // Retain the actual PUT's target and definition even when its response is lost.
    let intended = submission?.intended;
    const attempt = (): Promise<SavedViewDef | undefined> =>
      this.mutate(
        (state) => {
          const current = state.projects.find((project) => project.url === this.inboxUrl);
          return current
            ? replaceProject(
                state,
                changeProject(current, (tracker) => {
                  tracker.defineSavedView(name, payload, intended?.iri ?? iri);
                }),
              )
            : state;
        },
        async () => {
          const current = await this.store.readProject(this.inboxUrl);
          let target = intended?.iri ?? iri;
          const existing = current.tracker.savedViews.find((view) => view.iri === target);
          if (
            intended &&
            existing?.name === intended.name &&
            existing.payload === intended.payload
          ) {
            // Save again after a lost reply. The draft might also have been edited since.
            if (existing.name === name.trim() && existing.payload === payload)
              return { result: existing, commit: (state) => replaceProject(state, current) };
          } else if (iri !== undefined) {
            if (
              !expected ||
              expected.iri !== iri ||
              !existing ||
              existing.name !== expected.name ||
              existing.payload !== expected.payload
            )
              throw new ModelError(412, current.url, current.etag);
          } else if (
            // A create keeps its reservation unless another definition occupies it.
            target !== undefined &&
            (current.dataset.match(DataFactory.namedNode(target)).size > 0 ||
              current.dataset.match(
                DataFactory.namedNode(current.tracker.id),
                DataFactory.namedNode(`${NS.WF}savedView`),
                DataFactory.namedNode(target),
              ).size > 0)
          )
            target = undefined;
          let saved: SavedViewDef | undefined;
          const project = await this.store
            .updateProject(current, (tracker) => {
              intended = saved = tracker.defineSavedView(name, payload, target);
              if (submission) submission.intended = intended;
            })
            .catch((error: unknown) => {
              // A failed precondition proves our creation didn't take the address. An
              // identical definition there belongs to the other writer, even on Retry.
              if (iri === undefined && error instanceof ModelError && error.status === 412) {
                intended = undefined;
                if (submission) delete submission.intended;
              }
              throw error;
            });
          return { result: saved, commit: (state) => replaceProject(state, project) };
        },
        () => {
          void attempt();
        },
        [inbox.url],
        submission
          ? (error) => {
              submission.error = error;
            }
          : undefined,
      );
    return attempt();
  }
  removeFilter(iri: string) {
    const inbox = this.snapshot.projects.find((project) => project.url === this.inboxUrl);
    if (!inbox) return Promise.resolve(undefined);
    return this.updateProject(inbox, (tracker) => tracker.removeSavedView(iri));
  }
  updateProject(
    project: StoredProject,
    change: (tracker: TaskTracker) => void,
    /** Composite operations retry their complete intent rather than this write alone. */
    onRetry?: () => void,
    onFailure?: MutationFailure,
    signal?: AbortSignal,
  ): Promise<StoredProject | undefined> {
    const attempt = (retry = false): Promise<StoredProject | undefined> =>
      this.mutate(
        (state) => {
          const current = state.projects.find((item) => item.url === project.url);
          return current ? replaceProject(state, changeProject(current, change)) : state;
        },
        async () => {
          const current = retry
            ? await this.store.readProject(project.url)
            : this.project(project.url);
          const intended = changeProject(current, change);
          const result = isomorphic([...current.dataset], [...intended.dataset])
            ? current
            : await this.store.updateProject(current, change);
          return { result, commit: (state) => replaceProject(state, result) };
        },
        onRetry ??
          (() => {
            void attempt(true);
          }),
        [project.url],
        onFailure,
        signal,
      );
    return attempt();
  }
  /** Hold the mutation queue from the strict listing through task and class removal, on Retry too.
   * Preflight items only identify saving indicators; queued writes may change the membership. */
  deleteLabel(project: StoredProject, labelIds: readonly string[], preflight: StoredTask[]) {
    const clearTypes = (task: TaskItem) => {
      for (const id of labelIds) task.types.delete(id);
    };
    const attempt = (): Promise<StoredProject | undefined> =>
      this.mutate(
        (state) => state,
        async () => {
          // Always read back the tracker, including after a lost class-removal response.
          const current = await this.store.readProject(project.url);
          if (current.tracker.stateStore !== project.tracker.stateStore)
            throw new ModelError(409, project.url);
          const items = await this.store.listTasks(current.tracker.stateStore as string, {
            strict: true,
          });
          const confirmed: StoredTask[] = [];
          for (const item of items)
            confirmed.push(
              labelIds.some((id) => item.task.types.has(id))
                ? await this.store.updateTask(item, clearTypes)
                : item,
            );
          // Conditional task writes must all succeed before the conditional tracker write.
          const hasClass = labelIds.some(
            (id) => current.dataset.match(DataFactory.namedNode(id)).size > 0,
          );
          const result = hasClass
            ? await this.store.updateProject(current, (tracker) => {
                for (const id of labelIds)
                  for (const quad of tracker.dataset.match(DataFactory.namedNode(id)))
                    tracker.dataset.delete(quad);
              })
            : current;
          return {
            result,
            commit: (state) => {
              let next = replaceProject(state, result);
              for (const item of confirmed) next = replaceTask(next, project.url, item.url, item);
              return next;
            },
          };
        },
        () => {
          void attempt();
        },
        preflight
          .filter((item) => labelIds.some((id) => item.task.types.has(id)))
          .map((item) => item.url),
      );
    return attempt();
  }
  /** Fresh reads and conditional writes share the task mutation queue, including Retry. */
  syncProjectMember(
    project: StoredProject,
    webId: string,
    granted: boolean,
    { silent = false } = {},
  ) {
    const unassigned = new Set<string>();
    const restored = new Set<string>();
    let byMember = this.removedAssignments.get(project.url);
    if (!byMember) {
      byMember = new Map();
      this.removedAssignments.set(project.url, byMember);
    }
    let removed = byMember.get(webId);
    if (!removed) {
      removed = new Map();
      byMember.set(webId, removed);
    }
    const assignments = removed;
    const attempt = (): Promise<StoredProject | undefined> =>
      this.mutate(
        (state) => state,
        async () => {
          const projects = this.isOwnProject(project.url) ? this.store.projects : undefined;
          requireProjectFolder(project.url, project.tracker.stateStore, projects);
          const current = await this.store.readProject(project.url);
          const folder = requireProjectFolder(project.url, current.tracker.stateStore, projects);
          const confirmed: StoredTask[] = [];
          if (!granted) {
            const items = await this.store.listTasks(folder, {
              strict: true,
              skipInvalid: true,
              onInvalid: async (resource) => {
                if (await this.store.unassignInvalidTask(resource, webId))
                  unassigned.add(resource.url);
              },
            });
            for (const item of items) {
              if (item.task.assignee !== webId) {
                confirmed.push(item);
                continue;
              }
              let updated: StoredTask;
              try {
                updated = await this.store.updateTask(item, (task) => {
                  task.assignee = undefined;
                });
              } catch (error) {
                // A lost response can still have committed. Confirm before counting or retrying.
                updated = await this.store.readTask(item.url);
                if (updated.task.assignee !== undefined) throw error;
              }
              confirmed.push(updated);
              assignments.set(item.url, updated.etag);
              unassigned.add(item.url);
            }
          } else {
            for (const [url, etag] of assignments) {
              let item: StoredTask;
              try {
                item = await this.store.readTask(url);
              } catch (error) {
                if (!(error instanceof ModelError && error.status === 404)) throw error;
                assignments.delete(url);
                continue;
              }
              if (!etag || item.etag !== etag || item.task.assignee !== undefined) {
                assignments.delete(url);
                continue;
              }
              try {
                confirmed.push(
                  await this.store.updateTask(item, (task) => {
                    task.assignee = webId;
                  }),
                );
              } catch (error) {
                // A concurrent edit always wins. Retry still uses the saved post-unassign ETag.
                if (!(error instanceof ModelError && error.status === 412)) throw error;
                assignments.delete(url);
                continue;
              }
              assignments.delete(url);
              restored.add(url);
            }
          }
          const members = new Set(current.tracker.groupMembers);
          if (granted) members.add(webId);
          else members.delete(webId);
          const result =
            members.has(webId) === current.tracker.groupMembers.includes(webId)
              ? current
              : await this.store.updateProject(current, (tracker) =>
                  tracker.setGroupMembers([...members]),
                );
          if (!silent) {
            if (unassigned.size) this.onNotice(`Unassigned ${unassigned.size} tasks`);
            if (restored.size) this.onNotice(`Restored ${restored.size} assignments`);
          }
          unassigned.clear();
          restored.clear();
          return {
            result,
            commit: (state) => {
              let next = replaceProject(state, result);
              for (const item of confirmed) next = replaceTask(next, project.url, item.url, item);
              return next;
            },
          };
        },
        () => {
          void attempt();
        },
        [project.url],
        (error, retry) => {
          // ShareDialog owns feedback for its actions and background reconciliation.
          if (!silent) this.onFailure(new ProjectMembersSyncError(error), retry);
        },
      );
    return attempt();
  }
  renameProject = (project: StoredProject, title: string) =>
    this.updateProject(project, (tracker) => {
      tracker.title = title.trim();
    });
  setProjectColor = (project: StoredProject, color: string | undefined) => {
    const selected = projectColour(color);
    if (color !== undefined && !selected) throw new TypeError("Unknown project colour.");
    return this.updateProject(project, (tracker) => {
      tracker.color = selected?.hex;
    });
  };
  private projectTreeSnapshot: TasksSnapshot | undefined;
  private cachedProjectTree: ReturnType<typeof projectHierarchy> = [];
  get projectTree() {
    if (this.projectTreeSnapshot !== this.snapshot) {
      this.projectTreeSnapshot = this.snapshot;
      this.cachedProjectTree = this.nestingTree(this.snapshot);
    }
    return this.cachedProjectTree;
  }
  private nesting: { from: unknown[]; tree: ReturnType<typeof projectHierarchy> } | undefined;
  /** The same tree as before while no project has changed, so the sidebar need not draw again. */
  private nestingTree(state: TasksSnapshot) {
    const projects = state.projects.filter((project) => project.url !== this.inboxUrl);
    // A changed task folder leaves the tracker, and so its parent link, readable.
    const failed = [...this.projectFailures]
      .filter(([, error]) => !(error instanceof ProjectFolderError))
      .map(([url]) => url);
    const from = [...projects, ...failed];
    const same =
      from.length === this.nesting?.from.length &&
      from.every((item, index) => item === this.nesting?.from[index]);
    if (!this.nesting || !same) this.nesting = { from, tree: projectHierarchy(projects, failed) };
    return this.nesting.tree;
  }
  setProjectParent(project: StoredProject, parentUrl: string | undefined) {
    const validate = (state: TasksSnapshot) => {
      const tree = this.nestingTree(state);
      if (!canMoveProject(tree, project.url, parentUrl))
        throw new TypeError(
          "Projects can have at most three levels and cannot contain themselves.",
        );
      return tree.find((node) => node.project.url === parentUrl)?.project.tracker.id;
    };
    const parent = validate(this.snapshot);
    const current = this.snapshot.projects.find((item) => item.url === project.url);
    if (current?.tracker.parent === parent) return Promise.resolve(current);
    const attempt = (): Promise<StoredProject | undefined> =>
      this.mutate(
        (state) => {
          const current = state.projects.find((item) => item.url === project.url);
          return current
            ? replaceProject(
                state,
                changeProject(current, (tracker) => {
                  tracker.parent = parent;
                }),
              )
            : state;
        },
        async () => {
          const parent = validate(this.baseline);
          if (parentUrl) this.project(parentUrl);
          const result = await this.store.updateProject(this.project(project.url), (tracker) => {
            tracker.parent = parent;
          });
          return { result, commit: (state) => replaceProject(state, result) };
        },
        () => {
          void attempt();
        },
        [project.url],
      );
    return attempt();
  }
  archiveProject = (
    project: StoredProject,
    children: "cascade" | "promote" = "promote",
    confirmedScope?: readonly string[],
  ) => this.changeProjectFamily(project, "archive", children, confirmedScope);
  /**
   * Restore an archived project and the sub-projects archived with it, parents first, so a
   * sub-project never reappears without its parent. Resolves to how many were restored.
   */
  restoreProject = (project: StoredProject) => this.restoreFamily(project);
  private restoreFamily(project: StoredProject, journal = true): Promise<number> {
    const run = async () => {
      const archived = archivedProjects(this.snapshot.archived ?? []);
      const family = archivedFamily(
        archived,
        archived.find((item) => item.url === project.url) ?? project,
      );
      let restored = 0;
      for (const item of family) {
        const result = await this.updateProject(item, (tracker) => {
          tracker.archivedAt = undefined;
        });
        if (!result) break;
        restored += 1;
      }
      return restored;
    };
    return journal && this.archives
      ? this.archives.track({ url: project.url, kind: "unarchive" }, run)
      : run();
  }
  moveProject(project: StoredProject, direction: "up" | "down") {
    const tree = this.projectTree;
    const parent = tree.find((node) => node.project.url === project.url)?.parentUrl;
    const projects = tree.filter((node) => node.parentUrl === parent).map((node) => node.project);
    const ordered = moveItem(
      projects,
      projects.findIndex((item) => item.url === project.url),
      direction,
    );
    return Promise.all(
      ordered.map((item, index) =>
        this.updateProject(item, (tracker) => {
          tracker.position = index + 1;
        }),
      ),
    );
  }
  addSection = (project: StoredProject, name: string) => {
    const current = this.snapshot.projects.find((item) => item.url === project.url) ?? project;
    const position = current.tracker.sections.length + 1;
    return this.updateProject(project, (tracker) => {
      tracker.defineCategory("Section", name.trim(), position);
    });
  };
  renameSection = (project: StoredProject, id: string, name: string) =>
    this.updateProject(project, (tracker) => tracker.updateSection(id, { name: name.trim() }));
  moveSection(project: StoredProject, id: string, direction: "up" | "down") {
    const current = this.snapshot.projects.find((item) => item.url === project.url) ?? project;
    const sections = current.tracker.sections;
    const positions = moveItem(
      sections,
      sections.findIndex((item) => item.id === id),
      direction,
    ).map((section, index) => ({ id: section.id, position: index + 1 }));
    return this.updateProject(project, (tracker) => {
      for (const section of positions)
        tracker.updateSection(section.id, { position: section.position });
    });
  }
  deleteSection(project: StoredProject, id: string) {
    const apply: Patch = (state) => {
      const current = state.projects.find((item) => item.url === project.url);
      if (!current?.tracker.sections.some((section) => section.id === id)) return state;
      let next = replaceProject(
        state,
        changeProject(current, (tracker) => tracker.removeSection(id)),
      );
      for (const task of state.tasks[project.url]?.items ?? [])
        next = replaceTask(
          next,
          project.url,
          task.url,
          changeTask(task, (value) => value.types.delete(id)),
        );
      return next;
    };
    return this.mutate(
      apply,
      async () => {
        const result = await this.store.deleteSection(this.project(project.url), id);
        const items = await this.store.listTasks(result.tracker.stateStore as string);
        return {
          result,
          commit: (state) => ({
            ...replaceProject(state, result),
            tasks: { ...state.tasks, [project.url]: { status: "ready", items } },
          }),
        };
      },
      () => {
        void this.deleteSection(project, id);
      },
    );
  }
  deleteProject(
    project: StoredProject,
    children: "cascade" | "promote" = "promote",
    confirmedScope?: readonly string[],
    confirmedTasks?: ReadonlyMap<string, readonly string[]>,
  ) {
    return this.changeProjectFamily(
      project,
      "delete",
      children,
      confirmedScope,
      true,
      confirmedTasks,
    );
  }
  /** Undo only this operation's copies. A later project with the same name is unrelated. */
  private async undoDeletedProjects(
    parent: StoredProject,
    copies: ReadonlyMap<string, { url: string; etag: string | null }>,
    promoted: readonly StoredProject[],
  ) {
    try {
      const { items } = await this.loadTrash();
      let keptNewerComments = false;
      // Parents first, so sub-projects reappear under them.
      for (const [original, copy] of [...copies].reverse()) {
        const item = items.find(
          (entry) =>
            entry.original === original && entry.url === copy.url && entry.etag === copy.etag,
        );
        if (!item) throw new Error("Missing project copy");
        const restored = await this.restoreFromTrash(item);
        if (restored.keptNewerComments) keptNewerComments = true;
      }
      for (const child of promoted) {
        // Never move a project someone has changed since the deletion.
        const current = this.snapshot.projects.find(({ url }) => url === child.url);
        if (current?.etag === child.etag) await this.setProjectParent(child, parent.url);
      }
      const message =
        copies.size === 1 ? "Project restored privately." : "Projects restored privately.";
      this.onNotice(keptNewerComments ? `${message} We kept the newer comments.` : message);
    } catch (error) {
      this.onNotice(
        error instanceof ModelError && error.status === 403
          ? "You don't have access"
          : "Couldn't finish restoring. Check Trash and try again.",
      );
    }
  }
  dismissProjectFamilyConfirmation = () => {
    this.baseline = { ...this.baseline, projectFamilyConfirmation: undefined };
    this.emit();
  };
  /** Children settle first. A failed child write must never remove its parent. */
  private changeProjectFamily(
    project: StoredProject,
    kind: "archive" | "delete",
    children: "cascade" | "promote",
    confirmedScope?: readonly string[],
    journal = true,
    confirmedTasks?: ReadonlyMap<string, readonly string[]>,
  ): Promise<boolean | undefined> {
    const taskScope = new Map(confirmedTasks);
    let addedTasks: string[] = [];
    let proposedScope = taskScope;
    const archivedAt = new Date();
    const planFor = (state: TasksSnapshot) => {
      const tree = this.nestingTree(state);
      const descendants = storedProjectDescendants(tree, project.url);
      return children === "cascade"
        ? descendants.reverse()
        : descendants.filter((node) => node.parentUrl === project.url);
    };
    const scope = new Set(confirmedScope ?? planFor(this.snapshot).map((node) => node.project.url));
    const settled = new Set<string>();
    const copies = new Map<string, { url: string; etag: string | null }>();
    const promoted: StoredProject[] = [];
    let plan = planFor(this.snapshot);
    const scopeChanged = () => {
      const expected = new Set([...scope].filter((url) => !settled.has(url)));
      const remaining = new Set(plan.map((node) => node.project.url));
      return expected.size !== remaining.size || [...remaining].some((url) => !expected.has(url));
    };
    const collection = new URL("./", project.url).href;
    const refreshFamily = async () => {
      await this.refreshProjects(true, collection);
      for (const [url, error] of this.projectFailures)
        if (new URL("./", url).href === collection && !(error instanceof ProjectFolderError))
          throw error;
    };
    const confirmation = (): ProjectFamilyConfirmation => ({
      project: this.familyProject(project.url),
      kind,
      children,
      projects: plan.map((node) => node.project),
      ...(addedTasks.length && { addedTasks }),
      // Confirming a change to the sub-projects must not also approve new tasks.
      ...(proposedScope.size && { taskScope: proposedScope }),
    });
    const patch: Patch = (state) => {
      const relatives = planFor(state);
      const affected = new Set([project.url, ...relatives.map((node) => node.project.url)]);
      const removing = (url: string) =>
        kind === "delete" && affected.has(url) && (children === "cascade" || url === project.url);
      return {
        ...state,
        projects: state.projects
          .filter((item) => !removing(item.url))
          .map((item) =>
            affected.has(item.url)
              ? changeProject(item, (tracker) => {
                  if (item.url !== project.url && children === "promote")
                    tracker.parent = undefined;
                  else tracker.archivedAt = archivedAt;
                })
              : item,
          ),
        tasks: Object.fromEntries(Object.entries(state.tasks).filter(([url]) => !removing(url))),
      };
    };
    const attempt = (): Promise<boolean | undefined> =>
      this.mutate(
        patch,
        async () => {
          // Re-read every parent link in this collection, fail closed on incomplete reads,
          // and compare only the portion not already settled by us.
          await refreshFamily();
          const root = this.familyProject(project.url);
          plan = planFor(this.baseline);
          if (scopeChanged())
            return {
              result: false,
              commit: (state) => ({ ...state, projectFamilyConfirmation: confirmation() }),
            };
          const confirmed: StoredProject[] = [];
          for (const item of [...plan.map((node) => node.project), root]) {
            const current = this.familyProject(item.url);
            if (item.url !== project.url && children === "promote") {
              const saved = await this.store.updateProject(current, (tracker) => {
                tracker.parent = undefined;
              });
              confirmed.push(saved);
              promoted.push(saved);
            } else if (kind === "archive") {
              confirmed.push(
                await this.store.updateProject(current, (tracker) => {
                  tracker.archivedAt = archivedAt;
                }),
              );
            } else {
              await this.store
                .deleteProject(current, {
                  trash: !isIssuesProject(current),
                  checkTasks: (tasks, uncopied) => {
                    const previous = taskScope.get(current.url);
                    const listed = tasks.map((task) => task.url);
                    if (!previous && !uncopied) {
                      taskScope.set(current.url, listed);
                      return;
                    }
                    addedTasks = tasks
                      .filter((task) => !previous?.includes(task.url))
                      .map((task) => task.task.title || "Untitled");
                    if (addedTasks.length) {
                      proposedScope = new Map(taskScope).set(current.url, listed);
                      throw new ModelError(412, current.url);
                    }
                  },
                  onProjectCopy: (copy) => copies.set(current.url, copy),
                  onSkipped: (status) => this.notKept(current.tracker.title || "Project", status),
                })
                .finally(() => this.trashChanged());
            }
            settled.add(item.url);
          }
          if (copies.size && copies.size + promoted.length === settled.size)
            this.onNotice(
              copies.size === 1
                ? `Deleted '${root.tracker.title}'`
                : `Deleted ${copies.size} projects`,
              () => this.undoDeletedProjects(root, copies, promoted),
            );
          return {
            result: true,
            commit: (state) => {
              let next = patch(state);
              for (const item of confirmed) next = replaceProject(next, item);
              return next;
            },
          };
        },
        () => {
          void run();
        },
        [project.url],
        async (error, retry) => {
          // mutate has reconciled before invoking this handler. Never turn an incomplete
          // reconciliation into a narrower confirmation or resume the old plan.
          try {
            await refreshFamily();
            plan = planFor(this.baseline);
            if (addedTasks.length || scopeChanged()) {
              this.baseline = { ...this.baseline, projectFamilyConfirmation: confirmation() };
              return;
            }
          } catch {
            // Retry must obtain a complete fresh scope before issuing another write.
          }
          this.onFailure(error, retry);
        },
        undefined,
        true,
      );
    // An archive, including a Retry from its failure toast, is journalled until it settles
    // (archived, failed with a Retry, or awaiting confirmation): a reload resumes it (sst-9w43).
    const run = () =>
      kind === "archive" && this.archives
        ? this.archives.track(
            {
              url: project.url,
              kind,
              children,
              ...(confirmedScope ? { scope: [...confirmedScope] } : {}),
            },
            attempt,
          )
        : attempt();
    return journal ? run() : attempt();
  }
}
