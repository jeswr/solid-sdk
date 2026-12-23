// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it, vi } from "vitest";
import { createMediaCache } from "../src/apps/photos/lib/browser/media-cache";
import {
  changeAccess,
  existingAccess,
  PhotoSharingAdapter,
  photoFiles,
} from "../src/apps/photos/lib/data/photo-access";
import { opensAtOnce, readSharedPhotos } from "../src/apps/photos/lib/data/shared-library";
import { isSharedLink, photosFolder } from "../src/apps/photos/lib/data/shared-link";
import { photoStorage } from "../src/apps/photos/lib/model/io";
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
    const failed = await changeAccess(
      ["a", "b"],
      [{ type: "person", webId: CAROL, view: true }],
      () => adapter,
      progress,
    );
    expect(failed).toEqual([]);
    expect(writes).toEqual([`b ${CAROL} viewer`]);
    expect(progress).toHaveBeenLastCalledWith(2);
  });
  it("reports what failed and finishes the rest", async () => {
    const { adapter, writes } = access({}, new Set(["b"]));
    expect(
      await changeAccess(["a", "b", "c"], [{ type: "link", view: true }], () => adapter),
    ).toEqual(["b"]);
    expect(writes).toEqual(["a link", "c link"]);
  });
  it("copies the album's people and link, but not its owner", () => {
    expect(
      existingAccess({
        people: [person("https://me.example/#me", "owner"), person(CAROL, "editor")],
        general: { mode: "link", role: "viewer" },
      } as never),
    ).toEqual([
      { type: "person", webId: CAROL, view: true },
      { type: "link", view: true },
    ]);
  });
  it("changes the photos only after the album itself was changed", async () => {
    const { adapter, writes } = access({});
    const onChange = vi.fn();
    const sharing = new PhotoSharingAdapter(ALBUM, adapter, async () => new Map(), onChange);
    await sharing.setPerson(ALBUM, CAROL, "viewer");
    expect(writes).toHaveLength(1);
    expect(onChange).toHaveBeenCalledWith({ type: "person", webId: CAROL, view: true });
    onChange.mockClear();
    adapter.setPerson = async () => {
      throw new Error("refused");
    };
    await expect(sharing.setPerson(ALBUM, CAROL, null)).rejects.toThrow("refused");
    await expect(sharing.setPerson(ALBUM, CAROL, "editor")).rejects.toThrow();
    await expect(sharing.setGeneral(ITEM, { mode: "restricted" })).rejects.toThrow();
    expect(onChange).not.toHaveBeenCalled();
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
});
