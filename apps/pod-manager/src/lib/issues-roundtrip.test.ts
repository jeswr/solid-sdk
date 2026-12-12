// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { Task } from "@jeswr/solid-task-model/task";
import { LiteralAs, LiteralFrom, OptionalAs, OptionalFrom } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { expect, it } from "vitest";
import { ConflictError } from "../../../issues/src/lib/errors";
import { Repository } from "../../../issues/src/lib/repository";
import { registerTracker, resolveTaskContainersFromTypeIndex } from "../../../issues/src/lib/type-index";
import { listProjects } from "../../../issues/src/lib/workspaces";
import { createCssAccount } from "../../e2e/css-account";
import { createMemoryPod, TEST_POD_ROOT, TEST_WEBID } from "./integrations/core/testing";
import { issuesStore, WF_CLOSED, WF_OPEN, WF_IN_PROGRESS_CLASS } from "./issues";
import { readResource, writeResource } from "./pod-data";

// Run the same assertions in the fast suite and against a freshly seeded private
// account on CSS 7. Only the loopback port is configurable, never a live base.
const port = process.env.ISSUES_CSS_PORT;
async function fixture() {
  if (port === undefined) {
    return { podRoot: TEST_POD_ROOT, webId: TEST_WEBID, fetchImpl: createMemoryPod().fetch };
  }
  if (!/^\d{1,5}$/.test(port)) throw new Error("Expected a local CSS port");
  const base = `http://localhost:${port}`;
  const account = await createCssAccount({ base, pod: `roundtrip${Date.now()}` });
  const fetchImpl: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.origin !== base) throw new Error("Unexpected non-fixture request");
    url.hash = "";
    request.headers.set("authorization", `DPoP ${account.token}`);
    request.headers.set("dpop", await account.proof(request.method, url.href));
    return fetch(request, { redirect: "error" });
  };
  return { podRoot: account.podRoot, webId: account.webId, fetchImpl };
}

it(`round-trips one resource in both apps on ${port === undefined ? "memory storage" : "seeded local CSS"}`, async () => {
  const opts = await fixture();
  const { podRoot, fetchImpl, webId } = opts;
  const pm = issuesStore(opts);
  // Register an Issues project beside PM's issues/ container. This makes it
  // selectable in Issues without widening PM's direct-child write scope.
  const tracker = `${podRoot}tracker.ttl`;
  expect(await registerTracker(webId, podRoot, tracker, fetchImpl)).toBe(true);
  expect(await listProjects(webId, podRoot, fetchImpl)).toContain(tracker);
  expect(await resolveTaskContainersFromTypeIndex(webId, fetchImpl)).toContain(`${podRoot}issues/`);
  const repo = new Repository(tracker, fetchImpl, webId);
  const creator = "https://reporter.example/profile#me";
  const dateDue = new Date("2027-04-12T10:00:00Z");
  const url = await repo.create({
    title: "Triage", creator, priority: "high", description: "Details",
    labels: ["Research"], dateDue, estimate: 3,
  });
  if (port !== undefined) {
    expect([401, 403]).toContain((await fetch(url, { redirect: "error" })).status);
  }
  await repo.addComment(url, "Keep this comment", creator);
  async function stored() {
    const { dataset } = await readResource(url, fetchImpl);
    const task = new Task(`${url}#it`, dataset, DataFactory);
    expect(task.creator).toBe(creator);
    expect(task.project).toBe(repo.trackerIri);
    expect(task.dueDate).toEqual(dateDue);
    return task;
  }
  const readInIssues = async (target = url) => (await repo.list()).issues.find((i) => i.url === target);
  expect((await pm.list()).map((item) => item.url)).toContain(url);
  const original = (await pm.read(url))!;
  expect(original.etag).toBeTruthy();
  expect(original.data).toMatchObject({ priority: "high", state: "open", creator });
  expect((await stored()).types.has(`${tracker}#priority-high`)).toBe(true);
  await pm.update(url, {
    ...original.data, state: "in-progress", priority: "medium", description: "Revised", creator: webId,
  }, original.etag);
  const middle = await stored();
  expect(middle.types.has(WF_OPEN)).toBe(true);
  expect(middle.types.has(WF_CLOSED)).toBe(false);
  expect(middle.types.has(`${tracker}#priority-high`)).toBe(false);
  expect(middle.types.has(`${tracker}#priority-medium`)).toBe(true);
  expect(middle.priority).toBe("medium");
  expect(middle.types.has(`${tracker}#status-in-progress`)).toBe(true);
  for (const predicate of ["http://www.w3.org/2005/01/wf/flow#description", "http://purl.org/dc/terms/description"]) {
    expect(OptionalFrom.subjectPredicate(middle, predicate, LiteralAs.string)).toBe("Revised");
  }
  expect(await readInIssues()).toMatchObject({
    status: "in-progress", state: "open", creator, description: "Revised", estimate: 3,
    labels: ["research"], comments: [{ content: "Keep this comment" }],
  });

  const stale = (await pm.read(url))!;
  expect(stale.data.state).toBe("in-progress");
  await repo.update(url, { priority: "low", status: "done" });
  await expect(pm.update(url, original.data, stale.etag)).rejects.toMatchObject({ status: 412 });
  const closed = (await pm.read(url))!;
  expect(closed.data).toMatchObject({ priority: "low", state: "closed", creator, endedAt: expect.any(Date) });
  const done = await stored();
  expect(done.types.has(WF_OPEN)).toBe(false);
  expect(done.types.has(WF_CLOSED)).toBe(true);
  expect(done.types.has(WF_IN_PROGRESS_CLASS)).toBe(false);
  expect(done.types.has(`${tracker}#status-in-progress`)).toBe(false);
  expect(done.types.has(`${tracker}#status-done`)).toBe(true);
  expect(done.priority).toBe("low");

  // Commit the PM edit between Issues' GET and PUT. Neither side may replace
  // the other writer's payload using a validator from a later read.
  const racing = new Repository(tracker, async (input, init) => {
    if (String(input) === url && init?.method === "PUT") {
      expect(new Headers(init.headers).get("if-match")).toBe(closed.etag);
      await pm.update(url, { ...closed.data, state: "open", priority: undefined }, closed.etag);
    }
    return fetchImpl(input, init);
  }, webId);
  await expect(racing.update(url, { title: "Lost edit" })).rejects.toBeInstanceOf(ConflictError);
  const reopened = await stored();
  expect(reopened.endedAt).toBeUndefined();
  expect(reopened.priority).toBeUndefined();
  expect(await readInIssues()).toMatchObject({
    title: "Triage", state: "open", status: "todo", priority: undefined, creator,
    comments: [{ content: "Keep this comment" }],
  });

  // A tracker class alone, and a schema.org https alias alone, are readable
  // by both apps. The next priority edit clears obsolete spellings.
  const alias = "https://schema.org/priority";
  for (const classOnly of [true, false]) {
    const { dataset, etag } = await readResource(url, fetchImpl);
    const task = new Task(`${url}#it`, dataset, DataFactory);
    if (classOnly) task.types.add(`${tracker}#priority-high`);
    else OptionalAs.object(task, alias, " HIGH ", LiteralFrom.string);
    await writeResource(url, dataset, { fetchImpl, etag });
    const imported = (await pm.read(url))!;
    expect(imported.data.priority).toBe("high");
    expect((await readInIssues())?.priority).toBe("high");
    if (classOnly) await repo.update(url, { priority: undefined });
    else await pm.update(url, { ...imported.data, priority: undefined }, imported.etag);
    expect((await stored()).priority).toBeUndefined();
    expect((await readInIssues())?.priority).toBeUndefined();
  }

  // Imported documents can carry contradictory values. The project class
  // wins over both spellings and an Issues edit normalizes the graph.
  const imported = await readResource(url, fetchImpl);
  const conflict = new Task(`${url}#it`, imported.dataset, DataFactory);
  conflict.types.add(`${tracker}#priority-low`);
  conflict.priority = "medium";
  OptionalAs.object(conflict, alias, "high", LiteralFrom.string);
  await writeResource(url, imported.dataset, { fetchImpl, etag: imported.etag });
  expect((await pm.read(url))?.data.priority).toBe("low");
  expect((await readInIssues())?.priority).toBe("low");
  await repo.update(url, { priority: "high" });
  const normalized = await stored();
  expect(normalized.priority).toBe("high");
  expect(normalized.types.has(`${tracker}#priority-low`)).toBe(false);
  expect(OptionalFrom.subjectPredicate(normalized, alias, LiteralAs.string)).toBeUndefined();

  // Reverse producer. Pod Manager's own issues have no tracker reference.
  const other = await pm.create({ title: "From PM", state: "in-progress", priority: "low" });
  expect(await listProjects(webId, podRoot, fetchImpl)).toContain(tracker);
  expect(await readInIssues(other.url)).toMatchObject({
    title: "From PM", status: "in-progress", state: "open", creator: webId, priority: "low",
  });
  await repo.update(other.url, { status: "done", priority: "medium" });
  expect((await pm.read(other.url))?.data).toMatchObject({ state: "closed", priority: "medium", creator: webId });
  await repo.setState(other.url, "open");
  expect((await pm.read(other.url))?.data.state).toBe("open");
  await repo.setStatus(other.url, "in-progress");
  expect((await pm.read(other.url))?.data.state).toBe("in-progress");
}, 60_000);

