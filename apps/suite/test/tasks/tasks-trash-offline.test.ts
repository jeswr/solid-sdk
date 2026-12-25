// AUTHORED-BY GPT-6.3 Astra
import { expect, it, vi } from "vitest";
import { ModelError } from "../../src/apps/tasks/lib/model/errors";
import { trashFolder } from "../../src/apps/tasks/lib/model/trash";
import { ensurePrivateTasksAccess } from "../../src/apps/tasks/state/access";
import { OfflineTaskStore, TASKS_REPLAY, TasksOffline } from "../../src/apps/tasks/state/offline";
import { storage, webId } from "./pod";
import { setupOffline } from "./tasks-offline-fixtures";

const folder = trashFolder(`${storage}tasks/projects/`);
const denied = (status: number) => new Response(null, { status });
async function setup() {
  const f = await setupOffline(false);
  const notice = vi.fn();
  const verify = vi.fn(f.pod.ensurePrivateIndexAccess);
  f.outbox.registerDelegate(TASKS_REPLAY, (delivery, ctx) =>
    new TasksOffline({
      ...f.offlineOptions,
      storage: undefined,
      onConfirm: f.offline.confirm,
      onSettled: f.offline.settled,
      baseEtag: f.offline.baseEtag,
      onApplied: f.offline.markApplied,
      wasApplied: f.offline.wasApplied,
      ensurePrivateTasksAccess: verify,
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
  expect(f.outbox.pending()).toEqual([]);
  expect(f.pod.files.has(copy)).toBe(false);
  expect(f.pod.files.has(f.task.url)).toBe(false);
  expect(f.notice).toHaveBeenCalledWith("Review the rent", status);
  if (kind === "shared") expect(f.pod.mutations().map(({ url }) => url)).toEqual([f.task.url]);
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
  const access = { storageUrl: storage, webId, mode: "demo", fetch };
  await expect(ensurePrivateTasksAccess(access, folder, webId)).rejects.toMatchObject({ status });
  fetch.mockResolvedValue(denied(403));
  expect(await ensurePrivateTasksAccess(access, folder, webId)).toBe(false);
  fetch.mockResolvedValue(
    new Response(null, { headers: { "X-Solid-Demo-Access-Control": "none" } }),
  );
  expect(await ensurePrivateTasksAccess(access, folder, webId)).toBe(true);
});
