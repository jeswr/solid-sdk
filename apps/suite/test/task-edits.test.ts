// AUTHORED-BY Codex GPT-6
import { createRequire } from "node:module";
import { StorageError } from "@jeswr/storage-client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TaskStore } from "../src/apps/tasks/lib/model/store";
import * as access from "../src/apps/tasks/state/access";
import {
  DELETE_ONLINE,
  failureMessage,
  OfflineTaskStore,
  TasksOffline,
} from "../src/apps/tasks/state/offline";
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
