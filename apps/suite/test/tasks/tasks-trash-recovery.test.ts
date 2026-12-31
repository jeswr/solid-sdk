// AUTHORED-BY GPT-6.3 Astra
import { describe, expect, it, vi } from "vitest";
import { RdfIO } from "../../src/apps/tasks/lib/model/io";
import { NS, node, type Store, serialize } from "../../src/apps/tasks/lib/model/rdf";
import { TaskStore } from "../../src/apps/tasks/lib/model/store";
import { cleanupEtag, trashFolder } from "../../src/apps/tasks/lib/model/trash";
import {
  changeTrashState,
  createOnce,
  restoreRevision,
  type TrashAttempts,
} from "../../src/apps/tasks/lib/model/trash-store";
import { now, storage, webId } from "./pod";
import { frameCache, frameStore } from "./tasks-frame-fixtures";

const bin = trashFolder(`${storage}tasks/projects/`);
const refused = (status: number) => new Response(null, { status });
async function home() {
  const f = await frameCache();
  const project = await f.cache.createProject("Garden");
  if (!project) throw new Error("Missing project");
  await f.cache.loadTasks(project);
  const task = await f.cache.createTask(project, { title: "Order seeds" });
  if (!task) throw new Error("Missing task");
  const threads = f.store.comments(project, task);
  const root = await threads.create("Keep this note");
  const other = frameStore(f.pod);
  const only = async () => {
    const { items } = await other.loadTrash();
    expect(items).toHaveLength(1);
    if (!items[0]) throw new Error("Missing backup");
    return items[0];
  };
  return { ...f, project, task, threads, root, other, only };
}

