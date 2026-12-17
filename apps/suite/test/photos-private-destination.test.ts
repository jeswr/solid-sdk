// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Opus 5.5
import { describe, expect, it, vi } from "vitest";
import { scenes } from "../src/apps/photos/demo/images";
import { createAlbum } from "../src/apps/photos/lib/data/albums";
import { preferenceStore, setFavourites } from "../src/apps/photos/lib/data/favourites";
import { photoDataStorage } from "../src/apps/photos/lib/data/storage";
import { takeoutFailure } from "../src/apps/photos/lib/data/takeout-import";
import { uploadFiles } from "../src/apps/photos/lib/data/upload";
import {
  type ImageEncoder,
  PrivateDestinationError,
  PrivateWriteUnconfirmedError,
} from "../src/apps/photos/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";

/** These tests exercise storage, not owner-only policy: every destination passes. */
const ownerOnly = async () => true;

const ROOT = "https://owner.demo.pod/";
const NOW = "2026-11-11T12:00:00.000Z";
const encoder: ImageEncoder = {
  dimensions: async () => ({ width: 16, height: 16 }),
  stripLocation: async (blob) => blob,
  thumbnail: async () => new Blob(["thumb"], { type: "image/webp" }),
};
function setup() {
  const pod = createDemoPod({ root: ROOT });
  const puts: string[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (init?.method === "PUT" && !String(input).endsWith("/")) puts.push(String(input));
    return pod.fetch(input, init);
  };
  return { io: photoDataStorage(fetch, ROOT, { verifyDestination: ownerOnly }), puts };
}
const files = [
  { name: "a.webm", original: new Blob(["a"], { type: "video/webm" }) },
  { name: "b.webm", original: new Blob(["b"], { type: "video/webm" }) },
];
let next = 0;
const photo = {
  name: "a",
  contentUrl: `${ROOT}photos/originals/a.jpg`,
  thumbnailUrl: `${ROOT}photos/thumbs/a.webp`,
  keywords: [],
  exif: {},
};
const options = (
  verifyDestination: (container: string, flags?: { created?: boolean }) => Promise<boolean>,
  confirmWrite: (url: string, version: { etag?: string }) => Promise<boolean> = async () => true,
) => ({
  encoder,
  stripLocation: false,
  now: NOW,
  id: () => `photo-${++next}`,
  verifyDestination,
  confirmWrite,
});

