// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
import { Store } from "n3";
import { expect, it, vi } from "vitest";
import { ResourceWriteError } from "../src/apps/docs/lib/model/errors";
import { writeRdf } from "../src/apps/docs/lib/model/rdf-io";
import { CHECK_COPIES, NoteCaptureUncertainError } from "../src/apps/notes/lib/model/errors";
import { buildNote } from "../src/apps/notes/lib/model/note";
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

it("sends one create-only request for a fresh capture, and checks again on replay", async () => {
  const { store, fetchImpl } = fixture();
  await store.create({ title: "Existing" });
  fetchImpl.mockClear();
  const saved = await store.createOnce({ title: "Markets" }, KEY, true);
  expect(fetchImpl.mock.calls).toHaveLength(1);
  expect(fetchImpl.mock.calls[0]?.[0]).toEqual(saved.url);
  const request = fetchImpl.mock.calls[0]?.[1];
  expect(request?.method).toBe("PUT");
  expect(new Headers(request?.headers).get("if-none-match")).toBe("*");
  fetchImpl.mockClear();
  expect((await store.createOnce({ title: "Markets" }, KEY)).url).toBe(saved.url);
  for (const folder of Object.values(store.containers))
    expect(fetchImpl.mock.calls.some(([url]) => url === folder)).toBe(true);
  expect(fetchImpl.mock.calls.every(([, init]) => init?.method !== "PUT")).toBe(true);
});

it("handles a first-write collision without replacing another note or using its name", async () => {
  const { store, fetchImpl } = fixture();
  const other = createNotesStore({ fetch: fetchImpl, podRoot: POD, webId: WEBID });
  const neighbour = await other.createOnce(
    { title: "Plan", body: "Our flight" },
    "3f2a9c1e7b4d-other",
  );
  fetchImpl.mockClear();
  const mine = await store.createOnce({ title: "Plan", body: "Our train" }, KEY, true);
  expect(mine.url).toBe(`${POD}notes/plan-3f2a9c1e7b4d-2.ttl`);
  const writes = fetchImpl.mock.calls.filter(
    ([url, init]) => String(url).endsWith(".ttl") && init?.method === "PUT",
  );
  expect(writes.map(([url]) => url)).toEqual([neighbour.url, mine.url]);
  for (const [, init] of writes) expect(new Headers(init?.headers).get("if-none-match")).toBe("*");
  expect((await other.read(neighbour.url))?.body).toBe("Our flight");
  expect((await other.read(mine.url))?.body).toBe("Our train");
});

it("leaves a known name in Archive alone even on a first attempt", async () => {
  const { store, fetchImpl } = fixture();
  const other = createNotesStore({ fetch: fetchImpl, podRoot: POD, webId: WEBID });
  const neighbour = await other.createOnce({ title: "Plan" }, "3f2a9c1e7b4d-other");
  await other.archive(neighbour);
  await store.list("archived");
  fetchImpl.mockClear();
  const saved = await store.createOnce({ title: "Plan" }, KEY, true);
  expect(saved.url).toBe(`${POD}notes/plan-3f2a9c1e7b4d-2.ttl`);
  expect(fetchImpl.mock.calls.some(([url]) => url === neighbour.url)).toBe(false);
});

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

/** A delayed original save lands and is moved just as the replay reaches the server. */
function movingDuringReplay() {
  const { store, fetchImpl } = fixture();
  const send = fetchImpl.getMockImplementation() as typeof fetch;
  const other = createNotesStore({
    fetch: send,
    podRoot: POD,
    webId: WEBID,
    now: () => new Date("2026-12-10T07:00:00Z"),
  });
  const input = { title: "Trains", body: "<p>Eight</p>" };
  const url = `${POD}notes/trains-3f2a9c1e7b4d.ttl`;
  return { store, fetchImpl, send, other, input, url };
}

