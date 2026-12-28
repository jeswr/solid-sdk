// AUTHORED-BY Claude Opus 5.6
// A picture that leaves a shared note must stop being open to the people of the note. A note keeps
// a version only every ten minutes, so nothing in the pod says that it was ever there.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createNotesStore, type StoredNote } from "../src/apps/notes/lib/model/store";
import type { NoteCopy } from "../src/apps/notes/lib/offline/copies";
import {
  closeDroppedPicture,
  droppedPictures,
  NoteSharingAdapter,
  type PicturedNote,
} from "../src/apps/notes/lib/sharing";
import {
  notePicturesChanged,
  type PictureWork,
  picturesShared,
  picturesToClose,
  resumePictures,
  sharePictureOnceSaved,
  TELL_AFTER,
} from "../src/apps/notes/state/share-pictures";
import type { PodSession } from "../src/lib/session/pod-session";
import { VerifiedWacSharingAdapter } from "../src/shell/share/verified-wac-adapter";
import "./drive-ui-dom";
import { harness, POD, WEBID } from "./sheets-workbook-helpers";

const toast = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("@jeswr/suite-ui", () => ({ toast }));
const BOB = "https://bob.example/profile/card#me";
const CAROL = "https://carol.example/profile/card#me";
const signal = new AbortController().signal;
const img = (src: string) => `<p><img src="${src}"></p>`;
const KEY = `suite.notes.picture-access.v1:${WEBID}`;

/** Alice's Notes with real access rules, saved through a store that tells of each change. */
async function setup() {
  const fixture = await harness();
  const session = {
    ...fixture.options,
    storageUrl: POD,
    mode: "demo",
  } as unknown as PodSession;
  let notes: readonly PicturedNote[] | undefined = [];
  const work: PictureWork = {
    session,
    read: (url) => store.read(url),
    notes: () => notes,
  };
  const store = createNotesStore({
    ...fixture.options,
    changed: (...args) => notePicturesChanged(work, ...args),
  });
  const access = () =>
    new VerifiedWacSharingAdapter({ ...fixture.options, storageUrl: POD, mode: "demo" });
  const picture = () => store.uploadImage(new Blob(["x"], { type: "image/png" }));
  const share = async (note: PicturedNote, webId: string | "link") => {
    const adapter = new NoteSharingAdapter(note, {
      ...fixture.options,
      storageUrl: POD,
      mode: "demo",
    });
    await adapter.load(note.url, signal);
    if (webId === "link") await adapter.setGeneral(note.url, { mode: "link", role: "viewer" });
    else await adapter.setPerson(note.url, webId, "editor");
  };
  const readers = async (url: string) => {
    const { people, general } = await access().load(url, signal);
    return [
      ...people.flatMap(({ webId }) => (webId === WEBID ? [] : [webId])),
      ...(general.mode === "restricted" ? [] : ["anyone"]),
    ];
  };
  const save = async (note: StoredNote, body: string) => {
    const saved = await store.save(note, { body }, note.etag);
    await picturesShared(note.url);
    return saved;
  };
  /** A note with a picture added while it was shared, as the editor does it. */
  const shared = async (...who: string[]) => {
    const note = await store.create({ title: "Patio", body: "<p>Plan</p>" });
    for (const person of who) await share(note, person);
    const src = await picture();
    sharePictureOnceSaved(note.url, src, session);
    return { src, note: await save(note, `<p>Plan</p>${img(src)}`) };
  };
  const failing = (src: string) =>
    fixture.setHook((call) =>
      call.url === `${src}.acl` ? new Response(null, { status: 503 }) : undefined,
    );
  return {
    ...fixture,
    store,
    session,
    work,
    picture,
    share,
    readers,
    save,
    shared,
    failing,
    know: (value: readonly PicturedNote[] | undefined) => {
      notes = value;
    },
  };
}
beforeEach(() => {
  localStorage.clear();
  toast.error.mockClear();
});
afterEach(() => void vi.useRealTimers());