it("refuses an unvalidated editor or a non-issue without replacing the document", async () => {
  const fetchImpl = createMemoryPod().fetch;
  const store = issuesStore({ podRoot: TEST_POD_ROOT, webId: TEST_WEBID, fetchImpl });
  const { url, etag } = await store.create({ title: "Original", state: "open" });
  const edit = { title: "Overwrite", state: "closed" } as const;
  for (const unsafe of [null, "*", ""]) {
    await expect(store.update(url, edit, unsafe)).rejects.toMatchObject({ status: 412 });
  }
  expect((await store.read(url))?.data.title).toBe("Original");
  const { dataset } = await readResource(url, fetchImpl);
  new Task(`${url}#it`, dataset, DataFactory).types.clear();
  const other = await writeResource(url, dataset, { fetchImpl, etag });
  await expect(store.update(url, edit, other.etag)).rejects.toMatchObject({ status: 422 });
  expect(await store.read(url)).toBeUndefined();
});

it("keeps custom tracker columns on edits and refuses an ambiguous move", async () => {
  const fetchImpl = createMemoryPod().fetch;
  const store = issuesStore({ podRoot: TEST_POD_ROOT, webId: TEST_WEBID, fetchImpl });
  const tracker = `${TEST_POD_ROOT}tracker.ttl`;
  const repo = new Repository(tracker, fetchImpl, TEST_WEBID);
  await repo.defineWorkflow({
    statuses: [
      { slug: "doing", label: "Doing", terminal: false },
      { slug: "shipped", label: "Shipped", terminal: true },
    ],
    transitions: { doing: ["shipped"], shipped: [] },
  });
  const url = await repo.create({ title: "Custom", status: "doing" });
  const item = (await store.read(url))!;
  const saved = await store.update(url, { ...item.data, title: "Edited" }, item.etag);
  await expect(store.update(url, { ...item.data, state: "closed" }, saved.etag)).rejects.toThrow("custom workflow");
  expect((await repo.list()).issues[0]).toMatchObject({ title: "Edited", status: "doing" });
});
