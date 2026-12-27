// AUTHORED-BY Codex GPT-6
import { createRequire } from "node:module";
import { StorageError } from "@jeswr/storage-client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RdfIO } from "../src/apps/tasks/lib/model/io";
import { TaskStore } from "../src/apps/tasks/lib/model/store";
import { createTask } from "../src/apps/tasks/lib/model/task";
import * as access from "../src/apps/tasks/state/access";
import {
  DELETE_ONLINE,
  failureMessage,
  OfflineTaskStore,
  TasksOffline,
} from "../src/apps/tasks/state/offline";
import { cacheKey, purgeCacheKey } from "../src/apps/tasks/state/offline-cache-key";
import { SavedDocuments } from "../src/apps/tasks/state/saved-documents";
import { TasksCache } from "../src/apps/tasks/state/tasks-cache";
import type { SuiteAccount } from "../src/shell/session/types";
import { combineOutboxes } from "../src/shell/sync/edit-context";
import { openEdits } from "../src/shell/sync/edit-session";
import { Pod, storage, webId } from "./tasks/pod";
import { setupOffline } from "./tasks/tasks-offline-fixtures";

vi.mock("../src/shell/session/accounts-provider", () => ({ useAccounts: vi.fn() }));

const { IDBFactory } = createRequire(
  new URL("../../../packages/solid-offline/package.json", import.meta.url),
)("fake-indexeddb") as { IDBFactory: new () => IDBFactory };
const alice: SuiteAccount = {
  webId,
  storageUrl: storage,
  id: "alice",
  name: "Alice",
  kind: "solid",
};
const open: ReturnType<typeof openEdits>[] = [];
beforeEach(() => vi.stubGlobal("indexedDB", new IDBFactory()));
afterEach(() => {
  for (const edits of open.splice(0)) edits.close();
  vi.unstubAllGlobals();
});

async function fixture() {
  const f = await setupOffline(false);
  const privacy = vi
    .spyOn(access, "ensurePrivateTasksAccess")
    .mockImplementation((_session, url, owner) => f.pod.ensurePrivateIndexAccess(url, owner));
  const original = await f.remote.createTask(f.inbox, { title: "Yesterday", state: "open" });
  let checked = false;
  let connected = true;
  const send = vi.fn(f.offlineOptions.fetch);
  const restore = async (account = alice) => {
    const queue = openEdits(account, send, () => checked);
    open.push(queue);
    await queue.outbox.ready;
    return queue;
  };
  const edits = await restore();
  const offline = new TasksOffline({
    ...f.offlineOptions,
    edits: true,
    online: () => connected,
    outbox: () => edits.outbox,
  });
  const stop = edits.followTasks(offline);
  const store = new TaskStore({ ...f.storeOptions, fetch: offline.fetch });
  const task = await store.readTask(original.url);
  const inbox = await store.readProject(f.inbox.url);
  await offline.fetch(new URL(".", original.url).href);
  connected = false;
  return {
    ...f,
    privacy,
    edits,
    restore,
    stop,
    send,
    offline,
    store,
    task,
    inbox,
    check() {
      checked = true;
    },
    goOffline() {
      connected = false;
    },
    reconnect() {
      connected = true;
    },
  };
}

it.each([
  "allowed",
  "tasks/",
  "tasks/projects/",
  "tasks/projects/inbox.ttl",
  "tasks/projects/inbox/",
])("holds the first task without a previous Inbox and verifies its privacy before sending (%s)", async (step) => {
  const f = await setupOffline(false);
  const pod = new Pod();
  let checked = false;
  const send = vi.fn(pod.fetch);
  const privacy = vi
    .spyOn(access, "ensurePrivateTasksAccess")
    .mockImplementation(async (session, url, owner) => {
      expect(session.storageUrl).toBe(storage);
      expect(session.webId).toBe(owner);
      return url !== storage + step && pod.ensurePrivateIndexAccess(url, owner);
    });
  const cold = async () => {
    const edits = openEdits(alice, send, () => checked);
    open.push(edits);
    await edits.outbox.ready;
    const offline = new TasksOffline({
      webId,
      storageUrl: storage,
      fetch: send,
      edits: true,
      online: () => false,
      outbox: () => edits.outbox,
    });
    const store = new OfflineTaskStore({ storage, webId, fetch: offline.fetch }, offline.online);
    const cache = new TasksCache(store, vi.fn(), webId);
    await cache.start();
    const [inbox] = cache.getSnapshot().projects;
    if (!inbox) throw new Error("No local Inbox");
    expect(inbox.tracker.title).toBe("Inbox");
    expect(inbox.etag).toBeNull();
    const items = await store.listTasks(inbox.tracker.stateStore as string);
    return { edits, inbox, store, items };
  };
  const first = await cold();
  expect(first.items).toEqual([]);
  const task = await first.store.createTask(first.inbox, { title: "Pick mint", state: "open" });
  first.edits.close();
  const reopened = await cold();
  expect(reopened.items.map(({ task }) => task.title)).toEqual(["Pick mint"]);
  expect(send).not.toHaveBeenCalled();
  expect(privacy).not.toHaveBeenCalled();
  checked = true;
  reopened.edits.connect(f.raw);
  await reopened.edits.adapter.reconnected();
  if (step !== "allowed") {
    expect(pod.files.has(task.url)).toBe(false);
    expect(pod.requests.some((request) => request.body.includes("Pick mint"))).toBe(false);
    expect(reopened.edits.outbox.pending()).toMatchObject([{ status: "failed" }]);
    privacy.mockImplementation((_session, url, owner) => pod.ensurePrivateIndexAccess(url, owner));
    await reopened.edits.adapter.retryAll();
  }
  expect(reopened.edits.outbox.pending()).toEqual([]);
  expect(pod.privatePolicies.has(`${storage}tasks/projects/inbox/`)).toBe(true);
  expect(pod.mutations().filter((r) => r.url === task.url)).toHaveLength(1);
  expect(
    (await new TaskStore({ webId, storage, fetch: pod.fetch }).readTask(task.url)).task.title,
  ).toBe("Pick mint");
});

