// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildNote,
  type Note,
  type NoteLocation,
  parseNote,
} from "../src/apps/notes/lib/model/note";
import {
  type CaptureDraft,
  forOtherStorage,
  listCaptureDrafts,
  noteOfDraft,
} from "../src/apps/notes/lib/offline/capture-drafts";
import { queuedCaptureNote } from "../src/apps/notes/lib/offline/capture-queue";
import {
  CAPTURE_QUEUE_PREFIX,
  discardQueuedCapturesFor,
  picturesName,
  picturesWait,
} from "../src/apps/notes/lib/offline/keys";
import {
  createPictureStore,
  sendPictures,
  splitImages,
} from "../src/apps/notes/lib/offline/pictures";
import { recoveredNote } from "../src/apps/notes/lib/ui/capture";
import { settleCopies } from "../src/lib/session/device-databases";
import "./drive-ui-dom";

const WEBID = "https://a.example/profile/card#me";
const OWNER = { webId: WEBID, storageUrl: "https://a.example/" };
const png = (text = "bytes") => new Blob([text], { type: "image/png" });
const names = async () => (await indexedDB.databases()).map(({ name }) => name);
const queue = (value: object) =>
  localStorage.setItem(
    `${CAPTURE_QUEUE_PREFIX}${WEBID}\u0000one`,
    JSON.stringify({ webId: WEBID, ...value }),
  );

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => vi.restoreAllMocks());

it("keeps a picture for its account only, until it is sent", async () => {
  const pictures = createPictureStore(WEBID);
  expect(await pictures.read("none")).toBeUndefined();
  await pictures.tidy([]);
  // Looking makes no database.
  expect(await names()).toEqual([]);
  const id = await pictures.keep(png());
  const kept = await pictures.read(id);
  expect([kept?.type, await kept?.text()]).toEqual(["image/png", "bytes"]);
  expect(await createPictureStore("https://b.example/#me").read(id)).toBeUndefined();
  await pictures.tidy([id]);
  expect(await pictures.read(id)).toBeUndefined();
});

it("keeps a file on discard as long as another draft or a queued note needs the same id", async () => {
  const pictures = createPictureStore(WEBID);
  const draft = await pictures.keep(png("draft"));
  const waiting = await pictures.keep(png("queued"));
  const gone = await pictures.keep(png("gone"));
  queue({ pictures: [{ id: waiting }] });
  localStorage.setItem(
    "notes-capture-draft:tab",
    JSON.stringify({ webId: WEBID, images: [{ picture: draft }] }),
  );
  await pictures.tidy([draft, waiting, gone]);
  expect(await (await pictures.read(draft))?.text()).toBe("draft");
  expect(await (await pictures.read(waiting))?.text()).toBe("queued");
  expect(await pictures.read(gone)).toBeUndefined();
  // Finishing a different note with the same files must also honour the references.
  await pictures.tidy([draft, waiting], new Set());
  expect(await (await pictures.read(draft))?.text()).toBe("draft");
  expect(await (await pictures.read(waiting))?.text()).toBe("queued");
  localStorage.clear();
  await pictures.tidy([draft, waiting]);
  expect(await pictures.read(draft)).toBeUndefined();
  expect(await pictures.read(waiting)).toBeUndefined();
});

it("clears pictures no note names, but not one a page may still be writing", async () => {
  let now = 0;
  const pictures = createPictureStore(WEBID, () => now);
  const named = await pictures.keep(png());
  const left = await pictures.keep(png());
  await pictures.tidy([], new Set([named]));
  expect(await pictures.read(left)).toBeDefined();
  now = 25 * 60 * 60 * 1000;
  await pictures.tidy([]);
  expect(await pictures.read(left)).toBeDefined();
  await pictures.tidy([], new Set([named]));
  expect(await pictures.read(left)).toBeUndefined();
  expect(await pictures.read(named)).toBeDefined();
});

it("says when the browser refuses to keep a picture, and tidies without a fuss", async () => {
  const pictures = createPictureStore(WEBID);
  const id = await pictures.keep(png());
  vi.spyOn(crypto, "randomUUID").mockReturnValueOnce(
    id as `${string}-${string}-${string}-${string}-${string}`,
  );
  await expect(pictures.keep(png())).rejects.toBeDefined();
  vi.stubGlobal("indexedDB", {
    open: () => {
      throw new DOMException("no", "SecurityError");
    },
    deleteDatabase: () => {
      throw new DOMException("no", "SecurityError");
    },
  });
  await expect(pictures.keep(png())).rejects.toBeDefined();
  await expect(pictures.tidy([id])).resolves.toBeUndefined();
  expect(() => discardQueuedCapturesFor(WEBID)).not.toThrow();
});