it("closes a picture taken out of a shared note, and opens it again when that is undone", async () => {
  const at = await setup();
  const { note, src } = await at.shared(BOB, "link");
  expect(await at.readers(src)).toEqual([BOB, "anyone"]);
  const without = await at.save(note, "<p>Plan</p>");
  // No version shows it, which is why nothing else would ever take it back.
  expect(without.revisions.some((revision) => revision.body.includes(src))).toBe(false);
  expect(await at.readers(src)).toEqual([]);
  const undone = await at.save(without, note.body);
  expect(await at.readers(src)).toEqual([BOB, "anyone"]);
  expect(localStorage.getItem(KEY)).toBeNull();
  // Deleted once more, by somebody who may edit the note, and found by the list.
  await at.save(undone, "<p>Plan</p>");
  expect(await at.readers(src)).toEqual([]);
});

it("notices a picture that a co-writer or another device took out", async () => {
  const at = await setup();
  const { note, src } = await at.shared(BOB, CAROL);
  // A list trusts what it read once the note has been left alone for a minute.
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 120_000 });
  await at.store.list("active");
  const elsewhere = createNotesStore(at.options);
  await elsewhere.save(note, { body: "<p>Plan</p>" }, note.etag);
  expect(await at.readers(src)).toEqual([BOB, CAROL]);
  await at.store.list("active");
  await at.store.list("active");
  await picturesShared(note.url);
  expect(await at.readers(src)).toEqual([]);
});

// The open note took in the co-writer's text, and the list still had one from before the picture.
// So nothing ever said that the picture had been there, and its readers kept it.
it("notices a picture that a co-writer took out right after it was added", async () => {
  const at = await setup();
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 120_000 });
  await at.store.list("active");
  const { note, src } = await at.shared(BOB);
  const bob = createNotesStore({ ...at.options, webId: BOB });
  await bob.save(note, { body: "<p>Plan</p>" }, note.etag);
  expect(await at.readers(src)).toEqual([BOB]);
  // What the open note does when it looks at the pod.
  await at.store.read(note.url);
  await picturesShared(note.url);
  expect(await at.readers(src)).toEqual([]);
});

// Opened again, a note comes from this device's copy and only the open note is read from the pod.
it("notices a picture that a co-writer took out of a note opened from this device's copy", async () => {
  const at = await setup();
  const { note, src } = await at.shared(BOB);
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 120_000 });
  const kept: NoteCopy[] = [];
  const copies = { save: (fresh: readonly NoteCopy[]) => void kept.push(...fresh) };
  const open = () =>
    createNotesStore({
      ...at.options,
      changed: (...args) => notePicturesChanged(at.work, ...args),
      copies: { ...copies, load: async () => [...kept], flush() {}, drop() {} },
    });
  await open().list("active");
  expect(kept).toHaveLength(1);
  const again = open();
  await again.list("active");
  const bob = createNotesStore({ ...at.options, webId: BOB });
  await bob.save(note, { body: "<p>Plan</p>" }, note.etag);
  expect(await at.readers(src)).toEqual([BOB]);
  await again.read(note.url);
  await again.list("active");
  await picturesShared(note.url);
  expect(await at.readers(src)).toEqual([]);
});

it("compares a note with what it was created with", async () => {
  const at = await setup();
  const changed = vi.fn();
  const store = createNotesStore({ ...at.options, changed });
  const src = await at.picture();
  const note = await store.create({ title: "Patio", body: img(src) });
  const elsewhere = createNotesStore(at.options);
  await elsewhere.save(note, { body: "<p>Plan</p>" }, note.etag);
  await store.read(note.url);
  expect(changed).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ body: img(src) }),
    expect.objectContaining({ body: "<p>Plan</p>" }),
  );
});

it("learns nothing from an answer that a later save overtook", async () => {
  const at = await setup();
  const { note, src } = await at.shared(BOB);
  await at.save(note, `<p>Plan 2</p>${img(src)}`);
  let answer = () => {};
  const late = new Promise<void>((resolve) => {
    answer = resolve;
  });
  const old = createNotesStore({
    ...at.options,
    changed: (...args) => notePicturesChanged(at.work, ...args),
    fetch: async (input, init) => {
      const response = await at.options.fetch(input, init);
      if (slow && String(input) === note.url && !init?.method) await late;
      return response;
    },
  });
  let slow = false;
  const latest = (await old.read(note.url)) as StoredNote;
  const plain = await old.save(latest, { body: "<p>Plan</p>" }, latest.etag);
  await picturesShared(note.url);
  slow = true;
  const reading = old.read(note.url);
  await new Promise((resolve) => setTimeout(resolve, 20));
  slow = false;
  await old.save(plain, { body: `<p>Plan</p>${img(src)}` }, plain.etag);
  answer();
  await reading;
  await picturesShared(note.url);
  expect(await at.readers(src)).toEqual([BOB]);
  expect(localStorage.getItem(KEY)).toBeNull();
});

