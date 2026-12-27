// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
/** Documents in Drive's folders, and what is left of them in Trash, against the demo pod. */
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { describe, expect, it, vi } from "vitest";
import { createSolidDriveClient, DriveError, type DriveItem } from "@/apps/drive/lib/client/client";
import { listDocuments } from "@/apps/drive/lib/documents/documents";
import {
  managedBy,
  mayDelete,
  mayMove,
  mayRename,
  mayShare,
} from "@/apps/drive/lib/documents/rules";
import {
  appOfDocument,
  asPlaced,
  findPlaced,
  placeDocument,
  readShortcut,
  shortcutName,
  subjectOf,
} from "@/apps/drive/lib/documents/shortcuts";
import {
  trashedTitle,
  trashRows,
  untitled,
  wholeOf,
  wholesIn,
} from "@/apps/drive/lib/documents/trashed";
import { planZip } from "@/apps/drive/lib/download/zip";
import { isShortcut } from "@/apps/drive/lib/files/paths";
import { hrefFor } from "@/apps/drive/lib/files/urls";
import {
  copyItem,
  createFolder,
  listTrash,
  moveItems,
  recentFiles,
  renameItem,
  restoreItems,
  searchByName,
  surveyTree,
  trashItems,
} from "@/apps/drive/lib/operations/operations";
import {
  closeDeleted,
  copyDocument,
  createDocument,
  renameDocument,
  wholeDocument,
} from "@/apps/drive/state/document-work";
import { loadTitles, withTitles } from "@/apps/drive/state/documents";
import { placeNewDocument } from "@/apps/drive/state/place-new";
import { startZipDownload } from "@/apps/drive/state/zip-downloads";
import { CommentAccess, commentsFolder } from "@/apps/slides/lib/data/comment-access";
import type { StillOpen } from "@/apps/slides/lib/data/trash";
import { createDemoPod } from "@/lib/demo-pod/pod";
import { DEMO_ROOT, DEMO_WEBID } from "@/lib/demo-pod/seed";
import { buildDemoStory } from "@/lib/demo-pod/story";
import { encodeRef } from "@/lib/refs";
import type { PodSession } from "@/lib/session/pod-session";

const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn() }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast,
}));

const at = (path: string) => `${DEMO_ROOT}${path}`;
const BRIEF = at("docs/harbour-map-brief.ttl");
const DRIVE = at("drive/");
const place = { storageUrl: DEMO_ROOT, driveRoot: DRIVE };

async function story() {
  const pod = createDemoPod({ root: DEMO_ROOT, snapshot: await buildDemoStory(Date.now()) });
  const refused = new Set<string>();
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    return refused.has(url) ? new Response(null, { status: 403 }) : pod.fetch(input, init);
  };
  const client = createSolidDriveClient({ storageUrl: DEMO_ROOT, webId: DEMO_WEBID, fetch });
  const session = {
    storageUrl: DEMO_ROOT,
    webId: DEMO_WEBID,
    fetch,
  } as unknown as PodSession;
  return { pod, client, session, refused };
}