it.each([
  "archive",
  "trash",
] as const)("finds an edit moved to %s between the last check and a replay, even after a name collision", async (action) => {
  const { store, fetchImpl, send, other, input, url } = movingDuringReplay();
  let originalTag: string | null = null;
  fetchImpl.mockImplementation(async (address, init) => {
    if (address !== url || init?.method !== "PUT") return send(address, init);
    const first = await other.createOnce(input, KEY, true);
    const target = other.destinationOf(first, action) as string;
    await writeRdf(target, buildNote(target, { title: "Neighbour" }), {
      createOnly: true,
      fetchImpl: send,
    });
    const moved = await other[action](first);
    await other.save(moved, { title: "New time", body: "<p>Eight thirty</p>" }, moved.etag);
    const answer = await send(address, init);
    originalTag = answer.headers.get("etag");
    return answer;
  });
  const winner = await store.createOnce(input, KEY);
  expect(winner).toMatchObject({
    instanceId: KEY,
    location: action === "archive" ? "archived" : "trashed",
    title: "New time",
    body: "<p>Eight thirty</p>",
  });
  expect(winner.url).toMatch(/-2\.ttl$/);
  expect((await other.list(winner.location)).map((note) => note.title).sort()).toEqual([
    "Neighbour",
    "New time",
  ]);
  expect(await other.list("active")).toEqual([]);
  const deletes = fetchImpl.mock.calls.filter(([, init]) => init?.method === "DELETE");
  expect(deletes).toHaveLength(1);
  expect(deletes[0]?.[0]).toEqual(url);
  expect(originalTag).toBeTruthy();
  expect(new Headers(deletes[0]?.[1]?.headers).get("if-match")).toEqual(originalTag);
});

it.each([
  "earlier",
  "later",
])("only the later replay can back out when another active name was written %s", async (order) => {
  const { store, fetchImpl, send, other, input, url } = movingDuringReplay();
  const next = url.replace(".ttl", "-2.ttl");
  fetchImpl.mockImplementation(async (address, init) => {
    if (address === url && init?.method === "PUT") {
      await writeRdf(
        next,
        buildNote(next, {
          ...input,
          instanceId: KEY,
          creator: WEBID,
          now: new Date(order === "earlier" ? "2026-12-10T07:59:59Z" : "2026-12-10T08:00:01Z"),
        }),
        { fetchImpl: send, createOnly: true },
      );
    }
    return send(address, init);
  });
  const saving = store.createOnce(input, KEY);
  if (order === "earlier") {
    expect(await saving).toMatchObject({ url: next, body: input.body });
    expect((await other.list("active")).map((note) => note.url)).toEqual([next]);
  } else {
    await expect(saving).rejects.toBeInstanceOf(NoteCaptureUncertainError);
    expect(fetchImpl.mock.calls.filter(([, init]) => init?.method === "DELETE")).toEqual([]);
    expect(await other.list("active")).toHaveLength(2);
  }
});

