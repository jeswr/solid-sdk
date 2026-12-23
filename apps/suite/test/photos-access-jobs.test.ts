// AUTHORED-BY Claude Opus 5.6
// Who can open photos after a change to an album, driven through Photos' own state and a real
// (in-memory) pod: every expectation reads the pod's access rules, never what Photos says.
import { addGrant } from "@jeswr/pod-access/roles";
import { toast } from "@jeswr/suite-ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { refuseIfInSharedAlbum } from "../src/apps/photos/components/share-photos";
import { endAccess, keyOf, type Principal, sharedWith } from "../src/apps/photos/lib/data/access";
import { runJob, type Sealed } from "../src/apps/photos/lib/data/access-jobs";
import { changeMembers, createAlbum, type StoredAlbum } from "../src/apps/photos/lib/data/albums";
import { photoDataStorage } from "../src/apps/photos/lib/data/storage";
import { uploadFiles } from "../src/apps/photos/lib/data/upload";
import { accessRunner, type NewJob } from "../src/apps/photos/state/access-runner";
import { PhotosProvider, usePhotos } from "../src/apps/photos/state/photos-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, h, mount } from "./drive-ui-dom";
import { scenes } from "./photos-scenes";

const messages = vi.hoisted(() => ({
  error: vi.fn(),
  warning: vi.fn(),
  success: vi.fn(),
  dismiss: vi.fn(),
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<object>()),
  toast: Object.assign(vi.fn(), messages),
}));
vi.mock("../src/apps/photos/demo/sample", () => ({ ensureSample: async () => {} }));

const NOW = "2026-11-01T12:00:00Z";
const BOB: Principal = { type: "webid", id: "https://bob.example/#me" };
const CAROL: Principal = { type: "webid", id: "https://carol.example/#me" };
type Handler = (url: string, method: string) => Response | Promise<Response> | undefined;

beforeEach(() => {
  localStorage.clear();
  vi.mocked(toast).mockClear();
  for (const message of Object.values(messages)) message.mockReset();
});
afterEach(() => localStorage.clear());