describe("owner-only upload destination", () => {
  it("fails closed at runtime when the check is omitted by a caller that bypasses types", async () => {
    const { io, puts } = setup();
    await expect(uploadFiles(io, files, options(undefined as never))).rejects.toThrow(TypeError);
    await expect(
      uploadFiles(io, files, { ...options(async () => true), confirmWrite: undefined as never }),
    ).rejects.toThrow(TypeError);
    await expect(
      io.uploadPhotos([], encoder, NOW, async () => true, undefined as never),
    ).rejects.toThrow(TypeError);
    await expect(
      io.uploadPhotos([], encoder, NOW, undefined as never, async () => true),
    ).rejects.toThrow(TypeError);
    expect(puts).toEqual([]);
  });
  it.each([
    ["not owner-only", async () => false],
    [
      "unreadable",
      async () => {
        throw new Error("policy unreadable");
      },
    ],
  ])("refuses to write anything when the destination is %s", async (_name, verify) => {
    const { io, puts } = setup();
    const results = await uploadFiles(io, files, options(verify));
    expect(results.map((result) => result.ok)).toEqual([false, false]);
    for (const result of results)
      expect(!result.ok && result.error).toBeInstanceOf(PrivateDestinationError);
    expect(puts).toEqual([]);
  });
  it("uploads once every container is verified, re-checking for each file of a batch (N7)", async () => {
    const { io, puts } = setup();
    const verify = vi.fn(async (_container: string) => true);
    const results = await uploadFiles(io, files, options(verify));
    expect(results.every((result) => result.ok)).toBe(true);
    expect(puts.length).toBe(6);
    const containers = [
      `${ROOT}photos/`,
      `${ROOT}photos/items/`,
      `${ROOT}photos/originals/`,
      `${ROOT}photos/thumbs/`,
    ];
    expect(verify.mock.calls.map(([container]) => container).sort()).toEqual(
      [...containers, ...containers].sort(),
    );
  });
  it("tells the check which containers this upload has just created (N9)", async () => {
    const { io } = setup();
    const verify = vi.fn(async (_container: string, _options?: { created?: boolean }) => true);
    await uploadFiles(io, files, options(verify));
    const created = verify.mock.calls.map(([container, flags]) => [container, flags?.created]);
    // The first file creates the Photos folder and its three folders; the second finds them.
    expect(created.slice(0, 4)).toEqual(
      ["", "originals/", "thumbs/", "items/"].map((path) => [`${ROOT}photos/${path}`, true]),
    );
    expect(created.slice(4).every(([, flag]) => flag === false)).toBe(true);
  });
  it("keeps a just-created folder eligible for owner-only setup when its setup fails", async () => {
    const { io, puts } = setup();
    const seen: [string, boolean | undefined][] = [];
    let sealing = false;
    const verify = async (container: string, flags?: { created?: boolean }) => {
      seen.push([container, flags?.created]);
      return sealing;
    };
    const input = [files[0] as (typeof files)[number]];
    expect((await uploadFiles(io, input, options(verify)))[0]?.ok).toBe(false);
    sealing = true;
    expect((await uploadFiles(io, input, options(verify)))[0]?.ok).toBe(true);
    // The failed setup did not use up the folder's one chance: the retry still says created.
    expect(seen[0]).toEqual([`${ROOT}photos/`, true]);
    expect(seen[1]).toEqual([`${ROOT}photos/`, true]);
    expect(seen.slice(2).every(([, flag]) => flag === true)).toBe(true);
    expect(puts.length).toBe(3);
  });
  it("requires the check for every Photos writer, even for callers that bypass types", () => {
    expect(() => photoDataStorage(fetch, ROOT, undefined as never)).toThrow(TypeError);
    expect(() => photoDataStorage(fetch, ROOT, {} as never)).toThrow(TypeError);
    expect(() => preferenceStore(fetch, ROOT, undefined as never)).toThrow(TypeError);
  });
  it("does not remember a refusal and can upload after the destination is made private", async () => {
    const { io, puts } = setup();
    let private_ = false;
    const verify = async () => private_;
    const batch = options(verify);
    const input = [files[0] as (typeof files)[number]];
    expect((await uploadFiles(io, input, { ...batch, id: () => "retry" }))[0]?.ok).toBe(false);
    private_ = true;
    expect((await uploadFiles(io, input, { ...batch, id: () => "retry" }))[0]?.ok).toBe(true);
    expect(puts.length).toBe(3);
  });
  it("shows the designed refusal text to the person, without a recommendation to lower privacy", () => {
    const error = new PrivateDestinationError();
    expect(takeoutFailure(error, "video/mp4", true)).toEqual({
      kind: "photo",
      reason: error.message,
    });
    expect(error.message).not.toMatch(/turn off|disable/iu);
  });
});