describe("two devices using Trash", () => {
  it.each([
    "creator",
    "retry",
  ])("protects the shared copy when the %s loses the race to mark the project", async (loser) => {
    const { pod, store, other, project, task, only } = await home();
    const reached = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const deleting = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    let marks = 0;
    const both = Promise.withResolvers<void>();
    pod.intercept = async ({ url, method }) => {
      if (url === project.url && method === "PUT") {
        if (++marks === 1) {
          reached.resolve();
          if (loser === "creator") await resume.promise;
          else await both.promise;
        } else {
          both.resolve();
          if (loser === "retry") await resume.promise;
        }
      }
      if (method === "DELETE" && url === task.url) {
        deleting.resolve();
        await finish.promise;
      }
    };
    const creator = store.deleteProject(project, { trash: true });
    await reached.promise;
    const retry = other.deleteProject(project, { trash: true });
    await deleting.promise;
    try {
      const failed = expect(loser === "creator" ? creator : retry).rejects.toMatchObject({
        status: 412,
      });
      resume.resolve();
      await failed;
      const copy = await only();
      expect(copy.phase).toBe("deleting");
      await expect(other.restoreFromTrash(copy)).rejects.toMatchObject({ status: 409 });
      expect(await other.deleteForever([copy])).toBe(1);
    } finally {
      finish.resolve();
      await (loser === "creator" ? retry : creator);
    }
    await other.restoreFromTrash(await only());
    expect((await store.readTask(task.url)).task.title).toBe("Order seeds");
  });

  it.each([
    false,
    true,
  ])("fences a late clean-up of a refused mark (already removed: %s)", async (early) => {
    const { pod, store, other, project, task, root, only } = await home();
    // Use a saved edit: the first parse of a freshly created tracker can
    // reorder its predicates and so change a byte-based validator.
    await store.updateProject(project, (tracker) => {
      tracker.description = "Leave this alone";
    });
    pod.contentEtags = true;
    const current = await store.readProject(project.url);
    const original = pod.files.get(project.url)?.body;
    const cleaning = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let first = true;
    pod.intercept = async ({ url, method, headers }) => {
      if (first && url === project.url && method === "PUT") {
        first = false;
        return refused(403);
      }
      if (!url.startsWith(bin)) return;
      if (method === "DELETE") {
        cleaning.resolve();
        await release.promise;
      }
      if (method === "PUT" && headers.has("If-Match") && early) {
        release.resolve();
        await failure;
      }
    };
    const failure = expect(store.deleteProject(current, { trash: true })).rejects.toMatchObject({
      status: 403,
    });
    await cleaning.promise;
    const retry = other.deleteProject(current, { trash: true });
    if (early) {
      await expect(retry).rejects.toMatchObject({ status: 412 });
      expect(pod.files.has(task.url) && pod.files.has(root.url)).toBe(true);
      expect(pod.files.get(project.url)?.body).toBe(original);
      expect((await store.readProject(project.url)).etag).toBe(current.etag);
      pod.intercept = undefined;
      await other.deleteProject(current, { trash: true });
    } else {
      await retry;
      release.resolve();
      await failure;
    }
    pod.intercept = undefined;
    expect(pod.files.has(project.url)).toBe(false);
    await other.restoreFromTrash(await only());
    expect(pod.files.has(task.url) && pod.files.has(root.url)).toBe(true);
  });

  it("releases its own pending claim when the mark arrived but its reply did not", async () => {
    const { pod, store, project, task, other, only } = await home();
    pod.intercept = ({ url, method, body }) => {
      if (url === project.url && method === "PUT") {
        pod.seed(url, body);
        throw new TypeError("Lost the reply");
      }
    };
    await expect(store.deleteProject(project, { trash: true })).rejects.toMatchObject({
      status: 0,
    });
    pod.intercept = undefined;
    expect((await only()).phase).toBe("interrupted");
    await other.deleteProject(await other.readProject(project.url), { trash: true });
    expect(pod.files.has(task.url)).toBe(false);
    expect((await only()).phase).toBeUndefined();
  });

  it("recognises its own renewed copy after losing both the reply and the first read-back", async () => {
    const { pod, store, other, project, task, only } = await home();
    pod.intercept = ({ url, method }) =>
      url === project.url && method === "PUT" ? refused(503) : undefined;
    await expect(store.deleteProject(project, { trash: true })).rejects.toMatchObject({
      status: 503,
    });
    const copy = await only();
    let sent = false;
    let missed = false;
    pod.intercept = ({ url, method, headers, body }) => {
      if (url !== copy.url) return;
      if (!sent && method === "PUT" && headers.has("If-Match")) {
        sent = true;
        pod.seed(url, body);
        throw new TypeError("Response lost");
      }
      if (sent && !missed && method === "GET") {
        missed = true;
        return refused(503);
      }
    };
    await expect(other.deleteProject(project, { trash: true })).rejects.toMatchObject({
      status: 503,
    });
    pod.intercept = undefined;
    expect(missed).toBe(true);
    expect(pod.files.has(task.url)).toBe(true);
    expect(await only()).toMatchObject({ url: copy.url, phase: "interrupted" });
    await frameStore(pod).deleteProject(await store.readProject(project.url), { trash: true });
    expect((await only()).phase).toBeUndefined();
    await other.restoreFromTrash(await only());
    expect((await other.readTask(task.url)).task.title).toBe("Order seeds");
  });

  it.each([
    "refused",
    "restoring",
  ])("stops before removing a task when the recovered copy is %s", async (state) => {
    const { pod, store, project, task, root, other, only } = await home();
    pod.intercept = ({ url, method }) =>
      url === project.url && method === "PUT" ? refused(503) : undefined;
    await expect(store.deleteProject(project, { trash: true })).rejects.toMatchObject({
      status: 503,
    });
    const item = await only();
    expect(item.phase).toBe("interrupted");
    const reached = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    let claimed = false;
    pod.intercept = async ({ url, method, headers }) => {
      if (!claimed && url === item.url && method === "PUT" && headers.has("If-Match")) {
        claimed = true;
        if (state === "refused") return refused(503);
        reached.resolve();
        await resume.promise;
      }
    };
    const retry = other.deleteProject(project, { trash: true });
    if (state === "restoring") {
      await reached.promise;
      const io = new RdfIO(pod.fetch);
      await changeTrashState(io, await io.read(item.url), {
        phase: "restoring",
        destination: project.url,
      });
      resume.resolve();
    }
    await expect(retry).rejects.toMatchObject({ status: state === "refused" ? 503 : 412 });
    expect(pod.files.has(task.url) && pod.files.has(root.url)).toBe(true);
    pod.intercept = undefined;
    const saved = await only();
    expect(saved.phase).toBe(state === "refused" ? "interrupted" : "restoring");
    if (state === "refused")
      await store.deleteProject(await store.readProject(project.url), { trash: true });
    await other.restoreFromTrash(await only());
    expect((await store.readTask(task.url)).task.title).toBe("Order seeds");
  });

  it.each([
    ["task", false, false],
    ["task", false, true],
    ["task", true, false],
    ["task", true, true],
    ["project", false, false],
    ["project", false, true],
    ["project", true, false],
    ["project", true, true],
  ] as const)("keeps the restored %s when a timed-out DELETE arrives late (content versions %s, retried %s)", async (kind, byContent, retry) => {
    const { pod, store, task, other, project, root, only } = await home();
    pod.contentEtags = byContent;
    const source = await store.readTask(task.url);
    const original = pod.files.get(task.url)?.body;
    const tracker = await store.readProject(project.url);
    const remove = () =>
      kind === "task"
        ? store.deleteTask(source, { trash: true })
        : store.deleteProject(tracker, { trash: true });
    let delayed: Headers | undefined;
    pod.intercept = ({ method, url, headers }) => {
      if (method === "DELETE" && url === task.url) {
        delayed = headers;
        return refused(504);
      }
    };
    await expect(remove()).rejects.toMatchObject({ status: 504 });
    expect(delayed?.get("If-Match")).toBe(source.etag);
    pod.intercept = undefined;
    if (retry) await remove();
    const copy = await only();
    pod.requests.length = 0;
    pod.omitPutEtags = retry;
    await other.restoreFromTrash(copy);
    if (retry)
      expect(
        pod
          .mutations()
          .filter(({ url }) => url === task.url)
          .map(({ body }) => body),
      ).not.toContain(original);
    const late = await pod.fetch(task.url, { method: "DELETE", headers: delayed as Headers });
    expect(late.status).toBe(412);
    expect((await store.readTask(task.url)).task.title).toBe("Order seeds");
    expect(pod.files.has(root.url)).toBe(true);
    expect(pod.files.has(copy.url)).toBe(false);
  });

  it.each([
    "task",
    "project",
  ])("respects a different tab's pending DELETE when restoring a separate %s copy", async (kind) => {
    const { pod, store, task, project, other, only } = await home();
    pod.contentEtags = true;
    const source = await store.readTask(task.url);
    let delayed: Headers | undefined;
    pod.intercept = ({ method, url, headers }) => {
      if (method === "DELETE" && url === task.url) {
        delayed = headers;
        return refused(504);
      }
    };
    await expect(store.deleteTask(source, { trash: true })).rejects.toMatchObject({ status: 504 });
    const first = await only();
    pod.intercept = undefined;
    if (kind === "task") await other.deleteTask(source, { trash: true });
    else await other.deleteProject(await other.readProject(project.url), { trash: true });
    const fresh = frameStore(pod);
    const second = (await fresh.loadTrash()).items.find((item) => item.url !== first.url);
    if (!second) throw new Error("Missing other device's copy");
    await fresh.restoreFromTrash(second);
    expect(
      (await pod.fetch(task.url, { method: "DELETE", headers: delayed as Headers })).status,
    ).toBe(412);
    expect((await fresh.readTask(task.url)).task.title).toBe("Order seeds");
  });

  it.each([
    "read",
    "interruption",
  ])("protects a delayed DELETE after a failed %s and retry", async (failure) => {
    const { pod, store, task, other, only } = await home();
    pod.contentEtags = true;
    const source = await store.readTask(task.url);
    let delayed: Headers | undefined;
    pod.intercept = ({ method, url, headers }) => {
      if (method === "DELETE" && url === task.url) {
        delayed = headers;
        return refused(504);
      }
      if (delayed && failure === "read" && method === "GET" && url === task.url)
        return refused(503);
      if (
        failure === "interruption" &&
        method === "PUT" &&
        url.startsWith(bin) &&
        headers.has("If-Match")
      )
        return refused(503);
    };
    await expect(store.deleteTask(source, { trash: true })).rejects.toMatchObject({
      status: failure === "read" ? 503 : 504,
    });
    pod.intercept = undefined;
    await store.deleteTask(source, { trash: true });
    await other.restoreFromTrash(await only());
    expect(
      (await pod.fetch(task.url, { method: "DELETE", headers: delayed as Headers })).status,
    ).toBe(412);
    expect((await store.readTask(task.url)).task.title).toBe("Order seeds");
  });

  it.each([
    "lost",
    "unchanged",
    "weak",
  ])("retains the copy when the restored revision's reply is %s", async (answer) => {
    const { pod, store, other, task, only } = await home();
    const data = await pod.dataset(task.url);
    node(task.url, data).setDate(`${NS.DCT}modified`, now);
    pod.seed(task.url, await serialize(data));
    pod.contentEtags = true;
    const source = await store.readTask(task.url);
    let delayed: Headers | undefined;
    pod.intercept = ({ method, url, headers }) => {
      if (method === "DELETE" && url === task.url) {
        delayed = headers;
        return refused(504);
      }
    };
    await expect(store.deleteTask(source, { trash: true })).rejects.toMatchObject({ status: 504 });
    const copy = await only();
    pod.intercept = ({ method, url, headers, body }) => {
      if (method !== "PUT" || url !== task.url || !headers.has("If-Match")) return;
      expect(headers.get("If-Match")).toBe(source.etag);
      if (answer === "lost") {
        pod.seed(url, body);
        throw new TypeError("Lost the answer to the refresh");
      }
      return new Response(null, {
        status: 200,
        headers: { ETag: answer === "weak" ? 'W/"weak"' : (source.etag as string) },
      });
    };
    await expect(other.restoreFromTrash(copy)).rejects.toThrow();
    expect(pod.files.has(copy.url)).toBe(true);
    pod.intercept = undefined;
    const retry = await only();
    expect(retry.phase).toBe("restoring");
    await frameStore(pod).restoreFromTrash(retry);
    expect(
      (await pod.fetch(task.url, { method: "DELETE", headers: delayed as Headers })).status,
    ).toBe(412);
    const restored = await store.readTask(task.url);
    expect(restored.task.title).toBe(source.task.title);
    expect(node(task.url, restored.dataset).date(`${NS.DCT}modified`)).toEqual(new Date(+now + 1));
  });

  it("keeps the only safe copy through a refused retry and Delete forever", async () => {
    const { pod, store, task, other, only } = await home();
    let status = 504;
    pod.intercept = ({ method, url }) =>
      method === "DELETE" && url === task.url ? refused(status) : undefined;
    await expect(store.deleteTask(task, { trash: true })).rejects.toMatchObject({ status: 504 });
    status = 403;
    await expect(store.deleteTask(task, { trash: true })).rejects.toMatchObject({ status: 403 });
    pod.intercept = undefined;
    const copy = await only();
    expect(await other.deleteForever([copy])).toBe(1);
    expect(pod.files.has(copy.url)).toBe(true);
    await other.restoreFromTrash(copy);
    expect((await store.readTask(task.url)).etag).not.toBe(task.etag);
  });

  it.each([
    "task",
    "project",
  ])("finishes a %s deletion on a new device without tab storage", async (kind) => {
    const { pod, project, task, store, root, only, other } = await home();
    pod.intercept = ({ url, method, headers }) =>
      url.startsWith(bin) && method === "PUT" && headers.has("If-Match") ? refused(503) : undefined;
    await expect(
      kind === "task"
        ? store.deleteTask(task, { trash: true })
        : store.deleteProject(project, { trash: true }),
    ).rejects.toMatchObject({ status: 503 });
    expect(pod.files.has(task.url)).toBe(false);
    expect(pod.files.has(root.url)).toBe(false);
    pod.intercept = undefined;
    pod.requests.length = 0;
    const copy = await only();
    expect(copy.phase).toBeUndefined();
    expect(pod.mutations().map(({ method }) => method)).toEqual(["PUT"]);
    await other.restoreFromTrash(copy);
    expect((await store.readTask(task.url)).task.title).toBe("Order seeds");
    expect(pod.files.has(root.url)).toBe(true);
  });

  it("keeps a comment safe if both its deletion and the final update lose their replies", async () => {
    const { pod, store, task, root, threads, only, other } = await home();
    pod.contentEtags = true;
    let delayed: Headers | undefined;
    pod.intercept = ({ url, method, headers }) => {
      if (method === "DELETE" && url === root.url) {
        delayed = headers;
        return refused(504);
      }
      if (url.startsWith(bin) && method === "PUT" && headers.has("If-Match")) return refused(503);
    };
    await expect(
      store.deleteTask(await store.readTask(task.url), { trash: true }),
    ).rejects.toMatchObject({ status: 503 });
    pod.intercept = undefined;
    expect((await only()).phase).toBe("deleting");
    await store.confirmTaskDeletion(task.url);
    await other.restoreFromTrash(await only());
    expect(
      (await pod.fetch(root.url, { method: "DELETE", headers: delayed as Headers })).status,
    ).toBe(412);
    expect((await threads.list())[0]?.root.text).toBe("Keep this note");
  });

  it.each([
    "task",
    "comments",
  ])("prevents restore and purge while the %s DELETE is in flight", async (step) => {
    const { pod, store, task, other, root, only } = await home();
    pod.contentEtags = true;
    const reached = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    pod.intercept = async ({ method, url }) => {
      if (method === "DELETE" && url === (step === "task" ? task.url : root.url)) {
        reached.resolve();
        await resume.promise;
      }
    };
    const deleting = store.deleteTask(await store.readTask(task.url), { trash: true });
    await reached.promise;
    try {
      const copy = await only();
      await expect(other.restoreFromTrash(copy)).rejects.toMatchObject({ status: 409 });
      expect(await other.deleteForever([copy])).toBe(1);
      expect(pod.files.has(copy.url)).toBe(true);
    } finally {
      resume.resolve();
      await deleting;
    }
    expect(pod.files.has(task.url)).toBe(false);
    await other.restoreFromTrash(await only());
    expect((await other.readTask(task.url)).task.title).toBe("Order seeds");
    expect(pod.files.has(root.url)).toBe(true);
  });

  it.each([
    "task",
    "project",
  ])("starts the 30 days when a retried %s deletion finishes", async (kind) => {
    const { pod, project, task, only } = await home();
    let device = now;
    const store = new TaskStore({
      storage,
      webId,
      fetch: pod.fetch,
      typeIndex: false,
      now: () => device,
      ensurePrivateTasksAccess: pod.ensurePrivateIndexAccess,
    });
    const remove = () =>
      kind === "task"
        ? store.deleteTask(task, { trash: true })
        : store.deleteProject(project, { trash: true });
    pod.intercept = ({ method, url }) =>
      method === "DELETE" && url === task.url ? refused(503) : undefined;
    await expect(remove()).rejects.toMatchObject({ status: 503 });
    const copy = await only();
    pod.modified.set(copy.url, now);
    device = new Date(+now + 31 * 86_400_000);
    pod.intercept = ({ method, url }) => {
      if (method === "PUT" && url.startsWith(`${bin}.clock-`)) pod.modified.set(url, device);
    };
    await remove();
    const after = await store.loadTrash();
    expect(after.items).toMatchObject([{ url: copy.url, deletedAt: device }]);
    expect(pod.files.has(task.url)).toBe(false);
    expect(pod.files.has(copy.url)).toBe(true);
    const fresh = after.items[0];
    if (!fresh) throw new Error("Missing backup");
    await store.restoreFromTrash(fresh);
    expect(pod.files.has(task.url)).toBe(true);
  });

  it("leaves a completed task and its readable comments on the pod until a copy succeeds", async () => {
    const { pod, cache, task, root, failures, only } = await home();
    await cache.updateTask(task, (t) => {
      t.state = "closed";
    });
    expect(await cache.refreshCompletedDeletion()).toBeDefined();
    pod.intercept = ({ method, url }) =>
      method === "PUT" && url.startsWith(bin) ? refused(507) : undefined;
    expect(await cache.deleteTask(task, { trash: true, completedOnly: true })).toBeUndefined();
    expect(failures).toHaveBeenCalledWith(
      expect.objectContaining({ status: 507 }),
      expect.any(Function),
    );
    expect(pod.files.has(task.url)).toBe(true);
    expect(pod.files.has(root.url)).toBe(true);
    pod.intercept = undefined;
    failures.mock.calls[0]?.[1]();
    await vi.waitFor(() => expect(pod.files.has(task.url)).toBe(false));
    await vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([]));
    expect((await only()).comments).toBe(1);
  });

  it("reserves the address of a purged project for a separately deleted task", async () => {
    const { cache, other, project, task, inbox, threads } = await home();
    await cache.deleteTask(task, { trash: true });
    await cache.deleteProject(project);
    const { items } = await cache.loadTrash();
    const saved = items.find((item) => item.kind === "project");
    const single = items.find((item) => item.kind === "task");
    if (!single || !saved) throw new Error("Missing copies");
    expect(await cache.deleteForever([saved])).toBe(0);
    const replacement = await other.createProject("Garden");
    expect(replacement.url).not.toBe(project.url);
    await expect(other.restoreFromTrash(single)).rejects.toMatchObject({ status: 404 });
    await other.restoreFromTrash(single, inbox);
    expect(await other.listTasks(replacement.tracker.stateStore as string)).toEqual([]);
    expect(await threads.list()).toEqual([]);
    const [restored] = await other.listTasks(inbox.tracker.stateStore as string);
    if (!restored) throw new Error("Missing task");
    expect((await other.comments(inbox, restored).list())[0]?.root.text).toBe("Keep this note");
    expect((await other.createProject("Garden")).url).toBe(project.url);
  });

  it("cancels an interrupted project deletion without overwriting later tasks", async () => {
    const { pod, project, task, store, other, only, root } = await home();
    const second = await store.createTask(project, { title: "Hang baskets", state: "open" });
    pod.intercept = ({ method, url }) =>
      method === "DELETE" && url === second.url ? refused(503) : undefined;
    await expect(store.deleteProject(project, { trash: true })).rejects.toMatchObject({
      status: 503,
    });
    expect(pod.files.has(task.url)).toBe(false);
    pod.intercept = undefined;
    await other.updateTask(second, (t) => {
      t.title = "Hang two baskets";
    });
    const pending = await other.readProject(project.url);
    const copy = await only();
    await expect(other.deleteProject(pending, { trash: true })).rejects.toMatchObject({
      status: 412,
    });
    expect(await other.deleteForever([copy])).toBe(1);
    const late = await other.createTask(project, { title: "Buy soil", state: "open" });
    const restored = await other.restoreFromTrash(copy);
    expect(
      node(restored.tracker.id, restored.dataset).text(`${NS.SCHEDULING}deletionState`),
    ).toBeUndefined();
    expect((await store.readTask(second.url)).task.title).toBe("Hang two baskets");
    for (const doc of [task, root, late]) expect(pod.files.has(doc.url)).toBe(true);
    expect(pod.files.has(copy.url)).toBe(false);
  });

  it("keeps an edited comment and explains what changed when restoring the project", async () => {
    const { pod, project, task, threads, root, only, cache } = await home();
    pod.intercept = async ({ method, url }) => {
      if (method === "DELETE" && url === root.url) {
        pod.intercept = undefined;
        await threads.edit(root, "More recent note");
      }
    };
    expect(await cache.deleteProject(project)).toBeUndefined();
    expect(await cache.deleteProject(project)).toBe(true);
    const copy = await only();
    const restored = await cache.restoreFromTrash(copy);
    expect(restored).toMatchObject({ url: project.url, keptNewerComments: true });
    expect((await threads.list())[0]?.root.text).toBe("More recent note");
    expect(pod.files.has(task.url)).toBe(true);
    expect(pod.files.has(copy.url)).toBe(false);
  });

  it("will not purge a project after restoring tasks but before publishing its tracker", async () => {
    const { pod, project, task, store, other, only } = await home();
    await store.deleteProject(project, { trash: true });
    const copy = await only();
    pod.intercept = ({ method, url }) =>
      method === "PUT" && url === project.url ? refused(503) : undefined;
    await expect(store.restoreFromTrash(copy)).rejects.toMatchObject({ status: 503 });
    expect(pod.files.has(task.url)).toBe(true);
    expect(pod.files.has(project.url)).toBe(false);
    pod.intercept = undefined;
    expect(await other.deleteForever([await only()])).toBe(1);
    expect(pod.files.has(copy.url)).toBe(true);
    await other.restoreFromTrash(await only());
    expect(pod.files.has(project.url)).toBe(true);
    expect(pod.files.has(copy.url)).toBe(false);
  });

  it("sticks to the first destination across a lost reply and a reload", async () => {
    const { pod, store, task, only, inbox, other } = await home();
    const third = await store.createProject("Third");
    await store.deleteTask(task, { trash: true });
    const copy = await only();
    pod.intercept = ({ method, url, body }) => {
      if (method === "PUT" && url.startsWith(inbox.tracker.stateStore as string)) {
        pod.seed(url, body);
        throw new TypeError("Lost reply");
      }
    };
    await expect(store.restoreFromTrash(copy, inbox)).rejects.toMatchObject({ status: 0 });
    pod.intercept = undefined;
    const retry = await only();
    await expect(other.restoreFromTrash(retry, third)).rejects.toMatchObject({ status: 409 });
    expect(await other.listTasks(third.tracker.stateStore as string)).toEqual([]);
    await other.restoreFromTrash(retry, inbox);
    expect(await other.listTasks(inbox.tracker.stateStore as string)).toHaveLength(1);
    expect(pod.files.has(copy.url)).toBe(false);
  });
});
it("asks again when Retry would also remove a new task after storage was full", async () => {
  const { cache, project, pod, other, task, failures, only } = await home();
  pod.intercept = ({ method, url }) => {
    if (method === "PUT" && url.startsWith(bin)) return refused(507);
    if (method === "DELETE" && url === task.url) return refused(503);
  };
  expect(await cache.deleteProject(project)).toBeUndefined();
  const retry = failures.mock.calls[0]?.[1];
  expect(retry).toBeTypeOf("function");
  pod.intercept = undefined;
  const late = await other.createTask(project, { title: "Do not lose this", state: "open" });
  retry();
  await vi.waitFor(() => expect(cache.getSnapshot().saving).toEqual([]));
  expect(pod.files.has(late.url)).toBe(true);
  const ask = cache.getSnapshot().projectFamilyConfirmation;
  expect(ask).toMatchObject({ kind: "delete", project: { url: project.url } });
  if (!ask) throw new Error("Missing confirmation");
  cache.dismissProjectFamilyConfirmation();
  expect(
    await cache.deleteProject(
      ask.project,
      ask.children,
      ask.projects.map((p) => p.url),
      ask.taskScope,
    ),
  ).toBe(true);
  const copy = await only();
  expect(copy.tasks).toBe(2);
  await other.restoreFromTrash(copy);
  expect((await other.readTask(late.url)).task.title).toBe("Do not lose this");
});