let accounts = 0;
async function setup(count = 2) {
  const root = `https://access-${++accounts}.demo.pod/`;
  const pod = createDemoPod({ root });
  // The pod's own rules: everything is the owner's, as on a real server.
  await pod.fetch(`${root}.acl`, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: `@prefix acl: <http://www.w3.org/ns/auth/acl#>.
<#owner> a acl:Authorization; acl:agent <${root}profile/card#me>;
  acl:accessTo <./>; acl:default <./>; acl:mode acl:Read, acl:Write, acl:Control.`,
  });
  let intercept: Handler | undefined;
  const fetch: typeof globalThis.fetch = async (input, init) =>
    (await intercept?.(String(input), init?.method ?? "GET")) ?? pod.fetch(input, init);
  const session: PodSession = {
    mode: "demo",
    webId: `${root}profile/card#me`,
    storageUrl: root,
    displayName: "Me",
    fetch,
    subscribe: () => () => {},
    reset: async () => {},
  };
  const io = photoDataStorage(pod.fetch, root, { verifyDestination: async () => true });
  let id = 0;
  const uploaded = await uploadFiles(
    io,
    Array.from({ length: count }, (_, index) => ({
      name: `${index + 1}.png`,
      original: new Blob([Uint8Array.from(atob(scenes[0][0]), (c) => c.charCodeAt(0))], {
        type: "image/png",
      }),
    })),
    {
      verifyDestination: async () => true,
      confirmWrite: async () => true,
      encoder: {
        dimensions: async () => ({ width: 160, height: 100 }),
        stripLocation: async (v) => v,
        thumbnail: async () => new Blob(["thumb"], { type: "image/webp" }),
      },
      stripLocation: false,
      id: () => `photo-${++id}`,
      now: NOW,
    },
  );
  const refs = uploaded.map((result) => {
    if (!result.ok) throw new Error("Upload failed");
    return `${result.url}#it`;
  });
  const files = (index: number) => [
    `${io.root}items/photo-${index + 1}.ttl`,
    `${io.root}originals/photo-${index + 1}.png`,
    `${io.root}thumbs/photo-${index + 1}.webp`,
  ];
  const reader = { ...session, fetch: pod.fetch };
  const give = (urls: string[], agent: Principal) =>
    addGrant(
      urls,
      { agent, role: "viewer", inherited: false, source: "" },
      { fetch: pod.fetch, root, webId: session.webId, model: "wac", kind: "resource" },
    );
  /** An album shared with `who`, and its photos with it. */
  const share = async (name: string, members: number[], ...who: Principal[]) => {
    const album = await createAlbum(
      io,
      name,
      NOW,
      members.map((index) => refs[index] as string),
    );
    for (const one of who) await give([album.url, ...members.flatMap(files)], one);
    return album.url;
  };
  const who = async (url: string) => (await sharedWith(reader, url)).map(keyOf);
  /** Who can open a photo's original and thumbnail, wherever its document is. */
  const open = async (index: number) => {
    const [, original, thumb] = files(index) as [string, string, string];
    const lists = [await who(original), await who(thumb)];
    expect(lists[0]).toEqual(lists[1]);
    return lists[0];
  };
  /** One change by itself, as a browser that sees only what the server answers. */
  const sealed = new Map<string, Sealed>();
  const watched = photoDataStorage(fetch, root, { verifyDestination: async () => true });
  const run = (job: NewJob) =>
    runJob(
      { ...job, id: "job" },
      {
        session,
        io: watched,
        sealed: {
          get: (ref) => sealed.get(ref),
          set: (ref, value) => {
            if (value?.length) sealed.set(ref, value);
            else sealed.delete(ref);
          },
        },
        progress: () => {},
      },
    );
  /** Takes a photo's document out of the library, as moving it to the trash does. */
  const trash = async (index: number) => {
    const [item] = files(index) as [string, string, string];
    const body = await (await pod.fetch(item)).text();
    await pod.fetch(item, { method: "DELETE" });
    return () =>
      pod.fetch(item, { method: "PUT", headers: { "content-type": "text/turtle" }, body });
  };
  let photos!: ReturnType<typeof usePhotos>;
  const Probe = () => {
    photos = usePhotos();
    return null;
  };
  const visit = async (opened: PodSession = session) => {
    const view = await mount(h(PhotosProvider, { session: opened, children: h(Probe) }));
    await act(async () => {
      await photos.refresh();
    });
    return view;
  };
  return {
    pod,
    io,
    session,
    reader,
    refs,
    files,
    give,
    share,
    who,
    open,
    visit,
    run,
    sealed,
    trash,
    access: accessRunner(session),
    get photos() {
      return photos;
    },
    album: (url: string) => photos.albums.find((album) => album.url === url) as StoredAlbum,
    intercept: (handler: Handler | undefined) => {
      intercept = handler;
    },
  };
}
const saved = () =>
  Object.keys(localStorage)
    .filter((key) => key.startsWith("suite.photos.access.v1:"))
    .map((key) => JSON.parse(localStorage.getItem(key) as string));
const without =
  (...refs: string[]) =>
  (album: StoredAlbum) =>
    changeMembers(album, refs, false);
const refusal = () => new Response(null, { status: 401 });

it("closes a photo that is taken out of a shared album, and leaves the album's others open", async () => {
  const s = await setup();
  const url = await s.share("Trip", [0, 1], BOB);
  await s.visit();
  await act(async () => {
    await s.photos.editAlbum(url, without(s.refs[0] as string));
    await s.access.idle();
  });
  expect(await s.open(0)).toEqual([]);
  expect(await s.who(s.files(0)[0] as string)).toEqual([]);
  expect(await s.open(1)).toEqual([keyOf(BOB)]);
  expect(messages.error).not.toHaveBeenCalled();
  expect(saved()).toEqual([]);
});

