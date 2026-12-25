// AUTHORED-BY Claude Opus 5.5
import { describe, expect, it, vi } from "vitest";
import { TaskStore } from "../../src/apps/tasks/lib/model/store";
import { TasksCache } from "../../src/apps/tasks/state/tasks-cache";
import { now, Pod, storage, webId } from "./pod";

const bobRoot = "https://bob.example/";
const bob = `${bobRoot}profile#me`;

async function setup(sharedCount: number) {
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
  await pod.emptyContainer(bobRoot);
  const other = new TaskStore({
    storage: bobRoot,
    webId: bob,
    fetch: pod.fetch,
    now: () => now,
    typeIndex: false,
    ensurePrivateTasksAccess: async (_url, owner) => owner === bob,
  });
  const foreign = [];
  for (let index = 0; index < sharedCount; ++index)
    foreign.push(await other.createProject(`Shared ${index}`));
  await cache.setSharedProjects(
    foreign.map(({ url }, index) => ({ url, title: `Shared ${index}` })),
  );
  for (const project of cache.getSnapshot().projects) await cache.loadTasks(project);
  return { pod, store, other, cache, failures, inbox, foreign };
}

describe("Tasks shared-project polling", () => {
  it("reloads only the tasks of the user's own shared projects", async () => {
    const { store, cache, inbox } = await setup(0);
    expect(await cache.pollShared()).toBe(true);
    await store.updateProject(inbox, (tracker) => tracker.setGroupMembers([webId, bob]));
    await cache.refreshProjects();
    expect(cache.sharedProjectUrls()).toEqual([inbox.url]);
    const discovery = vi.spyOn(store, "listProjects");
    const trackers = vi.spyOn(store, "readProject");
    const reads = vi.spyOn(store, "listTasks");
    expect(await cache.pollShared()).toBe(true);
    expect(discovery).not.toHaveBeenCalled();
    expect(trackers).not.toHaveBeenCalled();
    expect(reads.mock.calls.map(([folder]) => folder)).toEqual([inbox.tracker.stateStore]);
  });

  it("polls at most four projects per tick, in turn, and runs discovery only for changed trackers", async () => {
    const { store, other, cache, foreign } = await setup(6);
    const order = cache.sharedProjectUrls();
    expect(order).toHaveLength(6);
    const discovery = vi.spyOn(store, "listProjects");
    const reads = vi.spyOn(store, "listTasks");
    const folders = (urls: string[]) => urls.map((url) => url.replace(/\.ttl$/, "/"));
    expect(await cache.pollShared()).toBe(true);
    expect(reads.mock.calls.map(([folder]) => folder)).toEqual(folders(order.slice(0, 4)));
    expect(discovery).not.toHaveBeenCalled();
    reads.mockClear();
    const renamed = foreign.find((project) => project.url === order[5]);
    if (!renamed) throw new Error("Expected project");
    await other.updateProject(renamed, (tracker) => {
      tracker.title = "Renamed by Bob";
    });
    expect(await cache.pollShared()).toBe(true);
    expect(reads.mock.calls.map(([folder]) => folder)).toEqual(
      folders([order[4], order[5], order[0], order[1]] as string[]),
    );
    expect(discovery).toHaveBeenCalledTimes(1);
    expect(
      cache.getSnapshot().projects.find((project) => project.url === renamed.url)?.tracker.title,
    ).toBe("Renamed by Bob");
    reads.mockClear();
    expect(await cache.pollShared(2)).toBe(true);
    expect(reads.mock.calls.map(([folder]) => folder)).toEqual(folders(order.slice(2, 4)));
    expect(discovery).toHaveBeenCalledTimes(1);
  });

  it("reports failed task, tracker and discovery reads so the caller backs off", async () => {
    const { pod, store, cache, foreign } = await setup(1);
    const [project] = foreign;
    if (!project) throw new Error("Expected project");
    pod.intercept = (request) =>
      request.url === project.tracker.stateStore ? new Response(null, { status: 500 }) : undefined;
    expect(await cache.pollShared()).toBe(false);
    expect(cache.getSnapshot().tasks[project.url]?.status).toBe("error");
    pod.intercept = (request) =>
      request.url === project.url ? new Response(null, { status: 403 }) : undefined;
    expect(await cache.pollShared()).toBe(false);
    expect(cache.getSnapshot().tasks[project.url]?.status).toBe("error");
    // A tracker that still fails is re-read through discovery, which records the error row.
    expect(await cache.pollShared()).toBe(false);
    pod.intercept = undefined;
    vi.spyOn(store, "listProjects").mockRejectedValueOnce(new TypeError("Connection lost"));
    expect(await cache.pollShared()).toBe(false);
    expect(await cache.pollShared()).toBe(true);
    expect(cache.getSnapshot().tasks[project.url]?.status).toBe("ready");
  });

  // Losing the connection just after a change replaced the list on screen with an error.
  it("keeps a list on screen when the connection drops during a refresh, and reads it again after", async () => {
    const { pod, store, cache, foreign } = await setup(1);
    const [project] = foreign;
    if (!project) throw new Error("Expected project");
    await cache.loadTasks(project);
    await store.createTask(project, { title: "Theirs", state: "open" });
    const list = () => cache.getSnapshot().tasks[project.url];
    const before = list();
    pod.intercept = () => {
      throw new TypeError("Failed to fetch");
    };
    await cache.loadTasks(project, true);
    expect(list()).toEqual({ ...before, refreshing: false });
    pod.intercept = undefined;
    cache.readFailedAgain();
    await vi.waitFor(() =>
      expect(list()?.items.map((item) => item.task.title)).toContain("Theirs"),
    );
    // Read, so the next reconnection has nothing to do.
    const requests = pod.requests.length;
    cache.readFailedAgain();
    expect(pod.requests).toHaveLength(requests);
  });

  it("keeps backing off while one project fails, even in batches without it (review F6)", async () => {
    const { pod, cache } = await setup(6);
    const order = cache.sharedProjectUrls();
    const failing = order[0] as string;
    const folder = failing.replace(/\.ttl$/, "/");
    pod.intercept = (request) =>
      request.url === folder ? new Response(null, { status: 500 }) : undefined;
    expect(await cache.pollShared()).toBe(false); // 0-3
    expect(await cache.pollShared()).toBe(false); // 4, 5, 0, 1
    expect(await cache.pollShared()).toBe(false); // 2-5: the failing project is not in this batch
    pod.intercept = undefined;
    expect(await cache.pollShared()).toBe(true); // 0-3: it recovered
    expect(cache.getSnapshot().tasks[failing]?.status).toBe("ready");
  });

  it("polls a tracker that never loaded through discovery, after pending writes settle", async () => {
    const { pod, cache, inbox } = await setup(0);
    const url = `${bobRoot}tasks/missing.ttl`;
    pod.intercept = (request) =>
      request.url === url ? new Response(null, { status: 403 }) : undefined;
    await cache.setSharedProjects([{ url, title: "Missing" }]);
    expect(cache.getSnapshot().projects.some((project) => project.url === url)).toBe(false);
    const creating = cache.createTask(inbox, { title: "Pending" });
    const polled = cache.pollShared();
    await creating;
    expect(await polled).toBe(false);
    expect(cache.getSnapshot().tasks[url]?.status).toBe("error");
  });

  it("skips discovery for a change inside a project's task folder, but not for a failed project", async () => {
    const { pod, store, cache, inbox, foreign } = await setup(1);
    const [project] = foreign;
    if (!project) throw new Error("Expected project");
    const discovery = vi.spyOn(store, "listProjects");
    await cache.invalidate(`${inbox.tracker.stateStore}task.ttl`);
    expect(discovery).not.toHaveBeenCalled();
    await cache.invalidate(inbox.tracker.stateStore as string);
    expect(discovery).toHaveBeenCalledTimes(1);
    pod.intercept = (request) =>
      request.url === project.url ? new Response(null, { status: 403 }) : undefined;
    await cache.refreshProjects();
    pod.intercept = undefined;
    // A failed project's folder is not a known task list: only its own rules apply.
    await cache.invalidate(`${project.tracker.stateStore}task.ttl`);
    expect(discovery).toHaveBeenCalledTimes(2);
    await cache.invalidate(project.url);
    expect(discovery).toHaveBeenCalledTimes(3);
  });

  it("shows somebody else's edit in the open project, and draws nothing when there is none", async () => {
    const { pod, store, other, cache, foreign, inbox } = await setup(1);
    const [project] = foreign;
    if (!project) throw new Error("Expected project");
    const task = await cache.createTask(project, { title: "Buy paint" });
    if (!task) throw new Error("Expected task");
    const drawn = vi.fn();
    cache.subscribe(drawn);
    expect(await cache.pollOpen(project.url)).toBe(true);
    expect(drawn).not.toHaveBeenCalled();
    await other.updateTask(await other.readTask(task.url), (item) => {
      item.state = "closed";
    });
    expect(await cache.pollOpen(project.url)).toBe(true);
    const shown = () => cache.getSnapshot().views.find((view) => view.url === task.url);
    expect(shown()?.state).toBe("closed");
    // Tracker changes, such as a new name, arrive too.
    await other.updateProject(await other.readProject(project.url), (tracker) => {
      tracker.title = "Painting";
    });
    await cache.pollOpen(project.url);
    expect(cache.getSnapshot().projects.some(({ tracker }) => tracker.title === "Painting")).toBe(
      true,
    );
    // A failed read is reported and changes nothing on screen.
    pod.intercept = () => new Response(null, { status: 503 });
    expect(await cache.pollOpen(project.url)).toBe(false);
    expect(shown()).toBeDefined();
    pod.intercept = undefined;
    // A project nobody else is in is not read again.
    const reads = vi.spyOn(store, "readProject");
    expect(await cache.pollOpen(inbox.url)).toBe(true);
    expect(reads).not.toHaveBeenCalled();
  });
});
