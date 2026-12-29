// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import type { Photo } from "@jeswr/solid-photos";
import { describe, expect, it, vi } from "vitest";
import * as exif from "../src/apps/photos/lib/browser/file-orientation";
import {
  clearMediaCaches,
  createMediaCache,
  mediaCache,
} from "../src/apps/photos/lib/browser/media-cache";
import {
  giveAccess,
  libraryFiles,
  PhotoSharingAdapter,
  photoFiles,
} from "../src/apps/photos/lib/data/photo-access";
import {
  anonymousFetch,
  opensAtOnce,
  READ_ONLY,
  readSharedPhotos,
} from "../src/apps/photos/lib/data/shared-library";
import { isSharedLink, photosFolder } from "../src/apps/photos/lib/data/shared-link";
import {
  PhotoIoError,
  PrivateDestinationError,
  photoStorage,
} from "../src/apps/photos/lib/model/io";
import type { SharingAdapter, SharingState } from "../src/shell/share/types";
import { mockPod } from "./photos/pod";

const ROOT = "https://carol.example/pod/photos/";
const ITEM = `${ROOT}items/one.ttl`;
const ALBUM = `${ROOT}albums/trip.ttl`;
const CAROL = "https://carol.example/profile#me";

describe("the files that a share opens", () => {
  it("are the photo's own document, original and thumbnail", () => {
    expect(
      photoFiles(ROOT, ITEM, {
        contentUrl: `${ROOT}originals/one.webm`,
        thumbnailUrl: `${ROOT}thumbs/one.webp`,
      }),
    ).toEqual([ITEM, `${ROOT}originals/one.webm`, `${ROOT}thumbs/one.webp`]);
  });
  it("are found by name, also for a photo whose document can't be read", () => {
    const files = libraryFiles(ROOT, [
      ITEM,
      `${ROOT}originals/one.mov`,
      `${ROOT}originals/one.svg`,
      `${ROOT}originals/one-more.jpg`,
      `${ROOT}thumbs/one.webp`,
    ]);
    expect(files(ITEM)).toEqual([ITEM, `${ROOT}originals/one.mov`, `${ROOT}thumbs/one.webp`]);
    expect(files(`${ROOT}items/gone.ttl`)).toEqual([]);
    expect(files(`${ROOT}albums/one.ttl`)).toEqual([]);
  });
  it("never include a file that the document only claims", () => {
    expect(
      photoFiles(ROOT, ITEM, {
        contentUrl: `${ROOT}originals/two.jpg`,
        thumbnailUrl: "https://carol.example/pod/private/diary.webp",
      }),
    ).toEqual([ITEM]);
    expect(
      photoFiles(ROOT, "https://carol.example/pod/private/x.ttl", { contentUrl: ROOT }),
    ).toEqual([]);
  });
});

function access(initial: Record<string, SharingState>, broken = new Set<string>()) {
  const state = structuredClone(initial);
  const writes: string[] = [];
  const adapter: SharingAdapter = {
    load: async (url) => {
      if (broken.has(url)) throw new Error("offline");
      return structuredClone(
        state[url] ?? { canManage: true, people: [], general: { mode: "restricted" } },
      );
    },
    setPerson: async (url, webId, role) => {
      writes.push(`${url} ${webId} ${role}`);
    },
    setGeneral: async (url, general) => {
      writes.push(`${url} ${general.mode}`);
    },
  };
  return { adapter, writes, broken };
}
const person = (webId: string, role: "owner" | "editor" | "viewer") => ({ webId, role });