it("closes every photo of a deleted album, also those in the trash or unreadable", async () => {
  const s = await setup(3);
  const url = await s.share("Trip", [0, 1, 2], BOB, { type: "public" });
  await s.visit();
  // Neither is among the photos that the page has loaded.
  await s.pod.fetch(s.files(1)[0] as string, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: "",
  });
  await s.pod.fetch(s.files(2)[0] as string, { method: "DELETE" });
  await act(async () => {
    await s.photos.refresh();
  });
  expect(s.photos.photos.map(({ ref }) => ref)).toEqual([s.refs[0]]);
  await act(async () => {
    expect(await s.photos.removeAlbum(s.album(url))).toBe(true);
    await s.access.idle();
  });
  for (const index of [0, 1, 2]) expect(await s.open(index)).toEqual([]);
});

it("finishes after the person has moved to another app", async () => {
  const s = await setup();
  const url = await s.share("Trip", [0, 1], BOB);
  const view = await s.visit();
  let letGo = () => {};
  const held = new Promise<void>((resolve) => {
    letGo = resolve;
  });
  let waiting = false;
  s.intercept((address, method) => {
    if (method !== "PUT" || !address.includes("/originals/")) return undefined;
    waiting = true;
    return held.then(() => undefined as never);
  });
  await act(async () => {
    await s.photos.removeAlbum(s.album(url));
  });
  await vi.waitFor(() => expect(waiting).toBe(true));
  await view.unmount();
  const leaving = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(leaving);
  expect(leaving.defaultPrevented).toBe(true);
  letGo();
  await s.access.idle();
  expect(await s.open(0)).toEqual([]);
  expect(await s.open(1)).toEqual([]);
  const later = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(later);
  expect(later.defaultPrevented).toBe(false);
});

it("reports what a closed session left, and takes it up the next time Photos opens", async () => {
  const s = await setup();
  const url = await s.share("Trip", [0, 1], BOB);
  const view = await s.visit();
  let gone = false;
  s.intercept((address) =>
    gone && /\/(originals|thumbs|items)\//.test(address) ? refusal() : undefined,
  );
  await act(async () => {
    const removing = s.photos.removeAlbum(s.album(url));
    gone = true;
    await removing;
  });
  await view.unmount();
  await s.access.idle();
  // Nothing was closed, and Photos says so instead of "removed".
  expect(await s.open(0)).toEqual([keyOf(BOB)]);
  expect(messages.error).toHaveBeenCalledWith(
    expect.stringContaining("may still be open to people you removed"),
    expect.objectContaining({ duration: Number.POSITIVE_INFINITY }),
  );
  expect(saved()[0].jobs).toMatchObject([{ op: "close", target: url }]);
  gone = false;
  await s.visit();
  await s.access.idle();
  expect(await s.open(0)).toEqual([]);
  expect(await s.open(1)).toEqual([]);
  expect(saved()).toEqual([]);
});

it("keeps a photo open to those who see it in another album, and names that album", async () => {
  const s = await setup();
  const url = await s.share("Trip", [0, 1], BOB, CAROL);
  await s.share("Family", [0], BOB);
  await s.visit();
  await act(async () => {
    await s.photos.removeAlbum(s.album(url));
    await s.access.idle();
  });
  expect(await s.open(0)).toEqual([keyOf(BOB)]);
  expect(await s.open(1)).toEqual([]);
  expect(toast).toHaveBeenCalledWith(
    "1 photo stays open to the same people, because it is also in “Family”.",
    expect.anything(),
  );
});

it("closes nothing, and says so, when another album's access can't be read", async () => {
  const s = await setup();
  const url = await s.share("Trip", [0], BOB);
  const family = await s.share("Family", [0], BOB);
  await s.visit();
  s.intercept((address, method) =>
    method === "GET" && address.startsWith(family) && address.endsWith(".acl")
      ? new Response(null, { status: 500 })
      : undefined,
  );
  await act(async () => {
    await s.photos.removeAlbum(s.album(url));
    await s.access.idle();
  });
  expect(await s.open(0)).toEqual([keyOf(BOB)]);
  expect(messages.error).toHaveBeenCalledWith(
    expect.stringContaining("may still be open"),
    expect.anything(),
  );
  expect(saved()[0].jobs).toHaveLength(1);
});