it("never uploads a picture twice when a try is cut short, and counts the missing ones", async () => {
  const upload = vi
    .fn()
    .mockResolvedValueOnce("https://a.example/notes/media/1.png")
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce("https://a.example/notes/media/2.png");
  const read = async (id: string) => (id === "gone" ? undefined : png(id));
  let latest = [
    { id: "one", alt: 'A "cat"' },
    { id: "gone", alt: "" },
    { id: "two", alt: "" },
  ];
  const progress = (next: typeof latest) => {
    latest = next;
  };
  await expect(sendPictures(latest, { read, upload, progress })).rejects.toThrow("offline");
  expect(await sendPictures(latest, { read, upload })).toEqual({
    html: '<img src="https://a.example/notes/media/1.png" alt="A &quot;cat&quot;"><img src="https://a.example/notes/media/2.png" alt="">',
    missing: 1,
  });
  expect(upload).toHaveBeenCalledTimes(3);
});

it("tells pictures on this device from those in the pod", () => {
  expect(splitImages([{ src: "", picture: "voice", voice: true, alt: "Directions" }])).toEqual({
    sent: [],
    kept: [{ id: "voice", voice: true, alt: "Directions" }],
  });
  const sent = { src: "https://a.example/1.png", alt: "" };
  expect(splitImages([sent, { src: "", alt: "Cat", picture: "p" }])).toEqual({
    sent: [sent],
    kept: [{ id: "p", alt: "Cat" }],
  });
});

it("names the pictures on the card of a note that waits", () => {
  const entry = {
    version: 1 as const,
    id: "aaaaaaaa-1",
    webId: WEBID,
    input: { title: "", body: "<p>Text</p>", labels: [] },
    pinned: false,
    colour: "default" as const,
    queuedAt: "2026",
  };
  const body = (pictures: { id: string; alt: string }[]) =>
    queuedCaptureNote({ ...entry, pictures }, "https://a.example/notes/").body;
  expect(body([])).toBe("<p>Text</p>");
  expect(body([{ id: "a", alt: "" }])).toBe("<p>Text</p><p>1 picture</p>");
  expect(
    body([
      { id: "a", alt: "" },
      { id: "b", alt: "" },
    ]),
  ).toContain("2 pictures");
});

it("stays after signing out while a note waits for its pictures, and goes otherwise", async () => {
  await createPictureStore(WEBID).keep(png());
  const signOut = () => settleCopies([OWNER], { remove: true });
  queue({ pictures: [{ id: "p", alt: "" }] });
  // The note is counted by itself, so its pictures are no work of their own.
  expect(await signOut()).toEqual({ documents: 0, spreadsheets: 0, queued: 0 });
  expect(await names()).toEqual([picturesName(WEBID)]);
  queue({});
  await signOut();
  expect(await names()).toEqual([]);
});

it("goes with the notes that the person discards", async () => {
  await createPictureStore(WEBID).keep(png());
  discardQueuedCapturesFor(WEBID);
  await vi.waitFor(async () => expect(await names()).toEqual([]));
  vi.stubGlobal("indexedDB", undefined);
  expect(() => discardQueuedCapturesFor(WEBID)).not.toThrow();
});

it("knows whether a note that waits, or is being written, has a picture only this device holds", () => {
  const draft = (webId: string, images: object[]) =>
    localStorage.setItem("notes-capture-draft:tab", JSON.stringify({ webId, images }));
  expect(picturesWait(WEBID)).toBe(false);
  draft(WEBID, [{ src: "https://a.example/1.png", alt: "" }]);
  expect(picturesWait(WEBID)).toBe(false);
  draft(WEBID, [{ src: "", alt: "", picture: "p" }]);
  expect(picturesWait(WEBID)).toBe(true);
  draft("https://b.example/#me", [{ src: "", alt: "", picture: "p" }]);
  expect(picturesWait(WEBID)).toBe(false);
  // What can't be read may name one.
  localStorage.setItem("notes-capture-draft:tab", "{");
  expect(picturesWait(WEBID)).toBe(true);
  const blocked = {
    get length(): number {
      throw new Error("blocked");
    },
    key: () => null,
    getItem: () => null,
  };
  expect(picturesWait(WEBID, blocked)).toBe(true);
  const { localStorage: storage } = globalThis;
  vi.stubGlobal("localStorage", undefined);
  expect(picturesWait(WEBID)).toBe(true);
  vi.stubGlobal("localStorage", storage);
});

