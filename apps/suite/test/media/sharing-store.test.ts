// AUTHORED-BY Claude Opus 5.6
// Sharing a list on the demo pod, which decides who may read what by its access rules.
import {
  createMediaRepository,
  type MediaList,
  type MediaListData,
  type MediaRecord,
} from "@jeswr/solid-media-log";
import { beforeEach, expect, it, vi } from "vitest";
import { listDigest } from "../../src/apps/media/lib/shared/address";
import { removal, type SharedFiles, sharedFiles } from "../../src/apps/media/lib/shared/files";
import { readSharedList } from "../../src/apps/media/lib/shared/open";
import { SharingStore } from "../../src/apps/media/state/sharing-store";
import { audienceOf } from "../../src/apps/music/lib/shared/access";
import { DEMO_WEBID, DEMO_ROOT as root } from "../../src/lib/demo-pod/constants";
import { createDemoPod } from "../../src/lib/demo-pod/pod";
import { buildDemoSeed } from "../../src/lib/demo-pod/seed";
import { privateContainerCheck } from "../../src/lib/private-container";
import { openPodClient } from "../../src/lib/session/pod-client";
import type { PodSession } from "../../src/lib/session/pod-session";
import { VerifiedWacSharingAdapter } from "../../src/shell/share/verified-wac-adapter";

const sam = "https://sam.test/profile#me";
const never = new AbortController().signal;
beforeEach(() => {
  vi.useRealTimers();
});
async function setUp() {
  const pod = createDemoPod({ root, seed: await buildDemoSeed(Date.UTC(2026, 10, 11)) });
  const session = {
    mode: "demo",
    webId: DEMO_WEBID,
    storageUrl: root,
    fetch: pod.fetch,
  } as unknown as PodSession;
  const repository = await createMediaRepository({
    knownSolid: true,
    fetch: pod.fetch,
    storage: root,
    webId: session.webId,
  });
  await repository.save({ title: "Night Ferry", kind: "film", status: "want", rating: 4 });
  await repository.save({ title: "Letters from the Moon", kind: "book", status: "want" });
  const read = async () => {
    const { records, lists = [] } = await repository.load();
    return { records, lists };
  };
  const { records } = await read();
  const make = (title: string) =>
    repository.createList((url) => ({
      title,
      purpose: "collection",
      items: records.map((record, index) => ({
        id: `${url}#${index}`,
        item: `${record.url}#work`,
        name: record.data.title,
      })),
    }));
  /** Another tab or device has a store of its own. */
  const device = () => {
    const files = async () =>
      sharedFiles(
        (await openPodClient(session)).storage,
        privateContainerCheck(session, "Media"),
        removal(session.fetch, root),
      );
    const audience = vi.fn((folder: string) =>
      audienceOf(new VerifiedWacSharingAdapter(session), folder, session.webId, never),
    );
    const store = new SharingStore({ storageUrl: root, files, audience });
    const follow = async () => {
      const { lists, records } = await read();
      await store.follow(lists, records);
    };
    return { store, audience, follow };
  };
  const list = await make("With Sam");
  const access = async (folder: string, who?: string) => {
    const adapter = new VerifiedWacSharingAdapter(session);
    await adapter.load(folder, never);
    await adapter.setPerson(folder, sam, who as never);
  };
  /** What the folder says, or its answer when it is gone. */
  const seen = (folder: string) =>
    readSharedList(pod.fetch, folder).then(
      (found) => found?.items.map(({ title }) => title),
      (error) => error.status,
    );
  return { pod, repository, read, records, list, make, device, access, seen, session };
}
type SetUp = Awaited<ReturnType<typeof setUp>>;
async function shared({ device, list, records, access }: SetUp) {
  const one = device();
  const folder = await one.store.prepare(list, records);
  await access(folder, "viewer");
  await one.store.settle(list.url);
  return { ...one, folder };
}
const drop = (list: MediaList, at: number) => [
  { kind: "remove" as const, ids: [(list.data.items[at] as { id: string }).id] },
];