describe("after-write confirmation of uploads", () => {
  it("confirms each stored resource against the ETag its write returned", async () => {
    const { io } = setup();
    const confirm = vi.fn(async (_url: string, _version: { etag?: string }) => true);
    const [result] = await uploadFiles(
      io,
      [files[0] as never],
      options(async () => true, confirm),
    );
    expect(result?.ok).toBe(true);
    const urls = confirm.mock.calls.map(([url]) => url);
    expect(urls).toHaveLength(3);
    expect(urls[0]).toMatch(/photos\/items\/.+\.ttl$/u);
    expect(urls[1]).toMatch(/photos\/originals\/.+\.webm$/u);
    expect(urls[2]).toMatch(/photos\/thumbs\/.+\.webp$/u);
    for (const [url, version] of confirm.mock.calls) {
      const head = await io.read(url).catch(() => undefined);
      if (head) expect(version.etag).toBe(head.etag);
    }
  });
  it.each([
    ["refused", async () => false],
    [
      "unreadable",
      async () => {
        throw new Error("policy unreadable");
      },
    ],
  ])("removes everything the upload wrote when confirmation is %s, and never reports success", async (_name, confirm) => {
    const { io } = setup();
    const confirmWrite = vi.fn(confirm);
    const [result] = await uploadFiles(
      io,
      [files[0] as never],
      options(async () => true, confirmWrite),
    );
    expect(result?.ok).toBe(false);
    const error = !result?.ok && result?.error;
    expect(error).toBeInstanceOf(PrivateWriteUnconfirmedError);
    expect((error as PrivateWriteUnconfirmedError).removed).toBe(true);
    expect((error as Error).message).not.toMatch(/turn off|disable|https?:/iu);
    for (const folder of ["items/", "originals/", "thumbs/"])
      expect(await io.list(`${io.root}${folder}`)).toEqual([]);
  });
  it("confirms a retry after a refusal whose cleanup failed, before reporting it uploaded", async () => {
    const pod = createDemoPod({ root: ROOT });
    const fetch: typeof globalThis.fetch = async (input, init) =>
      init?.method === "DELETE" ? new Response(null, { status: 403 }) : pod.fetch(input, init);
    const io = photoDataStorage(fetch, ROOT, { verifyDestination: ownerOnly });
    let allowed = false;
    const confirmWrite = vi.fn(async () => allowed);
    const batch = { ...options(async () => true, confirmWrite), id: () => "stuck" };
    const input = [files[0] as (typeof files)[number]];
    const [first] = await uploadFiles(io, input, batch);
    const error = !first?.ok && first?.error;
    expect(error).toBeInstanceOf(PrivateWriteUnconfirmedError);
    expect((error as PrivateWriteUnconfirmedError).removed).toBe(false);
    // Retrying while the stored upload still cannot be confirmed must not report success.
    confirmWrite.mockClear();
    const [second] = await uploadFiles(io, input, batch);
    expect(second?.ok).toBe(false);
    expect(!second?.ok && second?.error).toBeInstanceOf(PrivateWriteUnconfirmedError);
    expect(confirmWrite).toHaveBeenCalled();
    // Once confirmation passes, the reconciled upload counts, checked against its stored versions.
    allowed = true;
    confirmWrite.mockClear();
    const [third] = await uploadFiles(io, input, batch);
    expect(third?.ok).toBe(true);
    const confirmed = confirmWrite.mock.calls as unknown as [string, { etag?: string }][];
    expect(confirmed.map(([url]) => url.replace(/\/[^/]+$/u, "/"))).toEqual([
      `${ROOT}photos/items/`,
      `${ROOT}photos/originals/`,
      `${ROOT}photos/thumbs/`,
    ]);
    for (const [, version] of confirmed) expect(version.etag).toMatch(/^"/u);
  });
  it("removes a reconciled upload whose confirmation is refused when cleanup works", async () => {
    const pod = createDemoPod({ root: ROOT });
    let denyDelete = true;
    const fetch: typeof globalThis.fetch = async (input, init) =>
      init?.method === "DELETE" && denyDelete
        ? new Response(null, { status: 403 })
        : pod.fetch(input, init);
    const io = photoDataStorage(fetch, ROOT, { verifyDestination: ownerOnly });
    const batch = {
      ...options(
        async () => true,
        async () => false,
      ),
      id: () => "stuck",
    };
    const input = [files[0] as (typeof files)[number]];
    expect((await uploadFiles(io, input, batch))[0]?.ok).toBe(false);
    denyDelete = false;
    const [retry] = await uploadFiles(io, input, batch);
    const error = !retry?.ok && retry?.error;
    expect(error).toBeInstanceOf(PrivateWriteUnconfirmedError);
    expect((error as PrivateWriteUnconfirmedError).removed).toBe(true);
    for (const folder of ["items/", "originals/", "thumbs/"])
      expect(await io.list(`${io.root}${folder}`)).toEqual([]);
    expect(io.uploads.has("stuck")).toBe(false);
  });
  it("keeps a reconciled upload for retry when its confirmation fails unexpectedly", async () => {
    const pod = createDemoPod({ root: ROOT });
    const fetch: typeof globalThis.fetch = async (input, init) =>
      init?.method === "DELETE" ? new Response(null, { status: 403 }) : pod.fetch(input, init);
    const io = photoDataStorage(fetch, ROOT, { verifyDestination: ownerOnly });
    const batch = {
      ...options(
        async () => true,
        async () => false,
      ),
      id: () => "stuck",
    };
    const input = [files[0] as (typeof files)[number]];
    expect((await uploadFiles(io, input, batch))[0]?.ok).toBe(false);
    const unexpected = new Error("confirmation crashed");
    const confirm = vi.spyOn(io, "confirmUploaded").mockRejectedValueOnce(unexpected);
    const [retry] = await uploadFiles(io, input, batch);
    expect(confirm).toHaveBeenCalledTimes(1);
    // Never reported as uploaded, nor as a privacy refusal: the write's own failure stands.
    expect(retry?.ok).toBe(false);
    const error = !retry?.ok && retry?.error;
    expect(error).not.toBe(unexpected);
    expect(error).toMatchObject({ status: 412 });
    expect(error).not.toBeInstanceOf(PrivateDestinationError);
    // What it wrote is kept for a later retry to confirm.
    expect(io.uploads.has("stuck")).toBe(true);
    for (const folder of ["items/", "originals/", "thumbs/"])
      expect(await io.list(`${io.root}${folder}`)).toHaveLength(1);
  });
  it.each([
    ["no", null],
    ["a weak", 'W/"1"'],
  ])("never deletes an unconfirmed item stored with %s ETag unconditionally", async (_name, etag) => {
    const pod = createDemoPod({ root: ROOT });
    const deletes: string[] = [];
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const response = await pod.fetch(input, init);
      if (init?.method === "DELETE") deletes.push(String(input));
      if (init?.method !== "PUT" || !String(input).startsWith(`${ROOT}photos/items/`))
        return response;
      // The item's write answers without a strong validator to delete against.
      const headers = new Headers(response.headers);
      if (etag === null) headers.delete("etag");
      else headers.set("etag", etag);
      return new Response(null, { status: response.status, headers });
    };
    const io = photoDataStorage(fetch, ROOT, { verifyDestination: ownerOnly });
    const confirmWrite = vi.fn(async () => false);
    const [result] = await uploadFiles(
      io,
      [files[0] as never],
      options(async () => true, confirmWrite),
    );
    const error = !result?.ok && result?.error;
    expect(error).toBeInstanceOf(PrivateWriteUnconfirmedError);
    expect((error as PrivateWriteUnconfirmedError).removed).toBe(false);
    // Checked without a version it cannot name, and left in place rather than deleted blindly.
    expect(confirmWrite.mock.calls[0]).toEqual([expect.stringContaining("/items/"), {}]);
    expect(deletes.some((url) => url.includes("/items/"))).toBe(false);
    expect(await io.list(`${io.root}items/`)).toHaveLength(1);
    // The binaries it could name were removed conditionally.
    expect(await io.list(`${io.root}originals/`)).toEqual([]);
    expect(await io.list(`${io.root}thumbs/`)).toEqual([]);
  });
  it("refuses at the second resource without confirming the rest", async () => {
    const { io } = setup();
    const confirmWrite = vi.fn(async (url: string) => !url.includes("/originals/"));
    const [result] = await uploadFiles(
      io,
      [files[0] as never],
      options(async () => true, confirmWrite),
    );
    expect(!result?.ok && result?.error).toBeInstanceOf(PrivateWriteUnconfirmedError);
    expect(confirmWrite).toHaveBeenCalledTimes(2);
    expect(await io.list(`${io.root}items/`)).toEqual([]);
  });
});

