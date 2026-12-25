// AUTHORED-BY Claude Opus 5.6
/** How Ask walks a pod: what it opens, in which order, and where it stops. */

import { resolveStorageDescription } from "@jeswr/storage-capabilities";
import type { Entry } from "@jeswr/storage-client";
import { Parser, Store } from "n3";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readable, readPodItems } from "../../src/apps/ask/lib/pod-items";
import { askSearchCapabilities } from "../../src/apps/ask/lib/storage-description";
import { createDemoPod } from "../../src/lib/demo-pod/pod";
import type { PodSession } from "../../src/lib/session/pod-session";

const storage = vi.hoisted(() => ({
  root: "https://pod.example/",
  isWithinStorage: (url: string) => url.startsWith("https://pod.example/"),
  list: vi.fn(),
  readRdf: vi.fn(),
  read: vi.fn(),
}));
vi.mock(import("@jeswr/storage-client"), async (original) => ({
  ...(await original()),
  createPodClient: (async () => ({ storage })) as never,
}));

const ROOT = storage.root;
const session = {
  mode: "solid",
  webId: `${ROOT}profile/card#me`,
  displayName: "Alice Wilder",
  storageUrl: ROOT,
  fetch: async () =>
    new Response("<#me> a <#Person>.", { headers: { "content-type": "text/turtle" } }),
} as unknown as PodSession;
const file = (path: string, more: Partial<Entry> = {}): Entry =>
  ({
    url: new URL(path, ROOT).href,
    kind: "resource",
    contentType: "text/turtle",
    ...more,
  }) as Entry;
const folder = (path: string): Entry => ({ url: `${ROOT}${path}`, kind: "container" }) as Entry;
const text = (path: string, more: Partial<Entry> = {}) =>
  file(path, { contentType: "text/plain", ...more });

let folders: Record<string, Entry[]>;
beforeEach(() => {
  vi.clearAllMocks();
  folders = { [ROOT]: [] };
  storage.list.mockImplementation(async (url: string) => ({ items: [...(folders[url] ?? [])] }));
  storage.read.mockImplementation(async (url: string) => new Response(`About ${url}`));
  storage.readRdf.mockImplementation(async (url: string) => ({
    dataset: new Store(
      new Parser({ baseIRI: url }).parse(
        `<#it> a <https://example.org/ns#Thing>; <http://purl.org/dc/terms/title> "${url.slice(ROOT.length)}".`,
      ),
    ),
  }));
});
const read = (options: Partial<Parameters<typeof readPodItems>[1]> = {}) =>
  readPodItems(session, { signal: new AbortController().signal, ...options });
const opened = () =>
  [...storage.readRdf.mock.calls, ...storage.read.mock.calls].map(([url]) =>
    (url as string).slice(ROOT.length),
  );

describe("which files are opened", () => {
  it.each([
    ["a.ttl", "text/turtle", "rdf"],
    ["a", "application/ld+json; profile=x", "rdf"],
    ["a.md", "text/markdown", "text"],
    ["a.png", "image/png", undefined],
    ["a.csv", undefined, "text"],
    ["a.jsonld", undefined, "rdf"],
    ["a", undefined, "rdf"],
    ["a.zip", undefined, undefined],
    [".acl", "text/turtle", undefined],
    ["a.ttl.acl", "text/turtle", undefined],
    ["a.meta", undefined, undefined],
  ])("%s with type %s is %s", (name, contentType, kind) => {
    expect(readable({ url: `${ROOT}${name}`, contentType } as Entry)).toBe(kind);
  });
  it("skips how the pod is run, inboxes, other pods, repeats, and the apps' own bookkeeping", async () => {
    folders[ROOT] = [
      folder("settings/"),
      folder("inbox/"),
      folder("drive/"),
      file("apps"),
      file("https://other.example/a.ttl"),
      text("tasks/import.txt"),
      text("sheets/a.csv"),
      text("mail/a/threads/t.txt"),
      file("photo.png", { contentType: "image/png" }),
      file("one.ttl"),
      file("one.ttl"),
    ];
    folders[`${ROOT}drive/`] = [text("drive/notes.txt")];
    expect(await read()).toMatchObject({ limited: false, inboxUnidentified: false });
    expect(opened().sort()).toEqual(["apps", "drive/notes.txt", "one.ttl", "sheets/a.csv"]);
  });
  it.each([
    "journal",
    "bookmarks",
    "notes",
    "calendar/work",
    "contacts/people",
    "drive",
  ])("never opens what was deleted from %s", async (path) => {
    folders[ROOT] = [folder(`${path}/`)];
    folders[`${ROOT}${path}/`] = [folder(`${path}/.trash/`), file(`${path}/kept.ttl`)];
    folders[`${ROOT}${path}/.trash/`] = [file(`${path}/.trash/deleted.ttl`)];
    await read();
    expect(opened()).toEqual([`${path}/kept.ttl`]);
    expect(storage.list).not.toHaveBeenCalledWith(`${ROOT}${path}/.trash/`, expect.anything());
  });
  it("reads the apps people ask about first, and each folder newest first", async () => {
    folders[ROOT] = [folder("drive/"), folder("notes/"), folder("calendar/")];
    folders[`${ROOT}calendar/`] = [
      file("calendar/undated.ttl"),
      file("calendar/old.ttl", { modified: new Date("2026-01-01") }),
      file("calendar/undated-too.ttl"),
      file("calendar/new.ttl", { modified: new Date("2026-12-01") }),
    ];
    const { items } = await read();
    expect(storage.list.mock.calls.map(([url]) => url)).toEqual([
      ROOT,
      `${ROOT}calendar/`,
      `${ROOT}notes/`,
      `${ROOT}drive/`,
    ]);
    expect(opened()).toEqual([
      "calendar/new.ttl",
      "calendar/old.ttl",
      "calendar/undated.ttl",
      "calendar/undated-too.ttl",
    ]);
    expect(items.find(({ title }) => title === "calendar/new.ttl")?.modified).toBe(
      "2026-12-01T00:00:00.000Z",
    );
  });
});