it("leaves the album alone when who can open it can't be read", async () => {
  const s = await setup();
  const url = await s.share("Trip", [0, 1], BOB);
  await s.visit();
  s.intercept((address) =>
    address.startsWith(url) && address.endsWith(".acl")
      ? new Response(null, { status: 500 })
      : undefined,
  );
  await act(async () => {
    expect(await s.photos.editAlbum(url, without(s.refs[0] as string))).toBe(false);
  });
  expect((await s.io.loadAlbum(url)).album?.members).toHaveLength(2);
  expect(messages.error).toHaveBeenCalled();
});

it("does not give access back when a failed share is retried after the person was removed", async () => {
  const s = await setup();
  const url = await s.share("Trip", [0]);
  await s.give([url], BOB);
  await s.visit();
  let refuse = true;
  s.intercept((address, method) =>
    refuse && method === "PUT" && /\/(items|originals|thumbs)\/.*\.acl$/.test(address)
      ? new Response(null, { status: 500 })
      : undefined,
  );
  await s.access.add({ op: "open", target: url, refs: [s.refs[0] as string], who: [BOB] });
  const [, options] = messages.error.mock.calls.at(-1) as [string, { action: { onClick(): void } }];
  refuse = false;
  // Bob is removed from the album before the old message is used.
  const album = (await s.io.loadAlbum(url)) as unknown;
  expect(album).toBeDefined();
  await endAccess(s.reader, url, [BOB]);
  options.action.onClick();
  await s.access.idle();
  expect(await s.open(0)).toEqual([]);
  expect(saved()).toEqual([]);
});

it("closes a deleted photo, and opens it again to the same people when it is restored", async () => {
  const s = await setup();
  await s.share("Trip", [0, 1], BOB);
  await s.visit();
  const photo = s.photos.photos.find(({ ref }) => ref === s.refs[0]);
  if (!photo) throw new Error("Missing photo");
  await act(async () => {
    expect(await s.photos.moveToTrash([photo])).toBe(true);
    await s.access.idle();
  });
  expect(await s.open(0)).toEqual([]);
  expect(await s.open(1)).toEqual([keyOf(BOB)]);
  await act(async () => {
    expect(await s.photos.restore(s.photos.trash.map(({ url }) => url))).toBe(true);
    await s.access.idle();
  });
  expect(await s.open(0)).toEqual([keyOf(BOB)]);
  expect(await s.who(s.files(0)[0] as string)).toEqual([keyOf(BOB)]);
  expect(saved()).toEqual([]);
});

it("restores a photo as private when its album was unshared while it was in the trash", async () => {
  const s = await setup();
  const url = await s.share("Trip", [0, 1], BOB);
  await s.visit();
  await act(async () => {
    await s.photos.moveToTrash(s.photos.photos.filter(({ ref }) => ref === s.refs[0]));
    await s.access.idle();
    await s.photos.removeAlbum(s.album(url));
    await s.access.idle();
    await s.photos.restore(s.photos.trash.map(({ url: trashed }) => trashed));
    await s.access.idle();
  });
  expect(await s.open(0)).toEqual([]);
});

it("refuses to close one photo that a shared album still shows, and names the album", async () => {
  const s = await setup();
  await s.share("Trip", [0], BOB);
  const context = { session: s.reader, io: s.io };
  const ref = s.refs[0] as string;
  await expect(refuseIfInSharedAlbum(context, ref, BOB)).rejects.toThrow("“Trip”");
  await expect(refuseIfInSharedAlbum(context, ref, CAROL)).resolves.toBeUndefined();
  await expect(refuseIfInSharedAlbum(context, s.refs[1] as string, BOB)).resolves.toBeUndefined();
  expect(await s.open(0)).toEqual([keyOf(BOB)]);
});