describe("one read of each upload (cs81 / F4)", () => {
  it("writes the prepared bytes without reading or preparing the file a second time", async () => {
    const { io } = setup();
    const [scene] = scenes[0];
    const original = new Blob([Uint8Array.from(atob(scene), (c) => c.charCodeAt(0))], {
      type: "image/png",
    });
    const read = vi.spyOn(original, "arrayBuffer");
    const dimensions = vi.spyOn(encoder, "dimensions");
    const [result] = await uploadFiles(
      io,
      [{ name: "a.png", original }],
      options(async () => true),
    );
    expect(result?.ok).toBe(true);
    expect(read).toHaveBeenCalledTimes(1);
    expect(dimensions).toHaveBeenCalledTimes(1);
    dimensions.mockRestore();
  });
});

describe("owner-only checks on other Photos writes (N8)", () => {
  function guarded(allow: boolean) {
    const pod = createDemoPod({ root: ROOT });
    const writes: string[] = [];
    const fetch: typeof globalThis.fetch = async (input, init) => {
      if (init?.method === "PUT" && !String(input).endsWith("/")) writes.push(String(input));
      return pod.fetch(input, init);
    };
    const verify = vi.fn(async (_container: string, _flags?: { created?: boolean }) => allow);
    return {
      io: photoDataStorage(fetch, ROOT, { verifyDestination: verify }),
      fetch,
      writes,
      verify,
    };
  }
  it("refuses album, keyword and trash writes into a container not shown owner-only", async () => {
    const { io, writes, verify } = guarded(false);
    await expect(createAlbum(io, "Holiday", NOW)).rejects.toBeInstanceOf(PrivateDestinationError);
    await expect(
      io.savePhoto(`${ROOT}photos/items/a.ttl`, photo, { create: true }),
    ).rejects.toBeInstanceOf(PrivateDestinationError);
    expect(writes).toEqual([]);
    const containers = verify.mock.calls.map(([container]) => container);
    expect(containers).toEqual([`${ROOT}photos/albums/`, `${ROOT}photos/items/`]);
    // The album folder was just created by this client, so its access may be set up.
    expect(verify.mock.calls[0]?.[1]).toEqual({ created: true });
  });
  it("writes once the container is shown owner-only", async () => {
    const { io, writes } = guarded(true);
    const album = await createAlbum(io, "Holiday", NOW);
    expect(writes).toEqual([album.url]);
  });
  it("refuses a favourites write when the Photos folder is not shown owner-only", async () => {
    const { fetch, writes } = guarded(false);
    const store = preferenceStore(fetch, ROOT, async () => false);
    await expect(
      setFavourites(store, [`${ROOT}photos/items/a.ttl#it`], true),
    ).rejects.toBeInstanceOf(PrivateDestinationError);
    expect(writes).toEqual([]);
    const allowed = preferenceStore(fetch, ROOT, async () => true);
    await setFavourites(allowed, [`${ROOT}photos/items/a.ttl#it`], true);
    expect(writes).toEqual([`${ROOT}photos/preferences.json`]);
  });
});