it("keeps edits through a cold unchecked start and sends only the matching person's pod in order", async () => {
  const f = await fixture();
  const first = await f.store.updateTask(f.task, (item) => {
    item.title = "Today";
  });
  await f.store.updateTask(first, (item) => {
    item.title = "Tomorrow";
  });
  const queue = f.edits.outbox;
  expect(queue.pending()).toHaveLength(2);
  f.stop();
  f.edits.close();
  for (const account of [
    { ...alice, storageUrl: "https://pod.test/other/" },
    { ...alice, webId: "https://pod.test/other/profile#me" },
  ]) {
    const other = await f.restore(account);
    expect(other.outbox.pending()).toEqual([]);
    other.close();
  }
  const again = await f.restore();
  again.connect(f.raw);
  await again.adapter.reconnected();
  expect(f.send).not.toHaveBeenCalled();
  expect(again.outbox.pending()).toHaveLength(2);
  f.check();
  again.connect(f.raw);
  await again.adapter.reconnected();
  expect(again.outbox.pending()).toEqual([]);
  expect((await f.remote.readTask(f.task.url)).task.title).toBe("Tomorrow");
  expect(f.send.mock.calls.filter(([, options]) => options?.method === "PUT")).toHaveLength(2);
});

it("recovers the latest typed version and the task listing when the read cache missed a save", async () => {
  const f = await fixture();
  const folder = new URL(".", f.task.url).href;
  f.offline.flushReads();
  // Keep just the last connected copy, as when the device runs out of room for a second copy.
  const space = f.offlineOptions.storage;
  const write = vi.spyOn(space, "setItem").mockImplementation(() => {
    throw new Error("Full");
  });
  const created = await f.store.createTask(f.inbox, { title: "Buy oats", state: "open" });
  const renamed = await f.store.updateTask(created, (task) => {
    task.title = "Buy rolled oats";
  });
  f.stop();
  f.edits.close();
  write.mockRestore();
  const again = await f.restore();
  const cold = new TasksOffline({
    ...f.offlineOptions,
    edits: true,
    online: () => false,
    outbox: () => again.outbox,
  });
  const store = new TaskStore({ ...f.storeOptions, fetch: cold.fetch });
  const tasks = await store.listTasks(folder);
  const restored = tasks.find((task) => task.url === created.url);
  expect(restored?.task.title).toBe("Buy rolled oats");
  expect(restored?.etag).toBe(renamed.etag);
  if (!restored) throw new Error("Missing queued task");
  await store.updateTask(restored, (task) => {
    task.title = "Buy a bag of rolled oats";
  });
  expect(again.outbox.pending()).toHaveLength(3);
  f.check();
  again.connect(f.raw);
  await again.adapter.reconnected();
  expect(again.outbox.pending()).toEqual([]);
  expect((await f.remote.readTask(created.url)).task.title).toBe("Buy a bag of rolled oats");
});

it.each([
  ["task", 401, "success"],
  ["folder", 403, "success"],
  ["tracker", 403, "network"],
] as const)("a late %s read refused with %s wins over an older %s", async (scope, status, outcome) => {
  const f = await fixture();
  const url = f.task.url;
  const denied = scope === "task" ? url : scope === "folder" ? new URL(".", url).href : f.inbox.url;
  f.reconnect();
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let first = true;
  f.pod.intercept = async (request) => {
    if (request.url === url && first) {
      first = false;
      entered.resolve();
      await release.promise;
      if (outcome === "network") throw new TypeError("Offline");
    } else if (request.url === denied) return new Response(null, { status });
  };
  const earlier = f.offline.fetch(url);
  await entered.promise;
  expect((await f.offline.fetch(denied)).status).toBe(status);
  release.resolve();
  expect((await earlier).status).toBe(status);
  f.offline.flushReads();
  f.goOffline();
  await expect(f.offline.fetch(url)).rejects.toThrow();
  f.pod.intercept = undefined;
  f.reconnect();
  expect(await (await f.offline.fetch(url)).text()).toContain("Yesterday");
});

it("drops a pending folder member and an outstanding task body on sign-out", async () => {
  const f = await fixture();
  f.reconnect();
  const url = f.task.url;
  const release = Promise.withResolvers<void>();
  const opened = Promise.withResolvers<void>();
  f.pod.intercept = async () => {
    opened.resolve();
    await release.promise;
    return undefined;
  };
  const reading = f.offline.fetch(url);
  await opened.promise;
  expect(f.offline.keepMember(url, 1)).toBe(true);
  const cached = f.offline.savedMember(url, 1);
  f.offline.clear();
  release.resolve();
  expect(await cached).toBeUndefined();
  expect((await reading).status).toBe(401);
});

it("keeps both tasks in a cached folder when two writes finish together", async () => {
  const f = await fixture();
  const folder = new URL(".", f.task.url).href;
  const first = await f.remote.createTask(f.inbox, { title: "First", state: "open" });
  const second = await f.remote.createTask(f.inbox, { title: "Second", state: "open" });
  await Promise.all([f.offline.settled(first.url, first), f.offline.settled(second.url, second)]);
  const tasks = await f.store.listTasks(folder);
  expect(tasks.map(({ task }) => task.title).sort()).toEqual(["First", "Second", "Yesterday"]);
});