describe("a document in a folder", () => {
  it("is a small file that points to it, and shows as the document", async () => {
    const { client } = await story();
    const made = await placeDocument(client, DRIVE, { url: BRIEF, title: "Harbour: Map / brief?" });
    expect(made).toEqual({ url: at("drive/Harbour%20Map%20brief.shortcut.ttl"), already: false });
    expect(isShortcut(made.url)).toBe(true);
    expect(shortcutName(made.url)).toBe("Harbour Map brief");
    expect(await readShortcut(client, made.url)).toBe(BRIEF);
    const file = (await client.list(DRIVE)).find(({ url }) => url === made.url) as DriveItem;
    const { documents, gone } = await findPlaced(client, [file]);
    expect(gone.size).toBe(0);
    const document = documents.get(made.url) as DriveItem;
    await loadTitles(client, [document]);
    const row = asPlaced(file, withTitles(client, [document])[0] as DriveItem);
    expect(row).toMatchObject({
      url: made.url,
      target: BRIEF,
      app: "docs",
      name: "Harbour Map brief",
    });
    expect(hrefFor(row)).toBe(`/docs/d/${encodeRef(BRIEF)}`);
    expect(subjectOf(row)).toMatchObject({ url: BRIEF, kind: "file", app: "docs" });
    expect(subjectOf(file)).toBe(file);
  });

  it("is added once to a folder, and beside another of the same title", async () => {
    const { client } = await story();
    const first = await placeDocument(client, DRIVE, { url: BRIEF, title: "Plan" });
    expect(await placeDocument(client, DRIVE, { url: BRIEF, title: "Renamed since" })).toEqual({
      url: first.url,
      already: true,
    });
    const { items } = await listDocuments(client);
    const deck = items.find(({ app }) => app === "slides") as DriveItem;
    const second = await placeDocument(client, DRIVE, { url: deck.url, title: "Plan" });
    expect(second.url).toBe(at("drive/Plan%202.shortcut.ttl"));
    expect(isShortcut(second.url)).toBe(true);
    // A document without a title is called what it is.
    const book = items.find(({ app }) => app === "sheets") as DriveItem;
    const third = await placeDocument(client, DRIVE, { url: book.url, title: " / " });
    expect(shortcutName(third.url)).toBe("Spreadsheet");
  });

  it("recognises another tab's completed shortcut when two saves arrive together", async () => {
    const { client } = await story();
    const location = await createFolder(client, DRIVE, "Plans");
    const [a, b] = await Promise.all([
      placeDocument(client, location, { url: BRIEF }),
      placeDocument(client, location, { url: BRIEF }),
    ]);
    expect(a.url).toBe(b.url);
    expect([a.already, b.already].sort()).toEqual([false, true]);
    expect((await client.list(location)).filter(({ url }) => isShortcut(url))).toHaveLength(1);
  });

  it("accepts an entry that another device made in the same folder", async () => {
    const { client } = await story();
    const location = await createFolder(client, DRIVE, "Plans");
    const write = client.write.bind(client);
    vi.spyOn(client, "write").mockImplementationOnce(async (url, ...args) => {
      await write(url, ...args);
      throw new DriveError("conflict", 412, url);
    });
    const result = await placeDocument(client, location, { url: BRIEF });
    expect(result.already).toBe(true);
    expect(await readShortcut(client, result.url)).toBe(BRIEF);
    expect((await client.list(location)).filter(({ url }) => isShortcut(url))).toHaveLength(1);
  });

  it("checks an earlier shortcut before retrying a folder entry after a lost reply", async () => {
    const { session, client } = await story();
    const location = await createFolder(client, DRIVE, "Plans");
    const made = await placeDocument(client, location, { url: BRIEF });
    const send: typeof fetch = async (input, init) => {
      if (
        (input instanceof Request ? input.url : String(input)) === made.url &&
        (init?.method ?? "GET") === "GET"
      )
        return new Response(null, { status: 503 });
      return session.fetch(input, init);
    };
    try {
      expect(await placeNewDocument({ ...session, fetch: send }, encodeRef(location), BRIEF)).toBe(
        "retry",
      );
      expect(await placeNewDocument(session, encodeRef(location), BRIEF)).toBe("added");
      expect((await client.list(location)).filter(({ url }) => isShortcut(url))).toHaveLength(1);
    } finally {
      toast.error.mockClear();
    }
  });

  it("leaves an interrupted folder entry for the same account to finish", async () => {
    const { session } = await story();
    const send = vi.fn(session.fetch);
    expect(
      await placeNewDocument(
        { ...session, fetch: send, active: () => false },
        encodeRef(DRIVE),
        BRIEF,
      ),
    ).toBe("retry");
    expect(send).not.toHaveBeenCalled();
  });

  it("is only ever one of the person's own documents", async () => {
    const { client, pod } = await story();
    for (const url of [at("settings/prefs.ttl"), "https://other.example/docs/a.ttl", at("docs/")])
      await expect(placeDocument(client, DRIVE, { url })).rejects.toMatchObject({ status: 400 });
    expect(appOfDocument(at("sheets/budget/"), DEMO_ROOT)).toBe("sheets");
    expect(appOfDocument(at("sheets/budget/parts/"), DEMO_ROOT)).toBeUndefined();
    // Somebody else may have written the file: what it points to outside is not followed.
    const url = at("drive/Trap.shortcut.ttl");
    const { serializeBookmark } = await import("@jeswr/solid-bookmark");
    const body = await serializeBookmark(url, {
      url: "https://other.example/docs/a.ttl",
      created: new Date(),
    });
    await pod.fetch(url, { method: "PUT", headers: { "content-type": "text/turtle" }, body });
    const trap: DriveItem = { url, name: "Trap.shortcut.ttl", kind: "file" };
    expect(await findPlaced(client, [trap])).toEqual({
      documents: new Map(),
      gone: new Set(),
      unread: new Set(),
    });
  });

  it("is hidden while the document is gone, but not because its app's folder can't be read", async () => {
    const { client, pod, refused } = await story();
    const { url } = await placeDocument(client, DRIVE, { url: BRIEF, title: "Brief" });
    const file: DriveItem = { url, name: "Brief.shortcut.ttl", kind: "file" };
    refused.add(at("docs/"));
    expect((await findPlaced(client, [file])).gone.size).toBe(0);
    refused.clear();
    await pod.fetch(BRIEF, { method: "DELETE" });
    expect([...(await findPlaced(client, [file])).gone]).toEqual([url]);
  });

  it("is told apart from a file when the storage doesn't answer", async () => {
    const { client } = await story();
    const { url } = await placeDocument(client, DRIVE, { url: BRIEF, title: "Brief" });
    const file: DriveItem = { url, name: "Brief.shortcut.ttl", kind: "file" };
    const failing = async (what: "readRdf" | "list", error: Error) => {
      const spy = vi.spyOn(client, what).mockRejectedValue(error);
      const { unread, gone, documents } = await findPlaced(client, [file]);
      spy.mockRestore();
      expect([gone.size, documents.size]).toEqual([0, 0]);
      return [...unread];
    };
    const parse = (cause: Error) =>
      new RdfFetchError("Failed to parse", { cause, contentType: "text/turtle" });
    const unknown = [
      new DriveError("failed", 503, url),
      new DriveError("unauthenticated", 401, url),
      new DriveError("failed", 429, url),
      new RdfFetchError("Network error", { cause: new TypeError("fetch failed") }),
      parse(new TypeError("terminated")),
    ];
    for (const error of unknown) expect(await failing("readRdf", error)).toEqual([url]);
    expect(await failing("list", new DriveError("failed", 503, at("docs/")))).toEqual([url]);
    const answers = [
      new DriveError("forbidden", 403, url),
      new DriveError("failed", 501, url),
      new DriveError("failed", 406, url),
      parse(new Error("Expected entity")),
    ];
    for (const error of answers) expect(await failing("readRdf", error)).toEqual([]);
    expect(await failing("list", new DriveError("forbidden", 403, at("docs/")))).toEqual([]);
  });

  // Deleting one in Drive used to leave its comments open to everybody it had been shared with.
  it("closes a deleted presentation's comments, as Slides does", async () => {
    const { pod, session } = await story();
    const deck = await createDocument(session, "slides");
    const comments = new CommentAccess(session, deck);
    const friend = "https://bob.example/profile/card#me";
    await comments.write(new Map([[friend, "commenter" as const]]));
    const rules = async () =>
      (await pod.fetch(`${commentsFolder(deck)}.acl`, { cache: "no-store" })).text();
    expect(await rules()).toContain(friend);
    await closeDeleted(session, [{ url: deck, name: "Plan" }]);
    expect(await rules()).not.toContain(friend);
    expect(await rules()).toContain(DEMO_WEBID);
    expect(toast.error).not.toHaveBeenCalled();
  });

  // "Try again" stays on the page, and used to close a presentation that was back and shared again.
  it("leaves a presentation alone that was restored before the second attempt", async () => {
    const { session } = await story();
    const deck = await createDocument(session, "slides");
    const { closeDeckParts } = await import("@/apps/slides/lib/data/trash");
    const stillOpen = vi.fn();
    const unlisted = () => Promise.reject(new Error("offline"));
    await closeDeckParts(session, deck, "Plan", unlisted, stillOpen);
    const [name, left, retry] = stillOpen.mock.calls[0] as Parameters<StillOpen>;
    expect([name, left]).toEqual(["Plan", { pictures: 1, comments: false }]);
    expect(await retry()).toBe("back");
    await session.fetch(deck, { method: "DELETE" });
    expect(await retry()).toEqual({ pictures: 1, comments: false });
  });

  it("is refused as a download of its own, instead of saving an empty ZIP", async () => {
    const { client } = await story();
    const folder = await createFolder(client, DRIVE, "Trip");
    await placeDocument(client, folder, { url: BRIEF, title: "Brief" });
    const trip: DriveItem = { url: folder, name: "Trip", kind: "folder" };
    expect(await startZipDownload(client, [trip])).toMatchObject({
      status: "failed",
      error: "There's only a document in here. Download it from its own app.",
    });
  });

  it("still stands for the document after its folder, or the file itself, is moved or copied", async () => {
    // The file names itself by its first address, and used to turn into a raw file.
    const { client } = await story();
    const folder = await createFolder(client, DRIVE, "Trip");
    const { url } = await placeDocument(client, folder, { url: BRIEF, title: "Brief" });
    const move = async (from: string, to: string) =>
      (await moveItems(client, [from], to)).done[0]?.to as string;
    const moved = await move(url, DRIVE);
    expect(moved).toBe(at("drive/Brief.shortcut.ttl"));
    expect(await readShortcut(client, moved)).toBe(BRIEF);
    expect(await move(moved, folder)).toBe(url);
    const trip: DriveItem = { url: folder, name: "Trip", kind: "folder" };
    const renamed = await renameItem(client, trip, "Holiday");
    const [shortcut] = await client.list(renamed);
    expect(await readShortcut(client, shortcut?.url as string)).toBe(BRIEF);
    const copy = await copyItem(client, renamed);
    const [copied] = await client.list(copy);
    expect(copied?.url).not.toBe(shortcut?.url);
    expect(await readShortcut(client, copied?.url as string)).toBe(BRIEF);
  });

  it("is left out of a ZIP, which says how many documents it leaves out", async () => {
    const { client } = await story();
    const folder = await createFolder(client, DRIVE, "Trip");
    await placeDocument(client, folder, { url: BRIEF, title: "Brief" });
    const onDocument = vi.fn();
    const trip: DriveItem = { url: folder, name: "Trip", kind: "folder" };
    expect(await planZip(client, [trip], { onDocument })).toEqual([]);
    expect(onDocument).toHaveBeenCalledOnce();
    expect(await planZip(client, [trip])).toEqual([]);
  });

  it("is not counted among the files changed last, nor found under its file's name", async () => {
    const { client } = await story();
    const { url } = await placeDocument(client, DRIVE, { url: BRIEF, title: "Zebra crossing" });
    const { recent } = await surveyTree(client, DRIVE, { recent: 500 });
    expect(recent.map((item) => item.url)).not.toContain(url);
    expect((await recentFiles(client, [DRIVE])).map((item) => item.url)).not.toContain(url);
    expect(await searchByName(client, DRIVE, "zebra")).toEqual([]);
  });

  it("can be renamed, shared and deleted like the document, and a note only taken out again", () => {
    const placed = (target: string) => ({ url: at("drive/x.shortcut.ttl"), target });
    for (const [target, app] of [
      [BRIEF, "docs"],
      [at("slides/a.ttl"), "slides"],
      [at("sheets/budget/"), "sheets"],
    ] as const) {
      const item = placed(target);
      expect(managedBy(item, DEMO_ROOT)).toBe(app);
      for (const may of [mayRename, mayShare, mayDelete]) expect(may(item, place)).toBe(true);
      // Its own small file moves between folders.
      expect(mayMove(item, place)).toBe(true);
    }
    const note = placed(at("notes/list.ttl"));
    for (const may of [mayRename, mayShare, mayDelete]) expect(may(note, place)).toBe(false);
    expect(mayMove(note, place)).toBe(true);
  });
});

