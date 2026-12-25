// AUTHORED-BY Claude Opus 5.6
import { beforeEach, expect, it, vi } from "vitest";
import { createNotesStore, type StoredNote } from "../src/apps/notes/lib/model/store";
import {
  NoteSharingAdapter,
  type PicturedNote,
  shareAddedPictures,
} from "../src/apps/notes/lib/sharing";
import { VerifiedWacSharingAdapter } from "../src/shell/share/verified-wac-adapter";
import "./drive-ui-dom";
import { harness, POD, WEBID } from "./sheets-workbook-helpers";

const BOB = "https://bob.example/profile/card#me";
const CAROL = "https://carol.example/profile/card#me";
const signal = new AbortController().signal;

/** Real access rules in a pod: Alice's notes and pictures. */
async function setup() {
  const fixture = await harness();
  const store = createNotesStore(fixture.options);
  const session = { ...fixture.options, storageUrl: POD, mode: "demo" };
  const access = () => new VerifiedWacSharingAdapter(session);
  const picture = () => store.uploadImage(new Blob(["x"], { type: "image/png" }));
  const write = (title: string, ...pictures: string[]) =>
    store.create({ title, body: pictures.map((src) => `<p><img src="${src}"></p>`).join("") });
  const share = async (note: PicturedNote, webId: string | "link", notes: PicturedNote[] = []) => {
    const adapter = new NoteSharingAdapter(note, session, undefined, () => notes);
    await adapter.load(note.url, signal);
    if (webId === "link") await adapter.setGeneral(note.url, { mode: "link", role: "viewer" });
    else await adapter.setPerson(note.url, webId, "editor");
  };
  const take = async (note: PicturedNote, webId: string | "link", notes: PicturedNote[] = []) => {
    const adapter = new NoteSharingAdapter(note, session, undefined, () => notes);
    await adapter.load(note.url, signal);
    if (webId === "link") await adapter.setGeneral(note.url, { mode: "restricted" });
    else await adapter.setPerson(note.url, webId, null);
    return adapter;
  };
  /** Who can open a picture, besides its owner. */
  const readers = async (url: string) => {
    const { people, general } = await access().load(url, signal);
    return [
      ...people.flatMap(({ webId, role }) => (webId === WEBID ? [] : [`${webId} ${role}`])),
      ...(general.mode === "restricted" ? [] : [`anyone ${general.role}`]),
    ];
  };
  const add = async (note: StoredNote, src: string) =>
    (await store.save(
      note,
      { body: `${note.body}<p><img src="${src}"></p>` },
      note.etag,
    )) as StoredNote;
  return { ...fixture, store, session, picture, write, share, take, readers, add, access };
}
beforeEach(() => localStorage.clear());

it("gives a picture added to a shared note to the same people, to look at only", async () => {
  const at = await setup();
  const note = await at.write("Patio");
  await at.share(note, BOB);
  const src = await at.picture();
  const saved = await at.add(note, src);
  expect(await at.readers(src)).toEqual([]);
  expect(await shareAddedPictures(saved, [src], at.session)).toBe(true);
  expect(await at.readers(src)).toEqual([`${BOB} viewer`]);
  // It goes with the note's access, from a window that never saw the picture shared.
  await at.take(saved, BOB);
  expect(await at.readers(src)).toEqual([]);
});

it("opens a picture added to a note with a public link, and shuts it again", async () => {
  const at = await setup();
  const note = await at.write("Patio");
  await at.share(note, "link");
  const src = await at.picture();
  const saved = await at.add(note, src);
  await shareAddedPictures(saved, [src], at.session);
  expect(await at.readers(src)).toEqual(["anyone viewer"]);
  await at.take(saved, "link");
  expect(await at.readers(src)).toEqual([]);
});

it("shares nothing that the owner did not add here, though the note names it", async () => {
  const at = await setup();
  const secret = await at.picture();
  const note = await at.write("Patio");
  await at.share(note, BOB);
  const src = await at.picture();
  // Bob may edit the note, and wrote the address of another of Alice's pictures into it.
  const saved = await at.add(await at.add(note, secret), src);
  await shareAddedPictures(saved, [src], at.session);
  expect(await at.readers(src)).toEqual([`${BOB} viewer`]);
  expect(await at.readers(secret)).toEqual([]);
});

