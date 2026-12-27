// AUTHORED-BY GPT-6.3 Astra
import { expect, it, vi } from "vitest";
import { ModelError } from "../../src/apps/tasks/lib/model/errors";
import { trashFolder } from "../../src/apps/tasks/lib/model/trash";
import * as access from "../../src/apps/tasks/state/access";
import {
  OfflineTaskStore,
  reviewTask,
  TASKS_REPLAY,
  TasksOffline,
} from "../../src/apps/tasks/state/offline";
import { trashAttempts } from "../../src/apps/tasks/state/trash";
import { now, storage, webId } from "./pod";
import { setupOffline as openOffline } from "./tasks-offline-fixtures";

const folder = trashFolder(`${storage}tasks/projects/`);
const denied = (status: number) => new Response(null, { status });
/** The queue Tasks uses: one for each pod, which refuses any other deletion. */
async function setupOffline(register = true) {
  const f = await openOffline(register, true);
  const verify = vi.fn(f.pod.ensurePrivateIndexAccess);
  vi.spyOn(access, "ensurePrivateTasksAccess").mockImplementation((_session, url, owner) =>
    verify(url, owner),
  );
  return { ...f, verify };
}
async function setup(contentEtags = false) {
  const f = await setupOffline(false);
  f.pod.contentEtags = contentEtags;
  const notice = vi.fn();
  const { verify } = f;
  f.outbox.registerDelegate(TASKS_REPLAY, (delivery, ctx) =>
    new TasksOffline({
      ...f.offlineOptions,
      storage: undefined,
      onConfirm: f.offline.confirm,
      onSettled: f.offline.settled,
      baseEtag: f.offline.baseEtag,
      onApplied: f.offline.markApplied,
      wasApplied: f.offline.wasApplied,
      onTrashSkipped: notice,
    }).replay(delivery, ctx),
  );
  const task = await f.cache.createTask(f.inbox, { title: "Review the rent" });
  if (!task) throw new Error("Missing task");
  const comment = await f.store.comments(f.inbox, task).create("Leave this alone");
  f.pod.requests.length = 0;
  f.connect(false);
  const remove = async () => {
    expect(await f.cache.deleteTask(task, { trash: true })).toBe(true);
    expect(f.pod.mutations()).toHaveLength(0);
    expect(f.pod.files.has(task.url)).toBe(true);
    expect(verify).not.toHaveBeenCalled();
    const copy = f.outbox.pending().find(({ url }) => url.startsWith(folder));
    if (!copy) throw new Error("Missing queued copy");
    const deletion = f.outbox.pending().find(({ op }) => op === "delete");
    if (!deletion) throw new Error("Missing queued deletion");
    const body = await f.outbox.localBody(deletion.id);
    if (!body) throw new Error("Missing queued contents");
    const intent = JSON.parse(new TextDecoder().decode(body));
    expect(intent.requires).toEqual([copy.id]);
    expect(intent.dependsOn).toContain(copy.id);
    return copy.url;
  };
  return { ...f, task, comment, remove, verify, notice };
}

it("restores a task safely if the first offline delivery's DELETE arrives after Retry", async () => {
  const f = await setup(true);
  await f.remove();
  f.connect(true);
  let delayed: Headers | undefined;
  f.pod.intercept = ({ url, method, headers }) => {
    if (url === f.task.url && method === "DELETE") {
      delayed = headers;
      return denied(504);
    }
  };
  await f.adapter.reconnected();
  expect(delayed?.get("If-Match")).toBe(f.task.etag);
  expect(f.outbox.pending()).toHaveLength(1);
  f.pod.intercept = undefined;
  await f.adapter.retryAll();
  expect(f.outbox.pending()).toEqual([]);
  const [copy] = (await f.remote.loadTrash()).items;
  if (!copy) throw new Error("Missing copy");
  await f.remote.restoreFromTrash(copy);
  expect(
    (await f.pod.fetch(f.task.url, { method: "DELETE", headers: delayed as Headers })).status,
  ).toBe(412);
  expect((await f.remote.readTask(f.task.url)).task.title).toBe("Review the rent");
});