// One failed read left the other note out of the list, and its people lost the picture.
it("knows when a list leaves out a note that couldn't be read", async () => {
  const at = await setup();
  const other = await at.store.create({ title: "Other", body: "" });
  const fresh = createNotesStore(at.options);
  const answer = (status: number) =>
    at.setHook((call) => (call.url === other.url ? new Response(null, { status }) : undefined));
  answer(503);
  expect(await fresh.list("active")).toEqual([]);
  expect(fresh.incomplete).toBe(1);
  // Reading it by itself doesn't put it in the list.
  at.setHook(() => undefined);
  await fresh.read(other.url);
  expect(fresh.incomplete).toBe(1);
  // Nor does the list of another folder.
  await fresh.list("archived");
  expect(fresh.incomplete).toBe(1);
  // A list that a later one overtook is not shown, so it says nothing either.
  let answered = () => {};
  const held = new Promise<void>((resolve) => {
    answered = resolve;
  });
  let reads = 0;
  at.setHook((call) => {
    if (call.url !== other.url) return undefined;
    return reads++ ? new Response(null, { status: 503 }) : held.then(() => undefined);
  });
  const first = fresh.list("active");
  await vi.waitFor(() => expect(reads).toBe(1));
  await fresh.list("active");
  answered();
  expect(await first).toHaveLength(1);
  expect(fresh.incomplete).toBe(1);
  // A file that isn't a note is no note that is missing.
  at.setHook((call) =>
    call.url === other.url
      ? new Response("milk", { headers: { "content-type": "text/plain" } })
      : undefined,
  );
  const stray = createNotesStore(at.options);
  expect(await stray.list("active")).toEqual([]);
  expect(stray.incomplete).toBe(0);
  // Community Solid Server refuses to turn such a file into Turtle.
  answer(501);
  expect(await stray.list("active")).toEqual([]);
  expect(stray.incomplete).toBe(0);
  // What the rules for labels and Trash read is not what the page shows.
  answer(503);
  await stray.list("active");
  expect(stray.incomplete).toBe(1);
  at.setHook(() => undefined);
  await stray.deleteLabelEverywhere("None");
  expect(stray.incomplete).toBe(1);
  at.setHook((call) =>
    call.url === `${POD}notes/` ? new Response(null, { status: 404 }) : undefined,
  );
  expect(await stray.list("active")).toEqual([]);
  expect(stray.incomplete).toBe(0);
  // Deleted since it was listed: nothing is missing.
  answer(404);
  const later = createNotesStore(at.options);
  expect(await later.list("active")).toEqual([]);
  expect(later.incomplete).toBe(0);
  at.setHook(() => undefined);
  expect(await fresh.list("active")).toHaveLength(1);
  expect(fresh.incomplete).toBe(0);
  // Not listed any more.
  answer(503);
  await fresh.list("active");
  expect(fresh.incomplete).toBe(1);
  at.setHook(() => undefined);
  await at.store.trash(other);
  await fresh.list("active");
  expect(fresh.incomplete).toBe(0);
});

it("asks once more for a note that a busy server didn't give", async () => {
  const at = await setup();
  const { url } = await at.store.create({ title: "Other", body: "" });
  let reads = 0;
  at.setHook((call) =>
    call.url === url && ++reads === 1 ? new Response(null, { status: 503 }) : undefined,
  );
  const fresh = createNotesStore(at.options);
  expect(await fresh.list("active")).toHaveLength(1);
  expect(fresh.incomplete).toBe(0);
});

it("says that a picture is still open when the other notes stay unread", async () => {
  const at = await setup();
  const { note, src } = await at.shared(BOB);
  at.know(undefined);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await at.store.save(note, { body: "<p>Plan</p>" }, note.etag);
  await picturesShared(note.url);
  resumePictures(at.work, () => true);
  await picturesShared(note.url);
  expect(toast.error).not.toHaveBeenCalled();
  vi.advanceTimersByTime(TELL_AFTER);
  expect(toast.error).toHaveBeenCalledOnce();
  at.know([]);
  toast.error.mock.calls[0]?.[1].action.onClick();
  await picturesShared(note.url);
  expect(await at.readers(src)).toEqual([]);
});