describe("recent owner-only results across per-file uploads (N12)", () => {
  it("reuses a positive result within the window, re-checks after it, and never keeps a refusal", async () => {
    const { rememberVerifiedDestinations } = await import(
      "../src/apps/photos/lib/data/private-destination"
    );
    let clock = 0;
    let answer: boolean | Error = true;
    const verify = vi.fn(async () => {
      if (answer instanceof Error) throw answer;
      return answer;
    });
    const guard = rememberVerifiedDestinations(verify, 1000, () => clock);
    const container = `${ROOT}photos/originals/`;
    expect(await guard(container)).toBe(true);
    expect(await guard(container)).toBe(true);
    expect(verify).toHaveBeenCalledTimes(1);
    clock = 1000;
    answer = false;
    expect(await guard(container)).toBe(false);
    expect(await guard(container)).toBe(false);
    expect(verify).toHaveBeenCalledTimes(3);
    answer = new Error("offline");
    await expect(guard(container)).rejects.toThrow("offline");
    answer = true;
    expect(await guard(container)).toBe(true);
    expect(verify).toHaveBeenCalledTimes(5);
    // A container this client has just created is always checked, so access can be set up.
    expect(await guard(container, { created: true })).toBe(true);
    expect(verify).toHaveBeenCalledTimes(6);
    expect(verify).toHaveBeenLastCalledWith(container, { created: true });
  });
});

