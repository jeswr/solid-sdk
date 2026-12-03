// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Sonnet 5.5
import { afterEach, describe, expect, it, vi } from "vitest";
import { TaskCommentStore } from "../../src/apps/tasks/lib/model/comments";
import { RdfIO } from "../../src/apps/tasks/lib/model/io";
import { TaskMove } from "../../src/apps/tasks/lib/model/move";
import { NS, node, Store, serialize } from "../../src/apps/tasks/lib/model/rdf";
import { createTask, type TaskItem } from "../../src/apps/tasks/lib/model/task";
import { storage, webId } from "./pod";
import { frameCache } from "./tasks-frame-fixtures";
import { containerUrl, issuesFixture } from "./tasks-issues-fixtures";

afterEach(() => vi.restoreAllMocks());

async function setup() {
  const fixture = await frameCache();
  const source = await fixture.store.createProject("Source");
  const target = await fixture.store.createProject("Target");
  const task = await fixture.store.createTask(source, { title: "Discuss", state: "open" });
  const comments = fixture.store.comments(source, task);
  const root = await comments.create("Root");
  const reply = await comments.reply(root, "Reply");
  return { ...fixture, source, target, task, comments, root, reply };
}
const targetComments = (target: { tracker: { stateStore?: string | undefined } }) =>
  `${target.tracker.stateStore}comments/`;

describe("comment permission hints", () => {
  const folder = `${storage}tasks/home/`;
  const store = (http: typeof fetch) =>
    new TaskCommentStore(
      { tracker: { stateStore: folder } },
      { url: `${folder}a.ttl`, task: { id: `${folder}a.ttl#it` } as TaskItem },
      webId,
      http,
    );
  const respond = (status: number, wacAllow?: string) =>
    vi.fn(
      async () =>
        new Response(null, { status, headers: wacAllow ? { "WAC-Allow": wacAllow } : {} }),
    );

  it("asks the task folder with an uncached HEAD that never follows redirects", async () => {
    const http = respond(200, 'user="read write"');
    expect(await store(http).canWrite()).toBe(true);
    expect(http).toHaveBeenCalledWith(folder, {
      method: "HEAD",
      redirect: "error",
      headers: { "Cache-Control": "no-cache" },
    });
  });
  it.each([401, 403])("reports no write access on %s", async (status) => {
    expect(await store(respond(status)).canWrite()).toBe(false);
  });
  it.each([
    ["a failed HEAD", respond(500, 'user="read write"')],
    ["a missing WAC-Allow header", respond(200)],
    ["a WAC-Allow without user modes", respond(200, 'public="read write"')],
    [
      "a transport failure",
      vi.fn(async () => {
        throw new TypeError("offline");
      }),
    ],
  ])("leaves permission unknown for %s", async (_label, http) => {
    expect(await store(http as unknown as typeof fetch).canWrite()).toBeUndefined();
  });
  it("treats an anonymous-looking public header as unknown, not denied", async () => {
    expect(await store(respond(200, 'user="read",public="read"')).canWrite()).toBeUndefined();
    expect(
      await store(respond(200, 'user="read write",public="read write"')).canWrite(),
    ).toBeUndefined();
  });
  it("still denies an identified requester without write", async () => {
    expect(await store(respond(200, 'user="read",public=""')).canWrite()).toBe(false);
    expect(await store(respond(200, 'user="read append",public="read"')).canWrite()).toBe(false);
  });
  it("reads user modes case-insensitively and without write", async () => {
    expect(await store(respond(200, 'public="", USER="Read"')).canWrite()).toBe(false);
  });
});

