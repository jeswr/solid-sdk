// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { describe, expect, it } from "vitest";
import { TaskCommentStore } from "../../src/apps/tasks/lib/model/comments";
import { ProjectFolderError } from "../../src/apps/tasks/lib/model/errors";
import { NS, node, serialize } from "../../src/apps/tasks/lib/model/rdf";
import { now, storage, webId } from "./pod";
import { frameCache } from "./tasks-frame-fixtures";

const OA = "http://www.w3.org/ns/oa#";
const bob = "https://bob.test/profile#me";
async function setup() {
  const fixture = await frameCache();
  const task = await fixture.store.createTask(fixture.inbox, { state: "open", title: "Discuss" });
  const comments = fixture.store.comments(fixture.inbox, task);
  return { ...fixture, task, comments };
}
describe("task annotations", () => {
  // A project's tasks and comments live in its own folder: a tracker naming another is refused.
  it("keeps tasks and comments in the project's own folder", async () => {
    const { store, inbox, pod } = await frameCache();
    const folder = inbox.tracker.stateStore as string;
    const task = await store.createTask(inbox, { state: "open", title: "Task" });
    const comments = store.comments(inbox, task);
    expect(comments.container).toBe(`${folder}comments/`);
    expect((await comments.create("Comment")).target).toBe(task.task.id);
    const other = `${storage}legacy/issues/`;
    await pod.emptyContainer(other);
    inbox.tracker.stateStore = other;
    pod.requests.length = 0;
    expect(() => store.comments(inbox, task)).toThrow(ProjectFolderError);
    await expect(store.createTask(inbox, { state: "open", title: "Next" })).rejects.toThrow(
      ProjectFolderError,
    );
    expect(pod.requests).toEqual([]);
  });
  it("opening a task reads only its own and un-prefixed legacy comments (sst-hin2)", async () => {
    const { comments, pod, store, inbox, task } = await setup();
    const other = await store.createTask(inbox, { state: "open", title: "Other" });
    const theirs = store.comments(inbox, other);
    for (const text of ["One", "Two", "Three"]) await theirs.create(text, webId, now);
    const root = await comments.create("Mine", webId, now);
    expect(root.url).toMatch(
      new RegExp(`/comments/${task.url.split("/").pop()?.replace(".ttl", "")}\\.[0-9a-f-]+\\.ttl$`),
    );
    await comments.reply(root, "Reply");
    // A comment an older client wrote under a bare UUID is still found.
    const legacy = `${comments.container}${crypto.randomUUID()}.ttl`;
    const data = await pod.dataset(root.url);
    const moved = (await serialize(data)).replaceAll(root.url, legacy);
    pod.seed(legacy, moved);
    const before = pod.requests.length;
    const threads = await comments.list();
    expect(threads.map(({ root }) => root.text)).toEqual(["Mine", "Mine"]);
    expect(threads.flatMap(({ replies }) => replies.map((reply) => reply.text))).toEqual(["Reply"]);
    const reads = pod.requests
      .slice(before)
      .filter((request) => request.method === "GET" && request.url !== comments.container);
    expect(reads).toHaveLength(3);
    expect((await theirs.list()).map(({ root }) => root.text).sort()).toEqual([
      "One",
      "Three",
      "Two",
    ]);
  });
  it("names comments with a bare UUID for a task document this app would not mint", async () => {
    const { pod, inbox, task, comments } = await setup();
    const mine = await comments.create("Prefixed");
    // Another client's task document: its name is no safe file-name prefix.
    const url = `${inbox.tracker.stateStore}other~client.ttl`;
    // The store reads only the task's URL and subject id.
    const foreign = new TaskCommentStore(
      inbox,
      { url, task: { id: `${url}#it` } as typeof task.task },
      webId,
      pod.fetch,
    );
    const root = await foreign.create("Bare", webId, now);
    expect(root.url).toMatch(/\/comments\/[0-9a-f-]{36}\.ttl$/);
    expect(root.target).toBe(`${url}#it`);
    // Without a prefix to filter by, its listing reads every comment and keeps its own.
    pod.requests.length = 0;
    expect((await foreign.list()).map(({ root }) => root.text)).toEqual(["Bare"]);
    const reads = pod.requests.filter(
      (request) => request.method === "GET" && request.url !== comments.container,
    );
    expect(reads.map((request) => request.url).sort()).toEqual([mine.url, root.url].sort());
    // The prefixed task still finds the un-prefixed comment as a legacy candidate, then drops
    // it because it targets another task.
    expect((await comments.list()).map(({ root }) => root.text)).toEqual(["Prefixed"]);
  });
  it.each([
    404, 410,
  ])("deleting a task skips a listed legacy comment that is gone (%i) by the time it is read", async (status) => {
    const { pod, store, task, comments } = await setup();
    const root = await comments.create("Gone with the task");
    const legacy = `${comments.container}${crypto.randomUUID()}.ttl`;
    pod.seed(legacy, (await serialize(await pod.dataset(root.url))).replaceAll(root.url, legacy));
    pod.intercept = (request) =>
      request.method === "GET" && request.url === legacy
        ? new Response(null, { status })
        : undefined;
    await store.deleteTask(task);
    expect(pod.files.has(root.url)).toBe(false);
    expect(pod.files.has(legacy)).toBe(true);
    expect(store.commentCleanupPending).toEqual([]);
  });
  it("deleting a task keeps a legacy un-prefixed reply in another task's thread", async () => {
    const { pod, store, inbox, task, comments } = await setup();
    const other = await store.createTask(inbox, { state: "open", title: "Other" });
    const theirs = store.comments(inbox, other);
    const theirRoot = await theirs.create("Theirs");
    const theirReply = await theirs.reply(theirRoot, "Their reply");
    // An older client wrote this reply under a bare UUID, so every task's listing reads it.
    const legacy = `${comments.container}${crypto.randomUUID()}.ttl`;
    pod.seed(
      legacy,
      (await serialize(await pod.dataset(theirReply.url))).replaceAll(theirReply.url, legacy),
    );
    const root = await comments.create("Mine");
    const reply = await comments.reply(root, "My reply");
    const before = pod.requests.length;
    await store.deleteTask(task);
    // The cleanup can run as Tasks unmounts (a flushed pending delete): every request of it
    // is keepalive, so the app's session lets it outlive the app.
    const cleanup = pod.requests.slice(before);
    expect(cleanup.some((request) => request.url.startsWith(comments.container))).toBe(true);
    expect(cleanup.every((request) => request.keepalive)).toBe(true);
    for (const url of [root.url, reply.url]) expect(pod.files.has(url)).toBe(false);
    for (const url of [theirRoot.url, theirReply.url, legacy])
      expect(pod.files.has(url)).toBe(true);
    expect(store.commentCleanupPending).toEqual([]);
    expect((await theirs.list())[0]?.replies.map((entry) => entry.url).sort()).toEqual(
      [theirReply.url, legacy].sort(),
    );
  });
  it("breaks creation-time ties by resource URL and rejects replies targeting replies", async () => {
    const { comments, pod } = await setup();
    const a = await comments.create("A", webId, now);
    const b = await comments.create("B", webId, now);
    expect((await comments.list()).map(({ root }) => root.url)).toEqual([a.url, b.url].sort());
    const reply = await comments.reply(a, "Reply");
    const nested = await comments.reply(a, "Malformed nested reply");
    const data = await pod.dataset(nested.url);
    node(nested.id, data).setIri(`${OA}hasTarget`, reply.id);
    pod.seed(nested.url, await serialize(data));
    await expect(comments.edit(nested, "No nesting")).rejects.toThrow("Invalid reply target");
  });
  it("lazily creates a project comments container and writes a TextualBody targeting task#it", async () => {
    const { comments, pod, task, inbox } = await setup();
    expect(comments.container).toBe(`${inbox.tracker.stateStore}comments/`);
    expect(await comments.list()).toEqual([]);
    expect(pod.files.has(comments.container)).toBe(false);
    const root = await comments.create('  Plain "text"\nhttps://example.org  ', webId, now);
    const data = await pod.dataset(root.url);
    const annotation = node(root.id, data);
    expect(root).toMatchObject({
      creator: webId,
      created: now.toISOString(),
      kind: "root",
      target: task.task.id,
      deleted: false,
    });
    expect(root.id).toBe(`${root.url}#it`);
    expect([...annotation.types]).toEqual([`${OA}Annotation`]);
    expect(annotation.iri(`${OA}motivatedBy`)).toBe(`${OA}commenting`);
    expect(annotation.iri(`${OA}hasTarget`)).toBe(`${task.url}#it`);
    expect(annotation.nodes(`${OA}hasSelector`).size).toBe(0);
    expect(annotation.nodes(`${OA}bodyValue`).size).toBe(0);
    const body = [...annotation.nodes(`${OA}hasBody`)][0];
    expect(body?.termType).toBe("BlankNode");
    expect(body?.types.has(`${OA}TextualBody`)).toBe(true);
    expect(body?.text(`${NS.RDF}value`)).toBe('Plain "text"\nhttps://example.org');
    expect(body?.text("http://purl.org/dc/elements/1.1/format")).toBe("text/plain");
    const writes = pod.mutations().filter((request) => request.url.startsWith(comments.container));
    expect(writes).toHaveLength(2);
    expect(writes.every((request) => request.headers.get("If-None-Match") === "*")).toBe(true);
  });

  it("orders roots and replies oldest first and excludes other tasks' threads", async () => {
    const { comments, store, inbox, pod } = await setup();
    const late = await comments.create("Later", webId, new Date("2026-11-01"));
    const early = await comments.create("Earlier", webId, now);
    const reply = await comments.reply(early, "Reply later", webId, new Date("2026-11-03"));
    const first = await comments.reply(early, "Reply first", webId, new Date("2026-11-02"));
    const other = await store.createTask(inbox, { state: "open", title: "Other" });
    const foreign = store.comments(inbox, other);
    const foreignRoot = await foreign.create("Other task");
    const foreignReply = await foreign.reply(foreignRoot, "Other reply");
    const replyNode = node(reply.id, await pod.dataset(reply.url));
    expect(replyNode.iri(`${OA}motivatedBy`)).toBe(`${OA}replying`);
    expect(replyNode.iri(`${OA}hasTarget`)).toBe(early.id);
    expect(await comments.list()).toEqual([
      { root: early, replies: [first, reply] },
      { root: late, replies: [] },
    ]);
    await expect(comments.reply(reply, "nested")).rejects.toThrow("Invalid reply target");
    await expect(comments.edit(foreignReply, "wrong task")).rejects.toThrow(
      "Invalid comment target",
    );
  });

  it("edits conditionally, preserves creation and foreign metadata, and adds modified", async () => {
    const { comments, pod } = await setup();
    const root = await comments.create("Before", webId, now);
    const data = await pod.dataset(root.url);
    node(root.id, data).setText(`${NS.DCT}description`, "Preserved");
    pod.seed(root.url, await serialize(data));
    const entry = (await comments.list())[0]?.root;
    if (!entry) throw new Error("Missing root");
    const editedAt = new Date("2026-11-04T10:00:00Z");
    await comments.edit(entry, "  After  ", editedAt);
    const updated = node(root.id, await pod.dataset(root.url));
    expect(updated.date(`${NS.DCT}created`)).toEqual(now);
    expect(updated.date(`${NS.DCT}modified`)).toEqual(editedAt);
    expect(updated.text(`${NS.DCT}description`)).toBe("Preserved");
    expect((await comments.list())[0]?.root.text).toBe("After");
    expect(pod.mutations().at(-1)?.headers.get("If-Match")).toBe(entry.etag);
    const count = pod.mutations().length;
    await expect(comments.edit(entry, "Stale")).rejects.toMatchObject({ status: 412 });
    await expect(comments.delete(entry)).rejects.toMatchObject({ status: 412 });
    expect(pod.mutations()).toHaveLength(count);
  });

  it("deletes replies and always tombstones roots, including roots without visible replies", async () => {
    const { comments, pod } = await setup();
    const empty = await comments.create("No replies");
    await comments.delete(empty);
    expect(pod.files.has(empty.url)).toBe(true);
    expect((await comments.list())[0]?.root).toMatchObject({
      deleted: true,
      text: "[Comment deleted]",
    });
    expect(pod.mutations().at(-1)).toMatchObject({ method: "PUT", url: empty.url });
    expect(pod.mutations().at(-1)?.headers.get("If-Match")).toBe(empty.etag);
    const root = await comments.create("Parent");
    const reply = await comments.reply(root, "Keep me");
    const tombstonedAt = new Date("2026-11-04");
    await comments.delete(root, tombstonedAt);
    const thread = (await comments.list()).find(({ root: entry }) => entry.url === root.url);
    expect(thread?.root).toMatchObject({
      text: "[Comment deleted]",
      deleted: true,
      creator: webId,
    });
    expect(thread?.replies).toEqual([reply]);
    const annotation = node(root.id, await pod.dataset(root.url));
    expect(annotation.date(`${NS.DCT}modified`)).toEqual(tombstonedAt);
    expect(annotation.iri(`${OA}hasTarget`)).toBe(root.target);
    if (!thread) throw new Error("Missing thread");
    await expect(comments.edit(thread.root, "Restore")).rejects.toThrow();
    await comments.delete(reply);
    expect(pod.files.has(reply.url)).toBe(false);
    await comments.delete(thread.root);
    expect((await comments.list()).every(({ root }) => root.deleted)).toBe(true);
    expect(
      pod.requests.some(
        (request) => request.method === "DELETE" && [root.url, empty.url].includes(request.url),
      ),
    ).toBe(false);
  });

  it("deletes an own reply whose root resource is gone, but never edits it (int10 590-F11)", async () => {
    const { comments, pod } = await setup();
    const root = await comments.create("Parent");
    const reply = await comments.reply(root, "Orphan");
    pod.files.delete(root.url);
    await expect(comments.edit(reply, "Changed")).rejects.toMatchObject({ status: 404 });
    await comments.delete(reply);
    expect(pod.files.has(reply.url)).toBe(false);
    // Other parent failures still refuse the delete.
    const other = await comments.create("Other parent");
    const kept = await comments.reply(other, "Kept");
    pod.intercept = (request) =>
      request.url === other.url ? new Response(null, { status: 500 }) : undefined;
    await expect(comments.delete(kept)).rejects.toMatchObject({ status: 500 });
    expect(pod.files.has(kept.url)).toBe(true);
  });
  it("lists replies whose root resource is gone under a deleted stand-in (sst-sqg8)", async () => {
    const { comments, pod } = await setup();
    const kept = await comments.create("Kept parent");
    const root = await comments.create("Parent");
    const first = await comments.reply(root, "First orphan");
    const second = await comments.reply(root, "Second orphan");
    pod.files.delete(root.url);
    const threads = await comments.list();
    expect(threads.map((thread) => thread.root.text)).toEqual(["Kept parent", "[Comment deleted]"]);
    expect(threads[0]?.orphaned).toBeUndefined();
    expect(threads[0]?.root.url).toBe(kept.url);
    expect(threads[1]).toMatchObject({
      orphaned: true,
      root: { url: root.url, id: root.id, deleted: true, creator: "", etag: null },
      replies: [{ url: first.url }, { url: second.url }],
    });
    await comments.delete(first);
    expect((await comments.list())[1]?.replies.map((reply) => reply.text)).toEqual([
      "Second orphan",
    ]);
  });
  // They stayed in the folder after their task was deleted (sst-f2dd, sst-sqg8).
  it("removes this task's replies whose root is gone with the task, and no other's", async () => {
    const { comments, pod } = await setup();
    const root = await comments.create("Parent");
    const reply = await comments.reply(root, "Orphan");
    pod.files.delete(root.url);
    const name = reply.url.slice(reply.url.lastIndexOf("/") + 1);
    const seed = async (file: string) => {
      const url = `${comments.container}${file}`;
      const text = pod.files.get(reply.url)?.body as string;
      pod.seed(url, text.replaceAll(reply.url, url));
      return url;
    };
    // Nothing says which task an older reply without a task in its name belongs to.
    const unnamed = await seed(name.slice(name.indexOf(".") + 1));
    const other = await seed(`another-task.${name.slice(name.indexOf(".") + 1)}`);
    await comments.removeAll();
    expect(pod.files.has(reply.url)).toBe(false);
    expect(pod.files.has(unnamed)).toBe(true);
    expect(pod.files.has(other)).toBe(true);
  });
  it("keeps replies hidden when their root is listed but failed to load (dec16 L1)", async () => {
    const { comments, pod } = await setup();
    const root = await comments.create("Flaky parent");
    await comments.reply(root, "Hidden reply");
    pod.intercept = (request) =>
      request.method === "GET" && request.url === root.url
        ? new Response(null, { status: 500 })
        : undefined;
    expect(await comments.list()).toEqual([]);
    expect(comments.failed).toEqual(new Set([root.url]));
    pod.intercept = undefined;
    expect((await comments.list())[0]?.replies.map((reply) => reply.text)).toEqual([
      "Hidden reply",
    ]);
  });
  it("enforces session creators and ownership before mutations", async () => {
    const { comments, inbox, task, pod } = await setup();
    const other = new TaskCommentStore(inbox, task, bob, pod.fetch);
    const root = await comments.create("Mine");
    const count = pod.mutations().length;
    await expect(comments.create("Spoof", bob)).rejects.toThrow("signed-in account");
    await expect(comments.reply(root, "Spoof", bob)).rejects.toThrow("signed-in account");
    await expect(other.edit(root, "Stolen")).rejects.toThrow("own comments");
    await expect(other.delete(root)).rejects.toThrow("own comments");
    await expect(comments.create("  ")).rejects.toThrow("Enter a comment");
    await expect(comments.edit(root, "  ")).rejects.toThrow("Enter a comment");
    expect(pod.mutations()).toHaveLength(count);
  });

  it("propagates denied writes and listing failures", async () => {
    const { comments, pod } = await setup();
    pod.intercept = (request) =>
      request.method === "PUT" ? new Response(null, { status: 403 }) : undefined;
    await expect(comments.create("Denied")).rejects.toMatchObject({ status: 403 });
    pod.intercept = () => new Response(null, { status: 503 });
    await expect(comments.list()).rejects.toMatchObject({ status: 503 });
  });

  it("lets an editor comment using inherited project permissions without resource ACL writes", async () => {
    const { comments, inbox, task, pod } = await setup();
    await comments.create("Owner");
    const collaborator = new TaskCommentStore(inbox, task, bob, pod.fetch);
    const before = pod.mutations().length;
    pod.intercept = (request) =>
      request.method !== "GET" && !request.url.startsWith(comments.container)
        ? new Response(null, { status: 403 })
        : undefined;
    const comment = await collaborator.create("Collaborator");
    expect(comment.creator).toBe(bob);
    expect(pod.mutations().slice(before)).toHaveLength(1);
    expect(pod.mutations().at(-1)?.url).toBe(comment.url);
  });
});
