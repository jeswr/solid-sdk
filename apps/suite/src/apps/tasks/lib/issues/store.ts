// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { isomorphic } from "rdf-isomorphic";
import { ModelError } from "../model/errors";
import { listContainers, RdfIO, type Resource, readEach } from "../model/io";
import type { TaskMove } from "../model/move";
import { DataFactory, documentUrl, NS, requireHttp, requireTitle, Store } from "../model/rdf";
import { type StoredProject, type StoredTask, type StoreOptions, TaskStore } from "../model/store";
import { createTask, type TaskDetails, type TaskItem, validateTask } from "../model/task";
import type { TaskTracker } from "../model/tracker";
import { type Registration, TypeIndex } from "../model/type-index";
import { allowsWrite, discoverIssues, inside, isIssueMember, storageRoots } from "./discovery";
import { IssueItem, IssuesTracker, isIssuesProject, syncIssueState } from "./model";
import { addStateTask, checkRevision, stateTask, stateTasks, taskAddress } from "./state-document";

/** Compatibility at the I/O boundary; TasksCache still owns queues, rollback and conflict toasts. */
export class IssuesTaskStore extends TaskStore {
  readonly issuesIO: RdfIO;
  private permissions = new Map<string, string | null>();
  private trackers = new Map<string, StoredProject>();
  /** Every Issues tracker document read, even two naming one container (int10 591-F14). */
  private readonly trackerUrls = new Set<string>();
  private opened = new Set<string>();
  constructor(private readonly config: StoreOptions) {
    const permissions = new Map<string, string | null>();
    const trackedFetch: typeof fetch = async (input, init) => {
      const response = await config.fetch(input, init);
      if (response.ok && (!init?.method || init.method === "GET"))
        permissions.set(documentUrl(String(input)), response.headers.get("WAC-Allow"));
      return response;
    };
    super({ ...config, fetch: trackedFetch });
    this.permissions = permissions;
    this.issuesIO = new RdfIO(trackedFetch);
  }
  // My Trackers displays the container itself. Include each native project as a direct link.
  protected override registrations(stateStore: string): Registration[] {
    return [
      ...super.registrations(stateStore),
      {
        forClass: `${NS.WF}Tracker`,
        kind: "instance",
        location: `${stateStore.slice(0, -1)}.ttl#this`,
      },
    ];
  }
  /** An older Inbox has only folder registrations. Include its existing projects and
   * linked tasks in the same repair, without making ordinary lists write to the pod. */
  protected override async register(stateStore: string, repairInbox = false): Promise<void> {
    if (!repairInbox || this.config.typeIndex === false) return super.register(stateStore);
    const registrations = this.registrations(stateStore);
    const members: { tracker: string; url: string }[] = [];
    const projects = await this.issuesIO.list(this.projects);
    for (const url of projects) {
      if (!isIssueMember(url, this.projects)) continue;
      try {
        const project = await this.readProject(url);
        const folder = this.taskFolder(project);
        if (folder !== stateStore) registrations.push(...this.registrations(folder));
        for (const item of await this.listTasks(folder)) {
          if (item.task.project === project.tracker.id)
            members.push({ tracker: project.tracker.id, url: item.url });
        }
      } catch {
        // An unreadable or invalid project must not prevent opening the Inbox.
      }
    }
    await this.index.register(registrations, members);
  }
  // The SolidOS outline follows rdfs:seeAlso, but the issue pane never opens
  // members of an LDP listing. Keep these links in the owner's private index:
  // the project document can be shared more widely than the tasks themselves.
  private async indexTask(item: StoredTask, remove = false): Promise<void> {
    if (
      this.config.typeIndex === false ||
      !this.config.ensurePrivateIndexAccess ||
      item.etag?.startsWith('"tasks-offline-')
    )
      return;
    const folder = new URL("./", item.url).href;
    const project = `${folder.slice(0, -1)}.ttl`;
    const tracker = `${project}#this`;
    if (
      !isIssueMember(project, this.projects) ||
      !isIssueMember(item.url, folder) ||
      item.task.project !== tracker
    )
      return;
    try {
      await this.index.register(remove ? [] : this.registrations(folder), [
        {
          tracker,
          url: item.url,
          remove,
        },
      ]);
    } catch {
      // The task write already committed. An edit can repair a missing link.
    }
  }
  canWrite(url: string, append = false): boolean {
    return allowsWrite(this.permissions.get(documentUrl(url)) ?? null, append);
  }
  /** An Issues tracker this store has read, or anything inside its issue container. */
  isIssueResource(url: string): boolean {
    const document = documentUrl(url);
    return (
      this.trackerUrls.has(document) ||
      this.trackers.has(document) ||
      [...this.trackers.keys()].some((container) => isIssueMember(document, container))
    );
  }
  canEdit(project: StoredProject, task?: StoredTask): boolean {
    return this.canWrite(task?.url ?? project.url);
  }
  canCreate(project: StoredProject): boolean {
    return this.canWrite(project.tracker.stateStore as string, !project.tracker.stateDocument);
  }
  override prepareTaskMove(
    item: StoredTask,
    source: StoredProject,
    target: StoredProject,
    id?: string,
  ): TaskMove {
    if (item.task instanceof IssueItem || isIssuesProject(source))
      throw new Error("Issues cannot be moved between projects.");
    return super.prepareTaskMove(item, source, target, id);
  }
  /** True for a tracker the user opened by URL or WebID: never one of their own projects. */
  isOpenedTracker(url: string): boolean {
    return this.opened.has(documentUrl(url));
  }
  override async readProject(url: string): Promise<StoredProject> {
    const project = await super.readProject(url);
    if (!isIssuesProject(project)) return project;
    project.tracker = new IssuesTracker(project.tracker.id, project.dataset, DataFactory);
    const container = project.tracker.stateStore as string;
    if (!project.tracker.stateDocument || inside(container, this.projects))
      this.taskFolder(project);
    this.trackers.set(container, project);
    this.trackerUrls.add(project.url);
    return project;
  }
  override async listProjects(
    onError?: (url: string, error: unknown) => void,
    { strict = false, collection }: { strict?: boolean; collection?: string } = {},
  ): Promise<StoredProject[]> {
    // A family mutation needs only its own collection; Issues trackers live elsewhere.
    if (collection) {
      const listed = await super.listProjects(onError, { strict, collection });
      return Promise.all(
        listed.map((project) =>
          isIssuesProject(project) ? this.readProject(project.url) : project,
        ),
      );
    }
    // Independent first reads; both lookups start from the same profile.
    const members = this.issuesIO.list(this.projects, { strict });
    const profile = this.issuesIO.read(documentUrl(this.config.webId));
    const registered =
      this.config.typeIndex === false
        ? undefined
        : new TypeIndex(this.issuesIO, this.config.storage, this.config.webId).locations(
            `${NS.WF}Tracker`,
            profile,
          );
    const discovered = discoverIssues(
      this.config.webId,
      this.issuesIO,
      this.config.storage,
      profile,
    );
    for (const started of [profile, registered]) started?.catch(() => {});
    const urls = new Set(
      (await members).filter((url) => inside(url, this.projects) && url.endsWith(".ttl")),
    );
    if (registered) {
      try {
        const registrations = await registered;
        // Every storage the profile names, as discovery uses (int10 581-F13); the read is the
        // profile the index lookup has just read.
        const roots = registrations.length
          ? storageRoots(this.config.webId, (await profile).dataset, this.config.storage)
          : [];
        const own = registrations.filter((registration) => {
          const location = documentUrl(registration.location);
          return roots.some((root) => inside(location, root));
        });
        // The projects folder is itself registered: it has just been listed.
        const listings = await listContainers(own, (url) =>
          url === this.projects ? members : this.issuesIO.list(url, { strict }),
        );
        for (const registration of own) {
          if (registration.kind === "instance") urls.add(documentUrl(registration.location));
          else {
            const listed = listings.get(registration.location) as PromiseSettledResult<string[]>;
            if (listed.status === "fulfilled") {
              for (const url of listed.value)
                if (inside(url, registration.location) && url.endsWith(".ttl")) urls.add(url);
            } else {
              if (strict && !onError) throw listed.reason;
              onError?.(registration.location, listed.reason);
            }
          }
        }
      } catch (error) {
        // Public discovery and conventional projects still work without an index, but a strict
        // read must fail closed rather than reconcile against an incomplete listing.
        if (strict) throw error;
      }
    }
    // Opened and conventional candidates may legitimately not exist.
    const optional = new Set<string>(this.opened);
    for (const url of await discovered) {
      optional.add(url);
      urls.add(url);
    }
    for (const url of this.opened) urls.add(url);
    const result = new Map<string, StoredProject>();
    const candidates = [...urls];
    const reads = await readEach(candidates, (url) => this.readProject(url));
    for (const [index, read] of reads.entries()) {
      const url = candidates[index] as string;
      if (read.status === "fulfilled") result.set(url, read.value);
      else {
        const error = read.reason;
        const missing =
          error instanceof ModelError && (error.status === 404 || error.status === 410);
        if (missing && (optional.has(url) || !strict)) continue;
        if (!onError) {
          if (strict) throw error;
          continue;
        }
        onError(url, error);
      }
    }
    return [...result.values()];
  }
  async openTracker(input: string): Promise<string[]> {
    const requireHttps = (value: string) => {
      if (new URL(requireHttp(value)).protocol !== "https:") throw new TypeError("Expected HTTPS.");
      return value;
    };
    requireHttps(input);
    const accepted = async (candidate: string): Promise<string | undefined> => {
      try {
        const project = await this.readProject(requireHttps(documentUrl(candidate)));
        // Only Issues-shaped trackers, with their stateStore confinement, may be opened.
        return isIssuesProject(project) ? project.url : undefined;
      } catch {
        return undefined;
      }
    };
    // WebIDs can end in .ttl too; inspect RDF rather than guessing from the path.
    const direct = await accepted(input);
    const urls: string[] = [];
    if (direct) urls.push(direct);
    else {
      let found: string[] = [];
      try {
        found = await discoverIssues(input, this.issuesIO);
      } catch {
        /* nothing discoverable */
      }
      for (const candidate of found) {
        const url = await accepted(candidate);
        if (url) urls.push(url);
      }
    }
    if (!urls.length) throw new ModelError(404, input);
    for (const candidate of urls) this.opened.add(candidate);
    return urls;
  }
  override async updateProject(
    project: StoredProject,
    change: (tracker: TaskTracker) => void,
  ): Promise<StoredProject> {
    if (isIssuesProject(project) && !this.canWrite(project.url))
      throw new ModelError(403, project.url);
    const updated = await super.updateProject(project, (tracker) => {
      change(tracker);
      if (project.tracker.stateDocument) {
        if (tracker.stateDocument !== project.tracker.stateDocument)
          throw new ModelError(409, project.url);
      } else if (isIssuesProject(project))
        for (const label of tracker.labels) tracker.categories.add(label.id);
    });
    if (!isIssuesProject(project)) return updated;
    updated.tracker = new IssuesTracker(updated.tracker.id, updated.dataset, DataFactory);
    this.trackers.set(updated.tracker.stateStore as string, updated);
    this.trackerUrls.add(updated.url);
    return updated;
  }
  override async readTask(url: string): Promise<StoredTask> {
    const document = documentUrl(url);
    const shared = this.trackers.get(document);
    if (shared?.tracker.stateDocument)
      return stateTask(await this.issuesIO.read(document), shared, url);
    const project = [...this.trackers].find(([container]) =>
      isIssueMember(documentUrl(url), container),
    )?.[1];
    if (!project) return super.readTask(url);
    const resource = await this.issuesIO.read(documentUrl(url));
    const subjects = new Set(
      [
        ...resource.dataset.match(
          null,
          DataFactory.namedNode(`${NS.RDF}type`),
          DataFactory.namedNode(`${NS.WF}Task`),
        ),
      ]
        .filter(
          (quad) =>
            quad.subject.termType === "NamedNode" &&
            documentUrl(quad.subject.value) === resource.url,
        )
        .map((quad) => quad.subject.value),
    );
    // Deterministic: the suite's `#it`, then the standalone app's `#this`, else the least subject.
    const subject =
      [`${resource.url}#it`, `${resource.url}#this`].find((id) => subjects.has(id)) ??
      [...subjects].sort()[0];
    if (!subject) throw new TypeError("Expected a wf:Task.");
    return { ...resource, task: new IssueItem(subject, resource.dataset, DataFactory) };
  }
  override async listTasks(
    container: string,
    options: Parameters<TaskStore["listTasks"]>[1] = {},
  ): Promise<StoredTask[]> {
    const project = this.trackers.get(container);
    if (!project) return super.listTasks(container, options);
    if (project.tracker.stateDocument)
      return stateTasks(await this.issuesIO.read(container), project);
    const { strict = false, skipInvalid = false } = options;
    const tasks: StoredTask[] = [];
    const members = (await this.issuesIO.list(container, { strict })).filter((url) =>
      isIssueMember(url, container),
    );
    for (const read of await readEach(members, (url) => this.readTask(url))) {
      if (read.status === "fulfilled") tasks.push(read.value);
      else if (strict && !skipInvalid) throw read.reason;
      /* Otherwise skipped: per-issue ACLs may hide a member. */
    }
    return tasks;
  }
  override async createTask(
    project: StoredProject,
    data: TaskDetails,
    id: string = crypto.randomUUID(),
    onReserved?: (resource: Resource) => void,
  ): Promise<StoredTask> {
    if (!isIssuesProject(project)) {
      const item = await super.createTask(project, data, id, onReserved);
      await this.indexTask(item);
      return item;
    }
    if (!this.canCreate(project)) throw new ModelError(403, project.tracker.stateStore as string);
    if (!/^[a-zA-Z0-9-]+$/.test(id)) throw new TypeError("Invalid task identifier.");
    const state = project.tracker.stateDocument;
    const now = this.config.now?.() ?? new Date();
    if (state) {
      const current = await this.issuesIO.read(state);
      if (!this.canCreate(project)) throw new ModelError(403, state);
      const url = taskAddress(project, id);
      const dataset = addStateTask(
        current,
        project,
        {
          ...data,
          created: data.created ?? now,
          modified: now,
          creator: data.creator ?? this.config.webId,
        },
        url,
      );
      onReserved?.({ url, dataset: new Store([...dataset]), etag: null });
      const resource = await this.issuesIO.write(state, dataset, { etag: current.etag });
      return stateTask(resource, project, url);
    }
    this.taskFolder(project);
    // An existing tracker may not have any issue documents or container yet.
    await this.issuesIO.container(project.tracker.stateStore as string);
    if (!this.canCreate(project)) throw new ModelError(403, project.tracker.stateStore as string);
    const url = `${project.tracker.stateStore}${id}.ttl`;
    const dataset = createTask(url, {
      ...data,
      project: project.tracker.id,
      created: data.created ?? now,
      modified: now,
    });
    const task = new IssueItem(`${url}#it`, dataset, DataFactory);
    task.priority = data.priority;
    syncIssueState(task, project);
    onReserved?.({ url, dataset: new Store([...dataset]), etag: null });
    const resource = await this.issuesIO.write(url, dataset, { create: true });
    return { ...resource, task: new IssueItem(task.id, resource.dataset, DataFactory) };
  }
  override async deleteTask(
    item: StoredTask,
    options?: Parameters<TaskStore["deleteTask"]>[1],
  ): Promise<void> {
    // A DELETE on a fragment would erase every issue and comment in the document.
    if (item.url.includes("#") || this.trackers.get(item.url)?.tracker.stateDocument)
      throw new ModelError(409, item.url);
    const project = [...this.trackers.values()].find((project) =>
      isIssueMember(item.url, project.tracker.stateStore as string),
    );
    if (project && !this.canEdit(project, item)) throw new ModelError(403, item.url);
    await super.deleteTask(item, project || item.task instanceof IssueItem ? undefined : options);
    if (!project) await this.indexTask(item, true);
  }
  override async updateTask(
    item: StoredTask,
    change: (task: TaskItem) => void,
  ): Promise<StoredTask> {
    const document = documentUrl(item.url);
    const project =
      this.trackers.get(document) ??
      [...this.trackers.values()].find((project) =>
        isIssueMember(item.url, project.tracker.stateStore as string),
      );
    if (item.url.includes("#") && !project?.tracker.stateDocument)
      throw new ModelError(409, item.url);
    if (!project) {
      const saved = await super.updateTask(item, change);
      await this.indexTask(saved);
      return saved;
    }
    if (!this.canEdit(project, item)) throw new ModelError(403, item.url);
    const shared = project.tracker.stateDocument;
    const current = shared ? await this.issuesIO.read(document) : item;
    if (shared) {
      if (item.url !== item.task.id) throw new ModelError(409, item.url);
      if (!this.canEdit(project, item)) throw new ModelError(403, item.url);
      checkRevision(item, current);
      stateTask(current, project, item.task.id);
    }
    const dataset = new Store([...current.dataset]);
    const task = new IssueItem(item.task.id, dataset, DataFactory);
    if (shared) task.withTracker(project.tracker);
    const state = task.state;
    change(task);
    if (shared && task.project !== project.tracker.id) throw new ModelError(409, item.url);
    if (isomorphic([...current.dataset], [...dataset])) return item;
    requireTitle(task.title);
    const details: TaskDetails = {
      title: task.title as string,
      state: task.state,
      priority: task.priority,
    };
    if (task.assignee !== undefined) details.assignee = task.assignee;
    if (task.dueDate !== undefined) details.dueDate = task.dueDate;
    validateTask(details);
    if (!shared && task.state !== state) syncIssueState(task, project);
    task.modified = this.config.now?.() ?? new Date();
    const resource = await this.issuesIO.write(document, dataset, { etag: current.etag });
    if (shared) return stateTask(resource, project, item.url);
    return { ...resource, task: new IssueItem(task.id, resource.dataset, DataFactory) };
  }
}