it.each([
  403,
  503,
  "offline",
] as const)("asks for review when the replay landed but checking for a move failed (%s)", async (status) => {
  const { store, fetchImpl, send, other, input, url } = movingDuringReplay();
  let acknowledged = false;
  fetchImpl.mockImplementation(async (address, init) => {
    if (acknowledged && address === other.containers.archived) {
      if (status === "offline") throw new TypeError("Lost the connection");
      return new Response(null, { status });
    }
    const response = await send(address, init);
    if (address === url && init?.method === "PUT") acknowledged = true;
    return response;
  });
  await expect(store.createOnce(input, KEY)).rejects.toMatchObject({
    name: "NoteCaptureUncertainError",
    message: status === 403 ? `You don't have access. ${CHECK_COPIES}` : CHECK_COPIES,
    status: status === 403 ? 403 : undefined,
  });
  expect((await other.read(url))?.body).toBe(input.body);
  expect(fetchImpl.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
});

it("does not remove either set of edits when the replayed copy changed too", async () => {
  const { store, fetchImpl, send, other, input, url } = movingDuringReplay();
  fetchImpl.mockImplementation(async (address, init) => {
    if (address === url && init?.method === "PUT") {
      const moved = await other.archive(await other.createOnce(input, KEY, true));
      await other.save(moved, { body: "Meet at the gate" }, moved.etag);
    }
    if (address === url && init?.method === "DELETE") {
      const copy = await other.read(url);
      if (!copy) throw new Error("Missing copy");
      await other.save(copy, { body: "Bring the tickets" }, copy.etag);
    }
    return send(address, init);
  });
  await expect(store.createOnce(input, KEY)).rejects.toBeInstanceOf(NoteCaptureUncertainError);
  expect((await other.list("active"))[0]?.body).toBe("Bring the tickets");
  expect((await other.list("archived"))[0]?.body).toBe("Meet at the gate");
  // A later attempt has no right to remove either pre-existing copy.
  fetchImpl.mockClear();
  await expect(store.createOnce(input, KEY)).rejects.toBeInstanceOf(NoteCaptureUncertainError);
  expect(
    fetchImpl.mock.calls.every(([, init]) => !["PUT", "DELETE"].includes(init?.method ?? "")),
  ).toBe(true);
});

it.each([
  "moved",
  "gone",
  "denied",
])("checks the winner of a refused create before using any suffix (%s)", async (mode) => {
  const { store, fetchImpl, send, other, input, url } = movingDuringReplay();
  fetchImpl.mockImplementation(async (address, init) => {
    if (address === url && init?.method === "PUT") {
      if (mode === "moved") {
        const first = await other.createOnce(input, KEY, true);
        const answer = await send(address, init);
        const archived = await other.archive(first);
        await other.save(archived, { body: "Saved on the phone" }, archived.etag);
        return answer;
      }
      return new Response(null, { status: 412 });
    }
    if (address === url && mode === "denied") return new Response(null, { status: 403 });
    return send(address, init);
  });
  const saving = store.createOnce(input, KEY, mode !== "moved");
  if (mode === "moved")
    expect(await saving).toMatchObject({ location: "archived", body: "Saved on the phone" });
  else if (mode === "denied") await expect(saving).rejects.toMatchObject({ status: 403 });
  else await expect(saving).rejects.toBeInstanceOf(NoteCaptureUncertainError);
  const puts = fetchImpl.mock.calls.filter(
    ([address, init]) => init?.method === "PUT" && String(address).endsWith(".ttl"),
  );
  expect(puts.map(([address]) => address)).toEqual([url]);
  expect(await other.list("active")).toHaveLength(0);
});

it("stops if the listed note disappears again on a second search", async () => {
  const { store, fetchImpl, send, other, input, url } = movingDuringReplay();
  await other.createOnce(input, KEY, true);
  let reads = 0;
  fetchImpl.mockImplementation(async (address, init) => {
    if (address !== url || (init?.method ?? "GET") !== "GET") return send(address, init);
    reads++;
    return new Response(null, { status: 410 });
  });
  await expect(store.createOnce(input, KEY)).rejects.toMatchObject({ status: 410 });
  expect(reads).toBe(2);
  expect(
    fetchImpl.mock.calls.some(([address, init]) => address === url && init?.method === "PUT"),
  ).toBe(false);
  expect((await other.read(url))?.body).toBe(input.body);
});

it("follows a note moved between listing its name and reading it", async () => {
  const { store, fetchImpl, send, other, input, url } = movingDuringReplay();
  const first = await other.createOnce(input, KEY, true);
  let moved = false;
  fetchImpl.mockImplementation(async (address, init) => {
    if (address === url && !moved) {
      moved = true;
      await other.trash(first);
    }
    return send(address, init);
  });
  expect(await store.createOnce(input, KEY)).toMatchObject({
    instanceId: KEY,
    location: "trashed",
  });
  expect(await other.list("active")).toEqual([]);
  expect(
    fetchImpl.mock.calls.some(([address, init]) => address === url && init?.method === "PUT"),
  ).toBe(false);
});

it.each([
  "finished",
  "in flight",
  "denied",
] as const)("does not race another device moving the replay itself (%s)", async (mode) => {
  const { store, fetchImpl, send, other, input, url } = movingDuringReplay();
  fetchImpl.mockImplementation(async (address, init) => {
    if (address === url && init?.method === "HEAD" && mode === "denied")
      return new Response(null, { status: 403 });
    const answer = await send(address, init);
    if (address === url && init?.method === "PUT") {
      const saved = await other.read(url);
      if (!saved) throw new Error("Replay was not written");
      if (mode === "finished") await other.archive(saved);
      else {
        const target = other.destinationOf(saved, "archive") as string;
        await writeRdf(target, buildNote(target, { ...saved, title: "Newer" }), {
          createOnly: true,
          fetchImpl: send,
        });
      }
    }
    return answer;
  });
  const writing = store.createOnce(input, KEY);
  if (mode === "finished")
    expect(await writing).toMatchObject({ location: "archived", title: "Trains" });
  else if (mode === "denied") await expect(writing).rejects.toMatchObject({ status: 403 });
  else await expect(writing).rejects.toBeInstanceOf(NoteCaptureUncertainError);
  expect(fetchImpl.mock.calls.filter(([, init]) => init?.method === "DELETE")).toEqual([]);
  expect((await other.list("archived"))[0]?.body).toEqual(input.body);
  expect(await other.list("active")).toHaveLength(mode === "finished" ? 0 : 1);
});

it.each([
  "changed",
  "denied",
  "unversioned",
  "unconfirmed",
] as const)("keeps the replay when its other copy cannot safely be relied on (%s)", async (mode) => {
  const { store, fetchImpl, send, other, input, url } = movingDuringReplay();
  let archived: string | undefined;
  fetchImpl.mockImplementation(async (address, init) => {
    if (address === url && init?.method === "PUT") {
      archived = (await other.archive(await other.createOnce(input, KEY, true))).url;
      const answer = await send(address, init);
      if (mode === "unconfirmed") answer.headers.delete("etag");
      return answer;
    }
    if (address === archived && init?.method === "HEAD") {
      if (mode === "denied") return new Response(null, { status: 403 });
      const latest = await other.read(archived);
      if (!latest) throw new Error("No archived copy");
      await other.save(latest, { body: "More words" }, latest.etag);
    }
    const response = await send(address, init);
    if (
      (mode === "unversioned" && address === archived) ||
      (mode === "unconfirmed" && address === url)
    )
      response.headers.delete("etag");
    return response;
  });
  const writing = store.createOnce(input, KEY);
  if (mode === "denied") await expect(writing).rejects.toMatchObject({ status: 403 });
  else await expect(writing).rejects.toBeInstanceOf(NoteCaptureUncertainError);
  expect(fetchImpl.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
  expect(await other.list("archived")).toHaveLength(1);
  expect((await other.list("active"))[0]?.body).toEqual(input.body);
});

it("recognises a capture moved again after a UUID suffix was needed", async () => {
  const { store, fetchImpl, send, input } = movingDuringReplay();
  const url = `${POD}notes/archive/trains-3f2a9c1e7b4d-2-${crypto.randomUUID()}-3.ttl`;
  await writeRdf(url, buildNote(url, { ...input, title: "At noon", instanceId: KEY }), {
    fetchImpl: send,
    createOnly: true,
  });
  expect(await store.createOnce(input, KEY)).toMatchObject({ url, title: "At noon" });
  expect(
    fetchImpl.mock.calls.some(
      ([url, init]) => String(url).endsWith(".ttl") && init?.method === "PUT",
    ),
  ).toBe(false);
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