it("doesn't repopulate a cleared cache when a background send finishes", async () => {
  const f = await fixture();
  const key = cacheKey(webId, storage);
  const device = f.offlineOptions.storage;
  vi.stubGlobal("localStorage", device);
  await f.store.updateTask(f.task, (task) => {
    task.title = "Private revision";
  });
  f.stop();
  expect(device.getItem(key)).toContain("Yesterday");
  f.pod.intercept = ({ url, method }) => {
    if (url === f.task.url && method === "PUT") purgeCacheKey(device, key);
    return undefined;
  };
  f.check();
  await f.edits.outbox.replay(f.raw);
  expect(f.edits.outbox.pending()).toEqual([]);
  expect((await f.remote.readTask(f.task.url)).task.title).toBe("Private revision");
  expect(JSON.parse(device.getItem(key) ?? "{}").documents).toEqual({});
});

it("includes waiting tasks in the cached folder after a failed connection", async () => {
  const f = await fixture();
  const folder = new URL(".", f.task.url).href;
  await f.store.createTask(f.inbox, { title: "On my phone", state: "open" });
  f.reconnect();
  f.connect(false);
  const items = await f.store.listTasks(folder);
  expect(items.map(({ task }) => task.title).sort()).toEqual(["On my phone", "Yesterday"]);
});

it.each(["create", "edit"])("doesn't show a discarded %s on an offline reopen", async (op) => {
  const f = await fixture();
  const title = "On my phone";
  const entry =
    op === "create"
      ? await f.store.createTask(f.inbox, { title, state: "open" })
      : await f.store.updateTask(f.task, (task) => {
          task.title = title;
        });
  f.privacy.mockResolvedValue(false);
  f.check();
  f.edits.connect(f.raw);
  await f.edits.adapter.reconnected();
  const [failed] = f.edits.outbox.pending();
  if (failed?.status !== "failed") throw new Error("Expected a failed edit");
  f.send.mockClear();
  expect((await f.edits.review(failed.id)).mine).toContain(title);
  expect(f.send).not.toHaveBeenCalled();
  const folder = new URL(".", entry.url).href;
  expect((await f.store.listTasks(folder)).map(({ task }) => task.title)).toContain(title);
  await f.edits.outbox.discard(failed.id);
  for (const client of [
    f.offline,
    new TasksOffline({
      ...f.offlineOptions,
      edits: true,
      online: () => false,
      outbox: () => f.edits.outbox,
    }),
  ]) {
    const store = new TaskStore({ ...f.storeOptions, fetch: client.fetch });
    expect((await store.listTasks(folder)).map(({ task }) => task.title)).toEqual(["Yesterday"]);
  }
});

it("refuses a permanent deletion before sending and after a lost connection, including during Undo", async () => {
  const f = await fixture();
  const url = f.task.url;
  const remove = () =>
    f.offline.fetch(url, { method: "DELETE", headers: { "If-Match": f.task.etag as string } });
  await expect(remove()).rejects.toThrow(DELETE_ONLINE);
  await expect(f.offline.fetch(`${url}.acl`, { method: "PUT" })).rejects.toThrow("Reconnect");
  await expect(f.offline.fetch(url, { method: "PATCH" })).rejects.toThrow("Reconnect");
  f.reconnect();
  f.connect(false);
  await expect(remove()).rejects.toThrow(DELETE_ONLINE);
  expect(f.edits.outbox.pending()).toEqual([]);
  expect((await f.remote.readTask(url)).task.title).toBe("Yesterday");
});

it.each([
  "reserve",
  "task",
  "folder policy",
  "folder",
  "project policy",
  "project",
] as const)("never sends a project deletion later when the connection drops at %s", async (step) => {
  const f = await fixture();
  f.reconnect();
  const project = await f.remote.createProject("Summer");
  const task = await f.remote.createTask(project, { title: "Plant herbs", state: "open" });
  const folder = new URL(".", task.url).href;
  // Presence suffices for the store's conditional removal of an auxiliary document.
  f.pod.seed(`${folder}.acl`, "");
  f.pod.seed(`${project.url}.acl`, "");
  const targets = {
    reserve: project.url,
    task: task.url,
    folder,
    project: project.url,
    "folder policy": `${folder}.acl`,
    "project policy": `${project.url}.acl`,
  };
  let lost = false;
  f.pod.intercept = ({ method, url }) => {
    if (url === targets[step] && method === (step === "reserve" ? "PUT" : "DELETE")) {
      lost = true;
      throw new TypeError("Offline");
    }
    return undefined;
  };
  await expect(f.store.deleteProject(project)).rejects.toThrow();
  expect(lost).toBe(true);
  expect(f.pod.files.has(targets[step])).toBe(true);
  expect(f.edits.outbox.pending()).toEqual([]);
  const writes = f.pod.mutations().length;
  f.pod.intercept = undefined;
  f.check();
  f.edits.connect(f.raw);
  await f.edits.adapter.reconnected();
  expect(f.pod.mutations()).toHaveLength(writes);
  expect(f.pod.files.has(project.url)).toBe(true);
});

it("keeps a conflict visible across closing Tasks, and directs a choice to the right queue", async () => {
  const f = await fixture();
  await f.store.updateTask(f.task, (item) => {
    item.title = "Device";
  });
  await f.remote.updateTask(f.task, (item) => {
    item.title = "Another window";
  });
  const sheet = combineOutboxes(f.adapter, f.edits.adapter);
  const changed = vi.fn();
  const unsubscribe = sheet.subscribe(changed);
  const snapshot = sheet.getSnapshot();
  expect(snapshot).toBe(sheet.getSnapshot());
  expect(snapshot.pending).toHaveLength(1);
  f.stop();
  f.check();
  f.edits.connect(f.raw);
  await sheet.reconnected();
  expect(changed).toHaveBeenCalled();
  expect((await f.remote.readTask(f.task.url)).task.title).toBe("Another window");
  const [conflict] = sheet.getSnapshot().conflicts;
  if (!conflict) throw new Error("Missing conflict");
  await sheet.resolve(conflict.id, "theirs");
  expect(sheet.getSnapshot().conflicts).toEqual([]);
  expect(sheet.getSnapshot().pending).toEqual([]);
  expect(sheet.getSnapshot().lastSyncedAt).toBeInstanceOf(Date);
  unsubscribe();
});