it("brings a deleted album back as it was, private to the owner", async () => {
  const s = await setup();
  const url = await s.share("Trip", [1, 0]);
  await s.visit();
  const album = s.album(url);
  await act(async () => {
    await s.photos.removeAlbum(album);
  });
  expect(s.photos.albums).toEqual([]);
  await act(async () => {
    expect(await s.photos.restoreAlbum(album)).toBe(true);
  });
  expect(s.album(url)).toMatchObject({ name: "Trip", members: [s.refs[1], s.refs[0]] });
  expect(await s.who(url)).toEqual([]);
});

it("keeps showing the library when a later refresh fails, and loads it on Try again", async () => {
  const s = await setup();
  await s.visit();
  s.intercept(() => new Response(null, { status: 503 }));
  await act(async () => {
    await s.photos.refresh();
  });
  expect(s.photos.status).toBe("ready");
  expect(s.photos.photos).toHaveLength(2);
  expect(messages.error).toHaveBeenCalledWith(
    "Couldn't refresh your photos. You're seeing them as they were.",
    expect.objectContaining({ action: expect.objectContaining({ label: "Try again" }) }),
  );
});

const NOTHING_KEPT = { photos: 0, albums: [] };
const answer = (status: number, matches: (url: string, method: string) => boolean): Handler => {
  return (url, method) => (matches(url, method) ? new Response(null, { status }) : undefined);
};
const PUBLIC: Principal = { type: "public" };
const GROUP: Principal = { type: "group", id: "https://bob.example/groups/family.ttl#it" };

describe("who can open a file", () => {
  it("is an error, never nobody, when neither the rules nor the file can be read", async () => {
    const s = await setup(1);
    const [item] = s.files(0) as [string];
    await s.give([item], BOB);
    s.intercept(answer(403, () => true));
    await expect(sharedWith(s.session, item)).rejects.toThrow();
  });
  it("is nobody else on a server that offers no access rules for it", async () => {
    const s = await setup(1);
    const [item] = s.files(0) as [string];
    s.intercept((url) => (url === item ? new Response(null, { status: 200 }) : undefined));
    expect(await sharedWith(s.session, item)).toEqual([]);
  });
  it("is not reported as ended while the server still lets them in", async () => {
    const s = await setup(1);
    const [item] = s.files(0) as [string];
    await s.give([item], BOB);
    s.intercept(answer(500, (_, method) => method === "PUT"));
    await expect(endAccess(s.session, item, [BOB])).rejects.toThrow("could not be removed");
    s.intercept(undefined);
    await endAccess(s.session, item, [BOB]);
    expect(await s.who(item)).toEqual([]);
  });
});