it("takes a new copy before resuming a legacy deletion with no backup", async () => {
  const { pod, project, task, other, only } = await home();
  const pending = await pod.dataset(project.url);
  const marker = node(project.tracker.id, pending);
  marker.setText(`${NS.SCHEDULING}deletionState`, "pending");
  marker.setText(`${NS.SCHEDULING}initializationOwner`, "previous:507");
  pod.seed(project.url, await serialize(pending));
  await other.updateTask(task, (t) => {
    t.description = "New notes";
  });
  const current = await other.readProject(project.url);
  await other.deleteProject(current, { trash: true });
  const copy = await only();
  expect(pod.files.has(task.url)).toBe(false);
  await other.restoreFromTrash(copy);
  expect((await other.readTask(task.url)).task.description).toBe("New notes");
});

it("preserves a changed thread when an older copy is purged", async () => {
  const { task, store, pod, root, threads, only } = await home();
  pod.intercept = ({ method, url }) =>
    method === "DELETE" && url === root.url ? refused(503) : undefined;
  await store.deleteTask(task, { trash: true });
  const copy = await only();
  pod.intercept = undefined;
  await threads.edit(root, "Keep this newer version");
  expect(await store.deleteForever([copy])).toBe(0);
  expect((await threads.list())[0]?.root.text).toBe("Keep this newer version");
});

