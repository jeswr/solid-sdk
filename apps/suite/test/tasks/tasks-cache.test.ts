// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
import { describe, expect, it, vi } from "vitest";
import { duplicateTaskData } from "../../src/apps/tasks/lib/detail/task-data";
import { ModelError } from "../../src/apps/tasks/lib/model/errors";
import { TaskStore } from "../../src/apps/tasks/lib/model/store";
import { archiveJournal } from "../../src/apps/tasks/state/archive-journal";

/** Web Locks where every lock is free: each tab here stands for a page that has since unloaded. */
const freeLocks = {
  request: ((_name: string, _options: object, callback: (lock: object) => unknown) =>
    Promise.resolve().then(() => callback({}))) as unknown as LockManager["request"],
};

import {
  changeProject,
  changeTask,
  moveItem,
  optimisticValue,
  sortedProjects,
} from "../../src/apps/tasks/state/mutations";
import { TasksCache } from "../../src/apps/tasks/state/tasks-cache";
import { now, Pod, storage, webId } from "./pod";

async function setup() {
  const pod = new Pod();
  const store = new TaskStore({
    storage,
    webId,
    fetch: pod.fetch,
    now: () => now,
    ensurePrivateTasksAccess: pod.ensurePrivateIndexAccess,
    ensurePrivateIndexAccess: pod.ensurePrivateIndexAccess,
  });
  const failures = vi.fn();
  const cache = new TasksCache(store, failures, webId);
  await cache.start();
  const inbox = cache.getSnapshot().projects[0];
  if (!inbox) throw new Error("Expected Inbox");
  await cache.loadTasks(inbox);
  return { pod, store, cache, failures, inbox };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { resolve, reject, promise };
}
describe("Tasks cache and pure optimistic helpers", () => {
  it("rejects an unsafe assignee without unassigning or breaking the snapshot (sst-drnj)", async () => {
    const { cache, failures, inbox, pod } = await setup();
    const created = await cache.createTask(inbox, { title: "Assigned", assignee: webId });
    if (!created) throw new Error("Expected task");
    const writes = pod.mutations().length;
    const pending = cache.updateTask(created, (task) => {
      task.assignee = "javascript:alert(1)";
    });
    expect(cache.getSnapshot().tasks[inbox.url]?.items[0]?.task.assignee).toBe(webId);
    expect(await pending).toBeUndefined();
    expect(failures).toHaveBeenCalledWith(expect.any(TypeError), expect.any(Function));
    expect(pod.mutations()).toHaveLength(writes);
    expect(cache.getSnapshot().tasks[inbox.url]?.items[0]?.task.assignee).toBe(webId);
  });
  it("bootstraps once, publishes local rows immediately and retains conditional validators", async () => {
    const { cache, pod, inbox } = await setup();
    const listener = vi.fn();
    const unsubscribe = cache.subscribe(listener);
    const writes = pod.mutations().length;
    await cache.start();
    expect(pod.mutations()).toHaveLength(writes);
    const creating = cache.createTask(inbox, {
      title: "Pay rent",
      position: 3,
      allDay: "2026-11-01",
    });
    expect(cache.getSnapshot().tasks[inbox.url]?.items[0]?.task.title).toBe("Pay rent");
    const optimisticUrl = cache.getSnapshot().tasks[inbox.url]?.items[0]?.url;
    const task = await creating;
    if (!task) throw new Error("Expected task");
    expect(task.url).toBe(optimisticUrl);
    expect(cache.getSnapshot().tasks[inbox.url]?.items).toHaveLength(1);
    expect(task.etag).toBeTruthy();
    expect(task.task.allDay).toBe("2026-11-01");
    const copy = changeTask(task, (task) => {
      task.title = "Different";
    });
    expect(task.task.title).toBe("Pay rent");
    expect(copy.task.title).toBe("Different");
    expect(listener).toHaveBeenCalled();
    unsubscribe();
  });
  it("shows a new Inbox while it is being registered, and finishes before start() resolves", async () => {
    const pod = new Pod();
    const index = `${storage}settings/privateTypeIndex.ttl`;
    const held = deferred<Response | undefined>();
    pod.intercept = (request) =>
      request.url === index && request.method === "PUT" ? held.promise : undefined;
    const store = new TaskStore({
      storage,
      webId,
      fetch: pod.fetch,
      now: () => now,
      ensurePrivateTasksAccess: pod.ensurePrivateIndexAccess,
      ensurePrivateIndexAccess: pod.ensurePrivateIndexAccess,
    });
    const cache = new TasksCache(store, vi.fn(), webId);
    let finished = false;
    const starting = cache.start().then(() => {
      finished = true;
    });
    await vi.waitFor(() => expect(cache.getSnapshot().status).toBe("ready"));
    const inbox = cache.getSnapshot().projects[0];
    if (!inbox) throw new Error("Expected Inbox");
    const task = await cache.createTask(inbox, { title: "Straight away" });
    expect(task?.etag).toBeTruthy();
    expect(finished).toBe(false);
    pod.intercept = undefined;
    held.resolve(undefined);
    await starting;
    expect(pod.files.has(index)).toBe(true);
    // The screen holds the revision the registration left behind.
    expect(cache.getSnapshot().projects[0]?.etag).toBe((await store.listProjects())[0]?.etag);
  });
  it("refuses like every later open when a new Inbox cannot be registered", async () => {
    const pod = new Pod();
    pod.intercept = (request) =>
      request.url.startsWith(`${storage}settings/`) && request.method === "PUT"
        ? new Response(null, { status: 403 })
        : undefined;
    const store = new TaskStore({
      storage,
      webId,
      fetch: pod.fetch,
      now: () => now,
      ensurePrivateTasksAccess: pod.ensurePrivateIndexAccess,
      ensurePrivateIndexAccess: pod.ensurePrivateIndexAccess,
    });
    const cache = new TasksCache(store, vi.fn(), webId);
    await cache.start();
    expect(cache.getSnapshot()).toMatchObject({ status: "error", error: { status: 403 } });
    // Reading the projects again, as after a change on the pod, does not wave it through.
    await cache.refreshProjects();
    expect(cache.getSnapshot()).toMatchObject({ status: "error", error: { status: 403 } });
    const again = new TasksCache(store, vi.fn(), webId);
    await again.start();
    expect(again.getSnapshot()).toMatchObject({ status: "error", error: { status: 403 } });
    pod.intercept = undefined;
    again.retry();
    await vi.waitFor(() =>
      expect(again.getSnapshot()).toMatchObject({ status: "ready", error: undefined }),
    );
  });
  it.each([
    "a lost connection",
    "a busy server",
  ])("keeps a new Inbox in use when %s stops its registration, and registers it next time", async (why) => {
    // The whole app used to be replaced by an error page under the person's hands.
    const pod = new Pod();
    const index = `${storage}settings/privateTypeIndex.ttl`;
    pod.intercept = (request) => {
      if (request.url !== index || request.method !== "PUT") return undefined;
      if (why === "a busy server") return new Response(null, { status: 503 });
      throw new TypeError("Failed to fetch");
    };
    const store = new TaskStore({
      storage,
      webId,
      fetch: pod.fetch,
      now: () => now,
      ensurePrivateTasksAccess: pod.ensurePrivateIndexAccess,
      ensurePrivateIndexAccess: pod.ensurePrivateIndexAccess,
    });
    const cache = new TasksCache(store, vi.fn(), webId);
    await cache.start();
    expect(cache.getSnapshot()).toMatchObject({ status: "ready", error: undefined });
    const inbox = cache.getSnapshot().projects[0];
    if (!inbox) throw new Error("Expected Inbox");
    expect(await cache.createTask(inbox, { title: "Kept" })).toBeDefined();
    pod.intercept = undefined;
    const next = new TasksCache(store, vi.fn(), webId);
    await next.start();
    expect(next.getSnapshot().status).toBe("ready");
    expect(pod.files.has(index)).toBe(true);
  });
  it("adds a task to a project the pod has not finished creating", async () => {
    // It used to be written under the project's temporary address, which failed with a 404.
    const { cache, failures, store } = await setup();
    const saving = cache.createProject("Plot 12");
    const pending = cache.getSnapshot().projects.find((item) => item.tracker.title === "Plot 12");
    if (!pending) throw new Error("Expected the new project on screen");
    expect(pending.etag).toBeNull();
    const adding = cache.createTask(pending, { title: "Mend the fence" });
    const [saved, task] = await Promise.all([saving, adding]);
    if (!saved || !task) throw new Error("Expected both to be saved");
    expect(task.url.startsWith(saved.tracker.stateStore as string)).toBe(true);
    expect((await store.readTask(task.url)).task.title).toBe("Mend the fence");
    expect((await cache.savedProject(pending))?.url).toBe(saved.url);
    expect(failures).not.toHaveBeenCalled();
  });
  it("keeps a new project's first address until its place in the list is saved too", async () => {
    const { cache, store } = await setup();
    const release = deferred<void>();
    const update = store.updateProject.bind(store);
    const entered = deferred<void>();
    vi.spyOn(store, "updateProject").mockImplementationOnce(async (...args) => {
      entered.resolve();
      await release.promise;
      return update(...args);
    });
    const saving = cache.createProject("Plot 14");
    const pending = cache.getSnapshot().projects.find((item) => item.tracker.title === "Plot 14");
    if (!pending) throw new Error("Expected the new project on screen");
    await entered.promise;
    // A task entered now would otherwise look for a project that is not on screen yet.
    expect(cache.addressOf(pending.url)).toBe(pending.url);
    release.resolve();
    const saved = await saving;
    expect(cache.addressOf(pending.url)).toBe(saved?.url);
  });
  it("adds nothing when the new project could not be saved", async () => {
    const { cache, failures, store } = await setup();
    vi.spyOn(store, "createProject").mockRejectedValueOnce(new Error("offline"));
    const saving = cache.createProject("Plot 13");
    const pending = cache.getSnapshot().projects.find((item) => item.tracker.title === "Plot 13");
    if (!pending) throw new Error("Expected the new project on screen");
    expect(await cache.createTask(pending, { title: "Lost" })).toBeUndefined();
    expect(await saving).toBeUndefined();
    expect(failures).toHaveBeenCalledOnce();
  });
  it("rebases later edits after an earlier failure and uses the latest ETag", async () => {
    const { cache, store, failures, inbox } = await setup();
    const task = await cache.createTask(inbox, { title: "Original" });
    if (!task) throw new Error("Expected task");
    const first = deferred<never>();
    const entered = deferred<void>();
    vi.spyOn(store, "updateTask").mockImplementationOnce(() => {
      entered.resolve();
      return first.promise;
    });
    const title = cache.updateTask(task, (task) => {
      task.title = "Failed title";
    });
    const priority = cache.updateTask(task, (task) => {
      task.priority = "high";
    });
    expect(cache.getSnapshot().tasks[inbox.url]?.items[0]?.task.priority).toBe("high");
    await entered.promise;
    first.reject(new Error("Write failed"));
    expect(await title).toBeUndefined();
    await priority;
    const visible = cache.getSnapshot().tasks[inbox.url]?.items[0];
    expect(visible?.task.title).toBe("Original");
    expect(visible?.task.priority).toBe("high");
    expect((await store.readTask(task.url)).task.priority).toBe("high");
    expect(failures).toHaveBeenCalledOnce();
    const a = cache.updateTask(visible ?? task, (task) => {
      task.title = "Second";
    });
    const b = cache.updateTask(visible ?? task, (task) => {
      task.title = "Third";
    });
    await Promise.all([a, b]);
    expect((await store.readTask(task.url)).task.title).toBe("Third");
    expect(failures).toHaveBeenCalledOnce();
  });
  it("does not resurrect either of two failed optimistic writes, and retries against refreshed state", async () => {
    const { cache, store, inbox, failures } = await setup();
    const task = await cache.createTask(inbox, { title: "Baseline" });
    if (!task) throw new Error("Expected task");
    vi.spyOn(store, "updateTask")
      .mockRejectedValueOnce(new ModelError(412, task.url))
      .mockRejectedValueOnce(new Error("Again"));
    await Promise.all([
      cache.updateTask(task, (task) => {
        task.title = "one";
      }),
      cache.updateTask(task, (task) => {
        task.title = "two";
      }),
    ]);
    expect(cache.getSnapshot().tasks[inbox.url]?.items[0]?.task.title).toBe("Baseline");
    expect(failures.mock.calls[0]?.[0]).toMatchObject({ status: 412 });
    failures.mock.calls[1]?.[1]();
    await vi.waitFor(() =>
      expect(cache.getSnapshot().tasks[inbox.url]?.items[0]?.task.title).toBe("two"),
    );
  });
  it("loads independently, clears forbidden cached data and prefix-invalidates remote changes", async () => {
    const { cache, store, inbox, pod } = await setup();
    const home = await cache.createProject("Home");
    if (!home) throw new Error("Expected project");
    await cache.loadTasks(home);
    const task = await cache.createTask(inbox, { title: "Initial" });
    if (!task) throw new Error("Expected task");
    await store.updateTask(task, (task) => {
      task.title = "Remote";
    });
    await cache.invalidate(task.url);
    expect(cache.getSnapshot().tasks[inbox.url]?.items[0]?.task.title).toBe("Remote");
    pod.intercept = (request) =>
      request.url === home.tracker.stateStore && request.method === "GET"
        ? new Response(null, { status: 403 })
        : undefined;
    await cache.loadTasks(home, true);
    expect(cache.getSnapshot().tasks[home.url]).toMatchObject({ status: "error", items: [] });
    expect(cache.getSnapshot().tasks[inbox.url]?.items[0]?.task.title).toBe("Remote");
  });
  it("ignores a stale list response racing a local mutation and reloads it", async () => {
    const { cache, store, inbox } = await setup();
    const task = await cache.createTask(inbox, { title: "Before" });
    if (!task) throw new Error("Expected task");
    const read = deferred<(typeof task)[]>();
    vi.spyOn(store, "listTasks").mockReturnValueOnce(read.promise);
    const loading = cache.loadTasks(inbox, true);
    await cache.updateTask(task, (task) => {
      task.title = "After";
    });
    read.resolve([task]);
    await loading;
    await vi.waitFor(() => expect(cache.getSnapshot().tasks[inbox.url]?.status).toBe("ready"));
    expect(cache.getSnapshot().tasks[inbox.url]?.items[0]?.task.title).toBe("After");
  });
  it("supports sections, project ordering, archive and delete through conditional writes", async () => {
    const { cache, inbox } = await setup();
    const home = await cache.createProject("Home");
    const work = await cache.createProject("Work");
    if (!home || !work) throw new Error("Expected projects");
    await cache.loadTasks(home);
    await cache.addSection(home, "Doing");
    await cache.addSection(home, "Later");
    let current = cache.getSnapshot().projects.find((project) => project.url === home.url) ?? home;
    const section = current.tracker.sections[0];
    if (!section) throw new Error("Expected section");
    await cache.renameSection(current, section.id, "In progress");
    await cache.moveSection(current, section.id, "down");
    const task = await cache.createTask(current, { title: "Section task", sectionId: section.id });
    if (!task) throw new Error("Expected task");
    await cache.deleteSection(current, section.id);
    expect(cache.getSnapshot().tasks[home.url]?.items[0]?.task.types.has(section.id)).toBe(false);
    await cache.deleteTask(task);
    expect(cache.getSnapshot().tasks[home.url]?.items).toEqual([]);
    await cache.moveProject(work, "up");
    expect(cache.getSnapshot().projects.map((project) => project.url)).toEqual([
      inbox.url,
      work.url,
      home.url,
    ]);
    await cache.renameProject(home, "House");
    current = cache.getSnapshot().projects.find((project) => project.url === home.url) ?? home;
    expect(current.tracker.title).toBe("House");
    const archived = changeProject(current, (tracker) => {
      tracker.archivedAt = now;
    });
    expect(sortedProjects([archived, work, inbox], inbox.url)).toEqual([inbox, work]);
    await cache.archiveProject(home);
    expect(cache.getSnapshot().projects.map((project) => project.url)).not.toContain(home.url);
    await cache.deleteProject(work);
    expect(cache.getSnapshot().projects).toHaveLength(1);
  });
  it("resumes an archive the page left before it landed (sst-9w43)", async () => {
    const { cache, pod, store } = await setup();
    const home = await cache.createProject("Home");
    if (!home) throw new Error("Expected project");
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
      removeItem: (key: string) => void values.delete(key),
    };
    // Every lock is free, as when the owning page has unloaded.
    const tab = (owner: string) => archiveJournal("archives", storage, { owner, locks: freeLocks });
    const journal = tab("left");
    const left = new TasksCache(store, vi.fn(), webId, undefined, journal);
    await left.start();
    // The page unloads while the archive is still reading: its write never reaches the pod.
    const stalled = deferred<Response | undefined>();
    pod.intercept = (request) => (request.method === "PUT" ? stalled.promise : undefined);
    void left.archiveProject(home);
    expect(left.getSnapshot().archived?.map((project) => project.url)).toEqual([home.url]);
    await vi.waitFor(() =>
      expect(journal.entries()).toEqual([
        expect.objectContaining({
          url: home.url,
          kind: "archive",
          children: "promote",
          owner: "left",
        }),
      ]),
    );
    pod.intercept = undefined;
    const reloaded = new TasksCache(store, vi.fn(), webId, undefined, tab("reloaded"));
    await reloaded.start();
    await vi.waitFor(async () =>
      expect((await store.readProject(home.url)).tracker.archivedAt).toBeInstanceOf(Date),
    );
    await vi.waitFor(() => expect(journal.entries()).toEqual([]));
    expect(reloaded.getSnapshot().archived?.map((project) => project.url)).toEqual([home.url]);
    // Already archived on the pod: a stale entry is dropped without another write.
    values.set(
      "archives",
      JSON.stringify([
        { url: home.url, kind: "archive", children: "promote", owner: "gone", at: Date.now() },
      ]),
    );
    const writes = pod.mutations().length;
    await new TasksCache(store, vi.fn(), webId, undefined, tab("third")).start();
    await vi.waitFor(() => expect(journal.entries()).toEqual([]));
    expect(
      pod
        .mutations()
        .slice(writes)
        .filter((request) => request.url === home.url),
    ).toEqual([]);
  });
  it("journals a restore and a Retry from the archive's failure toast (sst-3bcb)", async () => {
    const { pod, store } = await setup();
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
      removeItem: (key: string) => void values.delete(key),
    };
    // Every lock is free, as when the owning page has unloaded.
    const tab = (owner: string) => archiveJournal("archives", storage, { owner, locks: freeLocks });
    const journal = tab("one");
    const failures = vi.fn();
    const cache = new TasksCache(store, failures, webId, undefined, journal);
    await cache.start();
    const home = await cache.createProject("Home");
    if (!home) throw new Error("Expected project");
    // The archive fails: its failure toast offers a Retry, which is journalled again.
    pod.intercept = (request) =>
      request.method === "PUT" && request.url === home.url
        ? new Response(null, { status: 500 })
        : undefined;
    expect(await cache.archiveProject(home)).toBeUndefined();
    expect(journal.entries()).toEqual([]);
    const retry = failures.mock.calls.at(-1)?.[1] as () => void;
    const stalled = deferred<Response | undefined>();
    pod.intercept = (request) => (request.method === "PUT" ? stalled.promise : undefined);
    retry();
    await vi.waitFor(() =>
      expect(journal.entries()).toEqual([expect.objectContaining({ kind: "archive" })]),
    );
    stalled.resolve(new Response(null, { status: 500 }));
    await vi.waitFor(() => expect(journal.entries()).toEqual([]));
    pod.intercept = undefined;
    await cache.archiveProject(home, "promote");
    expect((await store.readProject(home.url)).tracker.archivedAt).toBeInstanceOf(Date);
    // A restore the page leaves before it lands runs again on the next start.
    const restoring = deferred<Response | undefined>();
    pod.intercept = (request) => (request.method === "PUT" ? restoring.promise : undefined);
    void cache.restoreProject(home);
    await vi.waitFor(() =>
      expect(journal.entries()).toEqual([
        expect.objectContaining({ url: home.url, kind: "unarchive", owner: "one" }),
      ]),
    );
    pod.intercept = undefined;
    const reloaded = new TasksCache(store, vi.fn(), webId, undefined, tab("two"));
    await reloaded.start();
    await vi.waitFor(async () =>
      expect((await store.readProject(home.url)).tracker.archivedAt).toBeUndefined(),
    );
    await vi.waitFor(() => expect(journal.entries()).toEqual([]));
    // Already restored on the pod: nothing to resume.
    values.set(
      "archives",
      JSON.stringify([{ url: home.url, kind: "unarchive", owner: "gone", at: Date.now() }]),
    );
    const writes = pod.mutations().length;
    await new TasksCache(store, vi.fn(), webId, undefined, tab("three")).start();
    await vi.waitFor(() => expect(journal.entries()).toEqual([]));
    expect(
      pod
        .mutations()
        .slice(writes)
        .filter((request) => request.url === home.url),
    ).toEqual([]);
    // Without a journal, a restore still runs.
    const plain = new TasksCache(store, vi.fn(), webId);
    await plain.start();
    await plain.archiveProject(
      plain.getSnapshot().projects.find((p) => p.url === home.url) ?? home,
    );
    expect(await plain.restoreProject(home)).toBe(1);
  });
  it("retains a cached empty list during refresh and re-reads when a notification arrives mid-read", async () => {
    const { cache, store, inbox } = await setup();
    const pending = deferred<Awaited<ReturnType<TaskStore["listTasks"]>>>();
    const reads = vi.spyOn(store, "listTasks").mockReturnValueOnce(pending.promise);
    const first = cache.loadTasks(inbox, true);
    expect(cache.getSnapshot().tasks[inbox.url]?.status).toBe("ready");
    void cache.loadTasks(inbox, true);
    pending.resolve([]);
    await first;
    await vi.waitFor(() => expect(reads).toHaveBeenCalledTimes(2));
  });

  it("uses cached container membership when a cross-app task has no tracker predicate", async () => {
    const { cache, store, inbox } = await setup();
    const created = await cache.createTask(inbox, { title: "From another app" });
    if (!created) throw new Error("Expected task");
    const task = await store.updateTask(created, (task) => {
      task.project = undefined;
    });
    await cache.invalidate(task.url);
    const completed = await cache.updateTask(task, (task) => {
      task.state = "closed";
    });
    expect(completed?.task.state).toBe("closed");
    await cache.deleteTask(completed ?? task);
    expect(
      await cache.updateTask(task, (task) => {
        task.title = "Stale";
      }),
    ).toBeUndefined();
    // Repeating a confirmed delete succeeds, including tasks without a tracker predicate.
    expect(await cache.deleteTask(task)).toBe(true);
  });

  it("ensures labels before task creation and persists every composer property", async () => {
    const { cache, store, inbox, pod } = await setup();
    const home = await cache.createProject("Home");
    if (!home) throw new Error("Expected Home");
    await cache.updateProject(home, (tracker) => {
      tracker.defineCategory("Label", "Bills", undefined, "var(--warning)");
    });
    const labelled = await cache.ensureLabels(inbox, ["Bills", "BILLS", "shopping"]);
    if (!labelled) throw new Error("Expected labels");
    expect(labelled.tracker.labels).toHaveLength(2);
    expect(labelled.tracker.labels.find((label) => label.name === "Bills")?.color).toBe(
      "var(--warning)",
    );
    const writeCount = pod.mutations().length;
    await cache.ensureLabels(inbox, ["bills"]);
    expect(pod.mutations()).toHaveLength(writeCount);
    const labelId = labelled.tracker.labels[0]?.id;
    if (!labelId) throw new Error("Expected label id");
    const parent = await cache.createTask(labelled, {
      title: "Parent",
      due: now,
      labelIds: [labelId],
      priority: "medium",
      recurrence: { frequency: "DAILY", interval: 2 },
      reminders: [{ offset: "-PT1H" }],
    });
    if (!parent) throw new Error("Expected parent");
    const [child, sibling] = await Promise.all([
      cache.createTask(labelled, { title: "Child", parent: parent.task.id }),
      cache.createTask(labelled, { title: "Sibling" }),
    ]);
    const stored = (await store.readTask(parent.url)).task;
    expect(stored.priority).toBe("medium");
    expect(stored.recurrence?.interval).toBe(2);
    expect(stored.reminders).toMatchObject([{ offset: "-PT1H" }]);
    expect(stored.types.has(labelId)).toBe(true);
    expect(child?.task.parent).toBe(parent.task.id);
    expect(parent.task.rank).toBe(1);
    expect(child?.task.rank).toBe(1);
    expect(sibling?.task.rank).toBe(2);
    const persisted = await store.readProject(inbox.url);
    expect(persisted.tracker.labels).toHaveLength(2);
  });
  it("keeps detail duplication fields alongside composer categories and explicit positions", async () => {
    const { cache, store, inbox } = await setup();
    await cache.addSection(inbox, "Doing");
    const project = await cache.ensureLabels(inbox, ["bills", "shopping"]);
    const sectionId = project?.tracker.sections[0]?.id;
    const labelIds = project?.tracker.labels.map((label) => label.id);
    if (!project || !sectionId || !labelIds) throw new Error("Missing categories");
    const original = await cache.createTask(project, {
      title: "Original",
      state: "closed",
      endedAt: now,
      dueDate: now,
      rank: 8,
      categoryTypes: [sectionId, labelIds[0] as string, "https://pod.test/custom"],
      reminders: [{ offset: "PT0S" }],
    });
    if (!original) throw new Error("Missing original");
    const duplicate = await cache.createTask(project, duplicateTaskData(original, webId));
    expect(duplicate?.task.state).toBe("open");
    expect(duplicate?.task.endedAt).toBeUndefined();
    expect(duplicate?.task.dueDate).toEqual(now);
    expect(duplicate?.task.rank).toBe(8);
    expect(duplicate?.task.types.has(sectionId)).toBe(true);
    expect(duplicate?.task.types.has(labelIds[0] as string)).toBe(true);
    expect(duplicate?.task.types.has("https://pod.test/custom")).toBe(true);
    expect(duplicate?.task.reminders).toMatchObject([{ offset: "PT0S" }]);
    const combined = await cache.createTask(project, {
      ...duplicateTaskData(original, webId),
      position: 9,
      sectionId,
      labelIds,
    });
    if (!combined) throw new Error("Missing combined task");
    const persisted = await store.readTask(combined.url);
    expect(persisted.task.rank).toBe(9);
    expect([...persisted.task.types]).toEqual(
      expect.arrayContaining([sectionId, ...labelIds, "https://pod.test/custom"]),
    );
  });
  it("appends after cross-app tasks with no position by persisting the shared renumber plan", async () => {
    const { cache, store, inbox } = await setup();
    const first = await cache.createTask(inbox, { title: "Ranked", position: 8 });
    if (!first) throw new Error("Expected ranked task");
    const foreign = await store.createTask(inbox, { title: "From another app", state: "open" });
    await cache.invalidate(foreign.url);
    const added = await cache.createTask(inbox, { title: "Last" });
    expect((await store.readTask(first.url)).task.rank).toBe(1);
    expect((await store.readTask(foreign.url)).task.rank).toBe(2);
    expect(added?.task.rank).toBe(3);
  });
  it("serializes simultaneous label ensures and rolls failed definitions back", async () => {
    const { cache, store, inbox, failures } = await setup();
    await Promise.all([
      cache.ensureLabels(inbox, ["new"]),
      cache.ensureLabels(inbox, ["NEW", "other"]),
    ]);
    expect(
      cache
        .getSnapshot()
        .projects[0]?.tracker.labels.map((label) => label.name)
        .sort(),
    ).toEqual(["new", "other"]);
    vi.spyOn(store, "updateProject").mockRejectedValueOnce(new Error("No write"));
    expect(await cache.ensureLabels(inbox, ["failed"])).toBeUndefined();
    expect(
      cache.getSnapshot().projects[0]?.tracker.labels.some((label) => label.name === "failed"),
    ).toBe(false);
    expect(failures).toHaveBeenCalledOnce();
  });

  it("moves only within bounds and recomputes overlays from the confirmed baseline", () => {
    expect(moveItem([1, 2], 0, "up")).toEqual([1, 2]);
    expect(moveItem([1, 2], 1, "down")).toEqual([1, 2]);
    expect(moveItem([1, 2], -1, "down")).toEqual([1, 2]);
    expect(moveItem([1, 2], 0, "down")).toEqual([2, 1]);
    expect(
      optimisticValue({ title: "Original", priority: 4 }, [(state) => ({ ...state, priority: 1 })]),
    ).toEqual({ title: "Original", priority: 1 });
  });
});

