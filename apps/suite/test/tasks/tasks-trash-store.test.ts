// AUTHORED-BY GPT-6.3 Astra
import { isomorphic } from "rdf-isomorphic";
import { describe, expect, it, vi } from "vitest";
import { ModelError } from "../../src/apps/tasks/lib/model/errors";
import { NS, node, parse, Store, serialize } from "../../src/apps/tasks/lib/model/rdf";
import { type StoreOptions, TaskStore } from "../../src/apps/tasks/lib/model/store";
import { createTask } from "../../src/apps/tasks/lib/model/task";
import { type DeletedItem, trashFolder } from "../../src/apps/tasks/lib/model/trash";
import { failureMessage } from "../../src/apps/tasks/state/offline";
import { TasksCache } from "../../src/apps/tasks/state/tasks-cache";
import { trashAttempts } from "../../src/apps/tasks/state/trash";
import { now, Pod, storage, webId } from "./pod";
import { frameStore } from "./tasks-frame-fixtures";

const folder = trashFolder(`${storage}tasks/projects/`);
const refuse = (status: number) => new Response(null, { status });
const documents = (pod: Pod) =>
  [...pod.files.keys()].filter((url) => url.startsWith(folder) && url.endsWith(".ttl"));
async function setup(options: Partial<StoreOptions> = {}, pod = new Pod()) {
  const store = new TaskStore({
    storage,
    webId,
    fetch: pod.fetch,
    now: () => now,
    typeIndex: false,
    ensurePrivateTasksAccess: pod.ensurePrivateIndexAccess,
    ...options,
  });
  const notice = vi.fn();
  const failure = vi.fn();
  const cache = new TasksCache(store, failure, webId, notice);
  await cache.start();
  const inbox = cache.getSnapshot().projects[0];
  const home = await cache.createProject("Home");
  if (!home || !inbox) throw new Error("Missing projects");
  const task = await cache.createTask(home, {
    title: "Pay rent",
    description: "Don't lose this.\n£450.",
    dueDate: new Date(+now + 3600000),
    reminders: [{ offset: "-PT10M" }],
  });
  if (!task) throw new Error("Missing task");
  const comments = store.comments(home, task);
  const root = await comments.create("The first instalment");
  const reply = await comments.reply(root, "Paid this morning");
  const remove = () => cache.deleteTask(task, { trash: true });
  const only = async () => {
    const result = await cache.loadTrash();
    expect(result.incomplete).toBe(false);
    expect(result.items).toHaveLength(1);
    return result.items[0] as DeletedItem;
  };
  pod.requests.length = 0;
  return {
    store,
    pod,
    cache,
    notice,
    failure,
    inbox,
    home,
    task,
    comments,
    root,
    reply,
    remove,
    only,
  };
}

describe("a recoverable task deletion", () => {
  it.each([
    false,
    true,
  ])("protects the copy before deleting, restores every revision (PUT without ETag: %s)", async (omit) => {
    const pod = new Pod();
    pod.omitPutEtags = omit;
    const f = await setup({}, pod);
    const { store, task, home, cache, root, reply } = f;
    const before = await Promise.all(
      [task.url, root.url, reply.url].map((url) => pod.dataset(url)),
    );
    pod.intercept = ({ url, method, headers }) => {
      if (method === "PUT" && url.startsWith(folder)) {
        expect(pod.privatePolicies.has(folder)).toBe(true);
        const previous = pod.files.get(url);
        if (previous) {
          expect(headers.get("If-Match")).toBe(`"${previous.version}"`);
          expect(headers.has("If-None-Match")).toBe(false);
        } else expect(headers.get("If-None-Match")).toBe("*");
        if (url !== folder) expect(pod.privatePolicies.has(url)).toBe(true);
      }
      if (method === "DELETE" && url === task.url) {
        expect(documents(pod)).toHaveLength(1);
        expect(headers.get("If-Match")).toBe(task.etag);
      }
    };
    expect(await f.remove()).toBe(true);
    const item = await f.only();
    expect(item).toMatchObject({
      title: task.task.title,
      kind: "task",
      projectUrl: home.url,
      projectTitle: "Home",
      original: task.url,
      deletedAt: now,
      tasks: 0,
      comments: 2,
    });
    expect(await cache.trashAudience()).toBe("owner");
    for (const url of [task.url, root.url, reply.url]) expect(pod.files.has(url)).toBe(false);
    expect((await cache.restoreFromTrash(item)).url).toBe(home.url);
    expect(cache.getSnapshot().views.map((view) => view.title)).toContain("Pay rent");
    for (const [i, url] of [task.url, root.url, reply.url].entries()) {
      const after = await pod.dataset(url);
      // A version of its own, which no DELETE still on its way can match, says only when.
      expect(node(url, after).date(`${NS.DCT}modified`)).toEqual(now);
      node(url, after).clear(`${NS.DCT}modified`);
      expect(isomorphic([...(before[i] as Store)], [...after])).toBe(true);
    }
    const [thread] = await store.comments(home, task).list();
    expect(thread?.replies[0]?.text).toBe(reply.text);
    expect(await cache.loadTrash()).toEqual({ items: [], incomplete: false });
    expect(pod.requests.some(({ method }) => method === "HEAD")).toBe(false);
    expect(f.notice).not.toHaveBeenCalled();
  });

  it("keeps unreadable comments until Delete forever, including after another delete", async () => {
    const { pod, cache, task, root, reply, home, remove, only, store } = await setup();
    const another = await store.createTask(home, { title: "Other", state: "open" });
    const other = await store.comments(home, another).create("Unrelated");
    pod.intercept = ({ url }) => (url === root.url ? refuse(403) : undefined);
    await remove();
    const saved = await only();
    expect(saved.comments).toBe(0);
    expect(store.commentCleanupPending).toEqual([]);
    expect(pod.files.has(task.url)).toBe(false);
    await expect(cache.deleteForever([saved])).rejects.toMatchObject({ status: 403 });
    pod.intercept = undefined;
    await store.retryCommentCleanup();
    for (const url of [root.url, reply.url, other.url]) expect(pod.files.has(url)).toBe(true);
    expect(await cache.deleteForever([saved])).toBe(0);
    for (const url of [root.url, reply.url, saved.url]) expect(pod.files.has(url)).toBe(false);
    expect(pod.files.has(other.url)).toBe(true);
    expect(await cache.deleteForever([saved])).toBe(0);
  });

  it("never erases a returned task's comments, even when emptying Trash", async () => {
    const { pod, cache, root, task, remove, only } = await setup();
    pod.intercept = ({ url, method }) =>
      method === "DELETE" && url === root.url ? refuse(403) : undefined;
    await remove();
    const saved = await only();
    pod.intercept = undefined;
    pod.seed(task.url, await serialize(task.dataset));
    expect(await cache.deleteForever([saved])).toBe(0);
    expect(pod.files.has(root.url)).toBe(true);
    expect(pod.files.has(task.url)).toBe(true);
  });

  it.each([
    "other task",
    "other project",
    "not a task",
    "other thread",
  ])("rejects a copy containing a comment aimed at a different resource (%s)", async (which) => {
    const { pod, store, task, root, reply, only, remove } = await setup();
    await remove();
    const copy = await only();
    const saved = await pod.dataset(copy.url);
    const address = which === "other thread" ? reply.url : root.url;
    const part = [...node(copy.url, saved).nodes(`${NS.DCT}hasPart`)].find(
      (part) => part.iri(`${NS.DCT}source`) === address,
    );
    if (!part) throw new Error("Missing comment");
    const data = await parse(address, part.text(`${NS.RDF}value`) as string);
    const target =
      which === "not a task"
        ? storage
        : which === "other task"
          ? new URL("other.ttl#it", task.url).href
          : `${storage}tasks/projects/elsewhere/item.ttl#it`;
    node(`${address}#it`, data).setIri("http://www.w3.org/ns/oa#hasTarget", target);
    part.setText(`${NS.RDF}value`, await serialize(data));
    pod.seed(copy.url, await serialize(saved));
    expect(await store.loadTrash()).toEqual({ items: [], incomplete: true });
    await expect(store.restoreFromTrash(copy)).rejects.toThrow("Couldn't read the copy");
    expect(pod.files.has(task.url)).toBe(false);
    expect(pod.files.has(copy.url)).toBe(true);
  });

  it.each([
    "task",
    "project",
  ])("checks again after reading the comments of a returning %s", async (kind) => {
    const { pod, store, home, task, root, only } = await setup();
    const original = kind === "task" ? task : home;
    const body = await serialize(original.dataset);
    pod.intercept = ({ url }) => (url === root.url ? refuse(403) : undefined);
    if (kind === "task") await store.deleteTask(task, { trash: true });
    else await store.deleteProject(home, { trash: true });
    const saved = await only();
    pod.intercept = ({ url, method }) => {
      if (url === root.url && method === "GET") pod.seed(original.url, body);
    };
    expect(await store.deleteForever([saved])).toBe(0);
    expect(pod.files.has(original.url)).toBe(true);
    expect(pod.files.has(root.url)).toBe(true);
  });

  it("will not overwrite another task or remove its copy when restoring", async () => {
    const { pod, cache, task, remove, only } = await setup();
    await remove();
    const saved = await only();
    pod.seed(task.url, await serialize(new Store()));
    await expect(cache.restoreFromTrash(saved)).rejects.toMatchObject({ status: 409 });
    expect((await pod.dataset(task.url)).size).toBe(0);
    expect((await only()).url).toBe(saved.url);
  });

  it.each([
    "task",
    "comment",
  ])("restores in a different project once across reload after losing the %s PUT reply", async (which) => {
    const { pod, cache, home, inbox, task, root, reply, remove, only } = await setup();
    expect(await remove()).toBe(true);
    const saved = await only();
    expect(await cache.deleteProject(home)).toBe(true);
    const target = inbox.tracker.stateStore as string;
    const restored = target + saved.url.slice(folder.length);
    let lost = false;
    pod.intercept = ({ url, body, method }) => {
      if (
        method === "PUT" &&
        !lost &&
        (which === "task"
          ? url === restored
          : url.startsWith(`${target}comments/`) && url.endsWith(".ttl"))
      ) {
        lost = true;
        pod.seed(url, body);
        throw new TypeError("Lost answer");
      }
    };
    await expect(cache.restoreFromTrash(saved, inbox)).rejects.toMatchObject({ status: 0 });
    expect(lost).toBe(true);
    expect(pod.files.has(saved.url)).toBe(true);
    pod.intercept = undefined;
    const next = frameStore(pod);
    await next.restoreFromTrash(saved, inbox);
    const tasks = await next.listTasks(target);
    expect(tasks.map(({ url }) => url)).toEqual([restored]);
    const copy = await next.readTask(restored);
    expect(copy.task.project).toBe(inbox.tracker.id);
    expect(copy.task.description).toBe(task.task.description);
    expect(copy.task.reminders[0]?.offset).toBe("-PT10M");
    const threads = await next.comments(inbox, copy).list();
    expect(threads).toHaveLength(1);
    expect(threads[0]?.root.text).toBe(root.text);
    expect(threads[0]?.replies.map(({ text }) => text)).toEqual([reply.text]);
    expect(pod.files.has(saved.url)).toBe(false);
  });

  it("refuses to restore into an archived project or another pod", async () => {
    const { pod, cache, home, remove, only } = await setup();
    await remove();
    const saved = await only();
    expect(await cache.archiveProject(home)).toBe(true);
    await expect(cache.restoreFromTrash(saved)).rejects.toMatchObject({ status: 409 });
    await expect(
      cache.restoreFromTrash(saved, { ...home, url: "https://elsewhere.test/no.ttl" }),
    ).rejects.toMatchObject({ status: 400 });
    expect(pod.requests.some(({ url }) => !url.startsWith(storage))).toBe(false);
    expect(pod.files.has(saved.url)).toBe(true);
  });
});