describe("repeating a share on the photos", () => {
  it("leaves a file that already has the access alone, so a wider role is not narrowed", async () => {
    const { adapter, writes } = access({
      a: { people: [person(CAROL, "editor")], general: { mode: "restricted" } },
    } as never);
    const progress = vi.fn();
    const failed = await giveAccess(
      ["a", "b"],
      [{ type: "person", webId: CAROL }],
      () => adapter,
      progress,
    );
    expect(failed).toEqual([]);
    expect(writes).toEqual([`b ${CAROL} viewer`]);
    expect(progress).toHaveBeenLastCalledWith(2);
  });
  it("reports what failed and finishes the rest", async () => {
    const { adapter, writes } = access({}, new Set(["b"]));
    expect(await giveAccess(["a", "b", "c"], [{ type: "link" }], () => adapter)).toEqual(["b"]);
    expect(writes).toEqual(["a link", "c link"]);
  });
  it("hands over the change to an album's own rules, and nothing wider than viewing", async () => {
    const { adapter, writes } = access({});
    const changes: unknown[] = [];
    const sharing = new PhotoSharingAdapter(
      ALBUM,
      adapter,
      async () => new Map(),
      async (change, write) => {
        changes.push(change, writes.length);
        await write();
      },
    );
    await sharing.setPerson(ALBUM, CAROL, "viewer");
    await sharing.setGeneral(ALBUM, { mode: "restricted" });
    expect(changes).toEqual([
      { type: "person", webId: CAROL, view: true },
      0,
      { type: "link", view: false },
      1,
    ]);
    expect(writes).toHaveLength(2);
    await expect(sharing.setPerson(ALBUM, CAROL, "editor")).rejects.toThrow();
    await expect(sharing.setGeneral(ITEM, { mode: "restricted" })).rejects.toThrow();
    expect(changes).toHaveLength(4);
  });
});

describe("the share dialog's view of a photo or an album", () => {
  const sharing = (state: Partial<SharingState>, names = new Map<string, string>()) => {
    const { adapter, writes } = access({
      [ALBUM]: { canManage: true, people: [], general: { mode: "restricted" }, ...state },
    });
    const follow = vi.fn(async (_: unknown, write: () => Promise<void>) => write());
    return {
      writes,
      follow,
      sharing: new PhotoSharingAdapter(ALBUM, adapter, async () => names, follow),
    };
  };
  const signal = new AbortController().signal;
  it("names people from the address book, but keeps a name that the rules already give", async () => {
    const dan = "https://dan.example/#me";
    const eve = "https://eve.example/#me";
    const { sharing: dialog } = sharing(
      {
        people: [
          person(CAROL, "viewer"),
          { ...person(dan, "viewer"), name: "Dan" },
          person(eve, "viewer"),
        ],
      },
      new Map([
        [CAROL, "Carol"],
        [dan, "Someone else"],
      ]),
    );
    expect((await dialog.load(ALBUM, signal)).people).toEqual([
      { webId: CAROL, role: "viewer", name: "Carol" },
      { webId: dan, role: "viewer", name: "Dan" },
      { webId: eve, role: "viewer" },
    ]);
    await expect(dialog.load(ITEM, signal)).rejects.toMatchObject({ code: "unsupported" });
  });
  it.each([
    ["a link that lets anyone edit", { mode: "link", role: "editor" }],
    ["a kind of access that Photos doesn't offer", { mode: "authenticated", role: "viewer" }],
  ])("refuses %s before anything is written", async (_, general) => {
    const { sharing: dialog, writes, follow } = sharing({});
    await expect(
      dialog.setGeneral(ALBUM, general as SharingState["general"]),
    ).rejects.toMatchObject({ code: "unsupported" });
    expect(follow).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  });
});

describe("a shared link", () => {
  it.each([
    [ALBUM, "albums", ROOT],
    [ITEM, "items", ROOT],
    [`${ITEM}#it`, "items", ROOT],
    [ALBUM, "items", undefined],
    ["http://carol.example/pod/photos/albums/trip.ttl", "albums", undefined],
    ["https://a:b@carol.example/photos/albums/trip.ttl", "albums", undefined],
    ["https://carol.example/photos/albums/../../private/x.ttl", "albums", undefined],
    ["https://carol.example/photos/albums/%2e%2e/x.ttl", "albums", undefined],
    ["https://carol.example/photos/albums/trip.ttl?x=1", "albums", undefined],
    ["https://carol.example/photos/albums/trip.ttl.acl", "albums", undefined],
    ["javascript:alert(1)", "albums", undefined],
  ] as const)("%s as %s belongs to %s", (url, kind, folder) =>
    expect(photosFolder(url, kind)).toBe(folder));
  it("is not the person's own album", () => {
    expect(isSharedLink(ALBUM, "albums", "https://carol.example/pod/")).toBe(false);
    expect(isSharedLink(ALBUM, "albums", "https://me.example/")).toBe(true);
  });
  it("is read at once only on the person's own server or in the demo", () => {
    const own = { mode: "solid", storageUrl: "https://me.example/" } as const;
    expect(opensAtOnce(ALBUM, own)).toBe(false);
    expect(opensAtOnce("https://me.example/other/photos/albums/a.ttl", own)).toBe(true);
    const demo = { mode: "demo", storageUrl: "https://alice.demo.pod/" } as const;
    expect(opensAtOnce("https://carol.demo.pod/photos/albums/a.ttl", demo)).toBe(true);
    // The demo can also open a real link, but asks first like any other account.
    expect(opensAtOnce(ALBUM, demo)).toBe(false);
  });
});