it("does not let a later session retry changes to a file's readers", async () => {
  const at = await setup();
  const { note, src } = await at.shared(BOB);
  at.know(undefined);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await at.store.save(note, { body: "<p>Plan</p>" }, note.etag);
  await picturesShared(note.url);
  vi.advanceTimersByTime(TELL_AFTER);
  const retry = toast.error.mock.lastCall?.[1].action;
  expect(retry.label).toBe("Try again");
  at.know([]);
  at.work.session.active = () => false;
  retry.onClick();
  await picturesShared(note.url);
  expect(await at.readers(src)).toEqual([BOB]);
});

it("keeps a picture open to those who have it from an earlier version or another note", async () => {
  const at = await setup();
  const { note, src } = await at.shared(BOB, CAROL);
  const other = await at.store.create({ title: "Other", body: img(src) });
  await at.share(other, BOB);
  at.know([note, other]);
  const old = { ...note, revisions: [{ body: note.body }] };
  const session = { ...at.options, storageUrl: POD, mode: "demo" };
  expect(await closeDroppedPicture(src, note.url, async () => old, [], session)).toBe(false);
  expect(await at.readers(src)).toEqual([BOB, CAROL]);
  await at.save(note, "<p>Plan</p>");
  expect(await at.readers(src)).toEqual([BOB]);
  // The same for a link, and nothing is changed when it isn't wanted any more.
  await at.share(other, "link");
  const all = () => closeDroppedPicture(src, note.url, async () => undefined, [other], session);
  expect(await all()).toBe(false);
  const none = [src, note.url, async () => undefined, [], session] as const;
  expect(await closeDroppedPicture(...none, () => false)).toBe(false);
  expect(await at.readers(src)).toEqual([BOB, "anyone"]);
  expect(await closeDroppedPicture(...none)).toBe(true);
  expect(await at.readers(src)).toEqual([]);
});

it("says when a note couldn't be read again before closing", async () => {
  const at = await setup();
  const { note, src } = await at.shared(BOB);
  await at.save(note, "<p>Plan</p>");
  await at.store.uploadImage(new Blob(["y"], { type: "image/png" }));
  at.setHook((call) =>
    call.url === note.url && call.method === "GET"
      ? new Response(null, { status: 503 })
      : undefined,
  );
  notePicturesChanged(at.work, note, { ...note, body: "<p>Plan</p>" });
  await picturesShared(note.url);
  expect(toast.error).toHaveBeenCalledOnce();
  expect(picturesToClose(WEBID, note.url)).toEqual([src]);
});

it("finds what left a note, also with a version that isn't kept any more", () => {
  const [a, b] = ["a", "b"].map((name) => `${POD}notes/media/${name}.png`) as [string, string];
  const doc = `${POD}docs/x/assets/c.png`;
  const note = (body: string, ...revisions: string[]) => ({
    url: `${POD}notes/n.ttl`,
    body,
    revisions: revisions.map((text) => ({ body: text })),
  });
  expect(droppedPictures(note(img(a) + img(doc), img(b)), note("<p>x</p>"), POD)).toEqual([a, b]);
  expect(droppedPictures(note(img(a)), note("<p>x</p>", img(a)), POD)).toEqual([]);
  expect(droppedPictures(note(`${img(a)}<p>1</p>`), note(`${img(a)}<p>2</p>`), POD)).toEqual([]);
  expect(droppedPictures({ url: "x", body: "<p>1</p>" }, note("<p>2</p>"), POD)).toEqual([]);
});

it("doesn't forget a picture it couldn't close, and tells of it", async () => {
  const at = await setup();
  const { note, src } = await at.shared(BOB);
  at.failing(src);
  const without = await at.save(note, "<p>Plan</p>");
  expect(toast.error).toHaveBeenCalledExactlyOnceWith(
    "People who have the note can still open a picture you took out of it.",
    expect.anything(),
  );
  // The Share dialog takes it back along with the note's own pictures.
  expect(picturesToClose(WEBID, note.url)).toEqual([src]);
  at.setHook(() => undefined);
  expect(await at.readers(src)).toEqual([BOB]);
  // Another page starts, first without having read all notes.
  at.know(undefined);
  resumePictures(at.work, () => true);
  await picturesShared(note.url);
  expect(await at.readers(src)).toEqual([BOB]);
  at.know([]);
  resumePictures(at.work, () => false);
  await picturesShared(note.url);
  expect(await at.readers(src)).toEqual([BOB]);
  resumePictures(at.work, () => true);
  await picturesShared(note.url);
  expect(await at.readers(src)).toEqual([]);
  expect(picturesToClose(WEBID, note.url)).toEqual([]);
  await at.save(without, note.body);
  expect(await at.readers(src)).toEqual([BOB]);
});