it("never falls through to a raw write when a stored guard is absent", async () => {
  const f = await fixture();
  f.check();
  f.edits.connect(f.raw);
  const write = vi.spyOn(f.raw, "write");
  for (const url of [f.task.url, `${storage}journal/private.ttl`]) {
    await f.edits.outbox.enqueue({ op: "write", url, body: "{}" });
  }
  await f.edits.adapter.reconnected();
  expect(f.edits.outbox.pending().map((item) => item.blocked)).toEqual([
    "guard-required",
    "guard-required",
  ]);
  expect(write).not.toHaveBeenCalled();
  expect(f.send).not.toHaveBeenCalled();
});

it("keeps task contents off the shell sheet and waits for the connection even after verification", async () => {
  const f = await fixture();
  vi.stubGlobal("navigator", { onLine: false });
  await f.store.updateTask(f.task, (item) => {
    item.title = "Personal details";
  });
  const status = f.edits.adapter.getSnapshot();
  expect(status.pending).toMatchObject([{ label: "Task" }]);
  expect(JSON.stringify(status)).not.toContain("Personal details");
  f.check();
  f.edits.connect(f.raw);
  await f.edits.adapter.reconnected();
  expect(f.send).not.toHaveBeenCalled();
  expect(f.edits.outbox.pending()).toHaveLength(1);
  vi.stubGlobal("navigator", { onLine: true });
  await f.edits.adapter.reconnected();
  expect(f.edits.outbox.pending()).toEqual([]);
  expect((await f.remote.readTask(f.task.url)).task.title).toBe("Personal details");
});

it("doesn't turn unfinished first-use registration into an extra offline project edit", async () => {
  const f = await fixture();
  const pod = new Pod();
  let connected = true;
  const offline = new TasksOffline({
    ...f.offlineOptions,
    storage: undefined,
    online: () => connected,
    edits: true,
    outbox: () => f.edits.outbox,
    fetch: async (input, init) => {
      const response = await pod.fetch(input, init);
      if (response.ok && String(input).endsWith("/inbox.ttl") && (init?.method ?? "GET") === "GET")
        connected = false;
      return response;
    },
  });
  const store = new TaskStore({
    ...f.storeOptions,
    fetch: offline.fetch,
    ensurePrivateTasksAccess: pod.ensurePrivateIndexAccess,
  });
  let registration: Promise<unknown> | undefined;
  const inbox = await store.bootstrapInbox((later) => {
    registration = later;
  });
  expect(registration).toBeDefined();
  await expect(registration).rejects.toThrow();
  expect(connected).toBe(false);
  expect(f.edits.outbox.pending()).toEqual([]);
  await store.createTask(inbox, { title: "Bring lunch", state: "open" });
  expect(f.edits.outbox.pending()).toMatchObject([{ label: "Task", op: "create" }]);
});

it("never queues a membership change, including when a connected request loses its answer", async () => {
  const f = await fixture();
  const members = f.inbox.tracker.groupMembers;
  const change = () =>
    f.store
      .updateProject(f.inbox, (tracker) =>
        tracker.setGroupMembers([...members, "https://pod.test/other#me"]),
      )
      .catch(failureMessage);
  await expect(change()).resolves.toBe("Reconnect to change who can use this project");
  f.reconnect();
  f.connect(false);
  await expect(change()).resolves.toBe("Reconnect to change who can use this project");
  expect(f.edits.outbox.pending()).toEqual([]);
  expect((await f.remote.readProject(f.inbox.url)).tracker.groupMembers).toEqual(members);
});

it("requires a new choice if the task changes after the versions were shown", async () => {
  const f = await fixture();
  await f.store.updateTask(f.task, (item) => {
    item.title = "My change";
  });
  const second = await f.remote.updateTask(f.task, (item) => {
    item.title = "First pod change";
  });
  f.check();
  f.edits.connect(f.raw);
  await f.edits.adapter.reconnected();
  const conflict = f.edits.outbox.conflicts()[0];
  if (!conflict) throw new Error("Expected a task conflict");
  const { id } = conflict;
  const initial = await f.edits.review(id);
  expect(initial.mine).toContain("My change");
  expect(initial.theirs).toContain("First pod change");
  expect(initial.canCopy).toBe(true);
  await f.remote.updateTask(second, (item) => {
    item.title = "Another edit";
  });
  await expect(f.edits.choose(id, "theirs", initial)).rejects.toThrow("changed again");
  expect(f.edits.outbox.conflicts()).toHaveLength(1);
  await expect(f.edits.choose(id, "mine", initial)).rejects.toThrow("changed again");
  expect((await f.remote.readTask(f.task.url)).task.title).toBe("Another edit");
  const next = await f.edits.review(id);
  expect(next.theirs).toContain("Another edit");
  await f.edits.choose(id, "mine", next);
  expect((await f.remote.readTask(f.task.url)).task.title).toBe("My change");
  expect(f.edits.outbox.pending()).toEqual([]);
});