describe("closing photos", () => {
  it("leaves a photo's files open when the photo itself was not closed after all", async () => {
    const s = await setup(1);
    const [item] = s.files(0) as [string];
    await s.give(s.files(0), BOB);
    const ref = s.refs[0] as string;
    expect(await s.run({ op: "close", target: item, refs: [ref], who: [BOB] })).toEqual({
      failed: 0,
      kept: NOTHING_KEPT,
    });
    expect(await s.open(0)).toEqual([keyOf(BOB)]);
  });
  it.each([
    ["a person", BOB],
    ["anyone with the link", PUBLIC],
    ["a group", GROUP],
  ])("opens a photo again to %s when an album that shows it was shared meanwhile", async (_, one) => {
    const s = await setup(1);
    await s.share("Trip", [0], one);
    const [item] = s.files(0) as [string];
    await endAccess(s.reader, item, [one]);
    const job = {
      op: "close",
      target: item,
      refs: [s.refs[0] as string],
      who: [one],
    } as const;
    const kept = { photos: 1, albums: ["Trip"] };
    s.intercept(answer(500, (url, method) => method === "PUT" && url.startsWith(item)));
    expect(await s.run(job)).toEqual({ failed: 1, kept });
    expect(await s.who(item)).toEqual([]);
    s.intercept(undefined);
    expect(await s.run(job)).toEqual({ failed: 0, kept });
    expect(await s.who(item)).toEqual([keyOf(one)]);
    expect(await s.open(0)).toEqual([keyOf(one)]);
  });
  it("counts the files that stayed open, closes the others, and closes the rest when repeated", async () => {
    const s = await setup();
    const url = await s.share("Trip", [0, 1], BOB);
    await endAccess(s.reader, url, [BOB]);
    const job = { op: "close", target: url, refs: s.refs, who: [BOB] } as const;
    const stuck = s.files(0)[1] as string;
    s.intercept(answer(500, (address, method) => method === "PUT" && address.startsWith(stuck)));
    expect(await s.run(job)).toEqual({ failed: 1, kept: NOTHING_KEPT });
    expect(await s.who(stuck)).toEqual([keyOf(BOB)]);
    expect(await s.who(s.files(0)[2] as string)).toEqual([]);
    expect(await s.open(1)).toEqual([]);
    s.intercept(undefined);
    expect(await s.run(job)).toEqual({ failed: 0, kept: NOTHING_KEPT });
    expect(await s.open(0)).toEqual([]);
  });
  it("closes nothing while the album can't be read, and everything once it is gone", async () => {
    const s = await setup();
    const url = await s.share("Trip", [0, 1], BOB);
    await endAccess(s.reader, url, [BOB]);
    // The second photo was added after the change was made, so only the album knows of it.
    const job = { op: "close", target: url, refs: [s.refs[0] as string], who: [BOB] } as const;
    const reading = (address: string, method: string) => address === url && method === "GET";
    s.intercept(answer(500, reading));
    await expect(s.run(job)).rejects.toMatchObject({ status: 500 });
    expect(await s.open(0)).toEqual([keyOf(BOB)]);
    s.intercept(answer(410, reading));
    expect(await s.run(job)).toMatchObject({ failed: 0 });
    expect(await s.open(0)).toEqual([]);
  });
  it("closes nothing while an unreadable album may still show the photos to them", async () => {
    const s = await setup();
    const url = await s.share("Trip", [0], BOB);
    const family = await s.share("Family", [0], CAROL);
    await endAccess(s.reader, url, [BOB]);
    const job = { op: "close", target: url, refs: [s.refs[0] as string], who: [BOB] } as const;
    s.intercept(answer(500, (address, method) => address === family && method === "GET"));
    await s.give([family], BOB);
    await expect(s.run(job)).rejects.toMatchObject({ status: 500 });
    expect(await s.open(0)).toEqual([keyOf(BOB), keyOf(CAROL)]);
    // Shared with Carol only, it can't be a reason to keep the photo open to Bob.
    await endAccess(s.reader, family, [BOB]);
    expect(await s.run(job)).toMatchObject({ failed: 0 });
    expect(await s.open(0)).toEqual([keyOf(CAROL)]);
  });
});

describe("opening photos", () => {
  it("opens a single photo's original and thumbnail to those who can open the photo", async () => {
    const s = await setup(1);
    const [item] = s.files(0) as [string];
    await s.give([item], BOB);
    await s.run({ op: "open", target: item, refs: [s.refs[0] as string], who: [BOB] });
    expect(await s.open(0)).toEqual([keyOf(BOB)]);
  });
  it.each([
    ["is gone (404)", 404, 0],
    ["is gone (410)", 410, 0],
    ["can't be read", 500, 1],
  ])("opens the others when one photo of the album %s", async (_, status, failed) => {
    const s = await setup();
    const url = await s.share("Trip", [0, 1]);
    await s.give([url], BOB);
    const [item] = s.files(0) as [string];
    s.intercept(answer(status, (address, method) => address === item && method === "GET"));
    expect(await s.run({ op: "open", target: url, refs: s.refs })).toMatchObject({ failed });
    expect(await s.open(0)).toEqual([]);
    expect(await s.open(1)).toEqual([keyOf(BOB)]);
  });
});

