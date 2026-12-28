// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Opus 5.5
import { expect, it, vi } from "vitest";
import { ModelError } from "../../src/apps/tasks/lib/model/errors";
import { serialize } from "../../src/apps/tasks/lib/model/rdf";
import { createTask } from "../../src/apps/tasks/lib/model/task";
import {
  clearTasksCache,
  failureMessage,
  OfflineRefusal,
  purgeStaleTasksCaches,
  TASKS_REPLAY,
  TasksOffline,
} from "../../src/apps/tasks/state/offline";
import { closingDeleteKey, replayStateOnly } from "../../src/apps/tasks/state/offline-cache-key";
import { storage, webId } from "./pod";
import { setupOffline as setup } from "./tasks-offline-fixtures";

const cacheKey = `suite.tasks.cache.v1.${webId}\u0000${storage}`;

it("replays a queued move through per-delivery instances that share the session's applied record", async () => {
  const f = await setup(false);
  // Registered the way offline-session.tsx does: a new instance for every delivery.
  f.outbox.registerDelegate(TASKS_REPLAY, async (delivery, ctx) => {
    const replay = new TasksOffline({
      ...f.offlineOptions,
      storage: undefined,
      online: () => true,
      onConfirm: f.offline.confirm,
      onSettled: f.offline.settled,
      baseEtag: f.offline.baseEtag,
      onApplied: f.offline.markApplied,
      wasApplied: f.offline.wasApplied,
    });
    return replay.replay(delivery, ctx);
  });
  const target = await f.cache.createProject("Home");
  if (!target) throw new Error("Missing target");
  await f.cache.loadTasks(target);
  const task = await f.cache.createTask(f.inbox, { title: "Travelling" });
  if (!task) throw new Error("Missing task");
  f.connect(false);
  const moved = await f.cache.moveTaskToProject(task, target);
  if (!moved) throw new Error("Missing moved task");
  f.connect(true);
  await f.adapter.reconnected();
  expect(f.outbox.pending()).toEqual([]);
  expect(f.pod.files.has(task.url)).toBe(false);
  expect((await f.remote.readTask(moved.url)).task.title).toBe("Travelling");
  expect(
    JSON.parse(f.offlineOptions.storage.getItem(cacheKey) ?? "{}").applied.length,
  ).toBeGreaterThan(0);
});

it("refuses to delete a project while offline before queueing anything", async () => {
  const f = await setup();
  const project = await f.cache.createProject("Doomed");
  if (!project) throw new Error("Missing project");
  await f.cache.loadTasks(project);
  await f.cache.createTask(project, { title: "Keep me" });
  f.connect(false);
  const mutations = f.pod.mutations().length;
  await expect(f.store.deleteProject(project)).rejects.toThrow("Reconnect to delete this project");
  expect(f.outbox.pending()).toEqual([]);
  f.connect(true);
  await f.adapter.reconnected();
  expect(f.pod.mutations()).toHaveLength(mutations);
});