describe("comment cleanup after a task delete", () => {
  it("keeps replies on other tasks' threads in the shared comments container", async () => {
    const { store, source, task, root, reply, pod } = await setup();
    const other = await store.createTask(source, { title: "Other", state: "open" });
    const otherComments = store.comments(source, other);
    const otherRoot = await otherComments.create("Other root");
    const otherReply = await otherComments.reply(otherRoot, "Other reply");
    await store.deleteTask(task);
    expect(pod.files.has(root.url)).toBe(false);
    expect(pod.files.has(reply.url)).toBe(false);
    expect(pod.files.has(otherRoot.url)).toBe(true);
    expect(pod.files.has(otherReply.url)).toBe(true);
    expect((await otherComments.list())[0]?.replies.map((entry) => entry.text)).toEqual([
      "Other reply",
    ]);
  });

  it("treats a comment that is already gone (404 on DELETE) as removed", async () => {
    const { store, task, root, reply, pod } = await setup();
    pod.intercept = (request) => {
      if (request.method === "DELETE" && request.url === reply.url) {
        pod.files.delete(reply.url);
        return new Response(null, { status: 404 });
      }
    };
    await store.deleteTask(task);
    expect(pod.files.has(root.url)).toBe(false);
    expect(store.commentCleanupPending).toEqual([]);
  });

  it("aborts strict cleanup on an unexpected (non-malformed) parse failure", async () => {
    const { task, comments, root, reply, pod } = await setup();
    // Parsing only raises TypeError for malformed data; anything else is an internal fault
    // that must abort removal rather than silently skip (and so orphan) a comment.
    const parse = vi
      .spyOn(TaskCommentStore.prototype as unknown as { parse: () => never }, "parse")
      .mockImplementationOnce(() => {
        throw new Error("internal fault");
      });
    await expect(comments.removeAll()).rejects.toThrow("internal fault");
    expect(parse).toHaveBeenCalled();
    expect(pod.files.has(root.url)).toBe(true);
    expect(pod.files.has(reply.url)).toBe(true);
    expect(pod.files.has(task.url)).toBe(true);
  });

  it("warns and still deletes a task whose comments cannot be located", async () => {
    const { pod, store } = await issuesFixture();
    const legacy = `${containerUrl}legacy.ttl`;
    pod.seed(legacy, `<#this> a <${NS.WF}Task>; <${NS.DCT}title> "Old".`);
    const item = await store.readTask(legacy);
    expect(item.task.id).toBe(`${legacy}#this`);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await store.deleteTask(item);
    expect(pod.files.has(legacy)).toBe(false);
    expect(warn).toHaveBeenCalledWith(
      "Tasks: cannot locate comments of a deleted task.",
      expect.any(TypeError),
    );
    expect(store.commentCleanupPending).toEqual([]);
  });
});

describe("TaskStore edge cases", () => {
  it("does not write when the resource is not a task or the member is not assigned", async () => {
    const { store, pod } = await frameCache();
    const url = `${storage}tasks/not-a-task.ttl`;
    const dataset = new Store();
    node(`${url}#it`, dataset).setIri(`${NS.WF}assignee`, webId);
    pod.seed(url, await serialize(dataset));
    const task = new Store([...dataset]);
    node(`${url}#it`, task).types.add(`${NS.WF}Task`);
    const before = pod.mutations().length;
    expect(await store.unassignInvalidTask({ url, dataset, etag: '"1"' }, webId)).toBe(false);
    expect(
      await store.unassignInvalidTask(
        { url, dataset: task, etag: '"1"' },
        "https://bob.test/profile#me",
      ),
    ).toBe(false);
    expect(pod.mutations()).toHaveLength(before);
  });

  it("deletes a project without following nested or vanished comment listing entries", async () => {
    const { store, pod, source, root, reply } = await setup();
    const nested = `${source.tracker.stateStore}comments/nested/`;
    await pod.emptyContainer(nested);
    pod.seed(`${nested}deep.ttl`, `<#it> <${NS.DCT}title> "Not a direct comment".`);
    pod.intercept = (request) =>
      request.method === "GET" && request.url === root.url
        ? new Response(null, { status: 404 })
        : undefined;
    await store.deleteProject(source);
    expect(pod.files.has(source.url)).toBe(false);
    expect(pod.files.has(reply.url)).toBe(false);
    expect(pod.files.has(`${nested}deep.ttl`)).toBe(true);
    const touched = pod.requests.map((request) => request.url);
    expect(touched).not.toContain(`${nested}deep.ttl`);
    expect(touched.filter((url) => url === nested)).toEqual([]);
    expect(
      pod.mutations().some((request) => request.method === "DELETE" && request.url === root.url),
    ).toBe(false);
  });
});