describe("what Drive's menu does to a document", () => {
  const titleOf = async (client: Awaited<ReturnType<typeof story>>["client"], url: string) => {
    const { items } = await listDocuments(client);
    const found = items.filter((item) => item.url === url);
    await loadTitles(client, found);
    return withTitles(client, found)[0]?.name;
  };

  it("reads the current title after a rename when a fresh listing gives no versions", async () => {
    const { client, session } = await story();
    const { items } = await listDocuments(client);
    const deck = items.find((item) => item.app === "slides") as DriveItem;
    const { etag: _etag, modified: _modified, size: _size, ...listed } = deck;
    await loadTitles(client, [listed]);
    const first = withTitles(client, [listed])[0]?.name;
    expect(first).toBeTruthy();
    await renameDocument(session, "slides", listed.url, "Seed swap");
    const restored = { ...listed };
    await loadTitles(client, [restored]);
    expect(withTitles(client, [restored])[0]?.name).toBe("Seed swap");
    expect(withTitles(client, [listed])[0]?.name).toBe(first);
  });

  it("renames and copies one of each app, and leaves the original alone", async () => {
    const { client, session } = await story();
    const { items } = await listDocuments(client);
    for (const app of ["docs", "sheets", "slides"] as const) {
      const { url } = items.find((item) => item.app === app) as DriveItem;
      await renameDocument(session, app, url, `My ${app}`);
      expect(await titleOf(client, url)).toBe(`My ${app}`);
      // Docs draws the copy's text with the browser's own page: e2e/drive/documents-in-folders.spec.ts.
      if (app === "docs") continue;
      const copy = await copyDocument(session, app, url, `My ${app}`);
      expect(copy.url).not.toBe(url);
      expect(copy.missing).toBe(0);
      expect(await titleOf(client, copy.url)).toMatch(new RegExp(`My ${app}`));
      expect(await titleOf(client, url)).toBe(`My ${app}`);
    }
    await expect(renameDocument(session, "docs", at("docs/none.ttl"), "x")).rejects.toMatchObject({
      status: 404,
    });
    await expect(copyDocument(session, "docs", at("docs/none.ttl"), "x")).rejects.toMatchObject({
      status: 404,
    });
  });

  it("makes an empty spreadsheet and presentation", async () => {
    const { client, session } = await story();
    const sheet = await createDocument(session, "sheets");
    expect(appOfDocument(sheet, DEMO_ROOT)).toBe("sheets");
    expect(await titleOf(client, sheet)).toBe("Untitled spreadsheet");
    expect(appOfDocument(await createDocument(session, "slides"), DEMO_ROOT)).toBe("slides");
  });

  it("says that the two people with folder access still need the document shared separately", async () => {
    const { session } = await story();
    toast.mockClear();
    const folder = at("drive/Harbour%20Map/");
    await placeNewDocument(session, encodeRef(folder), BRIEF);
    await vi.waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        "2 other people can open Harbour Map",
        expect.objectContaining({
          description: expect.stringMatching(/doesn't share the document.*Share/),
        }),
      ),
    );
    // Reopening or retrying the same link does not prompt twice.
    toast.mockClear();
    await placeNewDocument(session, encodeRef(folder), BRIEF);
    expect(toast).not.toHaveBeenCalled();
  });

  it("offers to open Share on the new document without changing its access", async () => {
    const { session } = await story();
    const send = vi.fn(session.fetch);
    const account = { ...session, fetch: send };
    const review = vi.fn();
    toast.mockClear();
    await placeNewDocument(account, encodeRef(at("drive/Harbour%20Map/")), BRIEF, review);
    await vi.waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        "2 other people can open Harbour Map",
        expect.objectContaining({
          description: expect.stringContaining("doesn't share the document"),
          action: { label: "Share…", onClick: review },
        }),
      ),
    );
    expect(review).not.toHaveBeenCalled();
    const writes = send.mock.calls.filter(
      ([, init]) => !["HEAD", "GET", "OPTIONS"].includes(init?.method ?? "GET"),
    );
    expect(writes).toHaveLength(1);
    expect(String(writes[0]?.[0])).toMatch(/drive\/Harbour%20Map\/[^/]+\.shortcut\.ttl$/);
  });

  it("puts a new document into the folder it was started in, and into no other place", async () => {
    const { client, session } = await story();
    await placeNewDocument(session, encodeRef(DRIVE), BRIEF);
    const shortcuts = (await client.list(DRIVE)).filter(({ url }) => isShortcut(url));
    expect(shortcuts).toHaveLength(1);
    expect(toast.error).not.toHaveBeenCalled();
    for (const ref of [
      encodeRef(at("settings/")),
      encodeRef(at("drive/a.txt")),
      encodeRef(at("drive/.trash/")),
      "%%",
      encodeRef(at("drive/%2Etrash/")),
    ]) {
      toast.error.mockClear();
      await placeNewDocument(session, ref, BRIEF);
      expect(toast.error).toHaveBeenCalledOnce();
    }
  });
});