it("clears one account's cache, and stale accounts' caches, without Tasks mounted", () => {
  const values = new Map<string, string>([
    [cacheKey, "{}"],
    [`suite.tasks.cache.v1.https://other.test/bob#me\u0000https://other.test/`, "{}"],
    [closingDeleteKey("https://other.test/bob#me", "https://other.test/"), "other"],
    ["unrelated", "keep"],
  ]);
  const store = {
    get length() {
      return values.size;
    },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
  purgeStaleTasksCaches([webId], store);
  expect([...values.keys()]).toEqual([cacheKey, "unrelated"]);
  values.set(closingDeleteKey(webId, storage), "mine");
  clearTasksCache(webId, storage, store);
  expect([...values.keys()]).toEqual(["unrelated"]);
});

it("keeps only the replay state of queued changes when an account's cache is purged (sst-3j3j)", () => {
  const bob = "https://other.test/bob#me";
  const bobKey = `suite.tasks.cache.v1.${bob}\u0000https://other.test/`;
  const record = (owner: string, extra: object) =>
    JSON.stringify({ webId: owner, documents: { "https://other.test/a.ttl": {} }, ...extra });
  const values = new Map<string, string>([
    [bobKey, record(bob, { validators: { "a\u0000local": '"1"' }, applied: ["q1"] })],
    [`${bobKey}\u0000archives`, "[]"],
    [`suite.tasks.cache.v1.${bob}\u0000https://other.test/two/`, record(bob, {})],
    [`suite.tasks.cache.v1.${bob}\u0000https://other.test/three/`, "not json"],
  ]);
  const store = {
    get length() {
      return values.size;
    },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
  purgeStaleTasksCaches([webId], store);
  expect([...values.keys()]).toEqual([bobKey]);
  expect(JSON.parse(values.get(bobKey) ?? "")).toEqual({
    webId: bob,
    documents: {},
    validators: { "a\u0000local": '"1"' },
    applied: ["q1"],
  });
  // Purging again leaves the kept state as it is.
  purgeStaleTasksCaches([webId], store);
  expect([...values.keys()]).toEqual([bobKey]);
  expect(replayStateOnly(JSON.stringify({ webId: bob, validators: null, applied: ["x"] }))).toBe(
    JSON.stringify({ webId: bob, documents: {}, validators: {}, applied: ["x"] }),
  );
  expect(replayStateOnly(JSON.stringify({ validators: { a: "b" } }))).toBeUndefined();
  expect(replayStateOnly(null)).toBeUndefined();
});

it("an offline refusal reads as itself, not as a transport failure (sst-3j3j)", () => {
  const refusal = new OfflineRefusal("Reconnect to change this project's nesting or saved views");
  expect(failureMessage(new ModelError(0, "https://pod.test/x", null, { cause: refusal }))).toBe(
    refusal.message,
  );
  expect(failureMessage(new ModelError(0, "https://pod.test/x"))).toBe(
    "That wasn't saved: your storage can't be reached. Try again when you're connected.",
  );
  // Never the request's own words, whatever the storage answered.
  for (const status of [401, 403, 404, 409, 410, 412, 418, 500, 507])
    expect(failureMessage(new ModelError(status, "https://pod.test/x"))).not.toContain("request");
  expect(failureMessage("nope")).toBe("Couldn't save your changes");
});

it("does not cache a document over the per-document cap and passes it through", async () => {
  const f = await setup();
  const task = await f.cache.createTask(f.inbox, { title: "Big" });
  if (!task) throw new Error("Missing task");
  const huge = `# ${"x".repeat(1024 * 1024 + 10)}\n${f.pod.files.get(task.url)?.body}`;
  f.pod.intercept = (request) =>
    request.url === task.url && request.method === "GET"
      ? new Response(huge, { headers: { "Content-Type": "text/turtle", ETag: '"big"' } })
      : undefined;
  const response = await f.offline.fetch(task.url);
  expect((await response.text()).length).toBe(huge.length);
  const stored = f.offlineOptions.storage.getItem(cacheKey) ?? "";
  expect(stored.length).toBeLessThan(huge.length);
  f.pod.intercept = undefined;
  f.connect(false);
  await expect(f.offline.fetch(task.url)).rejects.toThrow();
});

it("evicts cached children when their container answers 403", async () => {
  const f = await setup();
  const task = await f.cache.createTask(f.inbox, { title: "Shared" });
  if (!task) throw new Error("Missing task");
  const container = new URL(".", task.url).href;
  expect((await f.offline.fetch(task.url)).status).toBe(200);
  f.pod.intercept = (request) =>
    request.url === container ? new Response(null, { status: 403 }) : undefined;
  expect((await f.offline.fetch(container)).status).toBe(403);
  f.pod.intercept = undefined;
  f.connect(false);
  await expect(f.offline.fetch(task.url)).rejects.toThrow();
});

it("stops serving a local copy once its only queue entry has permanently failed", async () => {
  const f = await setup();
  const task = await f.cache.createTask(f.inbox, { title: "Original" });
  if (!task) throw new Error("Missing task");
  f.connect(false);
  await f.cache.updateTask(task, (value) => {
    value.title = "Local";
  });
  f.connect(true);
  f.pod.intercept = (request) =>
    request.url === task.url && request.method === "PUT"
      ? new Response(null, { status: 403 })
      : undefined;
  await f.adapter.reconnected();
  expect(f.outbox.pending().map((item) => item.status)).toEqual(["failed"]);
  f.pod.intercept = undefined;
  const response = await f.offline.fetch(task.url);
  expect(await response.text()).toContain("Original");
});

it("refuses to queue a tracker change to nesting that replay cannot merge", async () => {
  const f = await setup();
  const project = await f.cache.createProject("Child");
  if (!project) throw new Error("Missing project");
  const fresh = await f.store.readProject(project.url);
  f.connect(false);
  await expect(
    f.store.updateProject(fresh, (tracker) => {
      tracker.parent = `${storage}tasks/projects/inbox.ttl`;
    }),
  ).rejects.toMatchObject({ cause: { message: expect.stringContaining("Reconnect to change") } });
  expect(f.outbox.pending()).toEqual([]);
});

it("sends the confirmed pod ETag, not a replayed synthetic validator, on a direct write (int10 591-F13)", async () => {
  const url = `${storage}tasks/direct.ttl`;
  const sent: (string | null)[] = [];
  const offline = new TasksOffline({
    webId,
    storageUrl: storage,
    online: () => true,
    // Nothing is queued, so the write goes straight to the pod.
    outbox: () => ({ pending: () => [] }) as never,
    fetch: async (_input, init) => {
      sent.push(new Headers(init?.headers).get("If-Match"));
      return new Response(null, { status: 205, headers: { ETag: '"remote-2"' } });
    },
  });
  offline.confirm(url, '"tasks-offline-1"', '"remote-1"');
  const body = `<${url}#it> a <http://www.w3.org/2005/01/wf/flow#Task> ; <http://purl.org/dc/terms/title> "T" .`;
  const put = (etag: string) =>
    offline.fetch(url, {
      method: "PUT",
      headers: { "Content-Type": "text/turtle", "If-Match": etag },
      body,
    });
  await put('"tasks-offline-1"');
  await put('"remote-2"');
  expect(sent).toEqual(['"remote-1"', '"remote-2"']);
});

it("never queues an edit to a shared project in another pod (sst-l9od, int10 591-F8)", async () => {
  const f = await setup();
  const url = "https://pod.test/bob/tasks/shared.ttl";
  const dataset = createTask(url, { title: "Shared", state: "open" });
  f.pod.seed("https://pod.test/bob/tasks/", "");
  f.pod.seed(url, await serialize(dataset));
  const task = await f.store.readTask(`${url}#it`);
  // Online: the write goes straight to the other pod, never through this account's outbox.
  const saved = await f.store.updateTask(task, (value) => {
    value.title = "Shared, edited";
  });
  expect(f.outbox.pending()).toEqual([]);
  expect((await f.remote.readTask(`${url}#it`)).task.title).toBe("Shared, edited");
  // Offline: refused at once with a reason, not queued to fail permanently later.
  f.connect(false);
  await expect(
    f.store.updateTask(saved, (value) => {
      value.title = "Offline edit";
    }),
  ).rejects.toMatchObject({ cause: { message: expect.stringContaining("Reconnect to edit") } });
  expect(f.outbox.pending()).toEqual([]);
});

it("a cleared session keeps the replay state its queued changes need (sst-3j3j)", async () => {
  const f = await setup();
  const url = `${storage}tasks/x.ttl`;
  f.offline.confirm(url, '"tasks-offline-1"', '"7"');
  f.offline.markApplied("entry-1");
  f.offline.clear();
  await expect(f.offline.fetch(url)).rejects.toThrow("no longer active");
  const next = new TasksOffline(f.offlineOptions);
  expect(next.baseEtag(url, '"tasks-offline-1"')).toBe('"7"');
  expect(next.wasApplied("entry-1")).toBe(true);
  // Nothing to keep: the record goes.
  const empty = await setup();
  empty.offline.clear();
  expect(empty.offlineOptions.storage.getItem(cacheKey)).toBeNull();
});

it("drops the replay state (pod URLs, ETags) once no Tasks change is queued", async () => {
  const f = await setup(false);
  const url = `${storage}tasks/x.ttl`;
  f.offline.confirm(url, '"tasks-offline-1"', '"7"');
  const stop = f.offline.watchQueue(f.outbox);
  await f.outbox.ready;
  await new Promise((resolve) => setTimeout(resolve, 0));
  const record = () => JSON.parse(f.offlineOptions.storage.getItem(cacheKey) ?? "null");
  expect(record().queued).toBe(false);
  // A change queued offline marks the record; the replay state is then kept by a purge.
  f.connect(false);
  await f.cache.createTask(f.inbox, { title: "Queued" });
  await vi.waitFor(() => expect(record().queued).toBe(true));
  const kept = replayStateOnly(f.offlineOptions.storage.getItem(cacheKey));
  expect(JSON.parse(kept ?? "null")).toMatchObject({ queued: true, documents: {} });
  expect(replayStateOnly(kept ?? null)).toBe(kept);
  // Once nothing is queued, a purge (sign-out, stale account) drops the record entirely.
  for (const item of f.outbox.pending()) await f.outbox.discard(item.id);
  await vi.waitFor(() => expect(record().queued).toBe(false));
  expect(replayStateOnly(f.offlineOptions.storage.getItem(cacheKey))).toBeUndefined();
  purgeStaleTasksCaches([], {
    length: 1,
    key: () => cacheKey,
    ...f.offlineOptions.storage,
  });
  expect(f.offlineOptions.storage.getItem(cacheKey)).toBeNull();
  // A stopped watch ignores later changes; clearing with nothing queued keeps nothing.
  stop();
  f.connect(false);
  await f.cache.createTask(f.inbox, { title: "Unwatched" });
  expect(record().queued).toBe(false);
  f.offline.clear();
  expect(f.offlineOptions.storage.getItem(cacheKey)).toBeNull();
});

it("records the queue only once the outbox has been read", async () => {
  const f = await setup(false);
  const listeners: (() => void)[] = [];
  const ready = Promise.withResolvers<void>();
  const outbox = {
    ready: ready.promise,
    pending: () => f.outbox.pending(),
    on: (_event: string, listener: () => void) => {
      listeners.push(listener);
      return () => {};
    },
  } as unknown as typeof f.outbox;
  f.offline.confirm(`${storage}tasks/x.ttl`, '"l"', '"r"');
  f.offline.watchQueue(outbox);
  // A change before hydration says nothing about the stored queue.
  for (const listener of listeners) listener();
  expect(JSON.parse(f.offlineOptions.storage.getItem(cacheKey) ?? "null").queued).toBeUndefined();
  ready.reject(new Error("blocked"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  for (const listener of listeners) listener();
  expect(JSON.parse(f.offlineOptions.storage.getItem(cacheKey) ?? "null").queued).toBeUndefined();
  // Unknown queue: the replay state stays, as before.
  f.offline.clear();
  expect(f.offlineOptions.storage.getItem(cacheKey)).not.toBeNull();
});

it("a direct write updates the read cache, so offline never serves the old copy (int10 591-F6)", async () => {
  const f = await setup();
  const folder = `${storage}notes/`;
  const doc = `${folder}note.ttl`;
  const acl = `${folder}note.ttl.acl`;
  f.pod.seed(folder, `<${folder}> a <http://www.w3.org/ns/ldp#BasicContainer>.`);
  f.pod.seed(doc, `<${doc}> <http://purl.org/dc/terms/title> "Old".`);
  const turtle = { "Content-Type": "text/turtle", "If-None-Match": "*" };
  const update = (etag: string) => ({ "Content-Type": "text/turtle", "If-Match": etag });
  await f.offline.fetch(folder);
  await f.offline.fetch(doc);
  // Not a task: the write goes straight to the pod and the old copy is dropped.
  const body = `<${doc}> <http://purl.org/dc/terms/title> "New".`;
  expect((await f.offline.fetch(doc, { method: "PUT", headers: update('"1"'), body })).ok).toBe(
    true,
  );
  expect((await f.offline.fetch(acl, { method: "PUT", headers: turtle, body: "" })).ok).toBe(true);
  const fresh = `${folder}fresh.ttl`;
  await f.offline.fetch(fresh, { method: "PUT", headers: turtle, body });
  f.connect(false);
  await expect(f.offline.fetch(doc)).rejects.toThrow("Not available offline");
  const listed = await (await f.offline.fetch(folder)).text();
  expect(listed).toContain("fresh.ttl");
  expect(listed).not.toContain("note.ttl.acl");
  f.connect(true);
  expect(
    (await f.offline.fetch(doc, { method: "DELETE", headers: { "If-Match": '"2"' } })).ok,
  ).toBe(true);
  f.connect(false);
  expect((await f.offline.fetch(doc)).status).toBe(404);
  // A failed write, and a container write, leave the cache coherent too.
  f.connect(true);
  f.pod.intercept = (request) =>
    request.method === "PUT" && request.url === fresh
      ? new Response(null, { status: 500 })
      : undefined;
  expect((await f.offline.fetch(fresh, { method: "PUT", headers: turtle, body })).status).toBe(500);
  f.pod.intercept = undefined;
  const child = `${folder}child/`;
  await f.offline.fetch(child, { method: "PUT", headers: turtle, body: "" });
  f.offline.clear();
  await expect(f.offline.fetch(doc, { method: "DELETE" })).rejects.toThrow("no longer active");
});

it("a landed write is not reported failed when its cached listing cannot be updated", async () => {
  const f = await setup();
  const folder = `${storage}notes/`;
  const doc = `${folder}note.ttl`;
  f.pod.seed(folder, `<${folder}> a <http://www.w3.org/ns/ldp#BasicContainer>.`);
  await f.offline.fetch(folder);
  // A cached listing that no longer parses: the write still succeeds, and the listing is
  // dropped so the next read refetches it instead of serving a stale membership.
  const documents = (f.offline as unknown as { documents: Map<string, { body: string }> })
    .documents;
  const corrupt = () => {
    const listing = documents.get(folder);
    if (!listing) throw new Error("Expected a cached listing");
    documents.set(folder, { ...listing, body: "<unterminated" });
  };
  corrupt();
  const headers = { "Content-Type": "text/turtle", "If-None-Match": "*" };
  const body = `<${doc}> <http://purl.org/dc/terms/title> "New".`;
  expect((await f.offline.fetch(doc, { method: "PUT", headers, body })).ok).toBe(true);
  expect(f.pod.files.has(doc)).toBe(true);
  expect(documents.has(folder)).toBe(false);
  f.connect(false);
  await expect(f.offline.fetch(folder)).rejects.toThrow("Not available offline");
});

it("over the storage quota, still saves the replay state and this device's unsent documents (int10 591-F12)", async () => {
  const f = await setup();
  const values = new Map<string, string>();
  let limit = Number.POSITIVE_INFINITY;
  const storageArea = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (value.length > limit) throw new DOMException("Quota exceeded", "QuotaExceededError");
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
  const offline = new TasksOffline({ ...f.offlineOptions, storage: storageArea });
  const record = () => JSON.parse(values.get(cacheKey) ?? "null");
  const remote = `${storage}tasks/remote.ttl`;
  const body = await serialize(createTask(remote, { title: "Big".repeat(2000), state: "open" }));
  f.pod.seed(remote, body);
  await offline.fetch(remote);
  offline.flushReads();
  expect(Object.keys(record().documents)).toEqual([remote]);
  // A full quota: the cached read no longer fits, but this device's unsent document does.
  const documents = (offline as unknown as { documents: Map<string, unknown> }).documents;
  const local = `${storage}tasks/local.ttl`;
  documents.set(local, { body: "<#it> a <#Task>.", etag: '"tasks-offline-1"', local: true });
  limit = 1000;
  offline.confirm(`${storage}tasks/x.ttl`, '"tasks-offline-1"', '"7"');
  expect(record().validators).toEqual({ [`${storage}tasks/x.ttl\u0000"tasks-offline-1"`]: '"7"' });
  expect(Object.keys(record().documents)).toEqual([local]);
  // The local document no longer fits either: the replay state lands alone.
  documents.set(local, { body: "L".repeat(2000), etag: '"tasks-offline-2"', local: true });
  offline.confirm(`${storage}tasks/y.ttl`, '"tasks-offline-2"', '"8"');
  expect(Object.keys(record().validators)).toHaveLength(2);
  expect(record().documents).toEqual({});
  // Nothing fits at all: the save is skipped without throwing.
  limit = 0;
  expect(() => offline.markApplied("entry-1")).not.toThrow();
  expect(record().applied).toEqual([]);
});

it("saves the reads of a long list together, at the latest when the page goes away", async () => {
  const f = await setup();
  const setItem = vi.fn();
  const offline = new TasksOffline({
    ...f.offlineOptions,
    storage: { getItem: () => null, setItem, removeItem: vi.fn() },
  });
  const urls = Array.from({ length: 20 }, (_, index) => `${storage}tasks/read-${index}.ttl`);
  for (const url of urls)
    f.pod.seed(url, await serialize(createTask(url, { title: "Read", state: "open" })));
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    for (const url of urls) await offline.fetch(url);
    expect(setItem).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(setItem).toHaveBeenCalledOnce();
    const saved = JSON.parse(setItem.mock.calls[0]?.[1] as string).documents;
    expect(Object.keys(saved)).toEqual(urls);
    // Nothing is waiting: leaving the page writes nothing more.
    offline.flushReads();
    expect(setItem).toHaveBeenCalledOnce();
    await offline.fetch(urls[0] as string);
    offline.flushReads();
    expect(setItem).toHaveBeenCalledTimes(2);
    // Reads that wait when the account goes away are dropped with it.
    await offline.fetch(urls[0] as string);
    offline.clear();
    setItem.mockClear();
    vi.advanceTimersByTime(1000);
    expect(setItem).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

async function closedTasks(area?: Pick<Storage, "getItem" | "setItem" | "removeItem">) {
  const f = await setup();
  const values = area ?? (f.offlineOptions.storage as unknown as Storage);
  const offline = new TasksOffline({ ...f.offlineOptions, storage: values });
  const [first, late] = ["first", "late"].map((name) => `${storage}tasks/${name}.ttl`) as [
    string,
    string,
  ];
  for (const url of [first, late])
    f.pod.seed(url, await serialize(createTask(url, { title: "Private", state: "open" })));
  const close = offline.open();
  await offline.fetch(first);
  close();
  const documents = () => Object.keys(JSON.parse(values.getItem(cacheKey) ?? "{}").documents ?? {});
  return { offline, first, late, documents, values };
}

// It used to start a timer that nothing owned, which wrote the documents back after sign-out.
it("does not put documents back when a read lands after Tasks closed", async () => {
  const { offline, first, late, documents, values } = await closedTasks();
  expect(documents()).toContain(first);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const landing = offline.fetch(late);
    values.removeItem(cacheKey);
    await landing;
    vi.advanceTimersByTime(1000);
    expect(values.getItem(cacheKey)).toBeNull();
    // Replay state that a queued change needs is still kept, without documents.
    offline.confirm(first, '"tasks-offline-1"', '"7"');
    expect(documents()).toEqual([]);
    expect(values.getItem(cacheKey)).toContain("tasks-offline-1");
  } finally {
    vi.useRealTimers();
  }
});

it("saves a read that lands after Tasks closed at once while the account is still signed in", async () => {
  const { offline, first, late, documents, values } = await closedTasks();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await offline.fetch(late);
    expect(documents()).toEqual(expect.arrayContaining([first, late]));
    expect(vi.getTimerCount()).toBe(0);
    // Opened again after a purge, it saves as before.
    values.removeItem(cacheKey);
    const close = offline.open();
    await offline.fetch(late);
    close();
    expect(documents()).toContain(late);
  } finally {
    vi.useRealTimers();
  }
});

it("keeps working after Tasks closed when device storage is damaged or blocked", async () => {
  const setItem = vi.fn();
  const { offline, first } = await closedTasks({
    getItem: () => "{",
    setItem,
    removeItem: vi.fn(),
  });
  setItem.mockClear().mockImplementation(() => {
    throw new DOMException("Blocked", "SecurityError");
  });
  expect(() => offline.confirm(first, '"tasks-offline-1"', '"7"')).not.toThrow();
  expect(setItem).toHaveBeenCalledOnce();
  expect(setItem.mock.calls[0]?.[1]).not.toContain("Private");
});
