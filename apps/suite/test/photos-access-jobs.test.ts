// AUTHORED-BY Claude Opus 5.6
// Who can open photos after a change to an album, driven through Photos' own state and a real
// (in-memory) pod: every expectation reads the pod's access rules, never what Photos says.
import { addGrant } from "@jeswr/pod-access/roles";
import { toast } from "@jeswr/suite-ui";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { refuseIfInSharedAlbum } from "../src/apps/photos/components/share-photos";
import { keyOf, type Principal, sharedWith } from "../src/apps/photos/lib/data/access";
import { changeMembers, createAlbum, type StoredAlbum } from "../src/apps/photos/lib/data/albums";
import { photoDataStorage } from "../src/apps/photos/lib/data/storage";
import { uploadFiles } from "../src/apps/photos/lib/data/upload";
import { accessRunner } from "../src/apps/photos/state/access-runner";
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
  const { endAccess } = await import("../src/apps/photos/lib/data/access");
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