it("keeps the local change if a missing task comes back or can't be checked again", async () => {
  const f = await fixture();
  await f.store.updateTask(f.task, (item) => {
    item.title = "Keep this text";
  });
  await f.remote.deleteTask(f.task);
  f.check();
  f.edits.connect(f.raw);
  await f.edits.adapter.reconnected();
  const conflict = f.edits.outbox.conflicts()[0];
  if (!conflict) throw new Error("Missing conflict");
  const failure = (code: "not-found" | "forbidden" | "network") =>
    new StorageError(code, { url: f.task.url, method: "HEAD" });
  const head = vi.mocked(f.raw.head);
  head.mockRejectedValueOnce(failure("forbidden"));
  const unknown = await f.edits.review(conflict.id);
  expect(unknown.mine).toContain("Keep this text");
  expect(unknown.missing).not.toBe(true);
  await expect(f.edits.choose(conflict.id, "theirs", unknown)).rejects.toThrow();
  head.mockRejectedValueOnce(failure("not-found"));
  const missing = await f.edits.review(conflict.id);
  expect(missing.missing).toBe(true);
  expect(missing.theirs).toBeUndefined();
  await expect(f.edits.choose(conflict.id, "mine", missing)).rejects.toThrow();
  head.mockRejectedValueOnce(failure("network"));
  await expect(f.edits.choose(conflict.id, "theirs", missing)).rejects.toThrow();
  head.mockResolvedValueOnce({ url: f.task.url, etag: '"recreated"' } as Awaited<
    ReturnType<typeof head>
  >);
  await expect(f.edits.choose(conflict.id, "theirs", missing)).rejects.toThrow("changed again");
  expect(f.edits.outbox.pending()).toHaveLength(1);
  head.mockRejectedValueOnce(failure("not-found"));
  await f.edits.choose(conflict.id, "theirs", missing);
  expect(f.edits.outbox.pending()).toEqual([]);
  expect(
    f.send.mock.calls.filter(([, options]) => ["DELETE", "PUT"].includes(options?.method ?? "")),
  ).toEqual([]);
});

it("can keep just the version reviewed in the pod without a new write", async () => {
  const f = await fixture();
  await f.store.updateTask(f.task, (item) => {
    item.priority = "low";
  });
  await f.remote.updateTask(f.task, (item) => {
    item.priority = "high";
  });
  f.check();
  f.edits.connect(f.raw);
  await f.edits.adapter.reconnected();
  const conflict = f.edits.outbox.conflicts()[0];
  if (!conflict) throw new Error("Missing conflict");
  const versions = await f.edits.review(conflict.id);
  expect(versions.mine).toContain("Priority is low");
  expect(versions.theirs).toContain("Priority is high");
  await f.edits.choose(conflict.id, "theirs", versions);
  expect(f.edits.outbox.pending()).toEqual([]);
  expect((await f.remote.readTask(f.task.url)).task.priority).toBe("high");
});

it.each([
  ["mine", null],
  ["theirs", 'W/"weak"'],
] as const)("can keep %s when HEAD lacks a strong version but the reviewed GET has one", async (choice, headTag) => {
  const f = await fixture();
  await f.store.updateTask(f.task, (item) => {
    item.title = "Mine";
  });
  await f.remote.updateTask(f.task, (item) => {
    item.title = "Theirs";
  });
  f.check();
  f.edits.connect(f.raw);
  await f.edits.adapter.reconnected();
  const conflict = f.edits.outbox.conflicts()[0];
  if (!conflict) throw new Error("Missing task conflict");
  const review = await f.edits.review(conflict.id);
  const head = vi.mocked(f.raw.head);
  const details = await head(f.task.url);
  head.mockResolvedValue({ ...details, etag: headTag });
  const cancel = vi.fn();
  const read = vi.spyOn(f.raw, "read").mockImplementation(async (url, options) => {
    expect(options?.revalidate).toBe(true);
    const response = await f.pod.fetch(url);
    return {
      ...details,
      status: 200,
      etag: response.headers.get("ETag"),
      body: new ReadableStream({ cancel }),
    };
  });
  read.mockRejectedValueOnce(new StorageError("forbidden", { url: f.task.url, method: "GET" }));
  await expect(f.edits.choose(conflict.id, choice, review)).rejects.toThrow();
  for (const invalid of [
    { url: f.inbox.url, status: 200, etag: review.etag ?? null },
    { status: 206, etag: review.etag ?? null },
    { status: 200, etag: 'W/"weak"' },
    { status: 200, etag: null },
  ] as const) {
    read.mockResolvedValueOnce({ ...details, ...invalid, body: null });
    await expect(f.edits.choose(conflict.id, choice, review)).rejects.toThrow();
  }
  read.mockResolvedValueOnce({ ...details, status: 200, etag: '"another"', body: null });
  await expect(f.edits.choose(conflict.id, choice, review)).rejects.toThrow("changed again");
  expect(f.edits.outbox.conflicts()).toHaveLength(1);
  expect((await f.remote.readTask(f.task.url)).task.title).toBe("Theirs");
  await f.edits.choose(conflict.id, choice, review);
  expect(f.edits.outbox.pending()).toEqual([]);
  expect((await f.remote.readTask(f.task.url)).task.title).toBe(
    choice === "mine" ? "Mine" : "Theirs",
  );
  expect(cancel).toHaveBeenCalledOnce();
});

it.each([
  "compare",
  "keep theirs",
])("releases %s if the server never finishes the read", async (step) => {
  const f = await fixture();
  await f.store.updateTask(f.task, (item) => {
    item.title = "The words on this device";
  });
  await f.remote.updateTask(f.task, (item) => {
    item.title = "The words elsewhere";
  });
  f.check();
  f.edits.connect(f.raw);
  await f.edits.adapter.reconnected();
  const conflict = f.edits.outbox.conflicts()[0];
  if (!conflict) throw new Error("Missing task conflict");
  const reviewed = await f.edits.review(conflict.id);
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let requestSignal: AbortSignal | null | undefined;
  if (step === "compare") {
    f.send.mockImplementationOnce(async (input, init) => {
      requestSignal = init?.signal;
      entered.resolve();
      await release.promise;
      return f.pod.fetch(input, init);
    });
  } else {
    const head = await f.raw.head(f.task.url);
    vi.mocked(f.raw.head).mockImplementationOnce(async (_, options) => {
      requestSignal = options?.signal;
      entered.resolve();
      await release.promise;
      return head;
    });
  }
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const decision = (
    step === "compare"
      ? f.edits.review(conflict.id)
      : f.edits.choose(conflict.id, "theirs", reviewed)
  ).catch(() => "failed");
  try {
    await entered.promise;
    await vi.advanceTimersByTimeAsync(60_000);
    const outcome = await Promise.race([decision, Promise.resolve("still pending")]);
    if (step === "compare") {
      expect(outcome).toMatchObject({
        mine: expect.stringContaining("The words on this device"),
        theirs: undefined,
      });
    } else expect(outcome).toBe("failed");
    expect(requestSignal?.aborted).toBe(true);
  } finally {
    vi.useRealTimers();
    release.resolve();
    await decision;
  }
  expect(f.edits.outbox.conflicts()).toHaveLength(1);
  const fresh = await f.edits.review(conflict.id);
  expect(fresh.theirs).toContain("The words elsewhere");
  await f.edits.choose(conflict.id, "theirs", fresh);
  expect(f.edits.outbox.pending()).toEqual([]);
});