it("explains a deletion that needs review, and offers the task that is still there", async () => {
  const f = await setup();
  await f.remove();
  const [copy, deletion] = await Promise.all(
    f.outbox.pending().map(async ({ id, url }) => ({ url, body: await f.outbox.localBody(id) })),
  );
  if (!copy?.body || !deletion?.body) throw new Error("Missing queued contents");
  const review = await reviewTask(storage, deletion.url, deletion.body, f.pod.fetch);
  expect(review).toMatchObject({
    mine: "You deleted this task. A copy is in Trash.",
    theirs: expect.stringContaining("Review the rent"),
    canCopy: false,
  });
  expect(review.move).toBeUndefined();
  expect(await reviewTask(storage, copy.url, copy.body, undefined)).toMatchObject({
    mine: "A copy of the deleted task for Trash.",
    canCopy: false,
  });
});

it("delivers the exact offline revision to a private folder before the deletion, once", async () => {
  const f = await setup();
  await f.cache.updateTask(f.task, (value) => {
    value.title = "Review the new rent";
  });
  const copy = await f.remove();
  expect(f.outbox.pending().map(({ op }) => op)).toEqual(["write", "create", "delete"]);
  f.connect(true);
  f.pod.omitPutEtags = true;
  await f.adapter.reconnected();
  expect(f.outbox.pending()).toEqual([]);
  expect(f.verify).toHaveBeenCalledWith(folder, webId);
  expect(f.verify).toHaveBeenCalledWith(copy, webId);
  expect(f.pod.files.has(f.task.url)).toBe(false);
  expect(f.pod.files.has(f.comment.url)).toBe(true);
  const puts = f.pod.mutations();
  const saved = puts.findIndex(({ url }) => url === copy);
  expect(puts[saved]?.headers.get("If-None-Match")).toBe("*");
  expect(saved).toBeLessThan(puts.findIndex(({ method }) => method === "DELETE"));
  const [item] = (await f.cache.loadTrash()).items;
  if (!item) throw new Error("Missing item");
  expect(item.title).toBe("Review the new rent");
  await f.cache.restoreFromTrash(item);
  expect((await f.remote.readTask(f.task.url)).task.title).toBe(item.title);
  expect((await f.remote.comments(f.inbox, f.task).list())[0]?.root.text).toBe(f.comment.text);
});

it.each([
  "shared",
  "refused",
  "full",
])("does not publish a queued copy when the folder is %s", async (kind) => {
  const f = await setup();
  const copy = await f.remove();
  const status = kind === "full" ? 507 : 403;
  if (kind === "shared") f.verify.mockResolvedValue(false);
  else
    f.pod.intercept = ({ method, url }) =>
      method === "PUT" && url === copy ? denied(status) : undefined;
  f.connect(true);
  await f.adapter.reconnected();
  expect(f.outbox.pending()).toHaveLength(2);
  expect(f.pod.files.has(copy)).toBe(false);
  expect(f.pod.files.has(f.task.url)).toBe(true);
  expect(f.pod.files.has(f.comment.url)).toBe(true);
  expect(f.notice).toHaveBeenCalledWith("Review the rent", status);
  if (kind === "shared") expect(f.pod.mutations()).toEqual([]);
  expect(f.pod.mutations().some(({ method }) => method === "DELETE")).toBe(false);
  f.pod.intercept = undefined;
  f.verify.mockResolvedValue(true);
  await f.adapter.retryAll();
  expect(f.outbox.pending()).toEqual([]);
  expect(f.pod.files.has(copy)).toBe(true);
  expect(f.pod.files.has(f.task.url)).toBe(false);
});

it.each([
  "check",
  "save",
  "answer",
  "read-back",
  "validator",
])("holds the delete behind a failed %s until the same copy is safe", async (where) => {
  const f = await setup();
  const copy = await f.remove();
  if (where === "check") f.verify.mockRejectedValueOnce(new ModelError(503, folder));
  if (where === "read-back" || where === "validator") f.pod.omitPutEtags = true;
  f.pod.intercept = ({ method, url, body }) => {
    if (url !== copy) return;
    if (where === "save" && method === "PUT") return denied(503);
    if (where === "read-back" && method === "GET") return denied(403);
    if (where === "validator" && method === "GET")
      return new Response(f.pod.files.get(url)?.body, {
        headers: { "Content-Type": "text/turtle" },
      });
    if (where === "answer" && method === "PUT") {
      f.pod.seed(url, body);
      throw new TypeError("Lost answer");
    }
  };
  f.connect(true);
  await f.adapter.reconnected();
  expect(f.outbox.pending()).toHaveLength(2);
  expect(f.pod.files.has(f.task.url)).toBe(true);
  expect(f.notice).not.toHaveBeenCalled();
  f.pod.intercept = undefined;
  await f.adapter.retryAll();
  expect(f.outbox.pending()).toEqual([]);
  expect(f.pod.files.has(f.task.url)).toBe(false);
  expect((await f.cache.loadTrash()).items.map(({ url }) => url)).toEqual([copy]);
});

