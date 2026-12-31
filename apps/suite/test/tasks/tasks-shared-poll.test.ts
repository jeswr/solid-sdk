// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
import { describe, expect, it, vi } from "vitest";
import { RdfIO } from "../../src/apps/tasks/lib/model/io";
import { DataFactory, serialize } from "../../src/apps/tasks/lib/model/rdf";
import { TaskStore } from "../../src/apps/tasks/lib/model/store";
import { TaskItem } from "../../src/apps/tasks/lib/model/task";
import { TasksCache } from "../../src/apps/tasks/state/tasks-cache";
import { now, Pod, storage, webId } from "./pod";

const bobRoot = "https://bob.example/";
const bob = `${bobRoot}profile#me`;

describe("conditional task reads", () => {
  const url = `${storage}profile/card`;
  it("reuses only a matching document, even when the 304 omits the ETag", async () => {
    const pod = new Pod();
    const io = new RdfIO(pod.fetch);
    const previous = await io.read(url);
    pod.intercept = () => new Response(null, { status: 304 });
    expect(await io.read(url, previous)).toBe(previous);
    expect(pod.requests.at(-1)?.headers.get("If-None-Match")).toBe(previous.etag);
    for (const invalid of [
      undefined,
      { ...previous, url: storage },
      { ...previous, etag: null },
      { ...previous, etag: "*" },
      { ...previous, etag: '"tasks-offline-unsent"' },
      { ...previous, etag: 'W/"weak"' },
    ]) {
      await expect(io.read(url, invalid)).rejects.toMatchObject({ status: 304 });
      expect(pod.requests.at(-1)?.headers.has("If-None-Match")).toBe(false);
    }
    pod.intercept = () =>
      Object.defineProperty(new Response(null, { status: 304 }), "url", { value: bobRoot });
    await expect(io.read(url, previous)).rejects.toThrow("URL must match");
  });

  it.each([
    400, 412, 501, 304,
  ])("reads in full after an unsupported check or contradictory reply (%i)", async (status) => {
    const pod = new Pod();
    const io = new RdfIO(pod.fetch);
    const previous = await io.read(url);
    pod.intercept = ({ headers }) =>
      headers.has("If-None-Match")
        ? new Response(null, { status, headers: { ETag: '"different"' } })
        : undefined;
    const read = await io.read(url, previous);
    expect(read).not.toBe(previous);
    expect(read.etag).toBe(previous.etag);
    expect(pod.requests.map(({ headers }) => headers.get("If-None-Match"))).toEqual([
      null,
      previous.etag,
      null,
    ]);
  });

  it.each([
    401, 403, 404, 410, 503,
  ])("never substitutes an old body or asks again after %i", async (status) => {
    const pod = new Pod();
    const io = new RdfIO(pod.fetch);
    const previous = await io.read(url);
    pod.intercept = () => new Response(null, { status });
    await expect(io.read(url, previous)).rejects.toMatchObject({ status });
    expect(pod.requests).toHaveLength(2);
  });
});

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
  it.each([
    ["tracker", 403],
    ["folder", 403],
    ["task", 403],
    ["tracker", 401],
  ] as const)("hides an open project's tasks immediately after its %s returns %i", async (refused, status) => {
    const { pod, cache, foreign, other } = await setup(1);
    const [project] = foreign;
    if (!project) throw new Error("Expected project");
    const task = await other.createTask(project, { title: "Members only", state: "open" });
    await cache.loadTasks(project, true);
    const visible = () => cache.getSnapshot().views.some(({ url }) => url === task.url);
    expect(visible()).toBe(true);
    const target = { tracker: project.url, folder: project.tracker.stateStore, task: task.url }[
      refused
    ];
    pod.intercept = ({ url }) => (url === target ? new Response(null, { status }) : undefined);
    expect(await cache.pollOpen(project.url)).toBe(false);
    expect(cache.getSnapshot().tasks[project.url]).toMatchObject({
      status: "error",
      error: { status },
      items: [],
    });
    expect(visible()).toBe(false);
    pod.intercept = undefined;
    const before = pod.requests.length;
    expect(await cache.pollShared()).toBe(true);
    expect(visible()).toBe(true);
    const reread = pod.requests.slice(before).find((request) => request.url === task.url);
    expect(reread?.headers.has("If-None-Match")).toBe(false);
  });

  it("honours a task refusal even when another read in the same check failed first", async () => {
    const { pod, cache, foreign, other } = await setup(1);
    const [project] = foreign;
    if (!project) throw new Error("Expected project");
    const urls = new Set<string>();
    for (const title of ["First", "Second"]) {
      const task = await other.createTask(project, { title, state: "open" });
      urls.add(task.url);
    }
    await cache.loadTasks(project, true);
    expect(cache.getSnapshot().tasks[project.url]?.items).toHaveLength(2);
    const failures = [503, 500];
    pod.intercept = ({ url }) => {
      if (!urls.has(url)) return;
      const status = failures.shift();
      if (status) return new Response(null, { status });
    };
    expect(await cache.pollOpen(project.url)).toBe(false);
    expect(failures).toEqual([]);
    expect(cache.getSnapshot().tasks[project.url]?.items).toHaveLength(2);
    failures.push(503, 403);
    expect(await cache.pollOpen(project.url)).toBe(false);
    expect(failures).toEqual([]);
    expect(cache.getSnapshot().tasks[project.url]).toMatchObject({
      status: "error",
      error: { status: 403 },
      items: [],
    });
  });
  it("keeps an older successful list from putting tasks back after the open check lost access", async () => {
    const { pod, store, cache, foreign, other } = await setup(1);
    const [project] = foreign;
    if (!project) throw new Error("Expected project");
    const task = await other.createTask(project, { title: "Private", state: "open" });
    await cache.loadTasks(project, true);
    const request = Promise.withResolvers<Response>();
    const started = Promise.withResolvers<void>();
    pod.intercept = ({ url }) => {
      if (url !== project.url) return;
      started.resolve();
      return request.promise;
    };
    const check = cache.pollOpen(project.url);
    await started.promise;
    const older = Promise.withResolvers<(typeof task)[]>();
    vi.spyOn(store, "listTasks").mockReturnValueOnce(older.promise);
    const load = cache.loadTasks(project, true);
    request.resolve(new Response(null, { status: 403 }));
    expect(await check).toBe(false);
    older.resolve([task]);
    await load;
    expect(cache.getSnapshot().tasks[project.url]).toMatchObject({ status: "error", items: [] });
    expect(cache.getSnapshot().views.some(({ url }) => url === task.url)).toBe(false);
  });

  it("does not put a forgotten project back when an old poll reports a refusal", async () => {
    const { pod, cache, foreign } = await setup(1);
    const [project] = foreign;
    if (!project) throw new Error("Expected project");
    pod.intercept = ({ url }) => {
      if (url !== project.url) return;
      cache.forgetSharedProject(url);
      return new Response(null, { status: 403 });
    };
    expect(await cache.pollOpen(project.url)).toBe(false);
    expect(cache.getSnapshot().tasks[project.url]).toBeUndefined();
    expect(cache.getSnapshot().projects.some(({ url }) => url === project.url)).toBe(false);
  });

  it("checks an undated listing every time but transfers only changed documents", async () => {
    const { pod, cache, foreign, other } = await setup(1);
    const [project] = foreign;
    if (!project) throw new Error("Missing project");
    const make = (title: string) => other.createTask(project, { title, state: "open" });
    const one = await make("One");
    const two = await make("Two");
    const three = await make("Three");
    await cache.loadTasks(project, true);
    const checked: string[] = [];
    const transferred: string[] = [];
    let listings = 0;
    pod.intercept = ({ url, method, headers }) => {
      if (method !== "GET") return;
      if (url === project.tracker.stateStore) {
        listings++;
        expect(headers.has("If-None-Match")).toBe(false);
        return;
      }
      if (url !== project.url && !url.startsWith(project.tracker.stateStore as string)) return;
      const file = pod.files.get(url);
      if (!file) return;
      const etag = `"${file.version}"`;
      if (headers.get("If-None-Match") === etag) {
        checked.push(url);
        return new Response(null, { status: 304, headers: { ETag: etag } });
      }
      transferred.push(url);
    };
    const drawn = vi.fn();
    cache.subscribe(drawn);
    expect(await cache.pollOpen(project.url)).toBe(true);
    expect(checked.sort()).toEqual([project, one, two, three].map(({ url }) => url).sort());
    expect(transferred).toEqual([]);
    expect(listings).toBe(1);
    expect(drawn).not.toHaveBeenCalled();
    await other.updateTask(one, (task) => {
      task.title = "Changed";
    });
    pod.files.delete(two.url);
    const four = await make("Four");
    expect(await cache.pollOpen(project.url)).toBe(true);
    expect(transferred.sort()).toEqual([one.url, four.url].sort());
    const titles = () =>
      cache
        .getSnapshot()
        .views.map((view) => view.title)
        .sort();
    expect(titles()).toEqual(["Changed", "Four", "Three"]);
    transferred.length = 0;
    checked.length = 0;
    expect(await cache.pollShared()).toBe(true);
    expect(transferred).toEqual([]);
    expect(checked.sort()).toEqual([project, one, three, four].map(({ url }) => url).sort());
    // Strict reads used before deleting must still open the originals.
    await other.listTasks(project.tracker.stateStore as string, { strict: true });
    expect(transferred.sort()).toEqual([one.url, three.url, four.url].sort());
  });

  it.each([
    null,
    'W/"weak"',
  ])("shows a change on the next poll even with %s as the only validator", async (etag) => {
    const { pod, cache, foreign, other } = await setup(1);
    const [project] = foreign;
    if (!project) throw new Error("Missing project");
    const one = await other.createTask(project, { title: "One", state: "open" });
    const file = pod.files.get(one.url);
    if (!file) throw new Error("Missing task");
    file.etag = etag;
    await cache.loadTasks(project, true);
    const undated = vi.fn();
    cache.subscribe(undated);
    expect(await cache.pollOpen(project.url)).toBe(true);
    expect(undated).not.toHaveBeenCalled();
    const dataset = await pod.dataset(one.url);
    new TaskItem(one.task.id, dataset, DataFactory).title = "New title";
    file.body = await serialize(dataset);
    expect(await cache.pollOpen(project.url)).toBe(true);
    expect(cache.getSnapshot().views.map((item) => item.title)).toEqual(["New title"]);
    const checks = pod.requests.filter(
      (request) => request.url === one.url && request.method === "GET",
    );
    expect(checks.every(({ headers }) => !headers.has("If-None-Match"))).toBe(true);
  });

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