it.each([
  "task",
  "project",
])("confirms a %s deletion when the reply to the final Trash update is lost", async (kind) => {
  const { store, pod, project, task, only, other } = await home();
  let lost = false;
  pod.intercept = ({ method, url, headers, body }) => {
    if (!lost && url.startsWith(bin) && method === "PUT" && headers.has("If-Match")) {
      lost = true;
      pod.seed(url, body);
      throw new TypeError("Lost reply");
    }
  };
  if (kind === "task") await store.deleteTask(task, { trash: true });
  else await store.deleteProject(project, { trash: true });
  expect(lost).toBe(true);
  const copy = await only();
  expect(copy.phase).toBeUndefined();
  await other.restoreFromTrash(copy);
  expect(pod.files.has(task.url)).toBe(true);
});

it("continues a final Trash update after a failed write and reload, only after clean-up", async () => {
  const { pod, task, root, other, only } = await home();
  const attempts = new Map<string, ReturnType<TrashAttempts["read"]>>();
  const options = {
    storage,
    webId,
    typeIndex: false,
    fetch: pod.fetch,
    now: () => now,
    ensurePrivateTasksAccess: pod.ensurePrivateIndexAccess,
    trashAttempts: { read: (key: string) => attempts.get(key), write: attempts.set.bind(attempts) },
  };
  const store = new TaskStore(options);
  pod.intercept = ({ url, method, headers }) =>
    url.startsWith(bin) && method === "PUT" && headers.has("If-Match") ? refused(503) : undefined;
  await expect(store.deleteTask(task, { trash: true })).rejects.toMatchObject({ status: 503 });
  expect(pod.files.has(task.url)).toBe(false);
  expect(pod.files.has(root.url)).toBe(false);
  const pending = await only();
  const waiting = await new TaskStore(options).loadTrash();
  expect(waiting.items).toMatchObject([{ phase: "deleting", url: pending.url }]);
  expect(waiting.incomplete).toBe(false);
  await expect(other.restoreFromTrash(pending)).rejects.toMatchObject({ status: 409 });
  pod.intercept = undefined;
  const [ready] = (await new TaskStore(options).loadTrash()).items;
  if (!ready) throw new Error("Missing backup");
  expect(ready.phase).toBeUndefined();
  expect(attempts.get(task.url)).toBeUndefined();
  await other.restoreFromTrash(ready);
  expect(pod.files.has(task.url)).toBe(true);
  expect(pod.files.has(root.url)).toBe(true);
});