it("creates sub-tasks and copies with all fields, and moves using the latest queued edits", async () => {
  const { cache, inbox, store } = await setup();
  const target = await cache.createProject("Target");
  if (!target) throw new Error("Expected target");
  await cache.loadTasks(target);
  const parent = await cache.createTask(inbox, {
    title: "Parent",
    description: "Body",
    priority: "high",
    due: now,
    recurrence: { frequency: "DAILY" },
    reminders: [{ offset: "PT0S" }],
  });
  if (!parent) throw new Error("Expected parent");
  const child = await cache.createTask(inbox, { title: "Child", parent: parent.task.id });
  expect(child?.task.parent).toBe(parent.task.id);
  expect(parent.task.description).toBe("Body");
  expect(parent.task.reminders).toHaveLength(1);
  const updating = cache.updateTask(parent, (task) => {
    task.title = "Newest";
  });
  const moving = cache.moveTaskToProject(parent, target);
  expect(cache.getSnapshot().tasks[inbox.url]?.items.some((task) => task.url === parent.url)).toBe(
    false,
  );
  expect(cache.getSnapshot().tasks[target.url]?.items[0]?.task.title).toBe("Newest");
  await updating;
  const moved = await moving;
  if (!moved) throw new Error("Expected move");
  expect((await store.readTask(moved.url)).task.title).toBe("Newest");
  expect(moved.task.priority).toBe("high");
  expect(await cache.moveTaskToProject(moved, target)).toBe(moved);
  expect(await cache.moveTaskToProject(parent, target)).toBeUndefined();
});