it("queues both steps even if the connection returns during the first enqueue", async () => {
  const f = await setup();
  const enqueue = f.outbox.enqueue.bind(f.outbox);
  vi.spyOn(f.outbox, "enqueue").mockImplementation(async (operation) => {
    f.connect(true);
    return enqueue(operation);
  });
  const copy = await f.remove();
  expect(f.outbox.pending()).toHaveLength(2);
  await f.adapter.reconnected();
  expect(f.pod.files.has(copy)).toBe(true);
  expect(f.pod.files.has(f.task.url)).toBe(false);
});

it.each([
  "outbox",
  "read cache",
])("keeps the original if the %s disappears after queuing the copy", async (lost) => {
  const f = await setup();
  let available = true;
  // A new session can have the selected task in memory before its saved reads arrive.
  const transport = new TasksOffline({
    ...f.offlineOptions,
    storage: undefined,
    outbox: () => (available ? f.outbox : null),
    onEnqueue: () => {
      f.connect(true);
      if (lost === "outbox") available = false;
    },
  });
  if (lost === "outbox") {
    f.connect(true);
    await transport.fetch(f.task.url);
    f.connect(false);
  }
  const store = new OfflineTaskStore(
    { ...f.storeOptions, fetch: transport.fetch },
    transport.online,
    transport.ordered,
    transport,
  );
  await expect(store.deleteTask(f.task, { trash: true })).rejects.toMatchObject({
    status: 0,
    cause: { message: "Wait for your changes to finish saving" },
  });
  expect(f.outbox.pending().map(({ op }) => op)).toEqual(["create"]);
  expect(f.pod.mutations()).toHaveLength(0);
  expect(f.pod.files.has(f.task.url)).toBe(true);
});

it("cannot purge or restore offline, even with the original in the read cache", async () => {
  const f = await setup();
  f.connect(true);
  await f.cache.deleteTask(f.task, { trash: true });
  const [item] = (await f.cache.loadTrash()).items;
  if (!item) throw new Error("Missing copy");
  f.connect(false);
  const mutations = f.pod.mutations().length;
  expect(await f.cache.deleteForever([item])).toBe(1);
  await expect(f.cache.restoreFromTrash(item)).rejects.toMatchObject({ status: 0 });
  expect(f.pod.mutations()).toHaveLength(mutations);
  expect(f.pod.files.has(item.url)).toBe(true);
  expect(f.outbox.pending()).toEqual([]);
});

it("waits for a new offline task missing from the pod listing before deleting its project", async () => {
  const f = await setupOffline();
  const project = await f.cache.createProject("Trip");
  if (!project) throw new Error("Missing project");
  await f.cache.loadTasks(project);
  f.connect(false);
  const task = await f.cache.createTask(project, { title: "Book the ferry" });
  if (!task) throw new Error("Missing task");
  expect(f.pod.files.has(task.url)).toBe(false);
  expect(f.outbox.pending().map(({ url }) => url)).toEqual([task.url]);
  f.connect(true);
  f.pod.requests.length = 0;
  await expect(f.store.deleteProject(project, { trash: true })).rejects.toMatchObject({
    status: 0,
    cause: { message: "Wait for your changes to finish saving" },
  });
  expect(f.pod.mutations()).toEqual([]);
  expect(f.pod.files.has(project.url)).toBe(true);
  await f.adapter.reconnected();
  await f.store.deleteProject(project, { trash: true });
  const [saved] = (await f.cache.loadTrash()).items;
  expect(saved).toMatchObject({ kind: "project", tasks: 1 });
  if (!saved) throw new Error("Missing project copy");
  await f.cache.restoreFromTrash(saved);
  expect((await f.remote.readTask(task.url)).task.title).toBe("Book the ferry");
});

