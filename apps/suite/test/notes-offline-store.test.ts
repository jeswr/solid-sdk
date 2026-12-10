// AUTHORED-BY Claude Opus 5.5
import { Store } from "n3";
import { expect, it, vi } from "vitest";
import { ResourceWriteError } from "../src/apps/docs/lib/model/errors";
import { writeRdf } from "../src/apps/docs/lib/model/rdf-io";
import { createNotesStore } from "../src/apps/notes/lib/model/store";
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

it("never adopts a different note at the same name", async () => {
  const { store } = fixture();
  await store.createOnce({ title: "Plan", body: "<p>A</p>" }, KEY);
  const other = await store.createOnce({ title: "Plan", body: "<p>B</p>" }, KEY);
  expect(other.url).toBe(`${POD}notes/plan-3f2a9c1e7b4d-2.ttl`);
  const labelled = await store.createOnce({ title: "Plan", body: "<p>A</p>", labels: ["x"] }, KEY);
  expect(labelled.url).toBe(`${POD}notes/plan-3f2a9c1e7b4d-3.ttl`);
  const untitled = await store.createOnce({}, KEY);
  expect(untitled.url).toBe(`${POD}notes/note-3f2a9c1e7b4d.ttl`);
});

it("moves past a resource at that name that is not a note", async () => {
  const { store, fetchImpl } = fixture();
  await writeRdf(`${POD}notes/x-3f2a9c1e7b4d.ttl`, new Store(), { fetchImpl, createOnly: true });
  const created = await store.createOnce({ title: "x" }, KEY);
  expect(created.url).toBe(`${POD}notes/x-3f2a9c1e7b4d-2.ttl`);
});

it("refuses an invalid key and passes on other write failures", async () => {
  const { store, fetchImpl } = fixture();
  await expect(store.createOnce({ title: "x" }, "../../etc")).rejects.toThrow(TypeError);
  await store.list("active");
  fetchImpl.mockImplementation(async (input, init) =>
    init?.method === "PUT"
      ? new Response(null, { status: 403 })
      : createDemoPod({ root: POD }).fetch(input, init),
  );
  await expect(store.createOnce({ title: "y" }, KEY)).rejects.toBeInstanceOf(ResourceWriteError);
});