it("does not mistake an unrelated comment at the same address for an edit", async () => {
  const { project, threads, store, pod, root, other, only } = await home();
  const second = await store.createTask(project, { title: "Other", state: "open" });
  const newer = await store.comments(project, second).create("Unrelated");
  const body = await pod.dataset(newer.url);
  const replacement = await pod.dataset(root.url);
  const target = "http://www.w3.org/ns/oa#hasTarget";
  node(`${root.url}#it`, replacement).setIri(target, node(`${newer.url}#it`, body).iri(target));
  await store.deleteProject(project, { trash: true });
  const copy = await only();
  await pod.emptyContainer(project.tracker.stateStore as string);
  await pod.emptyContainer(threads.container);
  const unchanged = await serialize(replacement);
  pod.seed(root.url, unchanged);
  await expect(other.restoreFromTrash(copy)).rejects.toMatchObject({ status: 409, url: root.url });
  expect(pod.files.has(copy.url)).toBe(true);
  expect(pod.files.has(project.url)).toBe(false);
  expect(pod.files.get(root.url)?.body).toBe(unchanged);
});

it("shares an in-flight sweep with the open view without reusing it after a change", async () => {
  const { store, pod, task, project } = await home();
  const reached = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  let reads = 0;
  pod.intercept = async ({ method, url }) => {
    if (method === "GET" && url.startsWith(bin) && url.endsWith(".ttl")) {
      reads++;
      reached.resolve();
      await resume.promise;
    }
  };
  await store.deleteTask(task, { trash: true });
  await reached.promise;
  const foreground = store.loadTrash();
  const another = store.loadTrash();
  resume.resolve();
  expect((await foreground).items).toHaveLength(1);
  expect((await another).items).toHaveLength(1);
  expect(reads).toBe(1);
  pod.intercept = undefined;
  const second = await store.createTask(project, { title: "Second", state: "open" });
  await store.deleteTask(second, { trash: true });
  expect((await store.loadTrash()).items).toHaveLength(2);
});