it.each([
  0, 408, 429, 503,
])("does not take a lost privacy check (%s) for a refusal", async (status) => {
  const fetch = vi.fn(async () => {
    if (!status) throw new TypeError("Offline");
    return denied(status);
  });
  const session = { storageUrl: storage, webId, mode: "demo", fetch };
  await expect(access.ensurePrivateTasksAccess(session, folder, webId)).rejects.toMatchObject({
    status,
  });
  fetch.mockResolvedValue(denied(403));
  expect(await access.ensurePrivateTasksAccess(session, folder, webId)).toBe(false);
  fetch.mockResolvedValue(
    new Response(null, { headers: { "X-Solid-Demo-Access-Control": "none" } }),
  );
  expect(await access.ensurePrivateTasksAccess(session, folder, webId)).toBe(true);
});

it.each([
  false,
  true,
])("backs up the merged revision before deleting it (no PUT validator: %s)", async (omit) => {
  const f = await setup();
  await f.cache.updateTask(f.task, (task) => {
    task.title = "New title";
  });
  await f.remove();
  await f.remote.updateTask(f.task, (task) => {
    task.description = "New instructions from another device";
  });
  f.pod.omitPutEtags = omit;
  f.connect(true);
  await f.adapter.reconnected();
  expect(f.outbox.pending()).toEqual([]);
  expect(f.pod.files.has(f.task.url)).toBe(false);
  const [item] = (await f.cache.loadTrash()).items;
  if (!item) throw new Error("Missing copy");
  await f.cache.restoreFromTrash(item);
  const { task } = await f.remote.readTask(f.task.url);
  expect(task.title).toBe("New title");
  expect(task.description).toBe("New instructions from another device");
});

it("brings uncached comments along when restoring to another project", async () => {
  const f = await setupOffline();
  const home = await f.cache.createProject("Old");
  if (!home) throw new Error("Missing project");
  await f.cache.loadTasks(home);
  const task = await f.cache.createTask(home, { title: "Booking" });
  if (!task) throw new Error("Missing task");
  const comments = f.remote.comments(home, task);
  const root = await comments.create("Only copy of this");
  await comments.reply(root, "Keep the reply too");
  f.connect(false);
  expect(await f.cache.deleteTask(task, { trash: true })).toBe(true);
  f.connect(true);
  await f.adapter.reconnected();
  expect(f.outbox.pending()).toEqual([]);
  const [saved] = (await f.cache.loadTrash()).items;
  if (!saved) throw new Error("Missing backup");
  expect(saved.comments).toBe(0);
  await f.cache.archiveProject(home);
  f.pod.intercept = ({ url }) => (url === root.url ? denied(403) : undefined);
  await expect(f.cache.restoreFromTrash(saved, f.inbox)).rejects.toMatchObject({ status: 403 });
  expect(f.pod.files.has(saved.url)).toBe(true);
  expect(await f.remote.listTasks(f.inbox.tracker.stateStore as string)).toEqual([]);
  f.pod.intercept = undefined;
  await f.cache.restoreFromTrash(saved, f.inbox);
  const [restored] = await f.remote.listTasks(f.inbox.tracker.stateStore as string);
  if (!restored) throw new Error("Missing restored task");
  const [thread] = await f.remote.comments(f.inbox, restored).list();
  expect(thread?.root.text).toBe("Only copy of this");
  expect(thread?.replies[0]?.text).toBe("Keep the reply too");
  expect(f.pod.files.has(saved.url)).toBe(false);
  expect(f.pod.files.has(root.url)).toBe(false);
});