async function carolsAlbum() {
  const pod = mockPod();
  const io = photoStorage(pod.fetch, "https://carol.example/pod/", {
    verifyDestination: async () => true,
  });
  const save = (id: string, contentUrl = `${ROOT}originals/${id}.jpg`) =>
    io.savePhoto(
      `${ROOT}items/${id}.ttl`,
      { name: id, contentUrl, keywords: [], exif: {} },
      { create: true },
    );
  await save("one");
  await save("two");
  await save("elsewhere", "https://tracker.example/pixel.jpg");
  await io.saveAlbum(
    ALBUM,
    {
      name: "Trip",
      members: [
        `${ROOT}items/one.ttl#it`,
        `${ROOT}items/two.ttl#it`,
        `${ROOT}items/elsewhere.ttl#it`,
        "https://tracker.example/photos/items/x.ttl#it",
      ],
    },
    { create: true },
  );
  pod.fetch.mockClear();
  return pod;
}
describe("opening someone else's album", () => {
  it("shows the photos that this person can open and counts the others", async () => {
    const pod = await carolsAlbum();
    pod.failures.set(`GET ${ROOT}items/two.ttl`, 403);
    const shared = await readSharedPhotos(ALBUM, "albums", pod.fetch, true);
    expect(shared.title).toBe("Trip");
    expect(shared.photos.map(({ name, readOnly }) => [name, readOnly])).toEqual([["one", true]]);
    expect(shared.hidden).toBe(3);
    // Nothing outside the owner's Photos folder is asked for.
    for (const [input] of pod.fetch.mock.calls) expect(String(input).startsWith(ROOT)).toBe(true);
  });
  it.each([
    [401, false, "private"],
    [403, true, "denied"],
    [404, true, "missing"],
    [500, true, "unreachable"],
  ])("says why it can't: %s, signed in %s, is %s", async (status, signedIn, reason) => {
    const pod = await carolsAlbum();
    pod.failures.set(`GET ${ALBUM}`, status);
    await expect(readSharedPhotos(ALBUM, "albums", pod.fetch, signedIn)).rejects.toMatchObject({
      reason,
    });
  });
});