it("finishes a closing that stopped half way, for a note that is gone meanwhile", async () => {
  const at = await setup();
  const { note, src } = await at.shared(BOB, CAROL);
  let puts = 0;
  at.setHook((call) =>
    call.method === "PUT" && call.url === `${src}.acl` && ++puts > 1
      ? new Response(null, { status: 503 })
      : undefined,
  );
  await at.save(note, "<p>Plan</p>");
  expect(toast.error).toHaveBeenCalledOnce();
  at.setHook((call) => (call.url === note.url ? new Response(null, { status: 404 }) : undefined));
  toast.error.mock.calls[0]?.[1].action.onClick();
  await picturesShared(note.url);
  expect(await at.readers(src)).toEqual([]);
});

it("gives nobody a picture they never had when its deletion is undone", async () => {
  const at = await setup();
  const secret = await at.picture();
  const note = await at.store.create({ title: "Patio", body: "<p>Plan</p>" });
  await at.share(note, BOB);
  // Bob wrote its address into the note. Alice deletes it, and undoes that.
  const named = await at.store.save(note, { body: img(secret) }, note.etag);
  const without = await at.save(named, "<p>Plan</p>");
  await at.save(without, img(secret));
  expect(await at.readers(secret)).toEqual([]);
  // At once as well, before the closing had its turn.
  const again = await at.store.read(note.url);
  const gone = await at.store.save(
    again as StoredNote,
    { body: "<p>Plan</p>" },
    again?.etag ?? null,
  );
  await at.save(gone, img(secret));
  expect(await at.readers(secret)).toEqual([]);
  expect(localStorage.getItem(KEY)).toBeNull();
});

it("gives a picture back only when its owner puts it back, not a co-writer", async () => {
  const at = await setup();
  const { note, src } = await at.shared(BOB);
  const without = await at.save(note, "<p>Plan</p>");
  const bob = createNotesStore({ ...at.options, webId: BOB });
  const named = await bob.save(without, { body: `<p>Plan</p>${img(src)}` }, without.etag);
  await at.store.list("active");
  await at.save(named, `<p>Plan!</p>${img(src)}`);
  expect(await at.readers(src)).toEqual([]);
});

it("shares an added picture after the page was closed before its save, or during it", async () => {
  const at = await setup();
  const note = await at.store.create({ title: "Patio", body: "<p>Plan</p>" });
  await at.share(note, BOB);
  const [src, late] = [await at.picture(), await at.picture()];
  // What a new page finds: the wish on this device, and the words saved in the pod.
  sharePictureOnceSaved(note.url, src, at.session);
  const quiet = createNotesStore(at.options);
  await quiet.save(note, { body: img(src) }, note.etag);
  sharePictureOnceSaved(note.url, late, at.session);
  expect(await at.readers(src)).toEqual([]);
  resumePictures(at.work, () => true);
  await picturesShared(note.url);
  expect(await at.readers(src)).toEqual([BOB]);
  expect(localStorage.getItem(KEY)).toContain(late);
  expect(localStorage.getItem(KEY)).not.toContain(src);
});

it("works from memory where the browser keeps nothing, and past a damaged record", async () => {
  localStorage.setItem(KEY, '[null,{"note":1},{"note":"a","picture":"b","want":"closed","at":1}]');
  expect(picturesToClose(WEBID, "a")).toEqual([]);
  localStorage.setItem(KEY, "{");
  expect(picturesToClose(WEBID, "a")).toEqual([]);
  const at = await setup();
  const { note, src } = await at.shared(BOB);
  const full = vi.spyOn(Object.getPrototypeOf(localStorage), "setItem").mockImplementation(() => {
    throw new Error("full");
  });
  at.failing(src);
  await at.save(note, "<p>Plan</p>");
  expect(picturesToClose(WEBID, note.url)).toEqual([src]);
  full.mockRestore();
});
vi.setConfig({ testTimeout: 20_000 });