it("shares a list, keeps it the same, and ends it", async () => {
  const pod = await setUp();
  const { list, repository, seen } = pod;
  const { store, follow, folder } = await shared(pod);
  const heard = vi.fn();
  const stop = store.subscribe(heard);
  expect(store.getSnapshot()[list.url]).toMatchObject({
    folder,
    audience: "Shared with 1 person",
    state: "shared",
  });
  expect(await seen(folder)).toHaveLength(2);
  await repository.editList(list.url, drop(list, 0));
  await follow();
  expect(await seen(folder)).toEqual([list.data.items[1]?.name]);
  const ending = store.end(list.url);
  expect(store.getSnapshot()[list.url]?.state).toBe("ending");
  // Pressing it twice, or anywhere else, is the same ending.
  expect(store.end(list.url)).toBe(ending);
  await follow();
  await ending;
  expect(store.getSnapshot()).toEqual({});
  expect(await seen(folder)).toBe(404);
  expect(heard).toHaveBeenCalled();
  const calls = heard.mock.calls.length;
  stop();
  await store.end(list.url);
  expect(await store.settle(list.url)).toBeNull();
  await shared(pod);
  expect(heard).toHaveBeenCalledTimes(calls);
});
it("leaves nothing behind when nobody was given access", async () => {
  const { device, list, records, seen } = await setUp();
  const { store } = device();
  const folder = await store.prepare(list, records);
  expect(await seen(folder)).toHaveLength(2);
  expect(await store.settle(list.url)).toBeNull();
  expect(await seen(folder)).toBe(404);
  expect(store.getSnapshot()).toEqual({});
});
it("finds on another device what is shared, and that it has ended", async () => {
  const pod = await setUp();
  const { list, make, seen } = pod;
  await make("Only mine");
  const here = await shared(pod);
  const there = pod.device();
  await there.follow();
  expect(there.store.getSnapshot()).toEqual({
    [list.url]: { folder: here.folder, audience: "Shared with 1 person", state: "shared" },
  });
  await there.follow();
  expect(there.audience).toHaveBeenCalledTimes(1);
  await here.store.end(list.url);
  // It is not asked again at once for what has not changed here.
  await there.follow();
  expect(Object.keys(there.store.getSnapshot())).toEqual([list.url]);
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 120_000);
  await there.follow();
  vi.mocked(Date.now).mockRestore();
  expect(there.store.getSnapshot()).toEqual({});
  expect(await seen(here.folder)).toBe(404);
});
it("ends the sharing of a list that was deleted elsewhere", async () => {
  const pod = await setUp();
  const { list, repository, make, seen } = pod;
  const { folder } = await shared(pod);
  await make("Only mine");
  const there = pod.device();
  const before = await pod.read();
  await repository.removeList(list.url);
  // This device doesn't know of the deletion yet, so the pod's own list of lists decides.
  await there.store.follow(before.lists, before.records);
  expect(await seen(folder)).toHaveLength(2);
  const again = pod.device();
  await again.follow();
  expect(await seen(folder)).toBe(404);
});
it("doesn't end the sharing of a list that this device hasn't read yet", async () => {
  const pod = await setUp();
  const { list, make, seen } = pod;
  const other = await make("Only mine");
  const { folder } = await shared(pod);
  const there = pod.device();
  const { records } = await pod.read();
  await there.store.follow([other], records);
  expect(await seen(folder)).toHaveLength(2);
  expect(there.store.getSnapshot()[list.url]).toBeUndefined();
});
it("does nothing without lists, or on a storage that can't share them", async () => {
  const files = vi.fn(async () => ({ canShare: false, folders: vi.fn() }) as never);
  const store = new SharingStore({ storageUrl: root, files, audience: vi.fn() });
  await store.follow([], []);
  expect(files).not.toHaveBeenCalled();
  const data: MediaListData = { title: "x", purpose: "collection", items: [] };
  await store.follow([{ url: `${root}media/lists/a`, etag: null, data }], [] as MediaRecord[]);
  expect(files).toHaveBeenCalledTimes(1);
  expect(store.getSnapshot()).toEqual({});
});
it("says when a change could not be passed on, and tries it again", async () => {
  const pod = await setUp();
  const { list, repository, session } = pod;
  const { store, follow, folder } = await shared(pod);
  const { fetch } = session;
  const refuse = (method: string) =>
    vi.fn<typeof fetch>(async (input, init) =>
      init?.method === method && String(input).includes("/shared/")
        ? new Response("", { status: 500 })
        : fetch(input, init),
    );
  await repository.editList(list.url, drop(list, 0));
  Object.assign(session, { fetch: refuse("PUT") });
  await follow();
  expect(store.getSnapshot()[list.url]).toMatchObject({ behind: true, state: "shared" });
  Object.assign(session, { fetch });
  await follow();
  expect(store.getSnapshot()[list.url]?.behind).toBeUndefined();
  expect(await pod.seen(folder)).toHaveLength(1);

  // An ending that the pod refuses is not said to be complete, and can be tried again.
  Object.assign(session, { fetch: refuse("DELETE") });
  await expect(store.end(list.url)).rejects.toThrow();
  expect(store.getSnapshot()[list.url]).toMatchObject({ state: "stuck", closed: true });
  expect(await pod.seen(folder)).toHaveLength(1);
  Object.assign(session, { fetch });
  await repository.editList(list.url, [{ kind: "details", title: "Renamed" }]);
  await follow();
  expect(store.getSnapshot()[list.url]?.state).toBe("stuck");
  await store.end(list.url);
  expect(await pod.seen(folder)).toBe(404);
});
it("changes nothing when it can't be told who has access", async () => {
  const pod = await setUp();
  const { list } = pod;
  const { store, audience, folder } = await shared(pod);
  audience.mockRejectedValueOnce(new Error("offline"));
  expect(await store.settle(list.url)).toBeUndefined();
  expect(store.getSnapshot()[list.url]).toMatchObject({ audience: undefined, state: "shared" });
  expect(await pod.seen(folder)).toHaveLength(2);
  expect(await store.settle(list.url)).toBe("Shared with 1 person");
});
it("can be tried again when it could not be made ready, and waits for an ending", async () => {
  const pod = await setUp();
  const { list, records, session } = pod;
  const { fetch } = session;
  const { store, access } = { ...pod.device(), access: pod.access };
  Object.assign(session, { fetch: async () => new Response("", { status: 500 }) });
  await expect(store.prepare(list, records)).rejects.toThrow();
  await expect(store.follow([list], records)).rejects.toThrow();
  Object.assign(session, { fetch });
  const folder = await store.prepare(list, records);
  await access(folder, "viewer");
  await store.settle(list.url);
  void store.end(list.url);
  const next = await store.prepare(list, records);
  expect(next).not.toBe(folder);
  // While the dialog is open nothing else is done to it.
  await store.follow([list], records);
  expect(store.getSnapshot()[list.url]?.folder).toBe(next);
});
it("deletes whatever is in a folder that ends", async () => {
  const pod = await setUp();
  const { store, folder } = await shared(pod);
  const { fetch } = pod.session;
  const headers = { "content-type": "text/plain" };
  await fetch(`${folder}more/note.txt`, { method: "PUT", headers, body: "x" });
  await store.end(pod.list.url);
  expect((await fetch(folder)).status).toBe(404);
});
it("takes away a folder that an ending left empty", async () => {
  const pod = await setUp();
  const { store, follow, folder } = await shared(pod);
  await pod.session.fetch(`${folder}list.ttl`, { method: "DELETE" });
  await pod.repository.editList(pod.list.url, [{ kind: "details", title: "Renamed" }]);
  await follow();
  expect(store.getSnapshot()).toEqual({});
  expect((await pod.session.fetch(folder)).status).toBe(404);
});
/** A pod whose answers come when the test says so. */
async function slow() {
  const { list, records } = await setUp();
  const digest = await listDigest(list.url);
  const folder = `${root}media/shared/${digest}-${"a".repeat(20)}/`;
  const files = {
    canShare: true,
    folders: vi.fn(async () => new Map([[digest, [folder]]])),
    describe: vi.fn(async () => true),
    ownList: vi.fn(async () => list.data),
    isOwned: vi.fn(async () => true),
    prepare: vi.fn(async () => folder),
    end: vi.fn(async (_folder: string) => {}),
    tidy: vi.fn(async () => {}),
  } satisfies SharedFiles;
  const audience = vi.fn(async (): Promise<string | undefined> => "Shared with 1 person");
  const store = new SharingStore({ storageUrl: root, files: async () => files, audience });
  return { store, files, audience, folder, list, records, digest };
}
it("passes nothing on to a list whose sharing is ending", async () => {
  for (const answer of [true, false, "fails"] as const) {
    const { store, files, folder, list, records } = await slow();
    await store.follow([list], records);
    let ended = () => {};
    files.end.mockImplementation(() => new Promise<void>((resolve) => (ended = resolve)));
    files.folders.mockResolvedValueOnce(new Map([[await listDigest(list.url), [folder]]]));
    files.folders.mockResolvedValue(new Map());
    files.describe.mockImplementationOnce((async (
      _: string,
      __: unknown,
      latest: () => unknown,
    ) => {
      void store.end(list.url);
      expect(await latest()).toBeUndefined();
      if (answer === "fails") throw new Error("offline");
      return answer;
    }) as never);
    const renamed = { ...list, data: { ...list.data, title: "Renamed" } };
    await store.follow([renamed], records);
    expect(store.getSnapshot()[list.url]?.state).toBe("ending");
    expect(files.tidy).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(files.end).toHaveBeenCalled());
    ended();
    await vi.waitFor(() => expect(store.getSnapshot()).toEqual({}));
  }
});
it("ends every folder that two devices made for the same list", async () => {
  const { store, files, folder, list, records, digest } = await slow();
  await store.follow([list], records);
  const other = folder.replace(/a{20}/, "b".repeat(20));
  files.folders.mockResolvedValueOnce(new Map([[digest, [other]]]));
  await store.end(list.url);
  expect(files.end.mock.calls).toEqual([[folder], [other]]);
  // The first is known to be gone, so not being able to look for more doesn't undo that.
  await store.prepare(list, records);
  files.folders.mockRejectedValueOnce(new Error("offline"));
  await store.end(list.url);
  expect(store.getSnapshot()).toEqual({});
});
it("goes on when an ending fails, and forgets an answer about a folder that has gone", async () => {
  const { store, files, audience, list, records } = await slow();
  files.end.mockRejectedValueOnce(new Error("offline"));
  files.isOwned.mockResolvedValueOnce(false);
  const gone = "f".repeat(32);
  files.folders.mockResolvedValueOnce(new Map([[gone, [`${root}media/shared/${gone}-x/`]]]));
  await store.follow([list], records);
  expect(store.getSnapshot()).toEqual({});

  await store.prepare(list, records);
  files.end.mockRejectedValueOnce(new Error("offline"));
  const failed = store.end(list.url);
  const again = store.prepare(list, records);
  await expect(failed).rejects.toThrow();
  await again;
  audience.mockImplementationOnce(async () => {
    await store.end(list.url);
    return "Shared with 1 person";
  });
  await store.settle(list.url);
  expect(store.getSnapshot()).toEqual({});
});