it("keeps a purge exclusive when it failed after claiming the copy", async () => {
  const { store, pod, task, other, only } = await home();
  await store.deleteTask(task, { trash: true });
  const item = await only();
  let dropping = false;
  pod.intercept = ({ method, url }) => {
    if (url !== item.url) return;
    if (method === "DELETE") dropping = true;
    if (dropping && method !== "GET") return refused(503);
  };
  expect(await store.deleteForever([item])).toBe(1);
  const held = await only();
  expect(held.phase).toBe("purging");
  await expect(other.restoreFromTrash(held)).rejects.toMatchObject({ status: 409 });
  pod.intercept = undefined;
  expect(await other.deleteForever([held])).toBe(0);
  expect(pod.files.has(item.url)).toBe(false);
});

it("rejects an old claim pointing to an already confirmed deletion", async () => {
  const { project, store, pod, only, other } = await home();
  await store.deleteProject(project, { trash: true });
  const item = await only();
  const marker = node(project.tracker.id, project.dataset);
  marker.setText(`${NS.SCHEDULING}deletionState`, "pending");
  marker.setText(`${NS.SCHEDULING}initializationOwner`, `another:${item.url.slice(bin.length)}`);
  pod.seed(project.url, await serialize(project.dataset));
  const replacement = await other.readProject(project.url);
  await expect(other.deleteProject(replacement, { trash: true })).rejects.toMatchObject({
    status: 409,
  });
  expect(pod.files.has(project.url)).toBe(true);
  expect(pod.files.has(item.url)).toBe(true);
});

it("does not let a second deletion take an active project copy while the first task is being removed", async () => {
  const { pod, task, project, store, other, only } = await home();
  const reached = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  let first = true;
  pod.intercept = async ({ url, method }) => {
    if (first && method === "DELETE" && url === task.url) {
      first = false;
      reached.resolve();
      await resume.promise;
    }
  };
  const deleting = store.deleteProject(project, { trash: true });
  await reached.promise;
  try {
    const pending = await other.readProject(project.url);
    const item = await only();
    await expect(other.deleteProject(pending, { trash: true })).rejects.toMatchObject({
      status: 409,
    });
    await expect(other.restoreFromTrash(item)).rejects.toMatchObject({ status: 409 });
    expect(await other.deleteForever([item])).toBe(1);
    expect(pod.files.has(task.url)).toBe(true);
  } finally {
    resume.resolve();
    await deleting;
  }
  await other.restoreFromTrash(await only());
  expect(pod.files.has(task.url)).toBe(true);
});

it("recreates a missing task even if a previous restore had written it before the last check", async () => {
  const { pod, task, project, store, other, only } = await home();
  await store.deleteProject(project, { trash: true });
  const copy = await only();
  await pod.emptyContainer(project.tracker.stateStore as string);
  pod.seed(task.url, await serialize(task.dataset));
  pod.intercept = ({ method, url }) => {
    if (method === "PUT" && url === copy.url) pod.files.delete(task.url);
  };
  await other.restoreFromTrash(copy);
  expect((await store.readTask(task.url)).task.title).toBe(task.task.title);
  expect(pod.files.has(copy.url)).toBe(false);
});

it("protects a legacy project copy while its tracker still says deletion is pending", async () => {
  const { pod, project, store, only, other } = await home();
  await store.deleteProject(project, { trash: true });
  const copy = await only();
  const marker = node(project.tracker.id, project.dataset);
  marker.setText(`${NS.SCHEDULING}deletionState`, "pending");
  pod.seed(project.url, await serialize(project.dataset));
  expect(await other.deleteForever([copy])).toBe(1);
  expect(pod.files.has(copy.url)).toBe(true);
  marker.clear(`${NS.SCHEDULING}deletionState`);
  pod.seed(project.url, await serialize(project.dataset));
  expect(await other.deleteForever([await only()])).toBe(0);
  expect(pod.files.has(project.url)).toBe(true);
});

it("waits for a readable task copy before deciding whether a project address is free", async () => {
  const { pod, task, project, store, other, only } = await home();
  await store.deleteTask(task, { trash: true });
  const copy = await only();
  await store.deleteProject(project, { trash: true });
  const family = (await other.loadTrash()).items.find((item) => item.kind === "project");
  if (!family) throw new Error("Missing project copy");
  expect(await other.deleteForever([family])).toBe(0);
  pod.intercept = ({ method, url }) =>
    method === "GET" && url === copy.url ? refused(403) : undefined;
  await expect(other.createProject("Garden")).rejects.toMatchObject({ status: 403 });
  expect(pod.files.has(project.url)).toBe(false);
  // A copy may disappear between the listing and the request for its source.
  pod.seed(`${bin}unrelated.ttl`, await serialize(task.dataset));
  pod.intercept = ({ method, url }) => {
    if (method === "GET" && url === copy.url) pod.files.delete(copy.url);
  };
  expect((await other.createProject("Garden")).url).toBe(project.url);
});