describe("pre-set access of each new document (sst-88cf)", () => {
  function preset(allow: (url: string) => boolean | Promise<boolean>) {
    const pod = createDemoPod({ root: ROOT });
    const writes: string[] = [];
    const fetch: typeof globalThis.fetch = async (input, init) => {
      if (init?.method === "PUT" && !String(input).endsWith("/")) writes.push(String(input));
      return pod.fetch(input, init);
    };
    const checked = vi.fn(async (url: string) => allow(url));
    const io = photoDataStorage(fetch, ROOT, {
      verifyDestination: ownerOnly,
      verifyNewDocument: checked,
    });
    return { io, fetch, writes, checked };
  }
  it("checks the original, thumbnail and item of each upload before writing any of them", async () => {
    const { io, writes, checked } = preset(() => true);
    const results = await uploadFiles(io, files, options(ownerOnly));
    expect(results.every((result) => result.ok)).toBe(true);
    expect(checked).toHaveBeenCalledTimes(6);
    expect(new Set(checked.mock.calls.map(([url]) => url))).toEqual(new Set(writes));
  });
  it.each([
    ["admits someone else", async () => false],
    [
      "cannot be read",
      async () => {
        throw new Error("unreadable");
      },
    ],
  ])("refuses an upload when a pre-set access document %s, writing nothing", async (_, allow) => {
    const { io, writes } = preset(allow);
    const results = await uploadFiles(io, files, options(ownerOnly));
    for (const result of results)
      expect(!result.ok && result.error).toBeInstanceOf(PrivateDestinationError);
    expect(writes).toEqual([]);
  });
  it("checks a created RDF document, but not a replacement of one that exists", async () => {
    const { io, writes, checked } = preset(() => true);
    const url = `${ROOT}photos/items/a.ttl`;
    const { etag } = await io.savePhoto(url, photo, { create: true });
    expect(checked.mock.calls).toEqual([[url]]);
    await io.savePhoto(url, photo, { etag: etag as string });
    expect(checked).toHaveBeenCalledTimes(1);
    expect(writes).toEqual([url, url]);
  });
  it("refuses an album whose document has a pre-set access document that is not owner-only", async () => {
    const { io, writes } = preset(() => false);
    await expect(createAlbum(io, "Holiday", NOW)).rejects.toBeInstanceOf(PrivateDestinationError);
    expect(writes).toEqual([]);
  });
  it("checks the favourites file only when it is first created", async () => {
    const { fetch, writes } = preset(() => true);
    const refused = preferenceStore(fetch, ROOT, ownerOnly, async () => false);
    await expect(
      setFavourites(refused, [`${ROOT}photos/items/a.ttl#it`], true),
    ).rejects.toBeInstanceOf(PrivateDestinationError);
    expect(writes).toEqual([]);
    const check = vi.fn(async () => true);
    const store = preferenceStore(fetch, ROOT, ownerOnly, check);
    await setFavourites(store, [`${ROOT}photos/items/a.ttl#it`], true);
    await setFavourites(store, [`${ROOT}photos/items/b.ttl#it`], true);
    expect(check.mock.calls).toEqual([[`${ROOT}photos/preferences.json`]]);
    expect(writes).toEqual([`${ROOT}photos/preferences.json`, `${ROOT}photos/preferences.json`]);
  });
});
