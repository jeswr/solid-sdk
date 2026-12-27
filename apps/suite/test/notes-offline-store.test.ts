// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
import { Store } from "n3";
import { expect, it, vi } from "vitest";
import { ResourceWriteError } from "../src/apps/docs/lib/model/errors";
import { writeRdf } from "../src/apps/docs/lib/model/rdf-io";
import { createNotesStore, MAX_CAPTURE_NAMES } from "../src/apps/notes/lib/model/store";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const POD = "https://notes.demo/";
const WEBID = `${POD}profile/card#me`;
const KEY = "3f2a9c1e-7b4d-4e2a-9f00-1234567890ab";

function fixture() {
  const pod = createDemoPod({ root: POD });
  const fetchImpl = vi.fn(pod.fetch);
  const store = createNotesStore({
    fetch: fetchImpl,
    podRoot: POD,
    webId: WEBID,
    now: () => new Date("2026-12-10T08:00:00Z"),
  });
  return { store, fetchImpl };
}

it("creates a capture at a name derived from its key, once", async () => {
  const { store } = fixture();
  const input = { title: "Shopping", body: "<p>Milk</p>", labels: ["Home", "Errands"] };
  const first = await store.createOnce(input, KEY);
  expect(first.url).toBe(`${POD}notes/shopping-3f2a9c1e7b4d.ttl`);
  expect(first.etag).toBeTruthy();
  // A retry whose earlier answer was lost adopts the note it already made.
  const again = await store.createOnce({ ...input, labels: ["Errands", "Home"] }, KEY);
  expect(again.url).toBe(first.url);
  expect((await store.list("active")).map((note) => note.url)).toEqual([first.url]);
});

it("adopts a matching write that won the race after the folder check", async () => {
  const { store, fetchImpl } = fixture();
  const pod = fetchImpl.getMockImplementation() as typeof fetch;
  const other = createNotesStore({ fetch: pod, podRoot: POD, webId: WEBID });
  const url = `${POD}notes/plan-3f2a9c1e7b4d.ttl`;
  fetchImpl.mockImplementation(async (input, init) => {
    if (String(input) === url && init?.method === "PUT")
      await other.createOnce({ title: "Plan", body: "<p>Saved elsewhere</p>" }, KEY);
    return pod(input, init);
  });
  const saved = await store.createOnce({ title: "Plan" }, KEY);
  expect(saved).toMatchObject({ url, instanceId: KEY, body: "<p>Saved elsewhere</p>" });
  expect(await other.list("active")).toHaveLength(1);
});

it("adopts its own note even when it was edited after the answer was lost", async () => {
  const { store } = fixture();
  const first = await store.createOnce({ title: "Plan", body: "<p>A</p>" }, KEY);
  expect(first.instanceId).toBe(KEY);
  // The person edits the note they can see before the queued retry runs.
  const edited = await store.save(first, { body: "<p>A, then B</p>", labels: ["x"] }, first.etag);
  expect(edited.instanceId).toBe(KEY);
  const again = await store.createOnce({ title: "Plan", body: "<p>A</p>" }, KEY);
  expect(again.url).toBe(first.url);
  expect(again.body).toBe("<p>A, then B</p>");
  expect((await store.list("active")).map((note) => note.url)).toEqual([first.url]);
  const untitled = await store.createOnce({}, KEY);
  expect(untitled.url).toBe(`${POD}notes/note-3f2a9c1e7b4d.ttl`);
});

it("never adopts another note at the same name, and checks the suffixed names too", async () => {
  const { store } = fixture();
  // Another capture whose key starts the same way already holds the base name.
  const Other = "3f2a9c1e-7b4d-0000-0000-000000000000";
  const other = await store.createOnce({ title: "Plan", body: "<p>A</p>" }, Other);
  expect(other.url).toBe(`${POD}notes/plan-3f2a9c1e7b4d.ttl`);
  const mine = await store.createOnce({ title: "Plan", body: "<p>A</p>" }, KEY);
  expect(mine.url).toBe(`${POD}notes/plan-3f2a9c1e7b4d-2.ttl`);
  // A retry of that capture adopts its note at the suffixed name instead of making a third.
  const retried = await store.createOnce({ title: "Plan", body: "<p>A</p>" }, KEY);
  expect(retried.url).toBe(mine.url);
  expect((await store.list("active")).map((note) => note.url).sort()).toEqual(
    [other.url, mine.url].sort(),
  );
});