describe("photos in the trash", () => {
  const seal = { op: "seal" } as const;
  const unseal = { op: "unseal" } as const;
  it("leaves a photo open, and says so, when it can't tell whether it went to the trash", async () => {
    const s = await setup(1);
    await s.share("Trip", [0], BOB);
    const [item] = s.files(0) as [string];
    s.intercept(answer(500, (address, method) => address === item && method === "GET"));
    expect(await s.run({ ...seal, refs: s.refs })).toMatchObject({ failed: 1 });
    expect(await s.open(0)).toEqual([keyOf(BOB)]);
    expect(s.sealed.size).toBe(0);
  });
  it("remembers everyone once when closing took two tries, and lets all of them in again", async () => {
    const s = await setup(1);
    await s.give(s.files(0), BOB);
    await s.give(s.files(0), GROUP);
    const back = await s.trash(0);
    const stuck = s.files(0)[1] as string;
    s.intercept(answer(500, (address, method) => method === "PUT" && address.startsWith(stuck)));
    expect(await s.run({ ...seal, refs: s.refs })).toMatchObject({ failed: 1 });
    s.intercept(undefined);
    expect(await s.run({ ...seal, refs: s.refs })).toMatchObject({ failed: 0 });
    expect(await s.open(0)).toEqual([]);
    expect(s.sealed.get(s.refs[0] as string)).toHaveLength(2);
    await back();
    // The first try to open it again fails: who it was open to is still known for the next.
    s.intercept(answer(500, (address, method) => method === "PUT" && address.startsWith(stuck)));
    expect(await s.run({ ...unseal, refs: s.refs })).toMatchObject({ failed: 1 });
    expect(await s.who(stuck)).toEqual([]);
    s.intercept(undefined);
    expect(await s.run({ ...unseal, refs: s.refs })).toMatchObject({ failed: 0, private: 0 });
    expect((await s.open(0))?.sort()).toEqual([keyOf(BOB), keyOf(GROUP)].sort());
    expect(s.sealed.size).toBe(0);
  });
  it.each([
    ["stays private when they were taken off the album meanwhile", false],
    ["comes back to them when the album is still shared", true],
  ])("a photo sealed while its albums couldn't be read %s", async (_, still) => {
    const s = await setup(1);
    const url = await s.share("Trip", [0], BOB);
    const back = await s.trash(0);
    s.intercept(answer(500, (address, method) => address === url && method === "GET"));
    expect(await s.run({ ...seal, refs: s.refs })).toMatchObject({ failed: 0 });
    expect(await s.open(0)).toEqual([]);
    s.intercept(undefined);
    // Removed on another device, so nothing here was told.
    if (!still) await endAccess(s.reader, url, [BOB]);
    await back();
    expect(await s.run({ ...unseal, refs: s.refs })).toMatchObject({ failed: 0, private: 0 });
    expect(await s.open(0)).toEqual(still ? [keyOf(BOB)] : []);
    expect(s.sealed.size).toBe(0);
  });
  it("restores nothing to anyone while a shared album can't be read", async () => {
    const s = await setup(1);
    const url = await s.share("Trip", [0], BOB);
    const back = await s.trash(0);
    await s.run({ ...seal, refs: s.refs });
    await back();
    const reading = (address: string, method: string) => address === url && method === "GET";
    s.intercept(answer(500, reading));
    await expect(s.run({ ...unseal, refs: s.refs })).rejects.toMatchObject({ status: 500 });
    expect(await s.open(0)).toEqual([]);
    expect(s.sealed.size).toBe(1);
  });
  it("counts a photo that comes back private although its album is shared", async () => {
    const s = await setup(1);
    await s.share("Trip", [0], BOB);
    const back = await s.trash(0);
    await s.run({ ...seal, refs: s.refs });
    // Signing out forgets who could open it.
    s.sealed.clear();
    await back();
    expect(await s.run({ ...unseal, refs: s.refs })).toMatchObject({ failed: 0, private: 1 });
    expect(await s.open(0)).toEqual([]);
  });
});