it("does not turn a pending Keep theirs choice into permission to overwrite", async () => {
  const f = await fixture();
  await f.store.updateTask(f.task, (item) => {
    item.title = "Mine";
  });
  await f.remote.updateTask(f.task, (item) => {
    item.title = "Theirs";
  });
  f.check();
  f.edits.connect(f.raw);
  await f.edits.adapter.reconnected();
  const conflict = f.edits.outbox.conflicts()[0];
  if (!conflict) throw new Error("Missing task conflict");
  const review = await f.edits.review(conflict.id);
  const current = await f.raw.head(f.task.url);
  const hold = Promise.withResolvers<typeof current>();
  vi.mocked(f.raw.head).mockReturnValueOnce(hold.promise);
  const keep = f.edits.choose(conflict.id, "theirs", review);
  try {
    await expect(f.edits.outbox.resolve(conflict.id, "mine")).rejects.toThrow();
  } finally {
    hold.resolve(current);
    await keep;
  }
  expect((await f.remote.readTask(f.task.url)).task.title).toBe("Theirs");
});

it("checks the version once more between the conflict check and the write", async () => {
  const f = await fixture();
  await f.store.updateTask(f.task, (item) => {
    item.title = "Mine";
  });
  const second = await f.remote.updateTask(f.task, (item) => {
    item.title = "Current";
  });
  f.check();
  f.edits.connect(f.raw);
  await f.edits.adapter.reconnected();
  const conflict = f.edits.outbox.conflicts()[0];
  if (!conflict) throw new Error("Missing task conflict");
  const review = await f.edits.review(conflict.id);
  const head = f.raw.head.bind(f.raw);
  // The model reads after HEAD to reapply the fields that actually changed.
  let changed = false;
  f.raw.head = async (...args) => {
    const result = await head(...args);
    await f.remote.updateTask(second, (item) => {
      item.title = "Latest";
    });
    changed = true;
    return result;
  };
  await expect(f.edits.choose(conflict.id, "mine", review)).rejects.toThrow();
  expect(changed).toBe(true);
  expect((await f.remote.readTask(f.task.url)).task.title).toBe("Latest");
  expect(f.edits.outbox.conflicts()).toHaveLength(1);
});

it.each([
  null,
  'W/"old"',
])("offers to copy a task if replay reads %s instead of a safe version", async (etag) => {
  const f = await fixture();
  await f.store.updateTask(f.task, (item) => {
    item.title = "Saved on the train";
  });
  const file = f.pod.files.get(f.task.url);
  if (!file) throw new Error("Missing task");
  file.etag = etag;
  const before = f.pod.mutations().length;
  f.check();
  f.edits.connect(f.raw);
  await f.edits.adapter.reconnected();
  expect(f.pod.mutations()).toHaveLength(before);
  expect(f.edits.outbox.conflicts()).toHaveLength(1);
  const conflict = f.edits.outbox.conflicts()[0];
  if (!conflict) throw new Error("No task conflict");
  const review = await f.edits.review(conflict.id);
  expect(review.mine).toContain("Saved on the train");
  await expect(f.edits.choose(conflict.id, "mine", review)).rejects.toThrow();
  await f.edits.choose(conflict.id, "both", review);
  expect(f.edits.outbox.pending()).toEqual([]);
  const [copy] = f.pod.mutations().slice(before);
  expect(copy?.headers.get("If-None-Match")).toBe("*");
  expect(copy?.body).toContain("Saved on the train");
  expect((await f.remote.readTask(f.task.url)).task.title).toBe("Yesterday");
});

it.each([
  "weak",
  "absent",
])("uses the matching read-back for a second task edit after a %s PUT version", async (version) => {
  const f = await fixture();
  f.reconnect();
  const store = new TaskStore({
    ...f.storeOptions,
    fetch: async (input, init) => {
      const result = await f.offline.fetch(input, init);
      if (init?.method === "PUT") {
        if (version === "weak") result.headers.set("ETag", 'W/"weak"');
        else result.headers.delete("ETag");
      }
      return result;
    },
  });
  const first = await store.updateTask(f.task, (item) => {
    item.title = "Saved";
  });
  await store.updateTask(first, (item) => {
    item.title = "Saved again";
  });
  expect((await f.remote.readTask(f.task.url)).task.title).toBe("Saved again");
});

it("doesn't send an uncached source DELETE ahead of a queued move", async () => {
  const f = await fixture();
  const source = await f.remote.createTask(f.inbox, { title: "Only copy", state: "open" });
  const target = new URL("destination.ttl", source.url).href;
  const ordered = f.offline.ordered();
  ordered.start();
  const io = new RdfIO(ordered.fetch);
  await io.write(target, createTask(target, { title: "Only copy", state: "open" }), {
    create: true,
  });
  expect(f.edits.outbox.pending()).toMatchObject([{ op: "create" }]);
  f.reconnect();
  await expect(io.remove(source.url, source.etag)).rejects.toThrow();
  expect(f.pod.files.has(source.url)).toBe(true);
  expect(f.pod.files.has(target)).toBe(false);
});