it.each([false, true])("protects a thread needed by a second copy (edited: %s)", async (edit) => {
  const f = await setupOffline();
  const task = await f.cache.createTask(f.inbox, { title: "Tickets" });
  if (!task) throw new Error("Missing task");
  const threads = f.remote.comments(f.inbox, task);
  const root = await threads.create("Tickets for two");
  f.pod.intercept = ({ method, url }) =>
    method === "DELETE" && url === task.url ? denied(503) : undefined;
  await expect(f.remote.deleteTask(task, { trash: true })).rejects.toMatchObject({ status: 503 });
  const [old] = (await f.remote.loadTrash()).items;
  if (!old) throw new Error("Missing first backup");
  f.pod.intercept = undefined;
  if (edit) await threads.edit(root, "Tickets for three");
  const updated = await f.cache.updateTask(task, (t) => {
    t.title = "Collect tickets";
  });
  if (!updated) throw new Error("Missing updated task");
  f.connect(false);
  expect(await f.cache.deleteTask(updated, { trash: true })).toBe(true);
  f.connect(true);
  await f.adapter.reconnected();
  expect(f.outbox.pending()).toEqual([]);
  const newer = (await f.cache.loadTrash()).items.find((item) => item.url !== old.url);
  if (!newer) throw new Error("Missing second backup");
  expect(newer.comments).toBe(0);
  expect(await f.cache.deleteForever([old])).toBe(0);
  expect(f.pod.files.has(root.url)).toBe(true);
  await f.cache.restoreFromTrash(newer);
  expect((await threads.list())[0]?.root.text).toBe(edit ? "Tickets for three" : "Tickets for two");
});