it("lists an account's new notes being written, with the storage each is for", () => {
  const put = (tabId: string, value: object) =>
    localStorage.setItem(
      `notes-capture-draft:${tabId}`,
      JSON.stringify({
        webId: WEBID,
        title: tabId,
        body: "",
        labels: [],
        pinned: false,
        colour: "default",
        tabId,
        ...value,
      }),
    );
  localStorage.setItem("something-else", "{}");
  localStorage.setItem("notes-capture-draft:bad", "{");
  put("here", { podRoot: "https://a.example/" });
  put("there", { podRoot: "https://b.example/" });
  put("old", {});
  put("other", { webId: "https://b.example/#me" });
  put("misfiled", { tabId: "elsewhere" });
  const drafts = listCaptureDrafts(localStorage, WEBID);
  expect(drafts.map(({ saved }) => saved.title).sort()).toEqual(["here", "old", "there"]);
  expect(
    drafts.filter((draft) => forOtherStorage(draft, "https://a.example/")).map((d) => d.key),
  ).toEqual(["notes-capture-draft:there"]);
});

describe("a draft whose page closed while it was being saved", () => {
  const url = "https://pod.example/notes/plan.ttl";
  const draft = (extra: Partial<CaptureDraft> = {}): CaptureDraft => ({
    ...{ webId: "https://pod.example/card#me", title: "Plan & <more>", labels: ["B", "A"] },
    ...{ body: "- one\n- two\n[x] done", pinned: false, colour: "default", ...extra },
  });
  /** As the pod gives the note back that the box would write. */
  const written = (from: CaptureDraft, location: NoteLocation = "active") => {
    const { sent } = splitImages(from.images ?? []);
    const input = recoveredNote(from.title, from.body, from.items, sent);
    const dataset = buildNote(url, {
      ...{ title: "", ...input, labels: from.labels, instanceId: "abcdefgh" },
      ...{ creator: from.webId, now: new Date("2026-12-25T08:00:00Z") },
    });
    return { ...(parseNote(url, dataset, location) as Note), etag: null };
  };

  it("is known by its words, labels and pictures as the pod gives them back", () => {
    const picture = { src: "https://pod.example/notes/media/a.png", alt: 'A "bird"' };
    for (const saved of [
      draft(),
      draft({ images: [picture] }),
      draft({ body: "", items: [{ text: "Eggs", checked: true, indent: 1 }] }),
      draft({ title: "", body: "First line\nand another", labels: [] }),
    ]) {
      expect(noteOfDraft(saved, [written(saved)])?.url).toBe(url);
      expect(noteOfDraft(saved, [])).toBeUndefined();
      expect(noteOfDraft(saved, [written(saved, "trashed")])).toBeUndefined();
      for (const other of [
        { title: "Plans" },
        { labels: ["A"] },
        { images: [] },
        { body: "Two" },
      ]) {
        const changed = { ...saved, items: undefined, ...other };
        if (JSON.stringify(written(changed)) !== JSON.stringify(written(saved)))
          expect(noteOfDraft(changed, [written(saved)])).toBeUndefined();
      }
    }
  });

  it("is known by its identity wherever the note went, and with nothing written is in no note", () => {
    const other = draft({ noteId: "ijklmnop" });
    expect(noteOfDraft(other, [written(other)])).toBeUndefined();
    expect(noteOfDraft(other, [{ ...written(other), instanceId: undefined }])).toBeUndefined();
    const named = draft({ noteId: "abcdefgh", body: "Edited since" });
    expect(noteOfDraft(named, [written(draft(), "trashed")])?.url).toBe(url);
    expect(noteOfDraft(named, [written(draft()), written(draft(), "trashed")])).toBeUndefined();
    expect(noteOfDraft({ ...named, noteId: "ijklmnop" }, [written(draft())])).toBeUndefined();
    const empty = draft({ title: "", body: "", labels: [] });
    expect(noteOfDraft(empty, [{ ...written(empty), title: "", body: "" }])).toBeUndefined();
    const kept = draft({ images: [{ src: "", alt: "", picture: "here" }] });
    expect(noteOfDraft(kept, [written(kept)])).toBeUndefined();
  });
});