it("keeps a replayed move in the offline listings after a PUT without a version", async () => {
  const f = await fixture();
  const target = await f.remote.createProject("House");
  const store = new OfflineTaskStore(
    { ...f.storeOptions, fetch: f.offline.fetch },
    f.offline.online,
    f.offline.ordered,
  );
  f.reconnect();
  await store.listProjects();
  const folder = target.tracker.stateStore as string;
  await store.listTasks(folder);
  f.goOffline();
  const moved = await store.moveTaskToProject(f.task, f.inbox, target);
  f.pod.omitPutEtags = true;
  f.check();
  f.edits.connect(f.raw);
  await f.edits.adapter.reconnected();
  expect(f.edits.outbox.pending()).toEqual([]);
  expect(f.pod.files.has(f.task.url)).toBe(false);
  expect((await store.listTasks(folder)).map((row) => row.url)).toEqual([moved.url]);
  expect(await store.listTasks(new URL(".", f.task.url).href)).toEqual([]);
});

it("doesn't lend a merged task's validator to the older device document", async () => {
  const f = await fixture();
  const local = await f.store.updateTask(f.task, (item) => {
    item.priority = "high";
  });
  await f.remote.updateTask(f.task, (item) => {
    item.description = "Instructions added from the laptop";
  });
  f.check();
  f.reconnect();
  f.edits.connect(f.raw);
  await f.edits.adapter.reconnected();
  expect((await f.remote.readTask(f.task.url)).task.description).toBe(
    "Instructions added from the laptop",
  );
  // The refreshed listing hasn't arrived. Another edit still starts with the offline task.
  await f.store.updateTask(local, (item) => {
    item.title = "Tomorrow";
  });
  await f.edits.adapter.reconnected();
  expect(f.edits.outbox.pending()).toEqual([]);
  expect((await f.remote.readTask(f.task.url)).task).toMatchObject({
    title: "Tomorrow",
    description: "Instructions added from the laptop",
    priority: "high",
  });
});

it("doesn't delete a merged source when the offline move copied an older task", async () => {
  const f = await fixture();
  const target = await f.remote.createProject("House");
  f.reconnect();
  let online = true;
  const offline = new TasksOffline({
    ...f.offlineOptions,
    edits: true,
    online: () => online,
    outbox: () => f.edits.outbox,
  });
  const store = new OfflineTaskStore(
    { ...f.storeOptions, fetch: offline.fetch },
    offline.online,
    offline.ordered,
  );
  f.edits.followTasks(offline);
  await store.listProjects();
  await store.listTasks(target.tracker.stateStore as string);
  await store.listTasks(f.inbox.tracker.stateStore as string);
  online = false;
  const edited = await store.updateTask(f.task, (task) => {
    task.priority = "high";
  });
  const moved = await store.moveTaskToProject(edited, f.inbox, target);
  await f.remote.updateTask(f.task, (item) => {
    item.description = "New information";
  });
  f.check();
  f.edits.connect(f.raw);
  await f.edits.adapter.reconnected();
  expect((await f.remote.readTask(moved.url)).task.priority).toBe("high");
  expect(f.pod.files.has(f.task.url)).toBe(true);
  expect((await f.remote.readTask(f.task.url)).task.description).toBe("New information");
  expect(f.edits.outbox.conflicts()).toMatchObject([{ url: f.task.url }]);
  const [conflict] = f.edits.outbox.conflicts();
  if (!conflict) throw new Error("Missing move conflict");
  const review = await f.edits.review(conflict.id);
  expect(review.mine).toContain("Keep the original");
  expect(review.theirs).toContain("New information");
  await expect(f.edits.choose(conflict.id, "mine", review)).rejects.toThrow();
  await f.edits.choose(conflict.id, "theirs", review);
  expect(f.edits.outbox.pending()).toEqual([]);
  expect(f.pod.files.has(f.task.url)).toBe(true);
});

it("keeps section limits and shows both values on an offline conflict", async () => {
  const f = await fixture();
  const withSection = await f.remote.updateProject(f.inbox, (tracker) => {
    tracker.defineCategory("Section", "Active");
  });
  const [section] = withSection.tracker.sections;
  if (!section) throw new Error("Missing section");
  f.reconnect();
  const before = await f.store.readProject(withSection.url);
  f.connect(false);
  await f.store.updateProject(before, (tracker) => tracker.setSectionWipLimit(section.id, 3));
  f.connect(true);
  f.check();
  f.edits.connect(f.raw);
  await f.edits.adapter.reconnected();
  expect(f.edits.outbox.pending()).toEqual([]);
  const saved = await f.store.readProject(before.url);
  expect(saved.tracker.sections[0]?.wipLimit).toBe(3);
  f.connect(false);
  await f.store.updateProject(saved, (tracker) => tracker.setSectionWipLimit(section.id, 4));
  f.connect(true);
  await f.remote.updateProject(saved, (tracker) => tracker.setSectionWipLimit(section.id, 5));
  await f.edits.adapter.reconnected();
  const [conflict] = f.edits.outbox.conflicts();
  if (!conflict) throw new Error("Missing conflict");
  const versions = await f.edits.review(conflict.id);
  expect(versions.mine).toContain("Active (limit 4)");
  expect(versions.theirs).toContain("Active (limit 5)");
  await f.edits.choose(conflict.id, "mine", versions);
  const chosen = await f.store.readProject(before.url);
  expect(chosen.tracker.sections[0]?.wipLimit).toBe(4);
  f.connect(false);
  await f.store.updateProject(chosen, (tracker) =>
    tracker.setSectionWipLimit(section.id, undefined),
  );
  f.connect(true);
  await f.edits.adapter.reconnected();
  expect((await f.remote.readProject(before.url)).tracker.sections[0]?.wipLimit).toBeUndefined();
});

