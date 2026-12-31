// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
/** Opening a long list must not fetch, or save, every task again (2,000 open, 5,000 completed). */
import { createRequire } from "node:module";
import { createOutbox } from "@jeswr/suite-sdk/offline";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TaskStore } from "../../src/apps/tasks/lib/model/store";
import { OfflineTaskStore, type Saved, TasksOffline } from "../../src/apps/tasks/state/offline";
import {
  cacheKey,
  clearTasksCachesFor,
  purgeCacheKey,
} from "../../src/apps/tasks/state/offline-cache-key";
import {
  browserDatabases,
  forgetSavedDocuments,
  SavedDocuments,
} from "../../src/apps/tasks/state/saved-documents";
import { TasksCache } from "../../src/apps/tasks/state/tasks-cache";
import { now, Pod, storage, webId } from "./pod";

const fake = createRequire(
  new URL("../../../../packages/solid-offline/package.json", import.meta.url),
)("fake-indexeddb") as {
  IDBFactory: new () => IDBFactory;
  IDBKeyRange: typeof IDBKeyRange;
};
const key = `${webId}\u0000${storage}`;
const hourAgo = new Date(now.getTime() - 3_600_000);

let factory: IDBFactory;
const closers: (() => void)[] = [];
beforeEach(() => {
  factory = new fake.IDBFactory();
  vi.stubGlobal("IDBKeyRange", fake.IDBKeyRange);
  vi.stubGlobal("indexedDB", factory);
});
afterEach(() => {
  for (const close of closers.splice(0)) close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** One visit to Tasks: `values` and the browser's databases outlive it. */
async function visit(pod: Pod, values = new Map<string, string>(), archived = true) {
  const outbox = createOutbox({ webId, idb: new fake.IDBFactory() });
  closers.push(() => outbox.close());
  await outbox.ready;
  let online = true;
  const offline = new TasksOffline({
    webId,
    storageUrl: storage,
    fetch: (input, init) =>
      online ? pod.fetch(input, init) : Promise.reject(new TypeError("Offline")),
    online: () => online,
    outbox: () => outbox,
    storage: {
      getItem: (name) => values.get(name) ?? null,
      setItem: (name, value) => void values.set(name, value),
      removeItem: (name) => void values.delete(name),
    },
    ...(archived ? { archive: new SavedDocuments<Saved>(key, factory) } : {}),
  });
  const store = new OfflineTaskStore(
    {
      storage,
      webId,
      fetch: offline.fetch,
      now: () => now,
      typeIndex: false,
      ensurePrivateTasksAccess: pod.ensurePrivateIndexAccess,
    },
    () => online,
    offline.ordered,
    offline,
  );
  const cache = new TasksCache(store, vi.fn(), webId);
  await cache.start();
  return {
    offline,
    store,
    cache,
    connect: (next: boolean) => {
      online = next;
    },
  };
}
/** Tasks requested since the last call. */
function taskReads(pod: Pod) {
  const reads = pod.requests.filter(({ url, method }) => method === "GET" && pod.modified.has(url));
  pod.requests.length = 0;
  return reads.map(({ url }) => url);
}
/** Past the delay that collects reads into one save, and the save itself. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 500));

async function seeded() {
  const pod = new Pod();
  const first = await visit(pod);
  const inbox = first.cache.getSnapshot().projects[0];
  if (!inbox) throw new Error("Missing Inbox");
  const items = [];
  for (const title of ["One", "Two", "Three"])
    items.push(await first.store.createTask(inbox, { title, state: "open" }));
  for (const item of items) pod.modified.set(item.url, hourAgo);
  pod.requests.length = 0;
  return { pod, inbox, items, first };
}
const titles = (items: readonly { task: { title?: string | undefined } }[]) =>
  items.map(({ task }) => task.title).sort();

describe("tasks already read", () => {
  it("reads an undated task in this poll when the browser refuses the extra header", async () => {
    const { pod, inbox, items, first } = await seeded();
    const [one] = items;
    if (!one) throw new Error("Missing task");
    pod.modified.delete(one.url);
    const list = () => first.store.listTasks(inbox.tracker.stateStore as string, { reuse: true });
    await list();
    const other = new TaskStore({ storage, webId, fetch: pod.fetch });
    await other.updateTask(one, (task) => {
      task.title = "New";
    });
    pod.requests.length = 0;
    pod.intercept = ({ url, headers }) => {
      if (url === one.url && headers.has("If-None-Match")) throw new TypeError("Header refused");
    };
    expect(titles(await list())).toEqual(["New", "Three", "Two"]);
    expect(
      pod.requests
        .filter(({ url }) => url === one.url)
        .map(({ headers }) => headers.get("If-None-Match")),
    ).toEqual([one.etag, null]);
    first.connect(false);
    expect(titles(await list())).toEqual(["New", "Three", "Two"]);
  });

  it("doesn't let a late 304 undo a newer edit", async () => {
    const { pod, inbox, items, first } = await seeded();
    const [one] = items;
    if (!one) throw new Error("Missing task");
    pod.modified.delete(one.url);
    const list = () => first.store.listTasks(inbox.tracker.stateStore as string, { reuse: true });
    await list();
    const checking = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<Response>();
    pod.intercept = ({ method, url, headers }) => {
      if (method === "GET" && url === one.url && headers.get("If-None-Match") === one.etag) {
        checking.resolve();
        return answer.promise;
      }
    };
    const reading = list();
    await checking.promise;
    await first.store.updateTask(one, (task) => {
      task.title = "Saved during check";
    });
    answer.resolve(new Response(null, { status: 304 }));
    expect(titles(await reading)).toContain("Saved during check");
    first.connect(false);
    expect(titles(await list())).toContain("Saved during check");
  });

  // The old copy was kept under the folder's new time, so the change never showed here.
  it("are asked for again after a request for one was dropped", async () => {
    const { pod, inbox, items, first } = await seeded();
    const folder = inbox.tracker.stateStore as string;
    const list = () => first.store.listTasks(folder, { reuse: true });
    await list();
    const one = items[0] as (typeof items)[number];
    pod.seed(one.url, (pod.files.get(one.url)?.body ?? "").replace("One", "Uno"));
    pod.modified.set(one.url, new Date(hourAgo.getTime() + 1000));
    const answer = pod.fetch;
    const dropped = vi
      .spyOn(pod, "fetch")
      .mockImplementation((input, init) =>
        String(input) === one.url ? Promise.reject(new TypeError("dropped")) : answer(input, init),
      );
    expect(titles(await list())).toEqual(["One", "Three", "Two"]);
    dropped.mockRestore();
    expect(titles(await list())).toEqual(["Three", "Two", "Uno"]);
  });
  // Leaving Tasks with no saved copies in the record looked like a sign-out, and dropped them.
  it("stay deleted when that was done offline just before leaving Tasks", async () => {
    const { pod, items } = await seeded();
    const values = new Map<string, string>();
    const { offline, store, connect } = await visit(pod, values);
    const leave = offline.open();
    await settle();
    connect(false);
    const one = items[0] as (typeof items)[number];
    leave();
    await store.deleteTask(one);
    await settle();
    const documents = JSON.parse(values.get(cacheKey(webId, storage)) ?? "{}").documents;
    expect(documents[one.url]).toMatchObject({ local: true, deleted: true });
    // A sign-out after that empties the record, and nothing puts the documents back.
    purgeCacheKey(
      {
        getItem: (name) => values.get(name) ?? null,
        setItem: (name, value) => void values.set(name, value),
        removeItem: (name) => void values.delete(name),
      },
      cacheKey(webId, storage),
    );
    offline.confirm(one.url, "a", "b");
    expect(JSON.parse(values.get(cacheKey(webId, storage)) ?? "{}").documents ?? {}).toEqual({});
  });
  it("are fetched once, and again only when their folder says they changed", async () => {
    const { pod, inbox, items, first } = await seeded();
    const folder = inbox.tracker.stateStore as string;
    const list = () => first.store.listTasks(folder, { reuse: true });
    expect(titles(await list())).toEqual(["One", "Three", "Two"]);
    expect(taskReads(pod)).toHaveLength(3);
    expect(titles(await list())).toEqual(["One", "Three", "Two"]);
    expect(taskReads(pod)).toEqual([]);
    const [one, two, three] = items;
    if (!one || !two || !three) throw new Error("Missing tasks");
    // Another device renamed one and removed another.
    const file = pod.files.get(one.url);
    pod.seed(one.url, (file?.body ?? "").replace("One", "Uno"));
    pod.modified.set(one.url, new Date(hourAgo.getTime() + 1000));
    pod.files.delete(two.url);
    pod.modified.delete(two.url);
    expect(titles(await list())).toEqual(["Three", "Uno"]);
    expect(taskReads(pod)).toEqual([one.url]);
    // One changed within the last minute can change again under the same whole second.
    pod.modified.set(three.url, now);
    await list();
    await list();
    expect(taskReads(pod)).toEqual([three.url, three.url]);
  });
  it("are read again after this device changes them", async () => {
    const { inbox, first } = await seeded();
    const folder = inbox.tracker.stateStore as string;
    const [task] = await first.store.listTasks(folder, { reuse: true });
    if (!task) throw new Error("Missing task");
    await first.store.updateTask(task, (item) => {
      item.title = "Changed here";
    });
    expect(titles(await first.store.listTasks(folder, { reuse: true }))).toContain("Changed here");
  });
  it("fetches from the pod when this device keeps no copy, or cannot read the one it has", async () => {
    const { pod, inbox } = await seeded();
    const folder = inbox.tracker.stateStore as string;
    const options = { storage, webId, fetch: pod.fetch, now: () => now };
    const plain = new TaskStore(options);
    const broken = new (class extends TaskStore {
      protected override savedMember() {
        return Promise.reject(new Error("Unreadable"));
      }
    })(options);
    for (const store of [plain, broken]) {
      expect(titles(await store.listTasks(folder, { reuse: true }))).toEqual([
        "One",
        "Three",
        "Two",
      ]);
      expect(taskReads(pod)).toHaveLength(3);
    }
  });
  it("skips what is not a task and reports a failed read", async () => {
    const { pod, inbox, items, first } = await seeded();
    const folder = inbox.tracker.stateStore as string;
    const [one, two] = items;
    if (!one || !two) throw new Error("Missing tasks");
    pod.seed(one.url, `<${one.url}#it> a <https://schema.org/Thing>.`);
    pod.intercept = ({ url, method }) =>
      url === two.url && method === "GET" ? new Response(null, { status: 404 }) : undefined;
    expect(titles(await first.store.listTasks(folder, { reuse: true }))).toEqual(["Three"]);
    pod.intercept = ({ url }) =>
      url === two.url ? new Response(null, { status: 500 }) : undefined;
    await expect(first.store.listTasks(folder, { reuse: true })).rejects.toThrow();
  });
});

describe("the next visit", () => {
  it("opens from this device's copy, keeping only unsent changes in local storage", async () => {
    const { pod, inbox, first } = await seeded();
    const folder = inbox.tracker.stateStore as string;
    await first.store.listTasks(folder, { reuse: true });
    await settle();
    const values = new Map<string, string>();
    pod.requests.length = 0;
    const second = await visit(pod, values);
    expect(titles(await second.store.listTasks(folder, { reuse: true }))).toEqual([
      "One",
      "Three",
      "Two",
    ]);
    expect(taskReads(pod)).toEqual([]);
    await settle();
    expect([...values.values()].join("")).not.toContain("Three");
    // Offline, the same copy still opens.
    const third = await visit(pod, values);
    third.connect(false);
    expect(titles(await third.store.listTasks(folder))).toEqual(["One", "Three", "Two"]);
  });
  it("still works, from local storage, in a browser without databases", async () => {
    const { pod, inbox } = await seeded();
    const folder = inbox.tracker.stateStore as string;
    factory = {
      open: () => {
        throw new Error("Blocked");
      },
    } as unknown as IDBFactory;
    const values = new Map<string, string>();
    const blocked = await visit(pod, values);
    expect(await blocked.store.listTasks(folder, { reuse: true })).toHaveLength(3);
    await settle();
    expect([...values.values()].join("")).toContain("Three");
  });
  it("finds nothing after signing out", async () => {
    const { pod, inbox, first } = await seeded();
    const folder = inbox.tracker.stateStore as string;
    await first.store.listTasks(folder, { reuse: true });
    await settle();
    expect((await new SavedDocuments(key, factory).read()).size).toBeGreaterThan(3);
    await clearTasksCachesFor(webId, undefined, { indexedDB: factory } as never);
    expect((await new SavedDocuments(key, factory).read()).size).toBe(0);
    pod.requests.length = 0;
    const second = await visit(pod);
    await second.store.listTasks(folder, { reuse: true });
    expect(taskReads(pod)).toHaveLength(3);
  });
});

describe("saved documents", () => {
  const filled = async (name: string) => {
    const saved = new SavedDocuments<string>(name, factory);
    await saved.read();
    saved.write(new Map([["a", "A"]]));
    return saved;
  };
  const kept = async (name: string) => [
    ...(await new SavedDocuments<string>(name, factory).read()).keys(),
  ];
  it("keeps accounts apart", async () => {
    await forgetSavedDocuments({ webId: "https://a.test/#me" });
    expect(await factory.databases()).toEqual([]);
    const mine = await filled("https://a.test/#me\u0000https://a.test/");
    await filled("https://a.test/#me\u0000https://b.test/");
    await filled("https://a.test/#me2\u0000https://a.test/");
    mine.write(
      new Map([
        ["a", null],
        ["b", "B"],
      ]),
    );
    mine.write(new Map());
    expect(await kept("https://a.test/#me\u0000https://a.test/")).toEqual(["b"]);
    purgeCacheKey(
      { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      cacheKey("https://a.test/#me", "https://b.test/"),
    );
    await vi.waitFor(async () =>
      expect(await kept("https://a.test/#me\u0000https://b.test/")).toEqual([]),
    );
    expect(await kept("https://a.test/#me\u0000https://a.test/")).toEqual(["b"]);
    await forgetSavedDocuments({ webId: "https://a.test/#me" });
    expect(await kept("https://a.test/#me\u0000https://a.test/")).toEqual([]);
    expect(await kept("https://a.test/#me2\u0000https://a.test/")).toEqual(["a"]);
  });
  it("takes nothing after it is cleared, and never throws", async () => {
    const saved = await filled("one");
    saved.clear();
    saved.write(new Map([["b", "B"]]));
    expect(await kept("one")).toEqual([]);
    const unread = new SavedDocuments<string>("one", factory);
    unread.write(new Map([["b", "B"]]));
    unread.clear();
    const broken = await filled("two");
    await new Promise((resolve) => {
      // Another tab resetting the demo closes this connection.
      factory.deleteDatabase("suite-tasks-documents").onsuccess = resolve;
    });
    broken.write(new Map([["b", "B"]]));
    broken.clear();
    expect(await kept("two")).toEqual([]);
  });
  it("does without databases that are missing, blocked or cannot be listed", async () => {
    vi.stubGlobal("indexedDB", undefined);
    expect(browserDatabases()).toBeUndefined();
    await forgetSavedDocuments({ key: "one" });
    await filled("one");
    const unlisted = { open: factory.open.bind(factory) } as unknown as IDBFactory;
    await forgetSavedDocuments({ key: "one" }, unlisted);
    expect(await kept("one")).toEqual([]);
    Object.defineProperty(globalThis, "indexedDB", {
      configurable: true,
      get: () => {
        throw new Error("Blocked");
      },
    });
    expect(browserDatabases()).toBeUndefined();
    const failing = {
      open: () => {
        const request = { error: new Error("No") } as { onerror?: () => void };
        queueMicrotask(() => request.onerror?.());
        return request;
      },
    } as unknown as IDBFactory;
    await forgetSavedDocuments({ key: "one" }, failing);
    await expect(new SavedDocuments("one", failing).read()).rejects.toThrow("No");
  });
});

describe("loading every project", () => {
  it("reads a few at a time, so the first are shown before the last arrive", async () => {
    const { pod, first } = await seeded();
    for (let index = 0; index < 7; index++) await first.store.createProject(`Project ${index}`);
    const { store, cache } = await visit(pod);
    let reading = 0;
    let most = 0;
    const list = store.listTasks.bind(store);
    const listed: string[] = [];
    vi.spyOn(store, "listTasks").mockImplementation(async (folder, options) => {
      listed.push(folder);
      most = Math.max(most, ++reading);
      try {
        return await list(folder, options);
      } finally {
        reading--;
      }
    });
    await Promise.all([cache.loadEveryProject(), cache.loadEveryProject()]);
    expect(most).toBeLessThanOrEqual(4);
    expect(new Set(listed).size).toBe(listed.length);
    const { projects, tasks } = cache.getSnapshot();
    expect(projects).toHaveLength(8);
    for (const project of projects) expect(tasks[project.url]?.status).toBe("ready");
    listed.length = 0;
    await cache.loadEveryProject();
    expect(listed).toEqual([]);
  });
  it("reports them together, except one that somebody opens meanwhile", async () => {
    const { pod, first } = await seeded();
    for (let index = 0; index < 12; index++) await first.store.createProject(`Project ${index}`);
    const { cache } = await visit(pod);
    let reports = 0;
    const stop = cache.subscribe(() => reports++);
    await cache.loadEveryProject();
    stop();
    const { projects, tasks } = cache.getSnapshot();
    expect(projects).toHaveLength(13);
    for (const project of projects) expect(tasks[project.url]?.status).toBe("ready");
    // Two for each of 13 projects before; now one for each fifth of a second.
    expect(reports).toBeLessThan(13);

    const other = await visit(pod);
    const [wanted] = other.cache.getSnapshot().projects;
    if (!wanted) throw new Error("No project");
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const list = other.store.listTasks.bind(other.store);
    vi.spyOn(other.store, "listTasks").mockImplementation(async (folder, options) => {
      if (folder !== wanted.tracker.stateStore) await held;
      return list(folder, options);
    });
    const every = other.cache.loadEveryProject();
    await other.cache.loadTasks(wanted);
    expect(other.cache.getSnapshot().tasks[wanted.url]?.status).toBe("ready");
    release();
    await every;
  });
});