it("does not recreate the account's retry hint after sign-out", async () => {
  const values = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  });
  try {
    const f = await setupOffline();
    const task = await f.cache.createTask(f.inbox, { title: "Private" });
    if (!task) throw new Error("Missing task");
    const attempts = trashAttempts(webId);
    const store = new OfflineTaskStore(
      { ...f.storeOptions, trashAttempts: attempts },
      f.offline.online,
      f.offline.ordered,
      f.offline,
    );
    f.connect(false);
    const deleting = store.deleteTask(task, { trash: true });
    values.clear();
    f.offline.clear();
    await expect(deleting).rejects.toMatchObject({ status: 0 });
    expect(f.pod.files.has(task.url)).toBe(true);
    expect(attempts.read(task.url)).toBeUndefined();
    expect(values.size).toBe(0);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("keeps the uncached thread with its task when the original project has also gone", async () => {
  const f = await setupOffline();
  const project = await f.cache.createProject("Camping");
  if (!project) throw new Error("Missing project");
  await f.cache.loadTasks(project);
  const task = await f.cache.createTask(project, { title: "Campsite" });
  if (!task) throw new Error("Missing task");
  const original = f.remote.comments(project, task);
  const root = await original.create("Pitch 3");
  const reply = await original.reply(root, "By the river");
  f.connect(false);
  await f.cache.deleteTask(task, { trash: true });
  f.connect(true);
  await f.adapter.reconnected();
  expect(await f.cache.deleteProject(project)).toBe(true);
  const { items } = await f.cache.loadTrash();
  const separate = items.find((item) => item.kind === "task");
  const family = items.find((item) => item.kind === "project");
  if (!family || !separate) throw new Error("Missing backups");
  expect(family.comments).toBe(0);
  expect(await f.cache.deleteForever([family])).toBe(0);
  expect(f.pod.files.has(root.url)).toBe(true);
  expect(f.pod.files.has(reply.url)).toBe(true);
  await f.cache.restoreFromTrash(separate, f.inbox);
  const [back] = await f.remote.listTasks(f.inbox.tracker.stateStore as string);
  if (!back) throw new Error("Missing task");
  const [thread] = await f.remote.comments(f.inbox, back).list();
  expect(thread?.root.text).toBe(root.text);
  expect(thread?.replies[0]?.text).toBe(reply.text);
});

it("refuses to deliver the queued deletion when its copy disappears", async () => {
  const f = await setup();
  const address = await f.remove();
  let saved = false;
  f.pod.intercept = ({ url, method }) => {
    if (url !== address) return;
    if (method === "PUT") saved = true;
    else if (method === "GET" && saved) f.pod.files.delete(address);
  };
  f.connect(true);
  await f.adapter.reconnected();
  expect(f.outbox.pending().map((item) => item.op)).toEqual(["delete"]);
  expect(f.pod.files.has(f.task.url)).toBe(true);
  expect(f.pod.mutations().some((r) => r.method === "DELETE")).toBe(false);
});

it("leaves an edit made between the copy and queued delete in place", async () => {
  const f = await setup();
  const address = await f.remove();
  f.connect(true);
  f.pod.intercept = async ({ url, method }) => {
    if (url === address && method === "PUT") {
      f.pod.intercept = undefined;
      await f.remote.updateTask(f.task, (task) => {
        task.description = "Keep my later edit";
      });
    }
  };
  await f.adapter.reconnected();
  expect(f.outbox.pending().map((item) => item.status)).toEqual(["conflict"]);
  expect((await f.remote.readTask(f.task.url)).task.description).toBe("Keep my later edit");
  expect(f.pod.mutations().some((r) => r.method === "DELETE")).toBe(false);
});

it("ignores late retry writes from a signed-out session, including an online clean-up", () => {
  let active = true;
  const values = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  });
  try {
    const hints = trashAttempts(webId, () => active);
    const original = `${storage}tasks/projects/inbox/meeting.ttl`;
    const attempt = { id: "retry", etag: '"7"', deletedAt: now, removed: true };
    hints.write(original, attempt);
    expect(hints.read(original)).toEqual(attempt);
    active = false;
    values.clear();
    hints.write(original, attempt);
    expect(values.size).toBe(0);
    const fresh = trashAttempts(webId, () => true);
    fresh.write(original, attempt);
    hints.write(original, undefined);
    expect(fresh.read(original)).toEqual(attempt);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("holds a queued deletion if the latest revision has grown too large for Trash", async () => {
  const f = await setup();
  const address = await f.remove();
  const large = await f.remote.updateTask(f.task, (value) => {
    value.description = "a".repeat(505000);
  });
  f.connect(true);
  await f.adapter.reconnected();
  expect(f.pod.files.has(address)).toBe(false);
  expect(f.pod.files.has(large.url)).toBe(true);
  expect(f.notice).toHaveBeenCalledWith("Review the rent", 413);
  expect(f.outbox.pending()).toHaveLength(2);
  expect(f.pod.mutations().some((r) => r.method === "DELETE")).toBe(false);
});

it.each([
  "mine",
  "theirs",
] as const)("releases a stopped offline deletion without losing the version chosen during conflict resolution (%s)", async (choice) => {
  const f = await setup();
  await f.remove();
  const updated = await f.remote.updateTask(f.task, (task) => {
    task.description = "Keep the instructions";
  });
  f.connect(true);
  await f.adapter.reconnected();
  const [conflict] = f.outbox.conflicts();
  if (!conflict) throw new Error("Expected a deletion conflict");
  const [stopped] = (await f.remote.loadTrash()).items;
  expect(stopped?.phase).toBe("interrupted");
  expect(f.pod.files.has(updated.url)).toBe(true);
  await f.adapter.resolve(conflict.id, choice);
  expect(f.outbox.pending()).toEqual([]);
  const [saved] = (await f.remote.loadTrash()).items;
  if (!saved) throw new Error("Missing backup");
  if (choice === "mine") {
    expect(saved.phase).toBeUndefined();
    expect(f.pod.files.has(updated.url)).toBe(false);
    await f.remote.restoreFromTrash(saved);
  } else {
    expect(await f.remote.deleteForever([saved])).toBe(0);
  }
  expect((await f.remote.readTask(updated.url)).task.description).toBe("Keep the instructions");
  expect(f.pod.files.has(f.comment.url)).toBe(true);
});

it("does not strand the copy if the queued conditional delete loses a race", async () => {
  const f = await setup();
  await f.remove();
  f.connect(true);
  f.pod.intercept = async ({ method, url }) => {
    if (method === "DELETE" && url === f.task.url) {
      f.pod.intercept = undefined;
      await f.remote.updateTask(f.task, (task) => {
        task.description = "Latest note";
      });
    }
  };
  await f.adapter.reconnected();
  const [conflict] = f.outbox.conflicts();
  if (!conflict) throw new Error("Missing conflict");
  await expect(f.adapter.resolve(conflict.id, "mine")).rejects.toThrow();
  expect((await f.remote.readTask(f.task.url)).task.description).toBe("Latest note");
  const [stopped] = (await f.remote.loadTrash()).items;
  if (!stopped) throw new Error("Missing copy");
  expect(stopped.phase).toBe("interrupted");
  await f.adapter.resolve(conflict.id, "theirs");
  expect(await f.remote.deleteForever([stopped])).toBe(0);
  expect(f.pod.files.has(f.comment.url)).toBe(true);
});