describe("where it stops", () => {
  it("says so when a file or folder cannot be read, and keeps the rest", async () => {
    folders[ROOT] = [file("good.ttl"), file("bad.ttl")];
    storage.readRdf.mockImplementationOnce(async () => {
      throw new Error("Forbidden");
    });
    const progress = vi.fn();
    const reading = await read({ onProgress: progress });
    expect(reading.limited).toBe(true);
    expect(reading.items).toHaveLength(1);
    expect(progress).toHaveBeenLastCalledWith({ read: 3, found: 3 });
  });
  it("leaves out files that are too large or folders that are too deep", async () => {
    folders[ROOT] = [file("huge.ttl", { size: 5_000_000 })];
    expect(await read()).toMatchObject({ limited: true, items: [] });

    let path = "d/";
    folders[ROOT] = [folder(path)];
    for (let depth = 0; depth < 12; depth++) {
      folders[`${ROOT}${path}`] = [folder(`${path}d/`)];
      path += "d/";
    }
    expect((await read()).limited).toBe(true);
  });
  it("does not let one folder use up the reading of the others", async () => {
    folders[ROOT] = [folder("mail/"), folder("notes/")];
    folders[`${ROOT}mail/`] = Array.from({ length: 450 }, (_, n) => file(`mail/${n}.ttl`));
    folders[`${ROOT}notes/`] = [file("notes/a.ttl")];
    expect((await read()).limited).toBe(true);
    expect(opened()).toContain("notes/a.ttl");
    expect(opened().filter((path) => path.startsWith("mail/")).length).toBeLessThan(450);
  });
  it("stops at a number of requests", async () => {
    const names = ["calendar", "tasks", "trips", "contacts"];
    folders[ROOT] = names.map((name) => folder(`${name}/`));
    for (const name of names)
      folders[`${ROOT}${name}/`] = Array.from({ length: 399 }, (_, n) => file(`${name}/${n}.ttl`));
    expect((await read()).limited).toBe(true);
    expect(opened().length + storage.list.mock.calls.length).toBe(1200);
  });
  it("follows the pages of a long folder, and not a page that repeats", async () => {
    storage.list
      .mockResolvedValueOnce({ items: [file("a.ttl")], next: { url: `${ROOT}?page=2` } })
      .mockResolvedValueOnce({ items: [file("b.ttl")], next: null });
    expect(await read()).toMatchObject({ limited: false, items: [{}, {}] });
    expect(storage.list.mock.calls[1]?.[1]).toMatchObject({ cursor: { url: `${ROOT}?page=2` } });

    storage.list.mockImplementation(async () => ({
      items: [file("a.ttl")],
      next: { url: `${ROOT}?page=2` },
    }));
    expect(await read()).toMatchObject({ limited: true, items: [{}] });
  });
  it("stops when it is told to", async () => {
    folders[ROOT] = Array.from({ length: 40 }, (_, n) => file(`${n}.ttl`));
    const controller = new AbortController();
    await expect(
      read({ signal: controller.signal, onProgress: () => controller.abort() }),
    ).rejects.toThrow();
    expect(opened().length).toBeLessThan(40);
  });
  it("fails when the pod itself cannot be opened", async () => {
    storage.list.mockRejectedValueOnce(new Error("Offline"));
    await expect(read()).rejects.toThrow("Offline");
  });
});

describe("how the storage describes itself", () => {
  const demo = () => {
    const pod = createDemoPod({ root: ROOT });
    return { ...session, mode: "demo", fetch: pod.fetch } as unknown as PodSession;
  };
  it("adds the demo pod's missing description to a cache of its own", async () => {
    const { signal } = new AbortController();
    const cache = await askSearchCapabilities(demo(), signal);
    const fetch = vi.fn();
    expect(await resolveStorageDescription(ROOT, { cache, fetch })).toMatchObject({
      root: ROOT,
      protocol: "solid",
    });
    expect(fetch).not.toHaveBeenCalled();
  });
  it("asks nothing of a real pod, and reports a demo pod that does not open", async () => {
    const { signal } = new AbortController();
    const fetch = vi.fn(async () => new Response(null, { status: 403 }));
    const live = await askSearchCapabilities(
      { ...session, fetch } as unknown as PodSession,
      signal,
    );
    expect(await live.lookupPrefix(ROOT)).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
    await expect(
      askSearchCapabilities({ ...demo(), fetch } as unknown as PodSession, signal),
    ).rejects.toThrow("open the sample pod");
  });
});

it("never opens the folder of an app that the build leaves out", async () => {
  folders[ROOT] = [folder("chat/"), folder("notes/")];
  folders[`${ROOT}chat/`] = [file("chat/a.ttl")];
  folders[`${ROOT}notes/`] = [file("notes/a.ttl")];
  await read();
  expect(opened()).toContain("chat/a.ttl");
  vi.clearAllMocks();
  vi.stubEnv("NEXT_PUBLIC_SUITE_WITHOUT", "chat");
  try {
    await read();
    expect(opened()).toContain("notes/a.ttl");
    expect(opened()).not.toContain("chat/a.ttl");
  } finally {
    vi.unstubAllEnvs();
  }
});
