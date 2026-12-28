// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// Sharing a list on the demo pod, which decides who may read what by its access rules.
import { setGrants } from "@jeswr/pod-access/roles";
import {
  createMediaRepository,
  type MediaList,
  type MediaListData,
  type MediaRecord,
  serializeSharedMediaList,
} from "@jeswr/solid-media-log";
import { beforeEach, expect, it, vi } from "vitest";
import {
  type Choice,
  checkMember,
  closeToOthers,
  privateSharingFolder,
  sharingSession,
} from "../../src/apps/media/lib/shared/access";
import { listDigest } from "../../src/apps/media/lib/shared/address";
import { closingHere, stoppedUrl } from "../../src/apps/media/lib/shared/binding";
import { contentsOf } from "../../src/apps/media/lib/shared/contents";
import { removal, type SharedFiles, sharedFiles } from "../../src/apps/media/lib/shared/files";
import { readSharedList } from "../../src/apps/media/lib/shared/open";
import { SharingStore } from "../../src/apps/media/state/sharing-store";
import { audienceOf } from "../../src/apps/music/lib/shared/access";
import { DEMO_WEBID, DEMO_ROOT as root } from "../../src/lib/demo-pod/constants";
import { createDemoPod } from "../../src/lib/demo-pod/pod";
import { buildDemoSeed } from "../../src/lib/demo-pod/seed";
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
        privateSharingFolder(session),
        removal(session.fetch, root),
        (folder) => closeToOthers(session, folder),
        (url) => checkMember(session, url),
      );
    const audience = vi.fn((folder: string, choice?: Choice) =>
      audienceOf(
        new VerifiedWacSharingAdapter(sharingSession(session, folder, choice)),
        folder,
        session.webId,
        never,
      ),
    );
    const store = new SharingStore({ storageUrl: root, webId: session.webId, files, audience });
    const follow = async () => {
      const { lists, records } = await read();
      await store.follow(lists, records);
    };
    return { store, audience, follow };
  };
  const list = await make("With Sam");
  const access = async (folder: string, who?: string) => {
    const adapter = new VerifiedWacSharingAdapter(
      sharingSession(session, folder, { list, records }),
    );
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
it("sets the initial private rule on the new folder alone, and publishes nothing if that fails", async () => {
  const { device, list, records, session, pod } = await setUp();
  const { fetch } = session;
  const rules: string[] = [];
  Object.assign(session, {
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "PUT" && String(input).endsWith(".acl")) {
        rules.push(String(input));
        return new Response(null, { status: 403 });
      }
      return fetch(input, init);
    },
  });
  await expect(device().store.prepare(list, records)).rejects.toThrow();
  expect(rules).toHaveLength(1);
  expect(rules[0]).toMatch(/\/media\/shared\/[a-f\d]{32}-[a-f\d]{20}\/\.acl$/u);
  expect(pod.snapshot().resources.some(([url]) => url.startsWith(`${root}media/shared/`))).toBe(
    false,
  );
  Object.assign(session, { fetch });
  const folder = await device().store.prepare(list, records);
  expect(pod.has(`${folder}.acl`)).toBe(true);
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
    tidy: vi.fn(async () => true),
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
it("ignores a late cleanup refusal when the owner finished closing the folder meanwhile", async () => {
  const { store, files, list, records } = await slow();
  await store.follow([list], records);
  files.describe.mockResolvedValueOnce(false);
  files.tidy.mockImplementationOnce(async () => {
    await store.end(list.url);
    return false;
  });
  await store.follow([{ ...list, data: { ...list.data, title: "Next" } }], records);
  expect(files.tidy).toHaveBeenCalledOnce();
  expect(files.end).toHaveBeenCalledOnce();
  expect(store.getSnapshot()).toEqual({});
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
it("retries a failed second copy even if the listing comes back empty", async () => {
  const { store, files, folder, list, records, digest } = await slow();
  await store.follow([list], records);
  const other = folder.replace(/a{20}/, "b".repeat(20));
  files.folders.mockResolvedValueOnce(new Map([[digest, [folder, other]]]));
  files.end.mockImplementation(async (url) => {
    if (url === other) throw new Error("Still shared");
  });
  await expect(store.end(list.url)).rejects.toMatchObject({ closed: false });
  files.folders.mockResolvedValue(new Map());
  await expect(store.end(list.url)).rejects.toMatchObject({ closed: false });
  expect(store.getSnapshot()[list.url]).toMatchObject({ state: "stuck", closed: false });
  files.end.mockResolvedValue(undefined);
  await store.end(list.url);
  expect(files.end.mock.calls.filter(([url]) => url === other)).toHaveLength(3);
  expect(store.getSnapshot()).toEqual({});
});

it("does not lose a list change while the first sharing lookup is pending", async () => {
  const { store, files, list, records } = await slow();
  const gate = Promise.withResolvers<void>();
  files.describe.mockImplementationOnce(async () => {
    await gate.promise;
    return true;
  });
  const first = store.follow([list], records);
  await vi.waitFor(() => expect(files.describe).toHaveBeenCalledOnce());
  const changed = { ...list, data: { ...list.data, items: [] } };
  const next = store.follow([changed], records);
  gate.resolve();
  await Promise.all([first, next]);
  expect(files.describe).toHaveBeenCalledTimes(2);
  expect(files.describe).toHaveBeenLastCalledWith(
    expect.any(String),
    expect.objectContaining({ items: [] }),
    expect.any(Function),
  );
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

it("checks the pod before a fast delete and closes the last list when it was deleted elsewhere", async () => {
  const pod = await setUp();
  const { list, records, device, repository, seen } = pod;
  const here = device();
  expect(await here.store.checkBeforeDelete(list.url)).toBe(false);
  const { folder } = await shared(pod);
  expect(await here.store.checkBeforeDelete(list.url)).toBe(true);
  expect(await here.store.checkBeforeDelete(list.url)).toBe(true);
  expect(here.store.getSnapshot()[list.url]?.folder).toBe(folder);
  await repository.removeList(list.url);
  await device().store.follow([], records, true);
  expect(await seen(folder)).toBe(404);
});

it("checks that the list still exists and publishes none of the changes the owner has not seen", async () => {
  const { files, store, list, records } = await slow();
  const first = list.data.items[0] as MediaListData["items"][number];
  for (const changed of [
    { ...list.data, purpose: "up-next" as const },
    { ...list.data, title: "Something else" },
    { ...list.data, description: "Surprise" },
    { ...list.data, items: [{ ...first, id: "new" }] },
    { ...list.data, items: [{ ...first, note: "A private note" }] },
    { ...list.data, items: [{ ...first, name: "Something else" }] },
  ]) {
    files.ownList.mockResolvedValueOnce(changed);
    await expect(store.prepare(list, records)).rejects.toThrow("Refresh");
  }
  expect(files.prepare).not.toHaveBeenCalled();
  await store.prepare(list, records);
  await expect(store.checkBeforeDelete(list.url)).rejects.toThrow("changing");
});

it("confines every grant to the selected folder and checks again at the write", async () => {
  const pod = await setUp();
  const { list, records, session, make } = pod;
  const { store } = pod.device();
  const folder = await store.prepare(list, records);
  const other = await make("Other list");
  const second = await store.prepare(other, records);
  const fetch = vi.fn(session.fetch);
  const owner = { ...session, fetch };
  const scoped = sharingSession(owner, folder, { list, records });
  const forbidden = [
    root,
    `${root}media/`,
    `${root}media/shared/`,
    `${folder}list.ttl`,
    list.url,
    second,
  ];
  for (const target of forbidden)
    await expect(scoped.fetch(`${target}.acl`, { method: "PUT" })).rejects.toMatchObject({
      code: "unsupported",
    });
  await expect(scoped.fetch(new Request(`${folder}.acl`, { method: "DELETE" }))).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
  const wrong = sharingSession(owner, second, { list, records });
  await expect(wrong.fetch(`${second}.acl`, { method: "PUT" })).rejects.toThrow();
  const adapter = new VerifiedWacSharingAdapter(scoped);
  await adapter.load(folder, never);
  await adapter.setPerson(folder, sam, "viewer");
  await adapter.setGeneral(folder, { mode: "link", role: "viewer" });
  const writes = () =>
    fetch.mock.calls.filter(([, init]) => init?.method === "PUT").map(([url]) => String(url));
  expect(new Set(writes())).toEqual(new Set([`${folder}.acl`]));
  const before = writes().length;
  const surprise = `${folder}diary.txt`;
  await session.fetch(surprise, {
    method: "PUT",
    body: "mine",
    headers: { "content-type": "text/plain" },
  });
  await expect(adapter.setPerson(folder, "https://other.test/#me", "viewer")).rejects.toThrow();
  await expect(scoped.fetch(new Request(`${folder}.acr`, { method: "PUT" }))).rejects.toThrow();
  expect(writes()).toHaveLength(before);
  await session.fetch(surprise, { method: "DELETE" });
  await store.end(list.url);
  await expect(adapter.setGeneral(folder, { mode: "link", role: "viewer" })).rejects.toThrow();
  expect(writes()).toHaveLength(before);
  expect(await pod.seen(second)).toHaveLength(2);
});

it("revokes the actual viewer even if DELETE fails, doesn't resume updates on another device, and never reuses the link", async () => {
  const pod = await setUp();
  const { list, session, repository, seen, device } = pod;
  const { store, folder } = await shared(pod);
  const previous = new VerifiedWacSharingAdapter(
    sharingSession(session, folder, { list, records: pod.records }),
  );
  await previous.load(folder, never);
  const { fetch } = session;
  Object.assign(session, {
    fetch: async (input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === "DELETE" ? new Response(null, { status: 503 }) : fetch(input, init),
  });
  await expect(store.end(list.url)).rejects.toMatchObject({ closed: true });
  const access = await new VerifiedWacSharingAdapter(session).load(folder, never);
  expect(access.people.some((person) => person.webId === sam)).toBe(false);
  await expect(previous.setPerson(folder, sam, "viewer")).rejects.toThrow();
  await repository.editList(list.url, drop(list, 0));
  const there = device();
  await there.follow();
  expect(there.store.getSnapshot()[list.url]?.state).toBe("stuck");
  expect(await seen(folder)).toHaveLength(2);
  Object.assign(session, { fetch });
  await there.store.end(list.url);
  expect(await seen(folder)).toBe(404);
  const latest = await pod.read();
  expect(await there.store.prepare(latest.lists[0] as MediaList, latest.records)).not.toBe(folder);
});

it("never grants from a read-only adapter or a dialog whose copy or source list was replaced", async () => {
  const pod = await setUp();
  const { list, records, session, device, repository } = pod;
  const folder = await device().store.prepare(list, records);
  const fetch = vi.fn(session.fetch);
  const owner = { ...session, fetch };
  const write = { method: "PUT" };
  const access = `${folder}.acl`;
  const url = `${folder}list.ttl`;
  await expect(sharingSession(owner, folder).fetch(access, write)).rejects.toThrow();
  const scoped = sharingSession(owner, folder, { list, records });
  const body = await (await session.fetch(url)).text();
  const copy = contentsOf(list.data, records, root);
  const other = await serializeSharedMediaList(url, { ...copy, title: "Kept private" });
  const extra = await serializeSharedMediaList(`${root}private.ttl`, copy);
  for (const replacement of [other, `${body}\n${extra}`]) {
    const response = await session.fetch(url, {
      method: "PUT",
      body: replacement,
      headers: { "content-type": "text/turtle" },
    });
    expect(response.ok).toBe(true);
    await expect(scoped.fetch(access, write)).rejects.toThrow();
  }
  await session.fetch(url, { method: "PUT", body, headers: { "content-type": "text/turtle" } });
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved.get(key),
    setItem: (key: string, value: string) => saved.set(key, value),
  });
  try {
    closingHere(session.webId, root).save(new Set([folder]));
    await expect(scoped.fetch(access, write)).rejects.toThrow();
  } finally {
    vi.unstubAllGlobals();
  }
  await repository.editList(list.url, drop(list, 0));
  await expect(scoped.fetch(access, write)).rejects.toThrow();
  expect(fetch.mock.calls.filter(([, init]) => init?.method === "PUT")).toEqual([]);
});

it("blocks a stale grant from another device even when the pointer and deletes are both refused", async () => {
  const pod = await setUp();
  const { session, list, records } = pod;
  const { store, folder } = await shared(pod);
  const { fetch } = session;
  const stale = new VerifiedWacSharingAdapter(sharingSession(session, folder, { list, records }));
  await stale.load(folder, never);
  Object.assign(session, {
    fetch: async (input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === "DELETE" || (init?.method === "PUT" && String(input).endsWith(".txt"))
        ? new Response(null, { status: 403 })
        : fetch(input, init),
  });
  await expect(store.end(list.url)).rejects.toMatchObject({ closed: true });
  expect(pod.pod.has(stoppedUrl(folder))).toBe(true);
  Object.assign(session, { fetch });
  await expect(stale.setPerson(folder, sam, "viewer")).rejects.toThrow();
  const other = pod.device();
  await other.follow();
  expect(other.store.getSnapshot()[list.url]?.state).toBe("stuck");
  await other.store.end(list.url);
  expect(await pod.seen(folder)).toBe(404);
  expect(await other.store.prepare(list, records)).not.toBe(folder);
});

it("honours the revocation on another device even when the pod refuses both retirement records", async () => {
  const pod = await setUp();
  const { session, list, records } = pod;
  const { store, folder } = await shared(pod);
  const { fetch } = session;
  Object.assign(session, {
    fetch: async (input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === "DELETE" || (init?.method === "PUT" && String(input) !== `${folder}.acl`)
        ? new Response(null, { status: 403 })
        : fetch(input, init),
  });
  await expect(store.end(list.url)).rejects.toMatchObject({ closed: true });
  expect(pod.pod.has(stoppedUrl(folder))).toBe(false);
  Object.assign(session, { fetch });
  closingHere(session.webId, root).remove?.(new Set([folder]));
  const remote = pod.device();
  await remote.follow();
  expect(remote.store.getSnapshot()[list.url]?.state).toBe("stuck");
  await expect(pod.access(folder, "viewer")).rejects.toThrow();
  const again = await remote.store.prepare(list, records);
  expect(again).not.toBe(folder);
  expect(await pod.seen(folder)).toBe(404);
});

it("requires an applied access change, even when the pod accepts the request or returns success", async () => {
  const pod = await setUp();
  const { list, session, records } = pod;
  const { store, folder } = await shared(pod);
  const { fetch } = session;
  const closed = new VerifiedWacSharingAdapter(
    sharingSession({ ...session, active: () => false }, folder, { list, records }),
  );
  await closed.load(folder, never);
  await expect(closed.setPerson(folder, sam, null)).rejects.toThrow();
  for (const status of [202, 204]) {
    Object.assign(session, {
      fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === "DELETE") return new Response(null, { status: 503 });
        if (init?.method === "PUT" && String(input) === `${folder}.acl`)
          return new Response(null, { status });
        return fetch(input, init);
      },
    });
    await expect(store.end(list.url)).rejects.toMatchObject({ closed: false });
    const actual = await new VerifiedWacSharingAdapter(session).load(folder, never);
    expect(actual.people.some((person) => person.webId === sam)).toBe(true);
  }
  Object.assign(session, { fetch });
  await store.end(list.url);
  expect(await pod.seen(folder)).toBe(404);
});

it("reports danger when both access and deletion fail and still retires the folder", async () => {
  const pod = await setUp();
  const { session, list } = pod;
  const { store, folder } = await shared(pod);
  const { fetch } = session;
  Object.assign(session, {
    fetch: async (input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === "DELETE" || (init?.method === "PUT" && String(input) === `${folder}.acl`)
        ? new Response(null, { status: 403 })
        : fetch(input, init),
  });
  await expect(store.end(list.url)).rejects.toMatchObject({ closed: false });
  expect(store.getSnapshot()[list.url]).toMatchObject({ state: "stuck", closed: false });
  Object.assign(session, { fetch });
  const next = pod.device();
  await next.follow();
  expect(next.store.getSnapshot()[list.url]?.state).toBe("stuck");
  await next.store.end(list.url);
  expect(await pod.seen(folder)).toBe(404);
});

it("still closes every known copy if a listing fails, and never claims unconfirmed success", async () => {
  const { store, files, list, records, digest, folder } = await slow();
  await store.follow([list], records);
  files.folders
    .mockRejectedValueOnce(new Error("read"))
    .mockRejectedValueOnce(new Error("still down"));
  await expect(store.end(list.url)).rejects.toThrow("check for other copies");
  expect(files.end).toHaveBeenCalledWith(folder);
  expect(store.getSnapshot()[list.url]?.state).toBe("stuck");
  const other = folder.replace(/a{20}/, "b".repeat(20));
  files.folders.mockResolvedValueOnce(new Map([[digest, [folder, other]]]));
  files.end.mockRejectedValueOnce(new Error("read"));
  await expect(store.end(list.url)).rejects.toMatchObject({ closed: false });
  expect(files.end).toHaveBeenCalledWith(other);
  await store.end(list.url);
  expect(store.getSnapshot()).toEqual({});
});

it("remembers an entirely unreachable pod on this device until the person retries", async () => {
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved.get(key),
    setItem: (key: string, value: string) => saved.set(key, value),
  });
  try {
    const { files, folder, list, records, digest } = await slow();
    const device = () =>
      new SharingStore({
        storageUrl: root,
        webId: DEMO_WEBID,
        files: async () => files,
        audience: async () => undefined,
      });
    const here = device();
    await here.prepare(list, records);
    files.end.mockRejectedValueOnce(new Error("offline"));
    await expect(here.end(list.url)).rejects.toThrow();
    const after = device();
    await expect(after.prepare(list, records)).rejects.toThrow("Finish closing");
    // A different list can still be shared.
    files.folders.mockResolvedValueOnce(new Map());
    await device().prepare({ ...list, url: `${list.url}-other` }, records);
    await after.follow([list], records);
    expect(after.getSnapshot()[list.url]).toMatchObject({ folder, state: "stuck" });
    expect(files.describe).not.toHaveBeenCalled();
    await after.end(list.url);
    const remote = device();
    files.folders.mockResolvedValueOnce(new Map([[digest, [folder]]]));
    await remote.follow([list], records);
    expect(remote.getSnapshot()[list.url]?.state).toBe("shared");
    await remote.prepare(list, records);
    expect(remote.getSnapshot()[list.url]?.audience).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("re-reads access when a grant reply was lost and when removing one person failed", async () => {
  const pod = await setUp();
  const { list, records, session } = pod;
  const { store } = pod.device();
  const folder = await store.prepare(list, records);
  const { fetch } = session;
  let fail: "before" | "after" | "none" = "none";
  const owner = {
    ...session,
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const write = init?.method === "PUT" && String(input) === `${folder}.acl`;
      if (write && fail === "before") return new Response(null, { status: 403 });
      const response = await fetch(input, init);
      if (write && fail === "after") throw new Error("No reply");
      return response;
    },
  };
  const adapter = new VerifiedWacSharingAdapter(sharingSession(owner, folder, { list, records }));
  await adapter.load(folder, never);
  fail = "after";
  await expect(adapter.setPerson(folder, sam, "viewer")).rejects.toThrow();
  expect(await store.settle(list.url)).toBe("Shared with 1 person");
  expect(await store.prepare(list, records)).toBe(folder);
  fail = "before";
  await expect(adapter.setPerson(folder, sam, null)).rejects.toThrow();
  expect(await store.settle(list.url)).toBe("Shared with 1 person");
  fail = "none";
  await adapter.setPerson(folder, sam, null);
  expect(await store.settle(list.url)).toBeNull();
  expect(await pod.seen(folder)).toBe(404);
});

it("doesn't widen, update or claim a copy is private when its file has an independent reader", async () => {
  const pod = await setUp();
  const { list, session, repository, seen } = pod;
  const { store, folder, follow } = await shared(pod);
  const url = `${folder}list.ttl`;
  const added = await setGrants(
    [url],
    [
      { agent: { type: "webid", id: DEMO_WEBID }, role: "manager", inherited: false, source: url },
      {
        agent: { type: "webid", id: "https://elsewhere.test/profile#me" },
        role: "viewer",
        inherited: false,
        source: url,
      },
    ],
    { fetch: session.fetch, root, webId: DEMO_WEBID, kind: "resource", ownOnly: true },
  );
  expect(added.failed).toEqual([]);
  await expect(checkMember(session, url)).rejects.toThrow();
  await repository.editList(list.url, drop(list, 0));
  await follow();
  expect(store.getSnapshot()[list.url]?.behind).toBe(true);
  expect(await seen(folder)).toHaveLength(2);
  const adapter = new VerifiedWacSharingAdapter(
    sharingSession(session, folder, { list, records: pod.records }),
  );
  await adapter.load(folder, never);
  await expect(adapter.setGeneral(folder, { mode: "link", role: "viewer" })).rejects.toThrow();
  const { fetch } = session;
  Object.assign(session, {
    fetch: async (input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === "DELETE" ? new Response(null, { status: 503 }) : fetch(input, init),
  });
  await expect(store.end(list.url)).rejects.toMatchObject({ closed: false });
  Object.assign(session, { fetch });
  await store.end(list.url);
  expect(await seen(folder)).toBe(404);
});

it("an older dialog cannot end a share opened again before the audience check finished", async () => {
  const { store, list, files, audience, records } = await slow();
  await store.prepare(list, records);
  let answer!: () => void;
  audience.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        answer = () => resolve(undefined);
      }),
  );
  const old = store.settle(list.url);
  await store.prepare(list, records);
  answer();
  await old;
  expect(files.end).not.toHaveBeenCalled();
  expect(await store.settle(list.url)).toBe("Shared with 1 person");
});

it("an opening dialog cannot bring back a sharing that ended before preparation finished", async () => {
  const { store, files, folder, list, records } = await slow();
  await store.follow([list], records);
  let answer!: () => void;
  files.prepare.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        answer = () => resolve(folder);
      }),
  );
  const old = store.prepare(list, records);
  await vi.waitFor(() => expect(files.prepare).toHaveBeenCalled());
  await store.end(list.url);
  answer();
  await expect(old).rejects.toThrow();
  expect(store.getSnapshot()).toEqual({});
});