it("changes nothing for a note that isn't shared", async () => {
  const at = await setup();
  const src = await at.picture();
  const note = await at.write("Mine", src);
  at.calls.length = 0;
  expect(await shareAddedPictures(note, [src], at.session)).toBe(false);
  // Sharing was opened once and nobody was added.
  await new NoteSharingAdapter(note, at.session).load(note.url, signal);
  at.calls.length = 0;
  expect(await shareAddedPictures(note, [src], at.session)).toBe(false);
  expect(at.calls.filter((call) => call.method === "PUT")).toEqual([]);
});

it("takes a new picture back from someone removed on another device meanwhile", async () => {
  for (const who of [BOB, "link"]) {
    const at = await setup();
    const note = await at.write("Patio");
    await at.share(note, CAROL);
    await at.share(note, who);
    const src = await at.picture();
    const saved = await at.add(note, src);
    let removed = false;
    at.setHook(async (call) => {
      if (removed || call.method !== "PUT" || call.url !== `${src}.acl`) return undefined;
      removed = true;
      // The other device doesn't know the new picture.
      await at.take(note, who);
      return undefined;
    });
    await shareAddedPictures(saved, [src], at.session);
    expect(removed).toBe(true);
    expect(await at.readers(src)).toEqual([`${CAROL} viewer`]);
  }
});

it("leaves a picture with the people who also have it from another note", async () => {
  const at = await setup();
  const src = await at.picture();
  const one = await at.write("One", src);
  const two = await at.write("Two", src);
  const mine = await at.write("Not shared", src);
  const plain = await at.write("No picture");
  const notes: PicturedNote[] = [one, two, mine, { url: plain.url, body: plain.body }];
  for (const who of [BOB, CAROL]) await at.share(one, who);
  await at.share(two, BOB);
  const adapter = await at.take(one, BOB, notes);
  expect((await adapter.load(one.url, signal)).updateWarning).toBeUndefined();
  await at.take(one, CAROL, notes);
  expect(await at.readers(src)).toEqual([`${BOB} viewer`]);
  // And lets go of it with the last note that shows it.
  await at.take(two, BOB, notes);
  expect(await at.readers(src)).toEqual([]);
  await at.share(one, "link");
  await at.share(two, "link");
  await at.take(one, "link", notes);
  expect(await at.readers(src)).toEqual(["anyone viewer"]);
  await at.take(two, "link", notes);
  expect(await at.readers(src)).toEqual([]);
});

it("names the notes through which someone removed still has a picture", async () => {
  const at = await setup();
  const src = await at.picture();
  const one = await at.write("One", src);
  const two = await at.write("Two", src);
  const three = await at.write("Three", src);
  const notes = [one, two, three];
  await at.share(one, BOB);
  await at.share(one, CAROL);
  // Bob may edit these, and wrote the address of the picture into them.
  await at.share(two, BOB);
  await at.share(three, BOB);
  const adapter = await at.take(one, BOB, notes);
  expect(adapter.kept).toEqual({ webId: BOB, notes: [two, three] });
  await adapter.setPerson(one.url, CAROL, null);
  expect(adapter.kept).toBeUndefined();
  await at.share(one, "link");
  await at.share(two, "link");
  expect((await at.take(one, "link", notes)).kept).toEqual({ webId: undefined, notes: [two] });
});