describe("opening one shared photo", () => {
  const save = async (photo: Partial<Photo>) => {
    const pod = mockPod();
    const io = photoStorage(pod.fetch, "https://carol.example/pod/", {
      verifyDestination: async () => true,
    });
    await io.savePhoto(
      ITEM,
      {
        name: "One",
        contentUrl: `${ROOT}originals/one.jpg`,
        thumbnailUrl: `${ROOT}thumbs/one.webp`,
        keywords: [],
        exif: {},
        ...photo,
      },
      { create: true },
    );
    pod.fetch.mockClear();
    return pod;
  };
  it("shows it with its thumbnail, and nothing to change it with", async () => {
    const pod = await save({});
    expect(await readSharedPhotos(ITEM, "items", pod.fetch, false)).toMatchObject({
      title: "One",
      hidden: 0,
      photos: [{ ref: `${ITEM}#it`, thumbnailUrl: `${ROOT}thumbs/one.webp`, readOnly: true }],
    });
  });
  it("leaves out a thumbnail on another server, and refuses an original there", async () => {
    const elsewhere = await save({ thumbnailUrl: "https://tracker.example/one.webp" });
    const shared = await readSharedPhotos(ITEM, "items", elsewhere.fetch, true);
    expect(shared.photos[0]).not.toHaveProperty("thumbnailUrl");
    const hijacked = await save({ contentUrl: "https://tracker.example/one.jpg" });
    await expect(readSharedPhotos(ITEM, "items", hijacked.fetch, true)).rejects.toMatchObject({
      reason: "other",
    });
  });
  it("asks no server about an address that isn't a photo's or an album's", async () => {
    const pod = mockPod();
    for (const kind of ["items", "albums"] as const)
      await expect(
        readSharedPhotos("https://carol.example/private/x.ttl", kind, pod.fetch, true),
      ).rejects.toMatchObject({ reason: "missing" });
    expect(pod.fetch).not.toHaveBeenCalled();
  });
  it("says so when a document holds no album, and shows its description", async () => {
    const pod = await carolsAlbum();
    const io = photoStorage(pod.fetch, "https://carol.example/pod/", {
      verifyDestination: async () => true,
    });
    const other = `${ROOT}albums/other.ttl`;
    await io.saveAlbum(
      other,
      { name: "Other", description: "A week away", members: [] },
      { create: true },
    );
    expect(await readSharedPhotos(other, "albums", pod.fetch, true)).toMatchObject({
      description: "A week away",
      photos: [],
    });
    pod.files.set(ALBUM, { body: "", type: "text/turtle", etag: '"empty"' });
    await expect(readSharedPhotos(ALBUM, "albums", pod.fetch, true)).rejects.toMatchObject({
      reason: "other",
    });
  });
  it.each([
    ["Shopping list", "text/turtle"],
    ["Shopping list", "text/plain"],
  ])("says so of a file that holds no RDF at all: %s as %s", async (body, type) => {
    const pod = await carolsAlbum();
    pod.files.set(ALBUM, { body, type, etag: '"text"' });
    await expect(readSharedPhotos(ALBUM, "albums", pod.fetch, true)).rejects.toMatchObject({
      reason: "other",
    });
  });
  it("can't be written to, whatever the server would allow", async () => {
    const pod = mockPod();
    const io = photoStorage(pod.fetch, "https://carol.example/pod/", READ_ONLY);
    await expect(
      io.saveAlbum(ALBUM, { name: "Mine now", members: [] }, { create: true }),
    ).rejects.toBeInstanceOf(PrivateDestinationError);
    expect(pod.fetch).not.toHaveBeenCalled();
  });
  it("is read without the person's cookies, and follows no redirect", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());
    await anonymousFetch(ITEM, { credentials: "include", headers: { accept: "text/turtle" } });
    expect(fetch).toHaveBeenCalledWith(ITEM, {
      headers: { accept: "text/turtle" },
      credentials: "omit",
      redirect: "error",
    });
    fetch.mockRestore();
  });
});