describe("a reload before the original was changed", () => {
  function tab() {
    const memory = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => memory.set(key, value),
      removeItem: (key: string) => memory.delete(key),
    });
    return memory;
  }
  it.each([
    ["closed tab", "copy reply"],
    ["blocked storage", "pending mark"],
  ])("recognises a project on the pod after a %s and a lost %s", async (storageState, step) => {
    const memory = tab();
    try {
      if (storageState === "blocked storage") vi.stubGlobal("sessionStorage", undefined);
      const { pod, store, home, task, root, reply, only } = await setup({
        trashAttempts: trashAttempts(webId),
      });
      const second = await store.createTask(home, { title: "Pay rates", state: "open" });
      pod.intercept = ({ method, url, body }) => {
        if (method !== "PUT") return;
        if (step === "copy reply" && url.startsWith(folder) && url.endsWith(".ttl")) {
          pod.seed(url, body);
          throw new TypeError("Tab closed after the copy arrived");
        }
        if (url === home.url) return refuse(503);
      };
      await expect(store.deleteProject(home, { trash: true })).rejects.toMatchObject({
        status: step === "copy reply" ? 0 : 503,
      });
      expect(documents(pod)).toHaveLength(1);
      const [address] = documents(pod);
      expect((await store.readProject(home.url)).etag).toBe(home.etag);
      expect(memory.size).toBe(storageState === "closed tab" ? 1 : 0);
      memory.clear();
      pod.intercept = undefined;
      // A listing has no guaranteed order.
      const first = pod.files.get(task.url);
      if (!first) throw new Error("Missing first task");
      pod.files.delete(task.url);
      pod.files.set(task.url, first);
      const later = new Date(+now + 90000);
      const fresh = frameStore(pod, () => later);
      await fresh.deleteProject(await fresh.readProject(home.url), { trash: true });
      expect(documents(pod)).toEqual([address]);
      const saved = await only();
      expect(saved).toMatchObject({ deletedAt: later, tasks: 2, comments: 2 });
      await fresh.restoreFromTrash(saved);
      for (const doc of [home, task, second, root, reply])
        expect(pod.files.has(doc.url)).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("uses the new snapshot after a failed copy and an edit to just one task", async () => {
    const { pod, store, home, task, only } = await setup();
    pod.intercept = ({ method, url }) =>
      method === "PUT" && url.startsWith(folder) && url.endsWith(".ttl") ? refuse(507) : undefined;
    await expect(store.deleteProject(home, { trash: true })).rejects.toMatchObject({ status: 507 });
    pod.intercept = undefined;
    await store.updateTask(task, (item) => {
      item.title = "Revised amount";
    });
    pod.intercept = ({ method, url, body }) => {
      if (method === "PUT" && url.startsWith(folder) && url.endsWith(".ttl")) {
        pod.seed(url, body);
        throw new TypeError("Closed");
      }
    };
    await expect(store.deleteProject(home, { trash: true })).rejects.toMatchObject({ status: 0 });
    pod.intercept = undefined;
    const fresh = frameStore(pod);
    await fresh.deleteProject(home, { trash: true });
    await fresh.restoreFromTrash(await only());
    expect((await fresh.readTask(task.url)).task.title).toBe("Revised amount");
  });

  it.each([
    "owner",
    "revision",
    "address",
    "content",
    "phase",
  ])("refuses a project copy whose %s changed before the mark", async (field) => {
    const { pod, store, home, task, root } = await setup();
    pod.intercept = ({ method, url }) =>
      method === "PUT" && url === home.url ? refuse(503) : undefined;
    await expect(store.deleteProject(home, { trash: true })).rejects.toMatchObject({ status: 503 });
    pod.intercept = undefined;
    const [address] = documents(pod);
    if (!address) throw new Error("Missing copy");
    const data = await pod.dataset(address);
    const record = node(address, data);
    const part = [...record.nodes(`${NS.DCT}hasPart`)].find(
      (doc) => doc.iri(`${NS.DCT}source`) === task.url,
    );
    if (!part) throw new Error("Missing task");
    if (field === "owner") record.setIri(`${NS.PROV}wasAttributedTo`, "https://other.test/#me");
    if (field === "revision") part.setText(`${NS.SCHEDULING}cleanupEtag`, '"other"');
    if (field === "address") {
      const other = new URL("another.ttl", task.url).href;
      part.setIri(`${NS.DCT}source`, other);
      part.setText(
        `${NS.RDF}value`,
        await serialize(createTask(other, { title: "Another", state: "open" })),
      );
    }
    if (field === "content") {
      const changed = await pod.dataset(task.url);
      node(task.task.id, changed).setText(`${NS.DCT}title`, "Not my task");
      part.setText(`${NS.RDF}value`, await serialize(changed));
    }
    if (field === "phase") record.setText(`${NS.SCHEDULING}deletionState`, "deleted");
    pod.seed(address, await serialize(data));
    pod.requests.length = 0;
    await expect(frameStore(pod).deleteProject(home, { trash: true })).rejects.toMatchObject({
      status: field === "phase" ? 409 : 412,
    });
    expect(documents(pod)).toEqual([address]);
    expect(
      pod.mutations().every((r) => r.url === address && r.headers.get("If-None-Match") === "*"),
    ).toBe(true);
    for (const doc of [home, task, root]) expect(pod.files.has(doc.url)).toBe(true);
  });

  it.each([
    ["project", "copy reply"],
    ["project", "pending mark"],
    ["task", "copy reply"],
    ["task", "delete"],
  ])("reuses one private %s copy after losing the %s", async (kind, step) => {
    const memory = tab();
    try {
      const { pod, store, task, home, only, root } = await setup({
        trashAttempts: trashAttempts(webId),
      });
      const source = kind === "task" ? task : home;
      const remove = (current: TaskStore) =>
        kind === "task"
          ? current.deleteTask(task, { trash: true })
          : current.deleteProject(home, { trash: true });
      pod.intercept = ({ url, method, body }) => {
        if (
          method === "PUT" &&
          step === "copy reply" &&
          url.startsWith(folder) &&
          url.endsWith(".ttl")
        ) {
          pod.seed(url, body);
          throw new TypeError("Lost answer");
        }
        if (step !== "copy reply" && url === source.url && method !== "GET") return refuse(503);
      };
      await expect(remove(store)).rejects.toMatchObject({
        status: step === "copy reply" ? 0 : 503,
      });
      expect(pod.files.has(source.url)).toBe(true);
      expect(documents(pod)).toHaveLength(1);
      const [address] = documents(pod);
      expect(memory.size).toBe(1);
      expect([...memory.values()].join("")).not.toContain(root.text);
      expect([...memory.values()].join("")).not.toContain(task.task.title);
      expect(trashAttempts("https://other.example/#me").read(source.url)).toBeUndefined();
      pod.intercept = undefined;
      const fresh = new TaskStore({
        storage,
        webId,
        fetch: pod.fetch,
        typeIndex: false,
        now: () => new Date(+now + 60_000),
        ensurePrivateTasksAccess: pod.ensurePrivateIndexAccess,
        trashAttempts: trashAttempts(webId),
      });
      await remove(fresh);
      expect(documents(pod)).toEqual([address]);
      expect(memory.size).toBe(0);
      expect(pod.files.has(source.url)).toBe(false);
      const copy = await only();
      expect(copy.deletedAt).toEqual(new Date(+now + 60_000));
      await fresh.restoreFromTrash(copy);
      expect((await fresh.readTask(task.url)).task.title).toBe(task.task.title);
      expect(pod.files.has(root.url)).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("forgets the retry details when the task went away but the DELETE reply was lost", async () => {
    const memory = tab();
    try {
      const { pod, store, task, only, root } = await setup({ trashAttempts: trashAttempts(webId) });
      pod.intercept = ({ url, method }) => {
        if (url === task.url && method === "DELETE") {
          expect(memory.size).toBe(1);
          pod.files.delete(url);
          throw new TypeError("Lost answer");
        }
      };
      await store.deleteTask(task, { trash: true });
      expect(memory.size).toBe(0);
      expect(pod.files.has(task.url)).toBe(false);
      const copy = await only();
      expect(copy.comments).toBe(2);
      expect(await store.deleteForever([copy])).toBe(0);
      expect(pod.files.has(root.url)).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    false,
    true,
  ])("waits for Retry after both DELETE and confirmation lost their answers (full: %s)", async (full) => {
    const memory = tab();
    try {
      const { pod, task, cache, failure, notice, remove } = await setup({
        trashAttempts: trashAttempts(webId),
      });
      let blocked = full;
      let needsConfirmation = false;
      pod.intercept = ({ url, method }) => {
        if (blocked && url === folder) return refuse(507);
        if (url !== task.url) return;
        if (method === "DELETE") {
          pod.files.delete(url);
          needsConfirmation = true;
          throw new TypeError("Lost reply");
        }
        if (needsConfirmation && method === "GET") {
          needsConfirmation = false;
          return refuse(503);
        }
      };
      expect(await remove()).toBeUndefined();
      expect(failure).toHaveBeenCalledOnce();
      if (full) {
        expect(failure.mock.calls[0]?.[0]).toMatchObject({ status: 507 });
        expect(memory.size).toBe(0);
        expect(pod.files.has(task.url)).toBe(true);
        expect(pod.requests.some((r) => r.method === "DELETE")).toBe(false);
        blocked = false;
        failure.mock.calls[0]?.[1]();
        await vi.waitFor(() => expect(failure).toHaveBeenCalledTimes(2));
      }
      expect(failure.mock.calls.at(-1)?.[0]).toMatchObject({ status: 503 });
      expect(notice).not.toHaveBeenCalled();
      expect(memory.size).toBe(1);
      pod.intercept = undefined;
      failure.mock.calls.at(-1)?.[1]();
      await vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([]));
      expect(failure).toHaveBeenCalledTimes(full ? 2 : 1);
      expect(memory.size).toBe(0);
      expect(documents(pod)).toHaveLength(1);
      expect(pod.requests.filter(({ method }) => method === "DELETE")).toHaveLength(1);
      expect(notice).not.toHaveBeenCalled();
      expect((await cache.loadTrash()).items[0]?.phase).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("ignores a damaged hint or a different task revision", async () => {
    const memory = tab();
    try {
      const attempts = trashAttempts(webId);
      const { task, remove, only } = await setup({ trashAttempts: attempts });
      const attempt = { id: "../outside", etag: task.etag as string, deletedAt: now };
      attempts.write(task.url, attempt);
      expect(attempts.read(task.url)).toBeUndefined();
      for (const key of memory.keys())
        memory.set(key, JSON.stringify({ id: "outside", etag: task.etag, at: "invalid" }));
      expect(attempts.read(task.url)).toBeUndefined();
      attempts.write(task.url, { ...attempt, id: "old", etag: '"other"' });
      expect(await remove()).toBe(true);
      expect((await only()).url).not.toBe(`${folder}old.ttl`);
      expect(memory.size).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("what happens when the pod cannot keep a copy", () => {
  it.each([
    [403, "You don't have access"],
    [507, "storage is full"],
    [413, "too large"],
    [501, "couldn't save"],
  ] as const)("retains the task and reports a refused copy (%s)", async (status, reason) => {
    const { pod, task, root, reply, notice, failure, remove } = await setup();
    pod.intercept = ({ url, method }) =>
      url.startsWith(folder) && url.endsWith(".ttl") && method === "PUT"
        ? refuse(status)
        : undefined;
    expect(await remove()).toBeUndefined();
    expect(failure).toHaveBeenCalledWith(expect.objectContaining({ status }), expect.any(Function));
    expect(failureMessage(failure.mock.calls[0]?.[0])).toContain(reason);
    expect(notice).not.toHaveBeenCalled();
    for (const item of [task, root, reply]) expect(pod.files.has(item.url)).toBe(true);
    expect(documents(pod)).toEqual([]);
  });

  it.each(["folder", "document"])("sends no private content if the %s is shared", async (at) => {
    const { pod, cache, task, notice, failure, remove } = await setup({
      ensurePrivateTasksAccess: async (url) =>
        at === "folder" ? url !== folder : !url.startsWith(folder) || url === folder,
      readTrashAudience: async () => "others",
    });
    expect(await remove()).toBeUndefined();
    expect(await cache.trashAudience()).toBe("others");
    expect(pod.mutations().some(({ url }) => url.startsWith(folder) && url !== folder)).toBe(false);
    expect(pod.files.has(task.url)).toBe(true);
    expect(failure).toHaveBeenCalledWith(
      expect.objectContaining({ status: 403 }),
      expect.any(Function),
    );
    expect(notice).not.toHaveBeenCalled();
  });

  it.each([
    408, 425, 429, 500, 502, 503, 504,
  ])("keeps the original and its comments on %s", async (status) => {
    const { pod, cache, task, root, reply, notice, failure, remove } = await setup();
    pod.intercept = ({ url, method }) =>
      url.startsWith(folder) && method === "PUT" ? refuse(status) : undefined;
    expect(await remove()).toBeUndefined();
    expect(notice).not.toHaveBeenCalled();
    expect(failure).toHaveBeenCalledWith(expect.objectContaining({ status }), expect.any(Function));
    for (const url of [task.url, root.url, reply.url]) expect(pod.files.has(url)).toBe(true);
    expect(cache.getSnapshot().views.some(({ url }) => url === task.url)).toBe(true);
  });

  it("distinguishes a privacy check that got no answer from a shared folder", async () => {
    const { pod, cache, task, remove } = await setup({
      ensurePrivateTasksAccess: async (url) => {
        if (url === folder) throw new ModelError(503, url);
        return true;
      },
    });
    expect(await remove()).toBeUndefined();
    expect(await cache.trashAudience()).toBe("unknown");
    expect(pod.files.has(task.url)).toBe(true);
    expect(pod.mutations()).toEqual([]);
  });

  it.each([
    "lost PUT",
    "lost read-back",
    "lost DELETE",
  ])("reuses the same address on retry after a %s", async (when) => {
    const { pod, task, cache, remove, only, failure } = await setup();
    pod.omitPutEtags = true;
    pod.intercept = ({ url, body, method }) => {
      if (url.startsWith(folder) && url.endsWith(".ttl")) {
        if (method === "PUT" && when === "lost PUT") {
          pod.seed(url, body);
          throw new TypeError("Reply lost");
        }
        if (method === "GET" && when === "lost read-back") return refuse(403);
      }
      if (url === task.url && method === "DELETE" && when === "lost DELETE") return refuse(503);
    };
    expect(await remove()).toBeUndefined();
    expect(pod.files.has(task.url)).toBe(true);
    expect(documents(pod)).toHaveLength(1);
    const [url] = documents(pod);
    pod.intercept = undefined;
    failure.mock.calls[0]?.[1]();
    await vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([]));
    expect(pod.files.has(task.url)).toBe(false);
    expect((await only()).url).toBe(url);
  });

  it.each([
    null,
    'W/"weak"',
  ])("waits for a strong read-back validator when GET returns %s", async (etag) => {
    const { pod, store, task, only } = await setup();
    pod.omitPutEtags = true;
    pod.intercept = ({ url, method }) => {
      if (method === "GET" && url.startsWith(folder) && url.endsWith(".ttl")) {
        const headers = new Headers({ "Content-Type": "text/turtle" });
        if (etag) headers.set("ETag", etag);
        return new Response(pod.files.get(url)?.body, { headers });
      }
    };
    const remove = () => store.deleteTask(task, { trash: true });
    await expect(remove()).rejects.toThrow("Couldn't confirm the copy in Trash");
    await expect(remove()).rejects.toThrow("Couldn't confirm the copy in Trash");
    expect(pod.files.has(task.url)).toBe(true);
    expect(documents(pod)).toHaveLength(1);
    const [address] = documents(pod);
    pod.intercept = undefined;
    await remove();
    expect((await only()).url).toBe(address);
    expect(pod.files.has(task.url)).toBe(false);
  });

  it("drops an unused copy only when a refused DELETE leaves that revision in place", async () => {
    const { pod, task, remove, notice } = await setup();
    pod.intercept = ({ url, method }) =>
      url === task.url && method === "DELETE" ? refuse(403) : undefined;
    expect(await remove()).toBeUndefined();
    expect(pod.files.has(task.url)).toBe(true);
    expect(documents(pod)).toHaveLength(0);
    expect(notice).not.toHaveBeenCalled();
  });

  it("does not write a copy too large to read again", async () => {
    const { store, pod, task } = await setup();
    const large = await store.updateTask(task, (value) => {
      value.description = "a".repeat(505000);
    });
    const onSkipped = vi.fn();
    await expect(store.deleteTask(large, { trash: true, onSkipped })).rejects.toMatchObject({
      status: 413,
    });
    expect(onSkipped).not.toHaveBeenCalled();
    expect(pod.files.has(task.url)).toBe(true);
    expect(pod.files.has(folder)).toBe(false);
  });
});

describe("project deletion and restore", () => {
  it("leaves an unrelated document in a project's comments folder alone", async () => {
    const { pod, store, home, root, only } = await setup();
    const other = new URL("notes.ttl", root.url).href;
    const data = new Store();
    node(other, data).setText(`${NS.DCT}title`, "Separate notes");
    pod.seed(other, await serialize(data));
    await store.deleteProject(home, { trash: true });
    const copy = await only();
    expect(copy.comments).toBe(2);
    expect(pod.files.has(other)).toBe(true);
    expect(await store.deleteForever([copy])).toBe(1);
    expect(pod.files.has(other)).toBe(true);
    await store.restoreFromTrash(copy);
    expect(node(other, await pod.dataset(other)).text(`${NS.DCT}title`)).toBe("Separate notes");
  });

  it("keeps the only complete copy until a pending deletion resumes, even after 30 days", async () => {
    let device = now;
    const { pod, store, task, home, only } = await setup({ now: () => device });
    const second = await store.createTask(home, { title: "Move house", state: "open" });
    pod.intercept = ({ url, method }) =>
      url === second.url && method === "DELETE" ? refuse(503) : undefined;
    await expect(store.deleteProject(home, { trash: true })).rejects.toMatchObject({ status: 503 });
    const copy = await only();
    expect(pod.files.has(task.url)).toBe(false);
    expect(await store.deleteForever([copy])).toBe(1);
    device = new Date(+now + 31 * day);
    pod.modified.set(copy.url, now);
    pod.intercept = ({ url, method }) => {
      if (method === "PUT" && url.startsWith(`${folder}.clock-`)) pod.modified.set(url, device);
    };
    expect((await only()).url).toBe(copy.url);
    expect(pod.files.has(copy.url)).toBe(true);
    await frameStore(pod).deleteProject(home, { trash: true });
    expect(documents(pod)).toEqual([copy.url]);
    expect(pod.files.has(home.url)).toBe(false);
  });

  it("does not take another project's tasks when its folder was reused", async () => {
    const { pod, store, home, task, only } = await setup();
    await store.deleteProject(home, { trash: true });
    const copy = await only();
    const location = home.tracker.stateStore as string;
    await pod.emptyContainer(location);
    const another = await store.createTask(home, { title: "Separate task", state: "open" });
    await expect(store.restoreFromTrash(copy)).rejects.toMatchObject({ status: 409 });
    expect(pod.files.has(another.url)).toBe(true);
    expect(pod.files.has(task.url)).toBe(false);
    expect(pod.files.has(home.url)).toBe(false);
    expect(pod.files.has(copy.url)).toBe(true);
  });

  it("checks even matching task names before restoring anything to a reused folder", async () => {
    const { pod, store, home, root, only } = await setup();
    const last = await store.createTask(home, { title: "Mine", state: "open" }, "zzz");
    await store.deleteProject(home, { trash: true });
    const copy = await only();
    await pod.emptyContainer(home.tracker.stateStore as string);
    const other = await store.createTask(home, { title: "New", state: "open" }, "zzz");
    expect(other.url).toBe(last.url);
    pod.requests.length = 0;
    await expect(store.restoreFromTrash(copy)).rejects.toMatchObject({ status: 409 });
    expect(pod.mutations()).toHaveLength(0);
    expect((await store.readTask(other.url)).task.title).toBe("New");
    expect(pod.files.has(root.url)).toBe(false);
    expect(pod.files.has(copy.url)).toBe(true);
  });

  it("won't remove an imported task whose address would make the copy unreadable", async () => {
    const { pod, store, home } = await setup();
    const url = `${home.tracker.stateStore}imported%252fentry.ttl`;
    pod.seed(url, await serialize(createTask(url, { title: "Keep me", state: "open" })));
    const imported = await store.readTask(url);
    await expect(store.deleteTask(imported, { trash: true })).rejects.toMatchObject({
      status: 400,
      url,
    });
    await expect(store.deleteProject(home, { trash: true })).rejects.toMatchObject({
      status: 400,
      url,
    });
    expect(pod.mutations()).toHaveLength(0);
    expect(pod.files.has(url)).toBe(true);
    expect(pod.files.has(home.url)).toBe(true);
  });

  it("keeps an untitled project and skips comments that disappeared after listing", async () => {
    const { pod, store, home, reply, only } = await setup();
    const external = await pod.dataset(home.url);
    node(home.tracker.id, external).clear(`${NS.DCT}title`);
    pod.seed(home.url, await serialize(external));
    const project = await store.readProject(home.url);
    expect(project.tracker.title).toBeUndefined();
    pod.intercept = ({ url }) => {
      if (url === reply.url) {
        pod.files.delete(url);
        return refuse(410);
      }
    };
    await store.deleteProject(project, { trash: true });
    const copy = await only();
    expect(copy).toMatchObject({ title: "Untitled", tasks: 1, comments: 1 });
    expect((await store.restoreFromTrash(copy)).url).toBe(home.url);
    expect(pod.files.has(reply.url)).toBe(false);
  });

  it("opens the fixed Inbox even when a new project's name cannot be checked", async () => {
    const pod = new Pod();
    const store = frameStore(pod);
    pod.intercept = ({ url }) => (url === folder ? refuse(503) : undefined);
    expect((await store.bootstrapInbox()).tracker.title).toBe("Inbox");
    await expect(store.createProject("Work")).rejects.toMatchObject({ status: 503 });
    expect(pod.files.has(`${store.projects}work.ttl`)).toBe(false);
  });

  it("keeps the project before reserving it, holds the name and restores privately with its tasks", async () => {
    const { pod, cache, store, home, task, root, reply, only } = await setup();
    const source = await store.updateProject(home, (tracker) => {
      tracker.setGroupMembers([webId, "https://someone.test/#me"]);
      tracker.description = "Spring cleaning";
    });
    const second = await store.createTask(source, { title: "Move house", state: "closed" });
    const location = source.tracker.stateStore as string;
    pod.omitPutEtags = true;
    const acl = `${location}.acl`;
    pod.seed(acl, await serialize(new Store()));
    pod.requests.length = 0;
    expect(await cache.deleteProject(source)).toBe(true);
    const saved = await only();
    expect(saved).toMatchObject({ kind: "project", title: "Home", tasks: 2, comments: 2 });
    const writes = pod.mutations().map(({ url }) => url);
    expect(writes.indexOf(saved.url)).toBeLessThan(writes.indexOf(home.url));
    for (const url of [home.url, location, task.url, second.url, root.url, reply.url, acl])
      expect(pod.files.has(url)).toBe(false);
    expect((await store.createProject("Home")).url).toBe(`${store.projects}home-2.ttl`);
    pod.privatePolicies.clear();
    const project = await cache.restoreFromTrash(saved);
    expect(project.url).toBe(home.url);
    expect(project.tracker.description).toBe("Spring cleaning");
    expect(project.tracker.groupMembers).toEqual([webId]);
    expect(cache.getSnapshot().tasks[home.url]?.items).toHaveLength(2);
    expect(
      node(project.tracker.id, project.dataset).text(`${NS.SCHEDULING}deletionState`),
    ).toBeUndefined();
    for (const url of [home.url, location, task.url, second.url, root.url, reply.url]) {
      expect(pod.files.has(url)).toBe(true);
      expect(pod.privatePolicies.has(url)).toBe(true);
    }
    expect(pod.files.has(acl)).toBe(false);
    expect(pod.files.has(saved.url)).toBe(false);
  });

  it("resumes from the first copy on a new device and preserves a newly arrived comment", async () => {
    const { pod, store, home, task, root, only } = await setup();
    const second = await store.createTask(home, { title: "Call mum", state: "open" });
    pod.intercept = ({ url, method }) =>
      url === second.url && method === "DELETE" ? refuse(503) : undefined;
    await expect(store.deleteProject(home, { trash: true })).rejects.toMatchObject({ status: 503 });
    expect(pod.files.has(task.url)).toBe(false);
    const saved = await only();
    pod.intercept = undefined;
    const late = await store.comments(home, second).create("Please keep this");
    const other = frameStore(pod);
    await other.deleteProject(home, { trash: true });
    expect(pod.files.has(home.url)).toBe(false);
    expect(pod.files.has(root.url)).toBe(false);
    expect(pod.files.has(late.url)).toBe(true);
    expect(documents(pod)).toEqual([saved.url]);
    const writes = pod.mutations().filter(({ url }) => url === saved.url);
    expect(writes.filter((r) => r.headers.get("If-None-Match") === "*")).toHaveLength(1);
    expect(writes.slice(1).map((r) => r.headers.get("If-Match"))).toEqual(['"1"', '"2"', '"3"']);
    await expect(other.restoreFromTrash(saved)).rejects.toMatchObject({ status: 412 });
    await other.restoreFromTrash(await only());
    for (const url of [home.url, task.url, second.url, root.url, late.url])
      expect(pod.files.has(url)).toBe(true);
  });

  it("leaves later task edits alone when resuming a project deletion", async () => {
    const { pod, store, home, task } = await setup();
    pod.intercept = ({ url, method }) =>
      url === task.url && method === "DELETE" ? refuse(503) : undefined;
    await expect(store.deleteProject(home, { trash: true })).rejects.toMatchObject({ status: 503 });
    pod.intercept = undefined;
    await store.updateTask(task, (value) => {
      value.title = "Edited since";
    });
    await expect(frameStore(pod).deleteProject(home, { trash: true })).rejects.toMatchObject({
      status: 412,
    });
    expect((await store.readTask(task.url)).task.title).toBe("Edited since");
    expect(documents(pod)).toHaveLength(1);
  });

  it("leaves an unreadable comment until its project is purged", async () => {
    const { pod, cache, home, root, only } = await setup();
    pod.intercept = ({ url }) => (url === root.url ? refuse(403) : undefined);
    expect(await cache.deleteProject(home)).toBe(true);
    const saved = await only();
    expect(saved.comments).toBe(1);
    expect(pod.files.has(root.url)).toBe(true);
    await expect(cache.deleteForever([saved])).rejects.toMatchObject({ status: 403 });
    expect(pod.files.has(saved.url)).toBe(true);
    pod.intercept = undefined;
    expect(await cache.deleteForever([saved])).toBe(0);
    for (const url of [saved.url, root.url, home.tracker.stateStore as string])
      expect(pod.files.has(url)).toBe(false);
  });

  it("does not claim a project if a copy can't be made just now", async () => {
    const { pod, cache, home, task } = await setup();
    pod.intercept = ({ url, method }) =>
      url.startsWith(folder) && method === "PUT" ? refuse(503) : undefined;
    expect(await cache.deleteProject(home)).toBeUndefined();
    expect(pod.files.has(task.url)).toBe(true);
    expect((await pod.dataset(home.url)).equals(home.dataset)).toBe(true);
    expect(documents(pod)).toHaveLength(0);
  });

  it("keeps the whole project when the pod is full", async () => {
    const { pod, cache, home, task, root, reply, failure, notice } = await setup();
    pod.intercept = ({ url, method }) =>
      url.startsWith(folder) && method === "PUT" ? refuse(507) : undefined;
    expect(await cache.deleteProject(home)).toBeUndefined();
    for (const item of [home, task, root, reply]) expect(pod.files.has(item.url)).toBe(true);
    expect(failure).toHaveBeenCalledWith(
      expect.objectContaining({ status: 507 }),
      expect.any(Function),
    );
    expect(notice).not.toHaveBeenCalled();
    expect(documents(pod)).toHaveLength(0);
  });
});

const day = 86_400_000;
describe("the pod's clock and this device's", () => {
  it.each([
    ["only this device says 31 days", 31, 1, false],
    ["only the pod says 31 days", 1, 31, false],
    ["the device says exactly 30 days", 30, 31, false],
    ["the pod says exactly 30 days", 31, 30, false],
    ["there are no pod times", 31, undefined, false],
    ["both say 31 days", 31, 31, true],
  ] as const)("expires only after 30 days when %s", async (_, localDays, remoteDays, expired) => {
    let device = now;
    const { pod, cache, remove, only } = await setup({ now: () => device });
    expect(await remove()).toBe(true);
    const saved = await only();
    device = new Date(+now + localDays * day);
    const server = new Date("2025-11-21T16:05:00Z");
    if (remoteDays !== undefined) pod.modified.set(saved.url, new Date(+server - remoteDays * day));
    pod.omitPutEtags = true;
    pod.intercept = ({ url, method }) => {
      if (method === "PUT" && url.startsWith(`${folder}.clock-`)) pod.modified.set(url, server);
    };
    const result = await cache.loadTrash();
    expect(result.items).toHaveLength(expired ? 0 : 1);
    expect(pod.files.has(saved.url)).toBe(!expired);
    expect([...pod.files.keys()].some((url) => url.startsWith(`${folder}.clock-`))).toBe(false);
    if (localDays <= 30)
      expect(pod.mutations().some(({ url }) => url.startsWith(`${folder}.clock-`))).toBe(false);
  });

  it.each([
    "clock",
    "listing",
    "no timestamp",
    "purge",
  ])("retains and retries after a failed %s", async (where) => {
    let device = now;
    const { pod, cache, remove, only } = await setup({ now: () => device });
    await remove();
    const saved = await only();
    device = new Date(+now + 31 * day);
    pod.modified.set(saved.url, now);
    let clock = "";
    let fail = true;
    pod.intercept = ({ method, url }) => {
      if (method === "PUT" && url.startsWith(`${folder}.clock-`)) {
        if (fail && where === "clock") return refuse(403);
        clock = url;
        if (!fail || where !== "no timestamp") pod.modified.set(clock, device);
      }
      if (fail && where === "listing" && method === "GET" && url === folder && clock)
        return refuse(503);
      if (fail && where === "purge" && method === "DELETE" && url === saved.url) return refuse(403);
    };
    expect((await only()).url).toBe(saved.url);
    expect(pod.files.has(clock)).toBe(false);
    fail = false;
    expect((await cache.loadTrash()).items).toEqual([]);
    expect(documents(pod)).toEqual([]);
  });
});

describe("the list in Trash", () => {
  it("sorts newest first, breaking ties by address, and refuses a replaced copy", async () => {
    let date = now;
    const { pod, cache, home, remove, only } = await setup({ now: () => date });
    await remove();
    const first = await only();
    date = new Date(+now + 1000);
    for (const title of ["Second", "Third"]) {
      const task = await cache.createTask(home, { title });
      if (!task) throw new Error("Missing task");
      await cache.deleteTask(task, { trash: true });
    }
    const { items } = await cache.loadTrash();
    expect(items[2]?.url).toBe(first.url);
    expect(items.map(({ url }) => url).slice(0, 2)).toEqual(documents(pod).slice(1).sort());
    pod.seed(first.url, await serialize(await pod.dataset(first.url)));
    await expect(cache.restoreFromTrash(first)).rejects.toMatchObject({ status: 412 });
    expect(await cache.deleteForever(items)).toBe(1);
    expect((await only()).url).toBe(first.url);
  });

  it("distinguishes incomplete, empty and forbidden listings and ignores a stale entry", async () => {
    const { pod, cache, remove, only } = await setup();
    expect(await cache.loadTrash()).toEqual({ items: [], incomplete: false });
    await remove();
    const saved = await only();
    pod.intercept = ({ url }) => (url === saved.url ? refuse(410) : undefined);
    expect(await cache.loadTrash()).toEqual({ items: [], incomplete: false });
    pod.intercept = ({ url }) => (url === saved.url ? refuse(503) : undefined);
    expect(await cache.loadTrash()).toEqual({ items: [], incomplete: true });
    pod.intercept = ({ url }) => (url === folder ? refuse(403) : undefined);
    await expect(cache.loadTrash()).rejects.toMatchObject({ status: 403 });
    pod.intercept = undefined;
    pod.seed(`${folder}invalid.ttl`, await serialize(new Store()));
    pod.seed(`${folder}foreign.txt`, "");
    const data = await pod.dataset(folder);
    node(folder, data).iris(`${NS.LDP}contains`).add("https://other.test/identity.ttl");
    pod.seed(folder, await serialize(data));
    expect(await cache.loadTrash()).toEqual({ items: [saved], incomplete: true });
    expect(pod.requests.some(({ url }) => !url.startsWith(storage) || url.endsWith(".txt"))).toBe(
      false,
    );
  });

  it("confirms a lost final DELETE reply and refuses to follow a supplied address", async () => {
    const { pod, cache, remove, only } = await setup();
    await remove();
    const item = await only();
    pod.intercept = ({ method, url }) => {
      if (url === item.url && method === "DELETE") {
        pod.files.delete(url);
        throw new TypeError("Lost final reply");
      }
    };
    await expect(
      cache.restoreFromTrash({ ...item, url: "https://other.test/a.ttl" }),
    ).rejects.toMatchObject({ status: 400 });
    expect(pod.requests.every(({ url }) => url.startsWith(storage))).toBe(true);
    expect(await cache.deleteForever([item])).toBe(0);
    expect(pod.files.has(item.url)).toBe(false);
  });
});

describe("recovery boundaries", () => {
  it("restores an empty project privately and registers its folder again", async () => {
    const pod = new Pod();
    const { store, cache } = await setup(
      { typeIndex: true, ensurePrivateIndexAccess: pod.ensurePrivateIndexAccess },
      pod,
    );
    const project = await cache.createProject("Empty");
    if (!project) throw new Error("Missing project");
    expect(await cache.deleteProject(project)).toBe(true);
    const [item] = (await cache.loadTrash()).items;
    if (!item) throw new Error("Missing project copy");
    const index = `${storage}settings/privateTypeIndex.ttl`;
    expect(pod.files.delete(index)).toBe(true);
    // A linked but inaccessible index cannot be silently replaced. Restore stays recoverable.
    await expect(cache.restoreFromTrash(item)).rejects.toMatchObject({ status: 404, url: index });
    expect(pod.files.has(item.url)).toBe(true);
    expect(pod.files.has(project.url)).toBe(false);
    const empty = new Store();
    node(index, empty).types.add(`${NS.SOLID}TypeIndex`);
    pod.seed(index, await serialize(empty));
    await cache.restoreFromTrash(item);
    const folder = project.tracker.stateStore as string;
    expect(pod.files.has(folder)).toBe(true);
    const indexData = await pod.dataset(index);
    expect(
      [...indexData].some(
        ({ subject }) =>
          node(subject.value, indexData).iri(`${NS.SOLID}instanceContainer`) === folder,
      ),
    ).toBe(true);
    expect((await store.listTasks(folder)).length).toBe(0);
  });

  it("reserves names through a retried creation as well as a fresh one", async () => {
    const { cache, store, home } = await setup();
    await cache.deleteProject(home);
    await expect(
      store.createProject("Home", false, {
        owner: "reserved",
        reservation: { name: "home", dataset: home.dataset },
      }),
    ).rejects.toMatchObject({ status: 409, url: folder });
  });

  it("keeps a copy if the original project address was taken by someone else", async () => {
    const { cache, pod, home, only } = await setup();
    await cache.deleteProject(home);
    const saved = await only();
    pod.seed(home.url, await serialize(home.dataset));
    const writes = pod.mutations().length;
    await expect(cache.restoreFromTrash(saved)).rejects.toMatchObject({
      status: 409,
      url: home.url,
    });
    expect(pod.mutations()).toHaveLength(writes);
    expect(pod.files.has(saved.url)).toBe(true);
  });

  it("restores the project once when the final tracker reply is lost", async () => {
    const { cache, pod, home, task, only } = await setup();
    await cache.deleteProject(home);
    const saved = await only();
    pod.intercept = ({ method, url, body }) => {
      if (method === "PUT" && url === home.url) {
        pod.seed(url, body);
        throw new TypeError("Lost reply");
      }
    };
    await expect(cache.restoreFromTrash(saved)).rejects.toMatchObject({ status: 0 });
    expect(pod.files.has(saved.url)).toBe(true);
    pod.intercept = undefined;
    const store = frameStore(pod);
    await store.restoreFromTrash(saved);
    expect(pod.files.has(saved.url)).toBe(false);
    expect(
      (await store.listTasks(home.tracker.stateStore as string)).map(({ url }) => url),
    ).toEqual([task.url]);
  });

  it("refuses to publish into a previously shared task folder until it is private", async () => {
    let blocked = "";
    const { pod, home, cache, only } = await setup({
      ensurePrivateTasksAccess: async (url) => url !== blocked,
    });
    await cache.deleteProject(home);
    const saved = await only();
    blocked = home.tracker.stateStore as string;
    await expect(cache.restoreFromTrash(saved)).rejects.toMatchObject({
      status: 403,
      url: blocked,
    });
    expect(pod.files.has(home.url)).toBe(false);
    expect(pod.files.has(saved.url)).toBe(true);
    blocked = "";
    expect((await cache.restoreFromTrash(saved)).url).toBe(home.url);
  });

  it.each(["tasks", "comments"])("checks the %s folder again after restoring it", async (part) => {
    const pod = new Pod();
    let hidden = "";
    const { home, root, cache, only } = await setup(
      {
        ensurePrivateTasksAccess: async (url) => url !== hidden || !pod.files.has(url),
      },
      pod,
    );
    await cache.deleteProject(home);
    const saved = await only();
    hidden = `${home.tracker.stateStore}${part === "tasks" ? "" : "comments/"}`;
    await expect(cache.restoreFromTrash(saved)).rejects.toMatchObject({ status: 403, url: hidden });
    expect(pod.files.has(home.url)).toBe(false);
    expect(pod.files.has(root.url)).toBe(false);
    expect(pod.files.has(saved.url)).toBe(true);
    hidden = "";
    expect((await cache.restoreFromTrash(saved)).url).toBe(home.url);
  });

  it("never follows a pending marker to the copy of a different project", async () => {
    const { pod, store, home, inbox, only } = await setup();
    await store.deleteProject(home, { trash: true });
    const copy = await only();
    const dataset = await pod.dataset(inbox.url);
    const marker = node(inbox.tracker.id, dataset);
    marker.setText(`${NS.SCHEDULING}deletionState`, "pending");
    marker.setText(`${NS.SCHEDULING}initializationOwner`, `claim:${copy.url.slice(folder.length)}`);
    pod.seed(inbox.url, await serialize(dataset));
    await expect(store.deleteProject(inbox, { trash: true })).rejects.toMatchObject({
      status: 409,
    });
    expect(pod.files.has(inbox.url)).toBe(true);
    expect(pod.files.has(copy.url)).toBe(true);
  });

  it("can finish a pending project deletion that had no room for a copy", async () => {
    const { pod, store, task, home } = await setup();
    pod.intercept = ({ method, url }) => {
      if (url.startsWith(folder) && method === "PUT") return refuse(507);
      if (url === task.url && method === "DELETE") return refuse(503);
    };
    await expect(store.deleteProject(home, { trash: true })).rejects.toMatchObject({ status: 507 });
    expect(pod.files.has(task.url)).toBe(true);
    expect(pod.files.has(home.url)).toBe(true);
    pod.intercept = ({ method, url }) =>
      url === task.url && method === "DELETE" ? refuse(503) : undefined;
    await expect(store.deleteProject(home, { trash: true })).rejects.toMatchObject({ status: 503 });
    pod.intercept = undefined;
    const onSkipped = vi.fn();
    await frameStore(pod).deleteProject(home, { trash: true, onSkipped });
    expect(onSkipped).not.toHaveBeenCalled();
    expect(pod.files.has(home.url)).toBe(false);
    expect(documents(pod)).toHaveLength(1);
    expect((await store.loadTrash()).items[0]?.tasks).toBe(1);
  });

  it("preserves unreadable comments in a project being recreated", async () => {
    const { store, pod, home, root, task, only } = await setup();
    const comments = `${home.tracker.stateStore}comments/`;
    pod.intercept = ({ url, method }) =>
      url === comments && method === "GET" ? refuse(403) : undefined;
    await store.deleteProject(home, { trash: true });
    pod.intercept = undefined;
    const saved = await only();
    expect(pod.files.has(root.url)).toBe(true);
    pod.seed(task.url, await serialize(task.dataset));
    expect(await store.deleteForever([saved])).toBe(0);
    expect(pod.files.has(root.url)).toBe(true);
  });

  it.each([
    "task",
    "project",
  ])("keeps the only copy if unused %s cleanup also fails", async (kind) => {
    const { store, pod, task, home } = await setup();
    const target = kind === "task" ? task.url : home.url;
    pod.intercept = ({ url, method }) => {
      if (url === target && method !== "GET") return refuse(403);
      if (url.startsWith(folder) && method === "DELETE") return refuse(503);
    };
    await expect(
      kind === "task"
        ? store.deleteTask(task, { trash: true })
        : store.deleteProject(home, { trash: true }),
    ).rejects.toMatchObject({ status: 403 });
    expect(pod.files.has(target)).toBe(true);
    expect(documents(pod)).toHaveLength(1);
  });

  it("never overwrites another copy or treats a changed copy as a successful retry", async () => {
    const { pod, store, home, task, remove, failure } = await setup({ uuid: () => "fixed" });
    const address = `${folder}fixed.ttl`;
    pod.intercept = ({ url, method }) =>
      url === task.url && method === "DELETE" ? refuse(503) : undefined;
    expect(await remove()).toBeUndefined();
    const data = await pod.dataset(address);
    node(address, data).setDate(`${NS.PROV}invalidatedAtTime`, new Date(+now - 1));
    pod.seed(address, await serialize(data));
    pod.intercept = undefined;
    await expect(store.deleteTask(task, { trash: true })).rejects.toMatchObject({ status: 412 });
    await expect(store.deleteTask(task, { trash: true })).rejects.toMatchObject({ status: 412 });
    expect(pod.files.has(home.url) && pod.files.has(task.url)).toBe(true);
    expect(failure).toHaveBeenCalledOnce();
    expect(isomorphic([...(await pod.dataset(address))], [...data])).toBe(true);
  });

  it("refuses a malformed copy name before it writes a task elsewhere", async () => {
    const { cache, pod, inbox, home, only, remove } = await setup({ uuid: () => "odd.name" });
    await remove();
    const saved = await only();
    await cache.archiveProject(home);
    await expect(cache.restoreFromTrash(saved, inbox)).rejects.toMatchObject({ status: 400 });
    expect(pod.files.has(saved.url)).toBe(true);
  });

  it("rejects an invalid copy destination and leaves the original in place", async () => {
    const { task, pod } = await setup();
    const store = new TaskStore({
      storage,
      webId,
      fetch: pod.fetch,
      uuid: () => "../wrong",
      typeIndex: false,
      ensurePrivateTasksAccess: pod.ensurePrivateIndexAccess,
    });
    await expect(store.deleteTask(task, { trash: true })).rejects.toMatchObject({ status: 400 });
    expect(pod.mutations()).toEqual([]);
  });

  it("does not keep a copy of another pod's tasks", async () => {
    const other = new Pod();
    const remote = `${storage}other/`;
    await other.emptyContainer(remote);
    const foreign = new TaskStore({
      storage: remote,
      webId,
      fetch: other.fetch,
      typeIndex: false,
      ensurePrivateTasksAccess: other.ensurePrivateIndexAccess,
    });
    const project = await foreign.createProject("Other");
    const task = await foreign.createTask(project, { title: "Shared", state: "open" });
    const onSkipped = vi.fn();
    await frameStore(other).deleteTask(task, { trash: true, onSkipped });
    expect(other.files.has(task.url)).toBe(false);
    expect(onSkipped).toHaveBeenCalled();
    expect(documents(other)).toEqual([]);
  });

  it("ignores a failed clock cleanup and hides the clock document", async () => {
    let device = now;
    const { pod, only, remove } = await setup({ now: () => device });
    await remove();
    const saved = await only();
    device = new Date(+now + 32 * day);
    pod.intercept = ({ url, method }) =>
      url.startsWith(`${folder}.clock-`) && method === "DELETE" ? refuse(403) : undefined;
    expect((await only()).url).toBe(saved.url);
    expect((await only()).url).toBe(saved.url);
  });
});

describe("Undo and expiry", () => {
  it.each([
    "promote",
    "cascade",
  ] as const)("undoes a project family deletion (%s), including the children's place", async (choice) => {
    const { pod, cache, home, store, notice, task } = await setup();
    const child = await cache.createProject("Kitchen");
    if (!child) throw new Error("Missing child");
    await cache.setProjectParent(child, home.url);
    const another = await cache.createTask(child, { title: "Get the milk" });
    if (!another) throw new Error("Missing child task");
    expect(await cache.deleteProject(home, choice)).toBe(true);
    expect(documents(pod)).toHaveLength(choice === "cascade" ? 2 : 1);
    expect(notice).toHaveBeenCalledWith(
      choice === "cascade" ? "Deleted 2 projects" : "Deleted 'Home'",
      expect.any(Function),
    );
    const undo = notice.mock.calls.at(-1)?.[1];
    await undo();
    expect((await store.readProject(child.url)).tracker.parent).toBe(home.tracker.id);
    expect(
      cache
        .getSnapshot()
        .views.map(({ url }) => url)
        .sort(),
    ).toEqual([task.url, another.url].sort());
    expect(documents(pod)).toHaveLength(0);
  });

  it("also explains a newer comment kept when using Undo", async () => {
    const { cache, pod, home, notice, comments, root } = await setup();
    pod.intercept = async ({ method, url }) => {
      if (method === "DELETE" && url === root.url) {
        pod.intercept = undefined;
        await comments.edit(root, "The revised instalment");
      }
    };
    expect(await cache.deleteProject(home)).toBeUndefined();
    expect(await cache.deleteProject(home)).toBe(true);
    const undo = notice.mock.calls.at(-1)?.[1];
    await undo();
    expect((await comments.list())[0]?.root.text).toBe("The revised instalment");
    expect(notice).toHaveBeenLastCalledWith(
      "Project restored privately. We kept the newer comments.",
    );
  });

  it("does not move promoted children back over a newer change", async () => {
    const { cache, home, store, notice } = await setup();
    const child = await cache.createProject("Kitchen");
    if (!child) throw new Error("Missing child");
    await cache.setProjectParent(child, home.url);
    await cache.deleteProject(home, "promote");
    const undo = notice.mock.calls.at(-1)?.[1];
    const changed = await cache.createProject("New parent");
    if (!changed) throw new Error("Missing parent");
    await cache.setProjectParent(child, changed.url);
    await undo();
    expect((await store.readProject(child.url)).tracker.parent).toBe(changed.tracker.id);
  });

  it("does not adopt an unrelated copy on Undo", async () => {
    const { cache, pod, home, notice, only } = await setup();
    await cache.deleteProject(home);
    const undo = notice.mock.calls.at(-1)?.[1];
    const saved = await only();
    pod.seed(saved.url, await serialize(await pod.dataset(saved.url)));
    await undo();
    expect(notice).toHaveBeenLastCalledWith(
      "Couldn't finish restoring. Check Trash and try again.",
    );
    expect(pod.files.has(home.url)).toBe(false);
    expect(pod.files.has(saved.url)).toBe(true);
  });

  it("confirms a lost final tracker response but fails on a still present tracker", async () => {
    const { cache, pod, home, notice } = await setup();
    let lost = false;
    pod.intercept = ({ url, method }) => {
      if (url === home.url && method === "DELETE") {
        if (!lost) return refuse(503);
        pod.files.delete(url);
        throw new TypeError("Lost reply");
      }
    };
    expect(await cache.deleteProject(home)).toBeUndefined();
    expect(notice).not.toHaveBeenCalled();
    lost = true;
    expect(await cache.deleteProject(home)).toBe(true);
    expect(documents(pod)).toHaveLength(1);
    expect(notice).toHaveBeenCalledWith("Deleted 'Home'", expect.any(Function));
  });

  it("expires older items in the background on deletion and retries failed listings", async () => {
    let device = now;
    const { store, task, pod, home } = await setup({ now: () => device });
    let fail = true;
    pod.intercept = ({ url, method }) => {
      if (url === folder && method === "GET" && documents(pod).length && fail) return refuse(503);
      if (url.startsWith(`${folder}.clock-`) && method === "PUT") pod.modified.set(url, device);
    };
    await store.deleteTask(task, { trash: true });
    const [first] = documents(pod);
    if (!first) throw new Error("Missing first copy");
    await vi.waitFor(() =>
      expect(
        pod.requests.filter(({ url, method }) => url === folder && method === "GET").length,
      ).toBeGreaterThan(1),
    );
    fail = false;
    pod.modified.set(first, device);
    device = new Date(+now + 31 * day);
    const second = await store.createTask(home, { title: "Second", state: "open" });
    await store.deleteTask(second, { trash: true });
    await vi.waitFor(() => expect(pod.files.has(first)).toBe(false));
    expect(documents(pod)).toHaveLength(1);
  });
});

it("copies other threads while an unreadable root and its replies stay in place", async () => {
  const { pod, root, reply, comments, cache, remove, only } = await setup();
  const second = await comments.create("Read this too");
  pod.intercept = ({ url }) => (url === root.url ? refuse(403) : undefined);
  await remove();
  const item = await only();
  expect(item.comments).toBe(1);
  expect(pod.files.has(root.url) && pod.files.has(reply.url)).toBe(true);
  expect(pod.files.has(second.url)).toBe(false);
  pod.intercept = undefined;
  await cache.restoreFromTrash(item);
  expect((await comments.list()).map(({ root }) => root.url).sort()).toEqual(
    [root.url, second.url].sort(),
  );
});

it("requires the refused copy to succeed before resolving a lost DELETE response", async () => {
  const { pod, task, notice, failure, remove, only } = await setup();
  let full = true;
  pod.intercept = ({ url, method }) => {
    if (url === folder && full) return refuse(507);
    if (url === task.url && method === "DELETE") {
      pod.files.delete(url);
      throw new Error("Lost reply");
    }
  };
  expect(await remove()).toBeUndefined();
  expect(failure).toHaveBeenCalledWith(
    expect.objectContaining({ status: 507 }),
    expect.any(Function),
  );
  expect(pod.files.has(task.url)).toBe(true);
  expect(documents(pod)).toEqual([]);
  full = false;
  expect(await remove()).toBe(true);
  expect(notice).not.toHaveBeenCalled();
  expect(pod.files.has(task.url)).toBe(false);
  expect((await only()).comments).toBe(2);
});

it("flags a forbidden copy and leaves it intact", async () => {
  const { pod, cache, remove, only } = await setup();
  await remove();
  const item = await only();
  pod.intercept = ({ url }) => (url === item.url ? refuse(403) : undefined);
  expect(await cache.loadTrash()).toEqual({ items: [], incomplete: true, forbidden: true });
  expect(pod.files.has(item.url)).toBe(true);
});

it("keeps the sole complete copy after a refusal when renewing a pending claim", async () => {
  const { pod, store, home, task, only } = await setup();
  pod.intercept = ({ url, method }) =>
    url === task.url && method === "DELETE" ? refuse(503) : undefined;
  await expect(store.deleteProject(home, { trash: true })).rejects.toMatchObject({ status: 503 });
  const copy = await only();
  pod.intercept = ({ url, method }) =>
    url === home.url && method === "PUT" ? refuse(403) : undefined;
  await expect(store.deleteProject(home, { trash: true })).rejects.toMatchObject({ status: 403 });
  expect(pod.files.has(copy.url)).toBe(true);
});