it("recognizes an edit after a lost PUT response without changing the revision a second time", async () => {
  const f = await fixture();
  await f.store.updateTask(f.task, (item) => {
    item.description = "Attach a receipt";
  });
  let lost = false;
  f.pod.intercept = ({ method, url, body }) => {
    if (!lost && method === "PUT" && url === f.task.url) {
      f.pod.seed(url, body);
      lost = true;
      throw new TypeError("No reply");
    }
    return undefined;
  };
  f.check();
  f.edits.connect(f.raw);
  await f.edits.adapter.reconnected();
  expect(lost).toBe(true);
  expect(f.edits.outbox.pending()).toEqual([]);
  expect((await f.remote.readTask(f.task.url)).task.description).toBe("Attach a receipt");
  expect(f.send.mock.calls.filter(([, options]) => options?.method === "PUT")).toHaveLength(1);
});

it.each([
  "unchanged",
  "removed",
  "replaced",
  "unreadable",
])("checks the move destination before removing the original after a restart (%s)", async (state) => {
  const f = await fixture();
  vi.stubGlobal("localStorage", f.offlineOptions.storage);
  const target = await f.remote.createProject("House");
  f.reconnect();
  const store = new OfflineTaskStore(
    { ...f.storeOptions, fetch: f.offline.fetch },
    f.offline.online,
    f.offline.ordered,
  );
  await store.listProjects();
  await store.listTasks(target.tracker.stateStore as string);
  f.goOffline();
  const moved = await store.moveTaskToProject(f.task, f.inbox, target);
  f.check();
  const first = new AbortController();
  f.offline.subscribeReceipts(() => first.abort());
  await f.edits.outbox.replay(f.raw, { signal: first.signal });
  expect(f.pod.files.has(moved.url)).toBe(true);
  expect(f.edits.outbox.pending()).toMatchObject([{ op: "delete", url: f.task.url }]);
  f.stop();
  f.edits.close();
  if (state === "removed") f.pod.files.delete(moved.url);
  if (state === "replaced")
    await f.remote.updateTask(await f.remote.readTask(moved.url), (task) => {
      task.title = "An unrelated task";
    });
  f.pod.intercept = ({ url }) =>
    state === "unreadable" && url === moved.url ? new Response(null, { status: 403 }) : undefined;
  const again = await f.restore();
  await again.outbox.replay(f.raw);
  const deletes = f.pod.mutations().filter((row) => row.method === "DELETE");
  if (state === "unchanged") {
    expect(deletes.map((row) => row.url)).toEqual([f.task.url]);
    expect(again.outbox.pending()).toEqual([]);
  } else {
    expect(deletes).toEqual([]);
    expect((await f.remote.readTask(f.task.url)).task.title).toBe("Yesterday");
    expect(again.outbox.pending()).toHaveLength(1);
  }
});

it.each([
  "create",
  "update",
  "project",
  "folder",
  "copy",
])("holds edits to a previously private Inbox if its access changed while away (%s)", async (step) => {
  const f = await fixture();
  const secret = "Appointment details";
  const saving =
    step === "project"
      ? await f.store.updateProject(f.inbox, (tracker) => {
          tracker.description = secret;
        })
      : step === "update" || step === "copy"
        ? await f.store.updateTask(f.task, (task) => {
            task.title = secret;
          })
        : await f.store.createTask(f.inbox, { title: secret, state: "open" });
  if (step === "copy")
    await f.remote.updateTask(f.task, (task) => {
      task.title = "Different";
    });
  const target = step === "folder" ? new URL(".", saving.url).href : saving.url;
  f.privacy.mockImplementation(async (_session, url) =>
    step === "copy" ? !url.includes("tasks-copy-") : target !== url,
  );
  f.check();
  f.edits.connect(f.raw);
  await f.edits.adapter.reconnected();
  if (step === "copy") {
    const conflict = f.edits.outbox.conflicts()[0];
    if (!conflict) throw new Error("No task conflict");
    const review = await f.edits.review(conflict.id);
    await expect(f.edits.choose(conflict.id, "both", review)).rejects.toThrow();
  }
  expect(f.pod.mutations().filter(({ body }) => body.includes(secret))).toEqual([]);
  expect(f.edits.outbox.pending()).toHaveLength(1);
  f.privacy.mockResolvedValue(true);
  if (step === "copy") {
    const conflict = f.edits.outbox.conflicts()[0];
    if (!conflict) throw new Error("Missing conflict after a refused copy");
    await f.edits.choose(conflict.id, "both", await f.edits.review(conflict.id));
  } else await f.edits.adapter.retryAll();
  expect(f.edits.outbox.pending()).toEqual([]);
  expect(f.pod.mutations().filter(({ body }) => body.includes(secret))).toHaveLength(1);
});

it("stops a save if the account signs out while Tasks restores the device cache", async () => {
  const f = await fixture();
  const archive = new SavedDocuments<never>("fixture", new IDBFactory());
  const reading = Promise.withResolvers<Map<string, never>>();
  vi.spyOn(archive, "read").mockReturnValue(reading.promise);
  const offline = new TasksOffline({
    ...f.offlineOptions,
    edits: true,
    online: () => false,
    outbox: () => f.edits.outbox,
    archive,
  });
  const saving = offline.fetch(f.task.url, {
    method: "PUT",
    headers: { "If-None-Match": "*" },
    body: f.pod.files.get(f.task.url)?.body ?? "",
  });
  offline.clear();
  reading.resolve(new Map<string, never>());
  await expect(saving).rejects.toThrow("no longer active");
  expect(f.edits.outbox.pending()).toEqual([]);
});