describe("Trash", () => {
  it("has one row for a document that is a file and a folder, and brings back both", async () => {
    const { client, pod, session } = await story();
    const item: DriveItem = { url: BRIEF, name: "harbour-map-brief.ttl", kind: "file" };
    const whole = await wholeDocument(client, session, item);
    expect(whole.map(({ url }) => url)).toEqual([BRIEF, at("docs/harbour-map-brief/")]);
    await trashItems(client, DRIVE, whole, { webId: DEMO_WEBID });
    const entries = await listTrash(client, DRIVE);
    expect(entries).toHaveLength(2);
    const rows = trashRows(entries, DEMO_ROOT);
    expect(rows).toHaveLength(1);
    const [row] = rows;
    if (!row) throw new Error("Missing row");
    expect(row).toMatchObject({ app: "docs", name: "Harbour map brief", original: BRIEF });
    expect(untitled(row)).toBe(true);
    expect(await trashedTitle(client, row)).toBe("Harbour Map brief");
    const parts = wholeOf([{ ...row, name: "Harbour Map brief" }]);
    expect(parts.map(({ name }) => name)).toEqual(["Harbour Map brief", "Harbour Map brief"]);
    expect(wholesIn(parts)).toHaveLength(1);
    // Another document takes the address meanwhile, so the title must not become the file's name.
    await pod.fetch(BRIEF, { method: "PUT", body: "new" });
    const { done, failed } = await restoreItems(client, DRIVE, parts);
    expect(failed).toEqual([]);
    expect(done.map(({ url }) => url).sort()).toEqual(
      [
        at("docs/harbour-map-brief%20(restored).ttl"),
        at("docs/harbour-map-brief%20(restored)/"),
      ].sort(),
    );
  });

  const base = { trashedAt: new Date(0) };
  it("keeps apart what was deleted apart, and leaves other names as they are", () => {
    const file = { ...base, url: "t:1", original: BRIEF, name: "My title", pairedWith: "t:2" };
    // Only one of the two names the other.
    const folder = {
      ...base,
      url: "t:2",
      original: at("docs/harbour-map-brief/"),
      name: "harbour-map-brief",
    };
    const book = { ...base, url: "t:3", original: at("sheets/b/"), name: "Budget", size: 5 };
    const plain = { ...base, url: "t:4", original: at("drive/a.ttl"), name: "a.ttl" };
    const rows = trashRows([file, folder, book, plain], DEMO_ROOT);
    expect(rows.map(({ url, app, name }) => [url, app, name])).toEqual([
      ["t:1", "docs", "My title"],
      ["t:2", undefined, "harbour-map-brief"],
      ["t:3", "sheets", "Budget"],
      ["t:4", undefined, "a.ttl"],
    ]);
    expect(rows.filter(untitled)).toEqual([]);
    expect(wholesIn([file, folder])).toHaveLength(2);
    expect(wholeOf([plain])).toEqual([plain]);
  });

  it("adds up both halves, and says so when one was only partly moved", () => {
    const file = { ...base, url: "t:1", original: BRIEF, name: "b", size: 2, pairedWith: "t:2" };
    const folder = {
      ...base,
      url: "t:2",
      original: at("docs/harbour-map-brief/"),
      name: "harbour-map-brief",
      size: 3,
      pairedWith: "t:1",
      status: "partial" as const,
    };
    expect(trashRows([folder, file], DEMO_ROOT)).toMatchObject([
      { url: "t:1", size: 5, status: "partial" },
    ]);
  });
});