it("leaves a relocated task and its comments together when cleaning up the old comment fails", async () => {
  const { pod, task, root, inbox, store, other, only } = await home();
  pod.intercept = ({ method, url }) =>
    method === "DELETE" && url === root.url ? refused(503) : undefined;
  await store.deleteTask(task, { trash: true });
  const copy = await only();
  await other.restoreFromTrash(copy, inbox);
  const [restored] = await other.listTasks(inbox.tracker.stateStore as string);
  if (!restored) throw new Error("Missing relocated task");
  expect((await other.comments(inbox, restored).list())[0]?.root.text).toBe(root.text);
  expect(pod.files.has(root.url)).toBe(true);
  expect(pod.files.has(copy.url)).toBe(false);
});

it.each([
  false,
  true,
])("confirms only an unchanged copy after losing the final write (replaced: %s)", async (replaced) => {
  const { task, store, pod, only, other } = await home();
  pod.intercept = ({ method, url, headers }) => {
    if (url.startsWith(bin) && method === "PUT" && headers.has("If-Match")) {
      throw new TypeError("Disconnected before saving");
    }
  };
  await expect(store.deleteTask(task, { trash: true })).rejects.toMatchObject({ status: 0 });
  const pending = await only();
  expect(pending.phase).toBe("deleting");
  pod.intercept = undefined;
  if (replaced) pod.seed(pending.url, await serialize(await pod.dataset(pending.url)));
  await store.confirmTaskDeletion(task.url);
  await store.confirmTaskDeletion(task.url);
  const copy = await only();
  expect(copy.phase).toBe(replaced ? "deleting" : undefined);
  expect(
    pod.mutations().filter(({ url, method }) => url === task.url && method === "DELETE"),
  ).toHaveLength(1);
  if (!replaced) {
    await other.restoreFromTrash(copy);
    expect(pod.files.has(task.url)).toBe(true);
  }
});

it("keeps an uncached thread when only the project copy could need it", async () => {
  const { pod, task, root, store, project, other, only } = await home();
  pod.intercept = ({ method, url }) =>
    method === "DELETE" && url === task.url ? refused(503) : undefined;
  await expect(store.deleteTask(task, { trash: true })).rejects.toMatchObject({ status: 503 });
  const older = await only();
  pod.intercept = ({ method, url }) =>
    method === "GET" && url === root.url ? refused(403) : undefined;
  await other.deleteProject(project, { trash: true });
  pod.intercept = undefined;
  expect(await other.deleteForever([older])).toBe(0);
  expect(pod.files.has(root.url)).toBe(true);
  const family = await only();
  expect(family.comments).toBe(0);
  await other.restoreFromTrash(family);
  expect((await other.comments(project, task).list())[0]?.root.text).toBe(root.text);
});

it("keeps the same comment addresses if a relocation cannot remove its Trash copy", async () => {
  const { pod, task, store, other, only, inbox, threads, root } = await home();
  const next = await threads.create("Second thread");
  pod.intercept = ({ method, url }) =>
    method === "GET" && url === threads.container ? refused(503) : undefined;
  await store.deleteTask(task, { trash: true });
  const copy = await only();
  expect(copy.comments).toBe(0);
  const later = [root.url, next.url].sort()[1];
  pod.intercept = ({ method, url }) =>
    method === "DELETE" && (url === copy.url || url === later) ? refused(503) : undefined;
  await expect(store.restoreFromTrash(copy, inbox)).rejects.toMatchObject({ status: 503 });
  expect(pod.files.has(copy.url)).toBe(true);
  for (const comment of [root, next]) expect(pod.files.has(comment.url)).toBe(true);
  pod.intercept = undefined;
  await other.restoreFromTrash(await only(), inbox);
  const restored = await store.listTasks(inbox.tracker.stateStore as string);
  expect(restored).toHaveLength(1);
  const [back] = restored;
  if (!back) throw new Error("Missing task");
  const saved = await store.comments(inbox, back).list();
  expect(saved.map(({ root }) => root.text).sort()).toEqual([root.text, next.text].sort());
  for (const comment of [root, next]) expect(pod.files.has(comment.url)).toBe(false);
});

it("keeps a changed conversation together if another device replied during deletion", async () => {
  const { pod, task, store, threads, root, only } = await home();
  let reply: string | undefined;
  pod.intercept = async ({ method, url }) => {
    if (method === "DELETE" && url === task.url) {
      reply = (await threads.reply(root, "Please keep this reply")).url;
    }
    if (method === "DELETE" && url === root.url) return refused(503);
  };
  await store.deleteTask(task, { trash: true });
  const copy = await only();
  expect(copy.comments).toBe(1);
  pod.intercept = undefined;
  expect(await store.deleteForever([copy])).toBe(0);
  expect(pod.files.has(root.url)).toBe(true);
  expect((await threads.list())[0]?.replies[0]?.url).toBe(reply);
});

it.each([
  "another copy",
  "a returned task",
])("orders saved and uncached comments by address and retains the original for %s", async (reason) => {
  const { pod, task, store, other, threads, root, inbox } = await home();
  const second = await threads.create("Second thread");
  const ordered = [root, second].sort((a, b) => (a.url < b.url ? -1 : 1));
  // Exercise both orders, whatever random addresses the pod has assigned.
  const hidden = ordered[reason === "another copy" ? 0 : 1];
  if (!hidden) throw new Error("Missing comment");
  if (reason === "another copy") {
    pod.intercept = ({ method, url }) =>
      method === "DELETE" && url === task.url ? refused(503) : undefined;
    await expect(store.deleteTask(task, { trash: true })).rejects.toMatchObject({ status: 503 });
  }
  pod.intercept = ({ method, url }) =>
    method === "GET" && url === hidden.url ? refused(403) : undefined;
  await other.deleteTask(task, { trash: true });
  pod.intercept = undefined;
  const saved = (await other.loadTrash()).items.find((item) => !item.phase);
  if (!saved) throw new Error("Missing confirmed copy");
  expect(saved.comments).toBe(1);
  expect(pod.files.has(hidden.url)).toBe(true);
  if (reason === "a returned task") {
    pod.intercept = async ({ method, url }) => {
      if (method === "DELETE" && url === saved.url)
        pod.seed(task.url, await serialize(task.dataset));
    };
  }
  await other.restoreFromTrash(saved, inbox);
  expect(pod.files.has(hidden.url)).toBe(true);
  expect(pod.files.has(saved.url)).toBe(false);
  const [back] = await store.listTasks(inbox.tracker.stateStore as string);
  if (!back) throw new Error("Missing relocated task");
  const relocated = (await store.comments(inbox, back).list())
    .map(({ root }) => root)
    .sort((a, b) => (a.url < b.url ? -1 : 1));
  expect(relocated.map(({ text }) => text)).toEqual(ordered.map(({ text }) => text));
});