// Bob may edit the note, and wrote the address of another of Alice's pictures into it. Adding
// Carol used to give that picture to both of them.
it("leaves a picture that the note's people can't see out of what someone new is given", async () => {
  for (const who of [CAROL, "link"]) {
    const at = await setup();
    const [secret, src] = [await at.picture(), await at.picture()];
    const note = await at.write("Patio", src);
    await at.share(note, BOB);
    const named = await at.add(note, secret);
    await at.share(named, who);
    expect(await at.readers(secret)).toEqual([]);
    const seen = who === CAROL ? `${CAROL} viewer` : "anyone viewer";
    expect(await at.readers(src)).toEqual([`${BOB} viewer`, seen]);
    const adapter = new NoteSharingAdapter(named, at.session);
    expect(adapter.unseenBy(await adapter.load(note.url, signal))).toBe(1);
    // Changing what somebody may do gives nothing away either.
    await adapter.setPerson(note.url, BOB, "viewer");
    await adapter.setPerson(note.url, BOB, "editor");
    expect(await at.readers(secret)).toEqual([]);
    await adapter.shareImages(signal);
    expect(await at.readers(secret)).toEqual([`${BOB} viewer`, seen]);
    expect(adapter.unseenBy(await adapter.load(note.url, signal))).toBe(0);
  }
});

it("says so, and leaves the picture, when another note's access can't be read", async () => {
  const at = await setup();
  const src = await at.picture();
  const one = await at.write("One", src);
  const two = await at.write("Two", src);
  await at.share(one, BOB);
  await at.share(two, BOB);
  at.setHook((call) =>
    call.url === `${two.url}.acl` ? new Response(null, { status: 503 }) : undefined,
  );
  const adapter = await at.take(one, BOB, [one, two]);
  expect((await adapter.load(one.url, signal)).updateWarning).toContain(src);
  at.setHook(() => undefined);
  expect(await at.readers(src)).toEqual([`${BOB} viewer`]);
});

it("also takes back the pictures that only earlier versions show", async () => {
  for (const who of [BOB, "link"]) {
    const at = await setup();
    const src = await at.picture();
    const note = await at.write("Patio", src);
    await at.share(note, who);
    const later = {
      url: note.url,
      body: "<p>Without it</p>",
      revisions: [{ body: note.body }, { body: "<p>Older</p>" }],
    };
    // Another note that showed it once keeps it for the people of that note.
    const other = await at.write("Other");
    await at.share(other, who);
    const past = { url: other.url, body: other.body, revisions: [{ body: note.body }] };
    await at.take(later, who, [past]);
    expect(await at.readers(src)).toHaveLength(1);
    await at.take(later, who);
    expect(await at.readers(src)).toEqual([]);
    at.setHook((call) =>
      call.url === `${src}.acl` ? new Response(null, { status: 503 }) : undefined,
    );
    const adapter = await at.take(later, who);
    expect((await adapter.load(note.url, signal)).updateWarning).toContain(src);
  }
});

it("counts the pictures some people can't see yet", async () => {
  const at = await setup();
  const [src, old] = [await at.picture(), await at.picture()];
  const note = await at.write("Patio", old);
  await at.share(note, BOB);
  const saved = await at.add(note, src);
  const adapter = new NoteSharingAdapter(
    {
      url: saved.url,
      body: saved.body,
      revisions: [{ body: `<img src="${await at.picture()}">` }],
    },
    at.session,
  );
  expect(adapter.unseenBy(await adapter.load(note.url, signal))).toBe(1);
  await adapter.shareImages(signal);
  expect(adapter.unseenBy(await adapter.load(note.url, signal))).toBe(0);
  await at.access().load(note.url, signal);
  const outside = new VerifiedWacSharingAdapter(at.session);
  await outside.load(note.url, signal);
  await outside.setGeneral(note.url, { mode: "link", role: "viewer" });
  expect(adapter.unseenBy(await adapter.load(note.url, signal))).toBe(2);
  // Taking someone off looks at the pictures of earlier versions as well.
  await adapter.setPerson(note.url, BOB, null);
  await adapter.shareImages(signal);
  expect(adapter.unseenBy(await adapter.load(note.url, signal))).toBe(0);
  at.setHook((call) =>
    call.url === `${src}.acl` ? new Response(null, { status: 503 }) : undefined,
  );
  expect(adapter.unseenBy(await adapter.load(note.url, signal))).toBeUndefined();
});
vi.setConfig({ testTimeout: 20_000 });