describe("pictures kept during a visit", () => {
  const setup = (limit?: number) => {
    let made = 0;
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:${++made}`);
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const fetch = vi.fn(
      async () => new Response("0123456789", { headers: { "content-type": "image/webp" } }),
    );
    return { fetch, revoke, cache: createMediaCache({ fetch, storageUrl: ROOT }, limit) };
  };
  it("downloads a picture once, then shows it at once", async () => {
    const { cache, fetch } = setup();
    const url = `${ROOT}thumbs/one.webp`;
    const first = cache.use(url);
    const again = cache.use(url);
    expect((await first.ready).src).toBe((await again.ready).src);
    first.release();
    again.release();
    expect(cache.peek(url)?.size).toBe(10);
    expect(fetch).toHaveBeenCalledOnce();
  });
  it("reads EXIF only when the viewer needs it, once even if the grid used the same file", async () => {
    const read = vi.spyOn(exif, "fileOrientation").mockResolvedValue(6);
    try {
      const { cache, fetch } = setup();
      const url = `${ROOT}originals/one.jpg`;
      fetch.mockResolvedValueOnce(
        new Response("photo", { headers: { "content-type": "image/jpeg" } }),
      );
      const tile = cache.use(url);
      const image = await tile.ready;
      expect(image.orientation).toBeUndefined();
      expect(read).not.toHaveBeenCalled();
      tile.release();
      const viewer = cache.use(url);
      const full = await viewer.ready;
      expect(await Promise.all([full.readOrientation(), image.readOrientation()])).toEqual([6, 6]);
      expect(cache.peek(url)?.orientation).toBe(6);
      expect(read).toHaveBeenCalledOnce();
      expect(fetch).toHaveBeenCalledOnce();
      viewer.release();
      cache.clear();
    } finally {
      read.mockRestore();
    }
  });
  it("drops the oldest unused picture past the limit, never one on the screen", async () => {
    const { cache, revoke } = setup(25);
    const [a, b, c, d] = ["a", "b", "c", "d"].map((id) => `${ROOT}thumbs/${id}.webp`) as string[];
    const shown = cache.use(a as string);
    await shown.ready;
    for (const url of [b, c, d]) {
      const use = cache.use(url as string);
      await use.ready;
      use.release();
    }
    expect(cache.peek(a as string)).toBeDefined();
    expect(cache.peek(b as string)).toBeUndefined();
    expect(revoke).toHaveBeenCalled();
    cache.clear();
    expect(cache.peek(a as string)).toBeUndefined();
  });
});

describe("a picture from someone else", () => {
  it.each([
    ["image/svg+xml", false],
    ["text/html", false],
    ["image/jpeg; charset=binary", true],
    ["image/heic", true],
  ])("of type %s gets an address: %s", async (type, shown) => {
    const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:one");
    create.mockClear();
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const source = {
      fetch: async () => new Response("<svg/>", { headers: { "content-type": type } }),
      storageUrl: ROOT,
    };
    const { ready } = mediaCache(source).use(`${ROOT}originals/one.jpg`);
    await (shown
      ? expect(ready).resolves.toMatchObject({ src: "blob:one" })
      : expect(ready).rejects.toThrow());
    expect(create).toHaveBeenCalledTimes(shown ? 1 : 0);
  });
  it("is freed with everything else when Photos closes", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:shared");
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const source = {
      fetch: async () => new Response("x", { headers: { "content-type": "image/png" } }),
      storageUrl: ROOT,
    };
    await mediaCache(source).use(`${ROOT}originals/one.png`).ready;
    clearMediaCaches();
    expect(revoke).toHaveBeenCalledWith("blob:shared");
  });
});

describe("a turned photo's thumbnail", () => {
  it("is replaced against its current version, and an original never is", async () => {
    const pod = mockPod();
    const url = `${ROOT}thumbs/one.webp`;
    pod.files.set(url, { body: "old", type: "image/webp", etag: '"old"' });
    const io = photoStorage(pod.fetch, "https://carol.example/pod/", {
      verifyDestination: async () => true,
    });
    await io.replaceThumbnail(url, new Blob(["new"], { type: "image/webp" }));
    expect(pod.files.get(url)?.etag).not.toBe('"old"');
    await expect(
      io.replaceThumbnail(`${ROOT}originals/one.webp`, new Blob([], { type: "image/webp" })),
    ).rejects.toThrow(TypeError);
    const open = photoStorage(pod.fetch, "https://carol.example/pod/", {
      verifyDestination: async () => false,
    });
    await expect(
      open.replaceThumbnail(url, new Blob(["x"], { type: "image/webp" })),
    ).rejects.toThrow();
  });
  it.each([
    ["is gone", null, '"old"', PhotoIoError],
    ["has no version to replace", "old", null, TypeError],
    ["only has a weak version", "old", 'W/"old"', TypeError],
  ])("is left alone when it %s", async (_, body, etag, error) => {
    const pod = mockPod();
    const url = `${ROOT}thumbs/one.webp`;
    if (body) pod.files.set(url, { body, type: "image/webp", etag });
    const io = photoStorage(pod.fetch, "https://carol.example/pod/", {
      verifyDestination: async () => true,
    });
    await expect(
      io.replaceThumbnail(url, new Blob(["new"], { type: "image/webp" })),
    ).rejects.toBeInstanceOf(error);
    expect(pod.files.get(url)?.body ?? null).toBe(body);
    expect(pod.fetch.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);
  });
});