describe("task move reconciliation", () => {
  it("moves a task without comment copies by default", async () => {
    const { pod, store, inbox } = await frameCache();
    const task = await store.createTask(inbox, { title: "Solo", state: "open" });
    const target = await store.createProject("Target");
    const url = `${target.tracker.stateStore}solo.ttl`;
    const move = new TaskMove(
      new RdfIO(pod.fetch),
      task,
      { url, dataset: createTask(url, { title: "Solo", state: "open" }) },
      async () => [],
      new Date("2026-10-25T12:00:00Z"),
    );
    const moved = await move.run();
    expect(moved.url).toBe(url);
    expect(moved.task.title).toBe("Solo");
    expect(pod.files.has(task.url)).toBe(false);
    expect(pod.files.has(url)).toBe(true);
  });

  it("never overwrites a late copy's destination that another writer already created", async () => {
    const { store, pod, source, target, task, comments, root } = await setup();
    const move = store.prepareTaskMove(task, source, target, "moved");
    let deleted = false;
    let occupied: string | undefined;
    pod.intercept = async (request) => {
      if (request.method === "DELETE" && request.url === task.url) {
        deleted = true;
        await comments.reply(root, "Late reply");
      }
      if (
        deleted &&
        !occupied &&
        request.method === "GET" &&
        request.url.startsWith(targetComments(target)) &&
        request.url.endsWith(".ttl") &&
        !pod.files.has(request.url)
      ) {
        occupied = request.url;
        pod.seed(request.url, `<#it> <${NS.DCT}title> "Someone else's".`);
      }
    };
    await expect(move.run()).rejects.toThrow("Some comments are still moving. Retry");
    expect(occupied).toBeDefined();
    expect(pod.files.get(occupied as string)?.body).toContain("Someone else's");
    expect(pod.mutations().some((r) => r.method === "PUT" && r.url === occupied)).toBe(false);
    expect(pod.files.has(root.url)).toBe(true);
  });

  it("adopts a committed copy once its failed read-back is confirmed by a re-read", async () => {
    const { store, pod, source, target, task, comments, root } = await setup();
    const move = store.prepareTaskMove(task, source, target, "moved");
    let deleted = false;
    let attempted: string | undefined;
    let readBack = 0;
    pod.intercept = async (request) => {
      if (request.method === "DELETE" && request.url === task.url) {
        deleted = true;
        await comments.reply(root, "Late reply");
      }
      if (
        deleted &&
        request.method === "PUT" &&
        request.url.startsWith(targetComments(target)) &&
        request.url.endsWith(".ttl")
      ) {
        attempted = request.url;
        pod.seed(request.url, request.body);
        return new Response(null, { status: 201 }); // committed, without a validator
      }
      if (request.method === "GET" && request.url === attempted && readBack++ === 0)
        return new Response(null, { status: 503 });
    };
    const moved = await move.run();
    const threads = await store.comments(target, moved).list();
    expect(threads[0]?.replies.find((entry) => entry.url === attempted)?.text).toBe("Late reply");
    expect(pod.mutations().filter((r) => r.method === "PUT" && r.url === attempted)).toHaveLength(
      1,
    );
    expect(await comments.list()).toEqual([]);
  });

  it("keeps a committed copy whose read-back reports it missing, and adopts it on Retry", async () => {
    const { store, pod, source, target, task, comments, root } = await setup();
    const move = store.prepareTaskMove(task, source, target, "moved");
    let deleted = false;
    let attempted: string | undefined;
    let hidden = true;
    pod.intercept = async (request) => {
      if (request.method === "DELETE" && request.url === task.url) {
        deleted = true;
        await comments.reply(root, "Late reply");
      }
      if (
        deleted &&
        request.method === "PUT" &&
        request.url.startsWith(targetComments(target)) &&
        request.url.endsWith(".ttl")
      ) {
        attempted = request.url;
        pod.seed(request.url, request.body);
        return new Response(null, { status: 201 });
      }
      // An eventually consistent pod: the committed copy is not yet visible to reads.
      if (hidden && request.method === "GET" && request.url === attempted)
        return new Response(null, { status: 404 });
    };
    await expect(move.run()).rejects.toThrow("Some comments are still moving. Retry");
    expect(attempted).toBeDefined();
    hidden = false;
    pod.intercept = undefined;
    const moved = await move.run();
    expect(
      (await store.comments(target, moved).list())[0]?.replies.find((r) => r.url === attempted),
    ).toMatchObject({ text: "Late reply" });
    // The reserved attempt is adopted by presence; it is never written a second time.
    expect(pod.mutations().filter((r) => r.method === "PUT" && r.url === attempted)).toHaveLength(
      1,
    );
  });

  it("deletes mutually referring source comments even when no deletion order exists", async () => {
    const { store, pod, source, target, task, root, reply } = await setup();
    const data = await pod.dataset(root.url);
    node(root.id, data).setIri("http://www.w3.org/2000/01/rdf-schema#seeAlso", reply.id);
    pod.seed(root.url, await serialize(data));
    const moved = await store.moveTaskToProject(task, source, target, "moved");
    const threads = await store.comments(target, moved).list();
    expect(threads).toHaveLength(1);
    expect(threads[0]?.replies.map((entry) => entry.text)).toEqual(["Reply"]);
    for (const url of [task.url, root.url, reply.url]) expect(pod.files.has(url)).toBe(false);
  });
});
