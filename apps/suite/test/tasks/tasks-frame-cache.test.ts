// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it, vi } from "vitest";
import { ModelError, ProjectFolderError } from "../../src/apps/tasks/lib/model/errors";
import { NS, node, serialize } from "../../src/apps/tasks/lib/model/rdf";
import { frameCache } from "./tasks-frame-fixtures";

describe("Tasks refresh isolation and project creation retry", () => {
  it.each([
    "tracker",
    "projects",
  ])("stops showing tasks when the task folder changes after a %s notification, until it is repaired", async (notification) => {
    const { cache, store, pod, inbox } = await frameCache();
    await cache.createTask(inbox, { title: "Old container" });
    const container = `${store.projects}replacement/`;
    await pod.emptyContainer(container);
    const refreshed = await store.updateProject(inbox, (tracker) => {
      tracker.stateStore = container;
    });
    pod.requests.length = 0;
    await cache.invalidate(notification === "tracker" ? inbox.url : store.projects);
    expect(cache.getSnapshot().projects[0]?.tracker.stateStore).toBe(container);
    expect(cache.getSnapshot().views).toEqual([]);
    // A callback holding the previous tracker must also see the change.
    await cache.loadTasks(inbox, true);
    expect(cache.getSnapshot().views).toEqual([]);
    expect(cache.getSnapshot().tasks[inbox.url]?.error).toBeInstanceOf(ProjectFolderError);
    expect(pod.requests.some((request) => request.url.startsWith(container))).toBe(false);
    await cache.repairProject(refreshed);
    await cache.loadTasks(inbox, true);
    expect(cache.getSnapshot().views.map((task) => task.title)).toEqual(["Old container"]);
  });

  it.each([
    "success",
    "failure",
  ])("fences an old-container %s while stateStore refreshes", async (outcome) => {
    const { cache, store, pod, inbox } = await frameCache();
    const task = await cache.createTask(inbox, { title: "Old container" });
    if (!task) throw new Error("Missing task");
    let resolve!: (tasks: NonNullable<typeof task>[]) => void;
    let reject!: (error: unknown) => void;
    vi.spyOn(store, "listTasks").mockReturnValueOnce(
      new Promise((yes, no) => {
        resolve = yes;
        reject = no;
      }),
    );
    const reading = cache.loadTasks(inbox, true);
    const container = `${store.projects}replacement/`;
    await pod.emptyContainer(container);
    await store.updateProject(inbox, (tracker) => {
      tracker.stateStore = container;
    });
    await cache.refreshProjects();
    expect(cache.getSnapshot().views).toEqual([]);
    if (outcome === "success") resolve([task]);
    else reject(new ModelError(403, inbox.tracker.stateStore as string));
    await reading;
    expect(cache.getSnapshot().views).toEqual([]);
    expect(cache.getSnapshot().tasks[inbox.url]?.error).toBeInstanceOf(ProjectFolderError);
  });

  it.each([
    401, 403,
  ])("clears private tasks when their tracker returns %s while other projects refresh", async (status) => {
    const { cache, store, pod, inbox } = await frameCache();
    const home = await cache.createProject("Home");
    if (!home) throw new Error("Missing Home");
    await cache.loadTasks(home);
    const secret = await cache.createTask(home, { title: "Secret" });
    const visible = await cache.createTask(inbox, { title: "Public" });
    if (!secret || !visible) throw new Error("Missing tasks");
    await store.updateTask(visible, (task) => {
      task.title = "Refreshed";
    });
    expect(cache.getSnapshot().views.map((task) => task.title)).toContain("Secret");
    pod.intercept = (request) =>
      request.url === home.url && request.method === "GET"
        ? new Response(null, { status })
        : undefined;
    await cache.invalidate(store.projects);
    expect(cache.getSnapshot().status).toBe("ready");
    expect(cache.getSnapshot().tasks[home.url]).toMatchObject({
      status: "error",
      items: [],
      error: { status },
    });
    expect(cache.getSnapshot().views.map((task) => task.title)).toEqual(["Refreshed"]);
    await cache.loadTasks(home, true);
    expect(cache.getSnapshot().views.map((task) => task.title)).not.toContain("Secret");
    pod.intercept = undefined;
    await cache.loadTasks(home, true);
    expect(cache.getSnapshot().views.map((task) => task.title)).toContain("Secret");
  });

  it("fences an older successful task load when tracker access is revoked", async () => {
    const { cache, store, pod, inbox } = await frameCache();
    const secret = await cache.createTask(inbox, { title: "Secret" });
    if (!secret) throw new Error("Missing task");
    let resolve!: (tasks: NonNullable<typeof secret>[]) => void;
    vi.spyOn(store, "listTasks").mockReturnValueOnce(
      new Promise((yes) => {
        resolve = yes;
      }),
    );
    const reading = cache.loadTasks(inbox, true);
    pod.intercept = (request) =>
      request.url === inbox.url && request.method === "GET"
        ? new Response(null, { status: 403 })
        : undefined;
    await cache.refreshProjects();
    resolve([secret]);
    await reading;
    expect(cache.getSnapshot().views).toEqual([]);
    expect(cache.getSnapshot().tasks[inbox.url]?.items).toEqual([]);
  });

  // The composer took a read that a save had overtaken for a failure, and kept the typed task.
  it.each([
    "loading",
    "ready",
  ])("waits for a task list whose %s read was overtaken by a save", async (before) => {
    const { cache, store, inbox } = await frameCache();
    const home = await cache.createProject("Home");
    if (!home) throw new Error("Missing Home");
    if (before === "ready") await cache.loadTasks(home, true);
    let answer!: (tasks: []) => void;
    vi.spyOn(store, "listTasks").mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    void cache.loadTasks(home, true);
    const settled = cache.settleTasks(home).then(() => cache.getSnapshot().tasks[home.url]);
    await cache.createTask(inbox, { title: "Saved meanwhile" });
    answer([]);
    const load = await settled;
    expect(load?.status).toBe("ready");
    expect(load?.refreshing).toBeFalsy();
  });

  it("waits for a save that is still going on when the overtaken read ends", async () => {
    const { cache, store, inbox } = await frameCache();
    const home = await cache.createProject("Home");
    if (!home) throw new Error("Missing Home");
    let answer!: (tasks: []) => void;
    let save!: () => void;
    vi.spyOn(store, "listTasks").mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const create = store.createTask.bind(store);
    const creating = vi.spyOn(store, "createTask").mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => {
        save = resolve;
      });
      return create(...args);
    });
    void cache.loadTasks(home, true);
    const settled = cache.settleTasks(home);
    const saving = cache.createTask(inbox, { title: "Slow save" });
    await vi.waitFor(() => expect(creating).toHaveBeenCalled());
    answer([]);
    await new Promise((resolve) => setTimeout(resolve));
    save();
    await Promise.all([settled, saving]);
    expect(cache.getSnapshot().tasks[home.url]).toMatchObject({ status: "ready", items: [] });
  });

  // It asked again without end: the overtaken read had left the list marked as on its way.
  it("stops waiting when the connection drops after a read that a write overtook", async () => {
    const { cache, store, inbox } = await frameCache();
    await cache.createTask(inbox, { title: "Water plants" });
    await cache.loadTasks(inbox, true);
    let answer!: (tasks: []) => void;
    const listing = vi
      .spyOn(store, "listTasks")
      .mockReturnValueOnce(
        new Promise((resolve) => {
          answer = resolve;
        }),
      )
      .mockRejectedValue(new ModelError(0, inbox.url));
    const settled = cache.settleTasks(inbox, true);
    await cache.createTask(inbox, { title: "Post letter" });
    answer([]);
    await settled;
    expect(listing.mock.calls.length).toBeLessThan(4);
    expect(cache.getSnapshot().tasks[inbox.url]).toMatchObject({
      status: "ready",
      refreshing: false,
    });
    expect(cache.getSnapshot().views.map(({ title }) => title)).toContain("Water plants");
  });

  it("does not wait for the tasks of a project that cannot be read", async () => {
    const { cache, store, inbox } = await frameCache();
    vi.spyOn(store, "listTasks").mockRejectedValue(new ModelError(403, inbox.url));
    await cache.settleTasks(inbox, true);
    expect(cache.getSnapshot().tasks[inbox.url]?.status).toBe("error");
  });

  it("skips malformed recurrence projections per task and records a project warning", async () => {
    const { cache, store, pod, inbox } = await frameCache();
    const bad = await store.createTask(inbox, { title: "Malformed", state: "open" }, "bad");
    await store.createTask(inbox, { title: "Valid", state: "open" }, "good");
    const dataset = await pod.dataset(bad.url);
    const rule = `${bad.url}#recurrence`;
    node(bad.task.id, dataset).iris(`${NS.SCHEDULING}recurrence`).add(rule);
    node(rule, dataset).setText(`${NS.SCHEDULING}frequency`, "FORTNIGHTISH");
    pod.seed(bad.url, await serialize(dataset));
    await cache.loadTasks(inbox, true);
    expect(cache.getSnapshot().tasks[inbox.url]).toMatchObject({
      status: "ready",
      warningCount: 1,
    });
    expect(cache.getSnapshot().tasks[inbox.url]?.items.map((item) => item.task.title)).toEqual([
      "Valid",
    ]);
    expect(cache.getSnapshot().views.map((item) => item.title)).toEqual(["Valid"]);
    await cache.updateTask(cache.getSnapshot().tasks[inbox.url]?.items[0] ?? bad, (task) => {
      task.title = "Still valid";
    });
    expect(cache.getSnapshot().views.map((item) => item.title)).toEqual(["Still valid"]);
  });

  it("retries position assignment on the created project without allocating a second slug", async () => {
    const { cache, store, failures } = await frameCache();
    const creates = vi.spyOn(store, "createProject");
    const updates = vi
      .spyOn(store, "updateProject")
      .mockRejectedValueOnce(new ModelError(503, store.projects));
    expect(await cache.createProject("Home")).toBeUndefined();
    expect(creates).toHaveBeenCalledTimes(1);
    failures.mock.calls[0]?.[1]();
    await vi.waitFor(() => expect(updates).toHaveBeenCalledTimes(2));
    await vi.waitFor(() =>
      expect(
        cache.getSnapshot().projects.find((project) => project.tracker.title === "Home")?.tracker
          .position,
      ).toBe(1),
    );
    expect(creates).toHaveBeenCalledTimes(1);
    expect(
      (await store.listProjects())
        .filter((project) => project.tracker.title === "Home")
        .map((project) => project.url),
    ).toEqual([`${store.projects}home.ttl`]);
  });
});