it.each([
  "archive",
  "trash",
] as const)("adopts a moved capture by ID after %s and a filename collision", async (move) => {
  const { store, fetchImpl } = fixture();
  const other = createNotesStore({ fetch: fetchImpl, podRoot: POD, webId: WEBID });
  const input = { title: "Plan" };
  const first = await store.createOnce(input, KEY);
  const neighbour = await other.createOnce(input, "3f2a9c1e-7b4d-0000-0000-000000000000");
  await other[move](neighbour);
  const moved = await other[move](first);
  const edited = await other.save(moved, { title: "Changed" }, moved.etag);
  const again = await store.createOnce(input, KEY);
  expect(again).toMatchObject({ url: edited.url, instanceId: KEY, title: "Changed" });
  expect(await store.list("active")).toEqual([]);
});

it("reserves an archived capture's name when two different IDs start alike", async () => {
  const { store } = fixture();
  const first = await store.createOnce({ title: "Plan" }, "3f2a9c1e-7b4d-0000-0000-000000000000");
  await store.archive(first);
  const next = await store.createOnce({ title: "Plan" }, KEY);
  expect(next.url).toBe(`${POD}notes/plan-3f2a9c1e7b4d-2.ttl`);
  expect((await store.archive(next)).url).toBe(`${POD}notes/archive/plan-3f2a9c1e7b4d-2.ttl`);
});

it("moves past a resource at that name that is not a note", async () => {
  const { store, fetchImpl } = fixture();
  await writeRdf(`${POD}notes/x-3f2a9c1e7b4d.ttl`, new Store(), { fetchImpl, createOnly: true });
  const created = await store.createOnce({ title: "x" }, KEY);
  expect(created.url).toBe(`${POD}notes/x-3f2a9c1e7b4d-2.ttl`);
});

it("refuses an invalid key and passes on other write failures", async () => {
  const { store, fetchImpl } = fixture();
  await expect(store.createOnce({ title: "x" }, "../../etc")).rejects.toThrow(RangeError);
  await store.list("active");
  fetchImpl.mockImplementation(async (input, init) =>
    init?.method === "PUT"
      ? new Response(null, { status: 403 })
      : createDemoPod({ root: POD }).fetch(input, init),
  );
  await expect(store.createOnce({ title: "y" }, KEY)).rejects.toBeInstanceOf(ResourceWriteError);
});

it("gives up after a bounded number of names when every one is taken (review D3)", async () => {
  const { store, fetchImpl } = fixture();
  await store.list("active");
  const pod = fetchImpl.getMockImplementation() as typeof fetch;
  // A server (or proxy) that refuses every create-only PUT and serves a body that is not this
  // capture's note.
  fetchImpl.mockImplementation(async (input, init) =>
    init?.method === "PUT"
      ? new Response(null, { status: 412 })
      : String(input).includes("/loop-")
        ? new Response("", { status: 200, headers: { "content-type": "text/turtle" } })
        : pod(input, init),
  );
  const error = await store.createOnce({ title: "Loop" }, KEY).catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(Error);
  expect(error).not.toBeInstanceOf(TypeError);
  expect(error).not.toBeInstanceOf(ResourceWriteError);
  const puts = fetchImpl.mock.calls.filter(
    ([url, init]) => init?.method === "PUT" && String(url).includes("/loop-"),
  );
  expect(puts).toHaveLength(MAX_CAPTURE_NAMES);
  expect(String(puts.at(-1)?.[0])).toBe(`${POD}notes/loop-3f2a9c1e7b4d-${MAX_CAPTURE_NAMES}.ttl`);
});