it("keeps an older copy without saved versions in progress when only its task has gone", async () => {
  const { pod, store, task, other, only } = await home();
  pod.intercept = ({ url, method, headers }) =>
    url.startsWith(bin) && method === "PUT" && headers.has("If-Match") ? refused(503) : undefined;
  await expect(store.deleteTask(task, { trash: true })).rejects.toMatchObject({ status: 503 });
  pod.intercept = undefined;
  const [url] = [...pod.files.keys()].filter((file) => file.startsWith(bin) && file !== bin);
  if (!url) throw new Error("Missing backup");
  const saved = await pod.dataset(url);
  for (const part of node(url, saved).nodes(`${NS.DCT}hasPart`)) part.clear(cleanupEtag);
  pod.seed(url, await serialize(saved));
  expect((await only()).phase).toBe("deleting");
  await expect(other.deleteForever([await only()])).resolves.toBe(1);
  expect(pod.files.has(url)).toBe(true);
});

it("records the version of only the document about to be deleted", async () => {
  const { pod, store, task, root, only } = await home();
  await store.deleteTask(task, { trash: true });
  const { url } = await only();
  const io = new RdfIO(pod.fetch);
  const versions = (dataset: Store) =>
    new Map(
      [...node(url, dataset).nodes(`${NS.DCT}hasPart`)].map(
        (part) => [part.iri(`${NS.DCT}source`), part.text(cleanupEtag)] as const,
      ),
    );
  const copy = await io.read(url);
  const before = versions(copy.dataset);
  await changeTrashState(io, copy, { phase: "deleting", target: { ...task, etag: '"newer"' } });
  const after = versions(await pod.dataset(url));
  expect(after.get(task.url)).toBe('"newer"');
  expect(before.has(root.url)).toBe(true);
  expect(after.get(root.url)).toBe(before.get(root.url));
});

it("gives a surviving original a new version when its old one isn't known", async () => {
  const { pod, task } = await home();
  const io = new RdfIO(pod.fetch);
  const original = await io.read(task.url);
  const document = { url: task.url, dataset: original.dataset };
  const revision = restoreRevision(document, now);
  const saved = await createOnce(io, document, revision);
  expect(saved.etag).not.toBe(original.etag);
  // Trying again after a lost reply finds that version and leaves it alone.
  expect((await createOnce(io, document, revision)).etag).toBe(saved.etag);
});

describe("a tab closed between the deletes", () => {
  async function abandoned(kind: "task" | "project") {
    const made = await home();
    const { pod, store, task, project, root } = made;
    const source = await store.readTask(task.url);
    const tracker = await store.readProject(project.url);
    let late: { url: string; etag: string | null } | undefined;
    pod.intercept = ({ method, url, headers }) => {
      if (!late && method === "DELETE" && url === root.url)
        late = { url, etag: new Headers(headers).get("if-match") };
      return late ? new Promise<Response>(() => {}) : undefined;
    };
    void (
      kind === "task"
        ? store.deleteTask(source, { trash: true })
        : store.deleteProject(tracker, { trash: true })
    ).catch(() => {});
    await vi.waitFor(() => expect(late).toBeDefined());
    pod.intercept = undefined;
    return { ...made, late: () => late };
  }
  /** A new visit, by a device's clock and the pod's own. */
  function visit(pod: Awaited<ReturnType<typeof home>>["pod"], device: number, server = device) {
    const at = (count: number) => new Date(+now + count * 60_000);
    for (const url of pod.files.keys()) if (url.startsWith(bin)) pod.modified.set(url, now);
    pod.intercept = ({ method, url }) => {
      if (method === "PUT" && url.startsWith(`${bin}.clock-`)) pod.modified.set(url, at(server));
      return undefined;
    };
    return frameStore(pod, () => at(device));
  }

  it.each(["task", "project"] as const)("gives the %s back once it is clear", async (kind) => {
    const { pod, task, root, late } = await abandoned(kind);
    // The device says an hour has passed. The pod's own clock doesn't agree yet.
    const soon = visit(pod, 60, 1);
    expect((await soon.loadTrash()).items[0]?.phase).toBe("deleting");
    const fresh = visit(pod, 20);
    const [item] = (await fresh.loadTrash()).items;
    if (!item) throw new Error("Missing backup");
    expect(item.phase).toBe("interrupted");
    await fresh.restoreFromTrash(item);
    // The first tab's last DELETE can still arrive: it no longer matches.
    const { url, etag } = late() ?? { url: "", etag: null };
    expect(url).toBe(root.url);
    await pod.fetch(url, { method: "DELETE", headers: { "if-match": etag ?? "" } });
    expect(pod.files.get(task.url)?.body).toContain("Order seeds");
    expect(pod.files.has(root.url)).toBe(true);
  });

  it("lets the project be deleted again", async () => {
    const { pod, project } = await abandoned("project");
    const fresh = visit(pod, 20);
    await fresh.loadTrash();
    await fresh.deleteProject(await fresh.readProject(project.url), { trash: true });
    expect(pod.files.has(project.url)).toBe(false);
    expect((await fresh.loadTrash()).items).toHaveLength(1);
  });

  it("retains the project if both the interruption and the later clock check fail", async () => {
    const { pod, store, project, task, root } = await home();
    pod.intercept = ({ method, url, headers }) => {
      if (method === "DELETE" && url === task.url) return refused(504);
      if (method === "PUT" && url.startsWith(bin) && headers.has("If-Match")) return refused(503);
    };
    await expect(store.deleteProject(project, { trash: true })).rejects.toMatchObject({
      status: 504,
    });
    const later = visit(pod, 20);
    pod.intercept = ({ url }) => (url.startsWith(`${bin}.clock-`) ? refused(403) : undefined);
    expect((await later.loadTrash()).items[0]?.phase).toBe("deleting");
    expect(pod.files.has(root.url) && pod.files.has(task.url)).toBe(true);
    const fresh = visit(pod, 25);
    const [item] = (await fresh.loadTrash()).items;
    if (!item) throw new Error("Missing project");
    await fresh.restoreFromTrash(item);
    expect((await fresh.readTask(task.url)).task.title).toBe("Order seeds");
  });
});
