// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
import { buildPhoto } from "@jeswr/solid-photos";
import { DataFactory, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import { browserEncoder, LocationStripError } from "../src/apps/photos/lib/browser/encoder";
import { createAlbum, createAlbumWriter } from "../src/apps/photos/lib/data/albums";
import { createPhotoWriter, listLibrary } from "../src/apps/photos/lib/data/library";
import { photoDataStorage } from "../src/apps/photos/lib/data/storage";
import {
  listTrash,
  purgePhoto,
  purgePhotos,
  restorePhoto,
  resumeTrash,
  trashPhoto,
} from "../src/apps/photos/lib/data/trash";
import { uploadFiles } from "../src/apps/photos/lib/data/upload";
import { buildTrash, type ImageEncoder, RestoreReceipt } from "../src/apps/photos/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { animatedPng } from "./photos/animated-png";
import { scenes } from "./photos-scenes";

/** These tests exercise storage, not owner-only policy: every destination passes. */
const ownerOnly = async () => true;

const ROOT = "https://recovery.demo.pod/";
const NOW = "2026-11-01T12:00:00.000Z";
const ACTOR = `${ROOT}profile#me`;
const png = new Blob([Uint8Array.from(atob(scenes[0][0]), (c) => c.charCodeAt(0))], {
  type: "image/png",
});
const encoder: ImageEncoder = {
  dimensions: async () => ({ width: 160, height: 100 }),
  thumbnail: async () => new Blob(["pixels"], { type: "image/webp" }),
  stripLocation: async (blob) => blob,
};
function setup() {
  const pod = createDemoPod({ root: ROOT });
  const fail = new Map<string, number>();
  const lost = new Set<string>();
  const noEtag = new Set<string>();
  const weakEtag = new Set<string>();
  const committedErrors = new Map<string, number | "network" | "timeout">();
  let afterPut: ((url: string) => Promise<void>) | undefined;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input);
    const key = `${init?.method ?? "GET"} ${url}`;
    const status = fail.get(key);
    if (status) return new Response(null, { status });
    const response = await pod.fetch(input, init);
    if (init?.method === "PUT") await afterPut?.(url);
    if (noEtag.has(key)) response.headers.delete("etag");
    if (weakEtag.has(key)) response.headers.set("etag", 'W/"weak"');
    if (lost.has(key)) throw new Error("Lost response");
    const committedError = committedErrors.get(key);
    if (committedError === "network") throw new TypeError("Network unavailable");
    if (committedError === "timeout") throw new DOMException("Timed out", "TimeoutError");
    if (committedError !== undefined) return new Response(null, { status: committedError });
    return response;
  };
  const io = photoDataStorage(fetch, ROOT, { verifyDestination: ownerOnly });
  const upload = (id = "photo", now = NOW, changes = {}) =>
    uploadFiles(io, [{ name: "photo.png", original: png, ...changes }], {
      verifyDestination: async () => true,
      confirmWrite: async () => true,
      encoder,
      stripLocation: true,
      now,
      id: () => id,
    });
  return {
    io,
    pod,
    fail,
    lost,
    noEtag,
    weakEtag,
    committedErrors,
    upload,
    afterPut: (callback: typeof afterPut) => {
      afterPut = callback;
    },
  };
}
async function photo(s: ReturnType<typeof setup>) {
  expect((await s.upload())[0]?.ok).toBe(true);
  const value = (await listLibrary(s.io)).items[0];
  if (!value) throw new Error("Missing fixture");
  return value;
}

describe("Photos recovery regressions", () => {
  it("reports a denied Web Lock for that upload without losing other results", async () => {
    const s = setup();
    const refused = new DOMException("Disabled", "SecurityError");
    const ids = ["first", "blocked", "last"];
    const request = vi.spyOn(navigator.locks, "request");
    try {
      const results = await uploadFiles(
        s.io,
        ids.map((id) => ({ name: `${id}.png`, original: png })),
        {
          encoder,
          stripLocation: false,
          now: NOW,
          id: () => ids.shift() as string,
          verifyDestination: ownerOnly,
          confirmWrite: ownerOnly,
          onProgress: (index, percent) => {
            if (index === 0 && percent === 100) request.mockRejectedValueOnce(refused);
          },
        },
      );
      expect(results).toMatchObject([
        { ok: true, id: "first" },
        { ok: false, id: "blocked", error: refused },
        { ok: true, id: "last" },
      ]);
      expect(s.pod.has(`${s.io.root}originals/blocked.png`)).toBe(false);
    } finally {
      request.mockRestore();
    }
  });
  it.each([
    "photo",
    "album",
    "album member",
    "trash",
    "unreadable",
    "incomplete",
  ])("does not remove a versioned original after a thumbnail failure if it may be needed (%s)", async (reason) => {
    const s = setup();
    const contentUrl = `${s.io.root}originals/photo.png`;
    const item = `${s.io.root}items/photo.ttl`;
    const other = { contentUrl, name: "Another photo", keywords: [], exif: {} };
    if (reason === "photo")
      await s.io.savePhoto(
        `${s.io.root}items/other.ttl`,
        { ...other, contentUrl: `${s.io.root}originals/%70hoto.png#view` },
        { create: true },
      );
    if (reason.startsWith("album"))
      await createAlbum(s.io, "Family", NOW, [reason === "album" ? contentUrl : `${item}#it`]);
    if (reason === "trash") {
      const copy = `${s.io.root}.trash/other.ttl`;
      await s.io.write(
        copy,
        buildTrash(copy, other, {
          originalUrl: `${s.io.root}items/other.ttl`,
          actor: ACTOR,
          trashedAt: NOW,
        }),
        { create: true },
      );
    }
    if (reason === "unreadable" || reason === "incomplete")
      s.fail.set(`GET ${s.io.root}albums/`, reason === "unreadable" ? 403 : 206);
    s.fail.set(`PUT ${s.io.root}thumbs/photo.webp`, 503);
    expect((await s.upload())[0]).toMatchObject({ ok: false, error: { status: 503 } });
    expect((await s.pod.fetch(contentUrl)).status).toBe(200);
  });
  it("preserves a matching pre-existing original on a privacy refusal after retry", async () => {
    const s = setup();
    const url = `${s.io.root}originals/photo.png`;
    const existing = await s.pod.fetch(url, { method: "PUT", body: png });
    expect((await s.upload())[0]).toMatchObject({ ok: false, error: { status: 412 } });
    const [retry] = await uploadFiles(s.io, [{ name: "photo.png", original: png }], {
      verifyDestination: ownerOnly,
      confirmWrite: async () => false,
      encoder,
      stripLocation: true,
      now: NOW,
      id: () => "photo",
    });
    expect((await s.pod.fetch(url)).headers.get("etag")).toBe(existing.headers.get("etag"));
    expect(retry).toMatchObject({ ok: false, error: { removed: false } });
    expect((await s.pod.fetch(`${s.io.root}items/photo.ttl`)).status).toBe(404);
    expect((await s.pod.fetch(`${s.io.root}thumbs/photo.webp`)).status).toBe(404);
  });
  it.each([
    "lost item response",
    "in an album",
    "changed item",
    "nested folder",
  ])("a privacy refusal does not destroy a photo whose removal is unsafe (%s)", async (scenario) => {
    const s = setup();
    const item = `${s.io.root}items/photo.ttl`;
    if (scenario === "lost item response") s.lost.add(`PUT ${item}`);
    if (scenario === "in an album") await createAlbum(s.io, "Holiday", NOW, [`${item}#it`]);
    if (scenario === "nested folder") await s.io.ensureContainers(["items/", "items/other/"]);
    if (scenario === "changed item") {
      s.noEtag.add(`PUT ${item}`);
      s.afterPut(async (url) => {
        if (url !== item) return;
        const other = photoDataStorage(s.pod.fetch, ROOT, { verifyDestination: ownerOnly });
        const current = await other.loadPhoto(url);
        if (!current.photo || !current.etag) throw new Error("Missing photo");
        await other.savePhoto(url, { ...current.photo, name: "New" }, { etag: current.etag });
      });
    }
    const [result] = await uploadFiles(s.io, [{ name: "photo.png", original: png }], {
      verifyDestination: ownerOnly,
      confirmWrite: async () => false,
      encoder,
      stripLocation: true,
      now: NOW,
      id: () => "photo",
    });
    expect(result).toMatchObject({ ok: false, error: { removed: false } });
    expect((await s.pod.fetch(item)).status).toBe(200);
    expect((await s.pod.fetch(`${s.io.root}originals/photo.png`)).status).toBe(200);
    expect((await s.pod.fetch(`${s.io.root}thumbs/photo.webp`)).status).toBe(200);
  });
  it.each([
    "items/photo.ttl",
    "originals/photo.png",
    "thumbs/photo.webp",
  ])("reports a refused post-delete check of %s", async (path) => {
    const s = setup();
    s.fail.set(`HEAD ${s.io.root}${path}`, 403);
    const [result] = await uploadFiles(s.io, [{ name: "photo.png", original: png }], {
      verifyDestination: ownerOnly,
      confirmWrite: async () => false,
      encoder,
      stripLocation: true,
      now: NOW,
      id: () => "photo",
    });
    expect(result).toMatchObject({ ok: false, error: { removed: false } });
  });
  it.each([
    "originals/photo.png",
    "thumbs/photo.webp",
    "items/photo.ttl",
  ])("never treats an accepted but unfinished PUT of %s as an upload", async (path) => {
    const s = setup();
    s.fail.set(`PUT ${s.io.root}${path}`, 202);
    expect((await s.upload())[0]).toMatchObject({ ok: false, error: { status: 202 } });
    expect((await s.pod.fetch(`${s.io.root}items/photo.ttl`)).status).toBe(404);
  });
  it.each([
    "items/photo.ttl",
    "originals/photo.png",
    "thumbs/photo.webp",
  ])("does not say an upload was removed on an unapplied DELETE of %s", async (path) => {
    const s = setup();
    s.fail.set(`DELETE ${s.io.root}${path}`, 204);
    const [result] = await uploadFiles(s.io, [{ name: "photo.png", original: png }], {
      verifyDestination: ownerOnly,
      confirmWrite: async () => false,
      encoder,
      stripLocation: true,
      now: NOW,
      id: () => "photo",
    });
    expect((await s.pod.fetch(`${s.io.root}${path}`)).status).toBe(200);
    expect(result).toMatchObject({ ok: false, error: { removed: false } });
  });
  it("keeps the live description when a successful Trash PUT saved nothing", async () => {
    const s = setup();
    const original = await photo(s);
    s.fail.set(`PUT ${s.io.root}.trash/move.ttl`, 204);
    const moved = await trashPhoto(s.io, original.url, "move", ACTOR, NOW);
    expect((await s.io.loadPhoto(original.url)).photo?.contentUrl).toBe(original.contentUrl);
    expect(moved.ok).toBe(false);
  });
  it("keeps the only description until the restore is readable", async () => {
    const s = setup();
    const original = await photo(s);
    const copy = `${s.io.root}.trash/move.ttl`;
    expect((await trashPhoto(s.io, original.url, "move", ACTOR, NOW)).ok).toBe(true);
    s.fail.set(`PUT ${original.url}`, 204);
    const restored = await restorePhoto(s.io, copy);
    expect(s.pod.has(copy)).toBe(true);
    expect(restored.ok).toBe(false);
    s.fail.clear();
    expect((await restorePhoto(s.io, copy)).ok).toBe(true);
    expect((await s.io.loadPhoto(original.url)).photo?.contentUrl).toBe(original.contentUrl);
  });
  it("keeps an incomplete move recoverable if the tombstone was not saved", async () => {
    const s = setup();
    const original = await photo(s);
    s.fail.set(`PUT ${original.url}`, 204);
    expect((await trashPhoto(s.io, original.url, "move", ACTOR, NOW)).ok).toBe(false);
    const [copy] = (await listTrash(s.io)).items;
    expect(copy?.status).toBe("needs-recovery");
    s.fail.clear();
    expect((await resumeTrash(s.io, copy?.url as string)).ok).toBe(true);
  });
  it("lets a photo move to Trash even when its binary version is unavailable", async () => {
    const s = setup();
    const original = await photo(s);
    s.noEtag.add(`HEAD ${original.contentUrl}`);
    expect((await trashPhoto(s.io, original.url, "move", ACTOR, NOW)).ok).toBe(true);
    const copy = `${s.io.root}.trash/move.ttl`;
    expect((await purgePhoto(s.io, copy)).ok).toBe(false);
    expect(s.pod.has(original.contentUrl)).toBe(true);
    s.noEtag.clear();
    expect((await purgePhoto(s.io, copy)).ok).toBe(true);
  });
  it.each(["original", "thumbnail"])("keeps a replacement %s made before the first purge", async (file) => {
    const s = setup();
    const original = await photo(s);
    const copy = `${s.io.root}.trash/move.ttl`;
    expect((await trashPhoto(s.io, original.url, "move", ACTOR, NOW)).ok).toBe(true);
    const replacement = file === "original" ? original.contentUrl : original.thumbnailUrl as string;
    await s.pod.fetch(replacement, { method: "PUT", body: "Another client's file" });
    const next = photoDataStorage(s.pod.fetch, ROOT, { verifyDestination: ownerOnly });
    const result = await purgePhotos(next, [copy]);
    expect(await (await s.pod.fetch(replacement)).text()).toBe("Another client's file");
    expect(result).toMatchObject({ purged: [], failures: [{ url: copy, error: { status: 412 } }] });
    expect(s.pod.has(original.contentUrl)).toBe(true);
    expect(s.pod.has(original.thumbnailUrl as string)).toBe(true);
    expect((await listTrash(next)).items[0]?.record.state).toBeUndefined();
    expect(await restorePhoto(next, copy)).toMatchObject({ ok: false, error: { status: 412 } });
    expect((await next.loadPhoto(original.url)).photo).toBeUndefined();
    expect(s.pod.has(copy)).toBe(true);
  });
  it("leaves the original in place when another photo still needs it on purge", async () => {
    const s = setup();
    const original = await photo(s);
    await s.io.savePhoto(`${s.io.root}items/other.ttl`, original, { create: true });
    expect((await trashPhoto(s.io, original.url, "move", ACTOR, NOW)).ok).toBe(true);
    const copy = `${s.io.root}.trash/move.ttl`;
    expect(await purgePhoto(s.io, copy)).toMatchObject({ ok: false });
    expect((await s.pod.fetch(original.contentUrl)).status).toBe(200);
    expect((await s.pod.fetch(copy)).status).toBe(200);
  });
  it.each([
    "original",
    "thumbnail",
  ])("keeps a replacement %s on another visit after an interrupted purge", async (file) => {
    const s = setup();
    const original = await photo(s);
    const thumb = original.thumbnailUrl as string;
    const copy = `${s.io.root}.trash/move.ttl`;
    expect((await trashPhoto(s.io, original.url, "move", ACTOR, NOW)).ok).toBe(true);
    s.fail.set(`DELETE ${thumb}`, 503);
    expect(await purgePhoto(s.io, copy)).toMatchObject({ ok: false, error: { status: 503 } });
    expect(s.pod.has(original.contentUrl)).toBe(false);
    expect(s.pod.has(thumb)).toBe(true);
    const replacement = file === "original" ? original.contentUrl : thumb;
    await s.pod.fetch(replacement, { method: "PUT", body: "Another client's file" });
    const next = photoDataStorage(s.pod.fetch, ROOT, { verifyDestination: ownerOnly });
    const result = await purgePhotos(next, [copy]);
    expect(await (await s.pod.fetch(replacement)).text()).toBe("Another client's file");
    expect(result).toMatchObject({ purged: [], failures: [{ url: copy, error: { status: 412 } }] });
    expect(s.pod.has(thumb)).toBe(true);
    expect(s.pod.has(copy)).toBe(true);
  });
  it.each([
    404, 410,
  ])("reports an unsuccessful Trash claim even when PUT answers %i", async (status) => {
    const s = setup();
    const original = await photo(s);
    const copy = `${s.io.root}.trash/move.ttl`;
    expect((await trashPhoto(s.io, original.url, "move", ACTOR, NOW)).ok).toBe(true);
    s.fail.set(`PUT ${copy}`, status);
    const result = await purgePhotos(s.io, [copy]);
    expect(result).toMatchObject({ purged: [], failures: [{ url: copy, error: { status } }] });
    expect(s.pod.has(original.contentUrl)).toBe(true);
    expect(s.pod.has(copy)).toBe(true);
  });
  it("reports a missing Trash read when its absence cannot be confirmed", async () => {
    const s = setup();
    const original = await photo(s);
    const copy = `${s.io.root}.trash/move.ttl`;
    expect((await trashPhoto(s.io, original.url, "move", ACTOR, NOW)).ok).toBe(true);
    s.fail.set(`GET ${copy}`, 404);
    s.fail.set(`HEAD ${copy}`, 403);
    expect(await purgePhotos(s.io, [copy])).toMatchObject({
      purged: [],
      failures: [{ url: copy }],
    });
    expect(s.pod.has(copy)).toBe(true);
    expect(s.pod.has(original.contentUrl)).toBe(true);
  });
  it("refuses to adopt an unknown file version from an older interrupted purge", async () => {
    const s = setup();
    const original = await photo(s);
    const copy = `${s.io.root}.trash/move.ttl`;
    expect((await trashPhoto(s.io, original.url, "move", ACTOR, NOW)).ok).toBe(true);
    const [entry] = (await listTrash(s.io)).items;
    if (!entry?.etag) throw new Error("Missing claim");
    await s.io.write(copy, buildTrash(copy, original, { ...entry.record, state: "purging" }), {
      etag: entry.etag,
    });
    const result = await purgePhotos(s.io, [copy]);
    expect(result).toMatchObject({
      purged: [],
      failures: [{ url: copy, error: { message: expect.stringContaining("file version") } }],
    });
    expect(s.pod.has(copy)).toBe(true);
    expect(s.pod.has(original.contentUrl)).toBe(true);
  });
  it.each(["both", "thumbnail", "none", "changed", "denied"])("finishes an older interruption only for the remaining files explicitly reviewed (%s)", async (scenario) => {
    const s = setup();
    const original = await photo(s);
    const copy = `${s.io.root}.trash/move.ttl`;
    expect((await trashPhoto(s.io, original.url, "move", ACTOR, NOW)).ok).toBe(true);
    const [entry] = (await listTrash(s.io)).items;
    if (!entry?.etag) throw new Error("Missing claim");
    await s.io.write(copy, buildTrash(copy, original, { ...entry.record, state: "purging" }), {
      etag: entry.etag,
    });
    const thumb = original.thumbnailUrl as string;
    if (scenario !== "both") await s.pod.fetch(original.contentUrl, { method: "DELETE" });
    if (scenario === "none") await s.pod.fetch(thumb, { method: "DELETE" });
    if (scenario === "denied") s.fail.set(`HEAD ${thumb}`, 403);
    const [listed] = (await listTrash(s.io)).items;
    if (!listed) throw new Error("Missing older record");
    const shown = new Map([[copy, listed.etag]]);
    if (scenario === "changed") await s.pod.fetch(thumb, { method: "PUT", body: "Another photo" });
    if (scenario === "denied") s.fail.clear();
    const result = await purgePhotos(s.io, [copy], undefined, shown, listed.reviewFiles);
    if (scenario === "changed" || scenario === "denied") {
      expect(result.purged).toEqual([]);
      expect(s.pod.has(thumb)).toBe(true);
      expect(s.pod.has(copy)).toBe(true);
      return;
    }
    expect(result).toEqual({ failures: [], purged: [copy] });
    expect(s.pod.has(copy)).toBe(false);
    expect(s.pod.has(original.contentUrl)).toBe(false);
    expect(s.pod.has(thumb)).toBe(false);
  });
  it.each([
    "items/photo.ttl",
    "originals/photo.png",
    "thumbs/photo.webp",
  ])("does not claim %s was removed on a missing response while it is readable", async (path) => {
    for (const code of [404, 410]) {
      const s = setup();
      const url = `${s.io.root}${path}`;
      s.fail.set(`DELETE ${url}`, code);
      const [result] = await uploadFiles(s.io, [{ name: "photo.png", original: png }], {
        verifyDestination: ownerOnly,
        confirmWrite: async () => false,
        encoder,
        stripLocation: true,
        now: NOW,
        id: () => "photo",
      });
      expect(s.pod.has(url)).toBe(true);
      expect(result).toMatchObject({ ok: false, error: { removed: false } });
    }
  });
  it.each([
    404, 410, 403,
  ])("reports an incomplete Empty Trash when another listed document returns %i", async (status) => {
    const s = setup();
    const original = await photo(s);
    const other = `${s.io.root}items/other.ttl`;
    await s.io.savePhoto(other, original, { create: true });
    expect((await trashPhoto(s.io, original.url, "move", ACTOR, NOW)).ok).toBe(true);
    const copy = `${s.io.root}.trash/move.ttl`;
    s.fail.set(`GET ${other}`, status);
    expect(await purgePhotos(s.io, [copy])).toMatchObject({
      purged: [],
      failures: [{ url: copy }],
    });
    expect(s.pod.has(original.contentUrl)).toBe(true);
    expect(s.pod.has(copy)).toBe(true);
  });
  it("checks a whole Trash selection together, without skipping another record's references", async () => {
    const s = setup();
    const copies: string[] = [];
    for (const id of ["one", "two", "three", "four", "five"]) {
      expect((await s.upload(id))[0]?.ok).toBe(true);
      const url = `${s.io.root}items/${id}.ttl`;
      expect((await trashPhoto(s.io, url, id, ACTOR, NOW)).ok).toBe(true);
      copies.push(`${s.io.root}.trash/${id}.ttl`);
    }
    const first = `${s.io.root}originals/one.png`;
    await s.io.savePhoto(
      `${s.io.root}items/live.ttl`,
      { name: "Still needed", contentUrl: first, keywords: [], exif: {} },
      { create: true },
    );
    let scans = 0;
    let progress = 0;
    const io = photoDataStorage(
      async (input, init) => {
        if (String(input) === `${s.io.root}items/` && init?.method === "GET") scans++;
        return s.pod.fetch(input, init);
      },
      ROOT,
      { verifyDestination: ownerOnly },
    );
    const { purged, failures } = await purgePhotos(io, copies, () => {
      progress++;
    });
    expect(progress).toBe(copies.length);
    expect(s.pod.has(first)).toBe(true);
    expect(failures).toMatchObject([{ url: copies[0] }]);
    expect(purged.sort()).toEqual(copies.slice(1).sort());
    // Before claiming, after claiming, and after deleting the originals.
    expect(scans).toBe(3);
  });
  it("keeps both Trash records and their shared originals even when both are selected", async () => {
    const s = setup();
    const original = await photo(s);
    expect((await trashPhoto(s.io, original.url, "first", ACTOR, NOW)).ok).toBe(true);
    const first = `${s.io.root}.trash/first.ttl`;
    const second = `${s.io.root}.trash/second.ttl`;
    const [entry] = (await listTrash(s.io)).items;
    if (!entry) throw new Error("Missing Trash copy");
    await s.io.write(second, buildTrash(second, original, entry.record), { create: true });
    const { purged, failures } = await purgePhotos(s.io, [first, second]);
    expect(purged).toEqual([]);
    expect(failures.map(({ url }) => url).sort()).toEqual([first, second]);
    expect(s.pod.has(original.contentUrl)).toBe(true);
    expect(s.pod.has(original.thumbnailUrl as string)).toBe(true);
    expect((await listTrash(s.io)).items.map(({ record }) => record.state)).toEqual([
      undefined,
      undefined,
    ]);
  });
  it.each([
    "original",
    "thumbnail",
  ])("checks that the purge claim still holds before deleting the %s", async (stage) => {
    const s = setup();
    const original = await photo(s);
    expect((await trashPhoto(s.io, original.url, "move", ACTOR, NOW)).ok).toBe(true);
    const copy = `${s.io.root}.trash/move.ttl`;
    let changed = false;
    const io = photoDataStorage(
      async (input, init) => {
        const reply = await s.pod.fetch(input, init);
        const replace =
          stage === "original"
            ? String(input) === copy && init?.method === "PUT"
            : String(input) === original.contentUrl && init?.method === "DELETE";
        if (!changed && replace) {
          changed = true;
          const [entry] = (await listTrash(s.io)).items;
          if (!entry?.etag) throw new Error("Missing claim");
          await s.io.write(
            copy,
            buildTrash(copy, original, {
              originalUrl: original.url,
              actor: ACTOR,
              trashedAt: NOW,
              state: "restoring",
            }),
            { etag: entry.etag },
          );
        }
        return reply;
      },
      ROOT,
      { verifyDestination: ownerOnly },
    );
    const outcome = await purgePhoto(io, copy);
    expect(changed).toBe(true);
    expect(outcome).toMatchObject({ ok: false, error: { status: 412 } });
    expect(s.pod.has(copy)).toBe(true);
    expect(s.pod.has(original.contentUrl)).toBe(stage === "original");
    expect(s.pod.has(original.thumbnailUrl as string)).toBe(true);
  });
  it("does not claim a different Trash version after checking references", async () => {
    const s = setup();
    const original = await photo(s);
    expect((await trashPhoto(s.io, original.url, "move", ACTOR, NOW)).ok).toBe(true);
    const copy = `${s.io.root}.trash/move.ttl`;
    const [entry] = (await listTrash(s.io)).items;
    if (!entry?.etag) throw new Error("Missing Trash copy");
    let changed = false;
    const io = photoDataStorage(
      async (input, init) => {
        if (!changed && String(input) === `${s.io.root}items/` && init?.method === "GET") {
          changed = true;
          await s.io.write(copy, buildTrash(copy, { ...original, name: "Updated" }, entry.record), {
            etag: entry.etag as string,
          });
        }
        return s.pod.fetch(input, init);
      },
      ROOT,
      { verifyDestination: ownerOnly },
    );
    expect(await purgePhoto(io, copy)).toMatchObject({ ok: false, error: { status: 412 } });
    expect(changed).toBe(true);
    expect(s.pod.has(original.contentUrl)).toBe(true);
    expect((await listTrash(s.io)).items[0]?.record.state).toBeUndefined();
  });
  it.each([
    "replaces the original",
    "publishes a reference",
  ])("leaves the binary if another writer %s during the purge claim", async (action) => {
    const s = setup();
    const original = await photo(s);
    expect((await trashPhoto(s.io, original.url, "move", ACTOR, NOW)).ok).toBe(true);
    const copy = `${s.io.root}.trash/move.ttl`;
    let changed = false;
    s.afterPut(async (url) => {
      if (url !== copy) return;
      changed = true;
      if (action === "replaces the original")
        await s.pod.fetch(original.contentUrl, { method: "PUT", body: "Replacement" });
      else await s.io.savePhoto(`${s.io.root}items/other.ttl`, original, { create: true });
    });
    const result = await purgePhoto(s.io, copy);
    expect(changed).toBe(true);
    expect(s.pod.has(original.contentUrl)).toBe(true);
    expect(result.ok).toBe(false);
    expect(s.pod.has(copy)).toBe(true);
  });
  it.each([
    "rollback",
    "failed upload",
  ])("retains a thumbnail linked by another writer during %s", async (mode) => {
    const s = setup();
    const original = `${s.io.root}originals/photo.png`;
    const thumb = `${s.io.root}thumbs/photo.webp`;
    const item = `${s.io.root}items/photo.ttl`;
    const send: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url === item && init?.method === "PUT" && mode === "failed upload")
        return new Response(null, { status: 500 });
      const response = await s.pod.fetch(input, init);
      if (url === original && init?.method === "DELETE") {
        await s.io.savePhoto(
          `${s.io.root}items/other.ttl`,
          {
            contentUrl: `${s.io.root}originals/other.png`,
            name: "Other",
            keywords: [],
            exif: {},
            thumbnailUrl: thumb,
          },
          { create: true },
        );
      }
      return response;
    };
    const io = photoDataStorage(send, ROOT, { verifyDestination: ownerOnly });
    const [result] = await uploadFiles(io, [{ name: "photo.png", original: png }], {
      encoder,
      now: NOW,
      id: () => "photo",
      verifyDestination: ownerOnly,
      stripLocation: true,
      confirmWrite: async () => false,
    });
    expect(result?.ok).toBe(false);
    expect(s.pod.has(original)).toBe(false);
    expect(s.pod.has(`${s.io.root}items/other.ttl`)).toBe(true);
    expect(s.pod.has(thumb)).toBe(true);
    if (mode === "rollback") expect(result).toMatchObject({ error: { removed: false } });
  });
  it.each([
    "originals/photo.png",
    "thumbs/photo.webp",
  ])("verifies committed %s writes after any unsuccessful HTTP response, network error or timeout", async (path) => {
    for (const outcome of [302, 400, 408, 412, 429, 500, 502, 503, "network", "timeout"] as const) {
      const s = setup();
      const url = `${s.io.root}${path}`;
      s.committedErrors.set(`PUT ${url}`, outcome);
      expect((await s.upload())[0]?.ok).toBe(false);
      expect(s.io.createdBinaries.has(url)).toBe(false);
      const before = await s.pod.fetch(url);
      expect(before.status).toBe(200);
      const bytes = await before.arrayBuffer();
      s.committedErrors.clear();
      expect((await s.upload("photo", "2026-11-02T12:00:00Z"))[0]?.ok).toBe(true);
      const after = await s.pod.fetch(url);
      expect(after.headers.get("etag")).toBe(before.headers.get("etag"));
      expect(await after.arrayBuffer()).toEqual(bytes);
      expect((await listLibrary(s.io)).items).toHaveLength(1);
      expect((await s.io.loadPhoto(`${s.io.root}items/photo.ttl`)).photo?.created).toBe(NOW);
      expect(s.io.createdBinaries.size).toBe(0);
      expect(s.io.uploads.size).toBe(0);
    }
  });
  it("retries uncommitted binary failures and keeps byte verification after a committed 502", async () => {
    for (const scenario of ["uncommitted", "unreadable", "no-etag", "changed"]) {
      const s = setup();
      const url = `${s.io.root}originals/photo.png`;
      if (scenario === "uncommitted") s.fail.set(`PUT ${url}`, 503);
      else s.committedErrors.set(`PUT ${url}`, 502);
      expect((await s.upload())[0]?.ok).toBe(false);
      s.fail.clear();
      s.committedErrors.clear();
      if (scenario === "unreadable") s.fail.set(`GET ${url}`, 500);
      if (scenario === "no-etag") s.noEtag.add(`GET ${url}`);
      if (scenario === "changed")
        await s.pod.fetch(url, { method: "PUT", body: "Another client's bytes" });
      expect((await s.upload())[0]?.ok).toBe(scenario === "uncommitted");
      if (scenario === "uncommitted") continue;
      expect((await s.pod.fetch(`${s.io.root}items/photo.ttl`)).status).toBe(404);
      expect((await s.pod.fetch(url)).status).toBe(200);
      s.fail.clear();
      s.noEtag.clear();
      expect((await s.upload())[0]?.ok).toBe(scenario !== "changed");
    }
  });
  it.each([
    "originals/photo.png",
    "thumbs/photo.webp",
  ])("resumes a successful %s PUT without a strong ETag by verifying bytes on read", async (path) => {
    for (const weak of [false, true]) {
      const s = setup();
      const url = `${s.io.root}${path}`;
      (weak ? s.weakEtag : s.noEtag).add(`PUT ${url}`);
      const failure = path.startsWith("originals")
        ? `${s.io.root}thumbs/photo.webp`
        : `${s.io.root}items/photo.ttl`;
      s.fail.set(`PUT ${failure}`, 500);
      expect((await s.upload())[0]?.ok).toBe(false);
      expect(s.io.createdBinaries.has(url)).toBe(false);
      const before = await s.pod.fetch(url);
      const bytes = await before.arrayBuffer();
      s.fail.clear();
      expect((await s.upload("photo", "2026-11-02T12:00:00Z"))[0]?.ok).toBe(true);
      const after = await s.pod.fetch(url);
      expect(after.headers.get("etag")).toBe(before.headers.get("etag"));
      expect(await after.arrayBuffer()).toEqual(bytes);
      expect((await listLibrary(s.io)).items).toHaveLength(1);
      expect(s.io.uploads.size).toBe(0);
    }
  });
  it("preserves successful unvalidated creates across unreadable or unvalidated reads, and refuses changed bytes", async () => {
    for (const scenario of ["unreadable", "no-etag", "weak-etag", "changed"]) {
      const s = setup();
      const url = `${s.io.root}originals/photo.png`;
      s.noEtag.add(`PUT ${url}`);
      s.fail.set(`PUT ${s.io.root}thumbs/photo.webp`, 500);
      expect((await s.upload())[0]?.ok).toBe(false);
      s.fail.clear();
      if (scenario === "unreadable") s.fail.set(`GET ${url}`, 500);
      if (scenario === "no-etag") s.noEtag.add(`GET ${url}`);
      if (scenario === "weak-etag") s.weakEtag.add(`GET ${url}`);
      if (scenario === "changed")
        await s.pod.fetch(url, { method: "PUT", body: "Another client's bytes" });
      expect((await s.upload())[0]?.ok).toBe(false);
      expect((await s.pod.fetch(url)).status).toBe(200);
      expect((await s.pod.fetch(`${s.io.root}items/photo.ttl`)).status).toBe(404);
      s.fail.clear();
      s.noEtag.clear();
      s.weakEtag.clear();
      expect((await s.upload())[0]?.ok).toBe(scenario !== "changed");
    }
  });
  it("uses confirmed album revisions for stale queued deletes, including read-back validators", async () => {
    for (const validator of ["strong", "missing", "weak"]) {
      const s = setup();
      const album = await createAlbum(s.io, "Before", NOW);
      const writer = createAlbumWriter(s.io);
      if (validator === "missing") s.noEtag.add(`PUT ${album.url}`);
      if (validator === "weak") s.weakEtag.add(`PUT ${album.url}`);
      const renamed = await writer.edit(album.url, (value) => ({ ...value, name: "Renamed" }));
      expect(renamed.etag).not.toBe(album.etag);
      await writer.edit(album.url, (value) => ({
        ...value,
        members: ["https://pod.example/p#it"],
      }));
      await writer.remove(album);
      expect((await s.pod.fetch(album.url)).status).toBe(404);
    }
  });
  it("rejects external album changes and starts a new ownership chain after a fresh read", async () => {
    const s = setup();
    const album = await createAlbum(s.io, "Before", NOW);
    const writer = createAlbumWriter(s.io);
    const renamed = await writer.edit(album.url, (value) => ({ ...value, name: "Renamed" }));
    await s.io.saveAlbum(
      album.url,
      { ...renamed, name: "Elsewhere" },
      { etag: renamed.etag as string },
    );
    await expect(writer.remove(album)).rejects.toMatchObject({ status: 412 });
    const latest = await s.io.loadAlbum(album.url);
    await writer.edit(album.url, (value) => ({ ...value, name: "Edited after refresh" }));
    await expect(writer.remove(album)).rejects.toMatchObject({ status: 412 });
    await writer.remove({ ...renamed, etag: latest.etag });
    expect((await s.pod.fetch(album.url)).status).toBe(404);
  });
  it("never claims an album revision without matching read-back content and a strong validator", async () => {
    for (const scenario of ["empty", "changed", "no-etag", "weak-etag"]) {
      const s = setup();
      const album = await createAlbum(s.io, "Before", NOW);
      s.noEtag.add(`PUT ${album.url}`);
      s.afterPut(async (url) => {
        if (url !== album.url) return;
        s.afterPut(undefined);
        if (scenario === "empty")
          await s.io.write(url, new Store(), { etag: (await s.io.read(url)).etag as string });
        if (scenario === "changed")
          await s.io.saveAlbum(
            url,
            { ...album, name: "Elsewhere" },
            { etag: (await s.io.read(url)).etag as string },
          );
        if (scenario === "no-etag") s.noEtag.add(`GET ${url}`);
        if (scenario === "weak-etag") s.weakEtag.add(`GET ${url}`);
      });
      const writer = createAlbumWriter(s.io);
      await expect(
        writer.edit(album.url, (value) => ({ ...value, name: "Renamed" })),
      ).rejects.toThrow();
      await expect(writer.remove(album)).rejects.toMatchObject({ status: 412 });
    }
    const s = setup();
    const url = `${s.io.root}albums/empty.ttl`;
    await s.io.write(url, new Store(), { create: true });
    await expect(createAlbumWriter(s.io).edit(url, (value) => value)).rejects.toThrow(
      "unavailable",
    );
  });
  it("refuses animated PNG stripping before any write, and preserves every original byte when stripping is off", async () => {
    const s = setup();
    const original = animatedPng();
    const options = {
      verifyDestination: async () => true,
      confirmWrite: async () => true,
      encoder: { ...encoder, stripLocation: browserEncoder.stripLocation },
      stripLocation: true,
      now: NOW,
      id: () => "animation",
    };
    const file = { name: "animation.png", original };
    const rejected = (await uploadFiles(s.io, [file], options))[0];
    expect(rejected).toMatchObject({ ok: false, error: expect.any(LocationStripError) });
    expect(s.pod.snapshot().resources).toHaveLength(0);
    expect((await uploadFiles(s.io, [file], { ...options, stripLocation: false }))[0]?.ok).toBe(
      true,
    );
    expect(await (await s.pod.fetch(`${s.io.root}originals/animation.png`)).arrayBuffer()).toEqual(
      await original.arrayBuffer(),
    );
  });
  it.each([
    "originals/photo.png",
    "thumbs/photo.webp",
  ])("reconciles a lost response for %s against cached bytes and a fresh strong ETag", async (path) => {
    const s = setup();
    const url = `${s.io.root}${path}`;
    s.lost.add(`PUT ${url}`);
    expect((await s.upload())[0]?.ok).toBe(false);
    const before = await s.pod.fetch(url);
    expect(before.status).toBe(200);
    const bytes = await before.arrayBuffer();
    s.lost.clear();
    expect((await s.upload("photo", "2026-11-02T12:00:00Z"))[0]?.ok).toBe(true);
    const saved = await s.pod.fetch(url);
    expect(await saved.arrayBuffer()).toEqual(bytes);
    expect(saved.headers.get("etag")).toBe(before.headers.get("etag"));
    expect((await listLibrary(s.io)).items).toHaveLength(1);
    expect((await s.io.loadPhoto(`${s.io.root}items/photo.ttl`)).photo?.created).toBe(NOW);
    expect(s.io.createdBinaries.size).toBe(0);
    expect(s.io.uploads.size).toBe(0);
  });
  it("can retry an ambiguous write that never committed or whose binary was removed", async () => {
    const s = setup();
    const url = `${s.io.root}originals/photo.png`;
    s.lost.add(`PUT ${url}`);
    expect((await s.upload())[0]?.ok).toBe(false);
    await s.pod.fetch(url, { method: "DELETE" });
    s.lost.clear();
    expect((await s.upload())[0]?.ok).toBe(true);
  });
  it("retains ambiguous writes across failed reads and refuses missing validators or different bytes", async () => {
    for (const scenario of ["read-failure", "missing-etag", "length", "pixels"]) {
      const s = setup();
      const url = `${s.io.root}originals/photo.png`;
      s.lost.add(`PUT ${url}`);
      expect((await s.upload())[0]?.ok).toBe(false);
      s.lost.clear();
      const bytes = new Uint8Array(await (await s.pod.fetch(url)).arrayBuffer());
      if (scenario === "read-failure") s.fail.set(`GET ${url}`, 500);
      if (scenario === "missing-etag") s.noEtag.add(`GET ${url}`);
      if (scenario === "length" || scenario === "pixels") {
        bytes[0] = (bytes[0] as number) ^ 1;
        await s.pod.fetch(url, {
          method: "PUT",
          body: scenario === "length" ? bytes.slice(1) : bytes,
        });
      }
      const result = (await s.upload())[0];
      expect(result?.ok).toBe(false);
      if (scenario === "length" || scenario === "pixels")
        expect(result).toMatchObject({ error: { status: 412 } });
      expect((await s.pod.fetch(url)).status).toBe(200);
      expect((await s.pod.fetch(`${s.io.root}items/photo.ttl`)).status).toBe(404);
      if (scenario === "read-failure" || scenario === "missing-etag") {
        s.fail.clear();
        s.noEtag.clear();
        expect((await s.upload())[0]?.ok).toBe(true);
      }
    }
  });
  it("creates selected album members atomically even when PUT omits its ETag", async () => {
    const s = setup();
    const url = `${s.io.root}albums/populated.ttl`;
    s.noEtag.add(`PUT ${url}`);
    const refs = [`${s.io.root}items/one.ttl#it`, `${s.io.root}items/two.ttl#it`];
    const album = await createAlbum(s.io, "Populated", NOW, [...refs, refs[0] as string]);
    expect(album.etag).toBeNull();
    expect((await s.io.loadAlbum(url)).album?.members).toEqual(refs);
    expect(await s.io.list(`${s.io.root}albums/`)).toEqual([url]);
  });
  it("propagates this client's successful keyword revisions while rejecting external edits", async () => {
    const s = setup();
    const original = await photo(s);
    const write = createPhotoWriter(s.io);
    const first = await write(original, { keywords: ["garden"] });
    const second = await write(original, { keywords: ["garden", "rose", "rose"] });
    expect(second.etag).not.toBe(first.etag);
    expect((await s.io.loadPhoto(original.url)).photo?.keywords).toEqual(["garden", "rose"]);
    const external = await s.io.savePhoto(
      original.url,
      { ...second, name: "Elsewhere" },
      { etag: second.etag as string },
    );
    await expect(write(original, { keywords: ["stale"] })).rejects.toMatchObject({ status: 412 });
    expect((await s.io.loadPhoto(original.url)).photo?.name).toBe("Elsewhere");
    await write({ ...second, name: "Elsewhere", etag: external.etag }, { keywords: ["retry"] });
  });
  it("reads back missing keyword PUT validators only for an unchanged saved document", async () => {
    const s = setup();
    const original = await photo(s);
    s.noEtag.add(`PUT ${original.url}`);
    const write = createPhotoWriter(s.io);
    await write(original, { keywords: ["one"] });
    await write(original, { keywords: ["one", "two"] });
    expect((await s.io.loadPhoto(original.url)).photo?.keywords).toEqual(["one", "two"]);
    for (const missing of [false, true]) {
      const current = (await listLibrary(s.io)).items[0];
      if (!current) throw new Error("Missing fixture");
      s.afterPut(async (url) => {
        if (url !== original.url) return;
        s.afterPut(undefined);
        if (missing)
          await s.io.write(url, new Store(), { etag: (await s.io.read(url)).etag as string });
        else
          await s.io.savePhoto(
            url,
            { ...current, name: "Concurrent edit" },
            { etag: (await s.io.read(url)).etag as string },
          );
      });
      await expect(
        createPhotoWriter(s.io)(current, { keywords: ["conflict"] }),
      ).rejects.toMatchObject({
        status: 412,
      });
    }
  });
  it("does not use missing read validators after a keyword save", async () => {
    const s = setup();
    const original = await photo(s);
    s.noEtag.add(`PUT ${original.url}`);
    s.afterPut(async (url) => {
      if (url === original.url) s.noEtag.add(`GET ${original.url}`);
    });
    await expect(createPhotoWriter(s.io)(original, { keywords: ["one"] })).rejects.toThrow("ETag");
  });
  it("reuses a trash operation after a failed tombstone and failed cleanup, leaving one restorable record", async () => {
    const s = setup();
    const original = await photo(s);
    const copy = `${s.io.root}.trash/move.ttl`;
    s.fail.set(`PUT ${original.url}`, 500);
    expect((await trashPhoto(s.io, original.url, "move", ACTOR, NOW)).ok).toBe(false);
    s.fail.delete(`PUT ${original.url}`);
    s.fail.set(`DELETE ${copy}`, 500);
    expect((await trashPhoto(s.io, original.url, "move", ACTOR, NOW)).ok).toBe(false);
    expect((await listTrash(s.io)).items).toHaveLength(1);
    s.fail.clear();
    expect(await trashPhoto(s.io, original.url, "move", ACTOR, NOW)).toEqual({
      ok: true,
      value: copy,
    });
    expect((await listTrash(s.io)).items).toHaveLength(1);
    expect((await restorePhoto(s.io, copy)).ok).toBe(true);
    expect((await trashPhoto(s.io, original.url, "again", ACTOR, NOW)).ok).toBe(true);
    expect((await purgePhoto(s.io, `${s.io.root}.trash/again.ttl`)).ok).toBe(true);
  });
  it("classifies incomplete moves before restore or purge claims and resumes the same ID", async () => {
    const s = setup();
    const original = await photo(s);
    const copy = `${s.io.root}.trash/move.ttl`;
    s.fail.set(`PUT ${original.url}`, 500);
    expect((await trashPhoto(s.io, original.url, "move", ACTOR, NOW)).ok).toBe(false);
    expect((await listTrash(s.io)).items).toMatchObject([{ url: copy, status: "needs-recovery" }]);
    const etag = (await s.io.read(copy)).etag;
    // Stale per-item and bulk actions must not poison the recovery record as restoring/purging.
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await restorePhoto(s.io, copy)).toMatchObject({ ok: false });
      expect(await purgePhoto(s.io, copy)).toMatchObject({ ok: false });
      expect(await purgePhotos(s.io, [copy])).toMatchObject({
        purged: [],
        failures: [{ url: copy }],
      });
      expect((await s.io.read(copy)).etag).toBe(etag);
    }
    s.fail.clear();
    expect(await resumeTrash(s.io, copy)).toEqual({ ok: true, value: copy });
    expect((await listLibrary(s.io)).items).toHaveLength(0);
    expect((await listTrash(s.io)).items).toMatchObject([{ url: copy, status: "trashed" }]);
    expect((await restorePhoto(s.io, copy)).ok).toBe(true);
    expect((await listTrash(s.io)).items).toHaveLength(0);
    expect((await listLibrary(s.io)).items).toHaveLength(1);
  });
  it("preserves recovery copies when reads, cleanup or the resumed move fail", async () => {
    const s = setup();
    const original = await photo(s);
    const copy = `${s.io.root}.trash/move.ttl`;
    s.fail.set(`PUT ${original.url}`, 500);
    expect((await trashPhoto(s.io, original.url, "move", ACTOR, NOW)).ok).toBe(false);
    expect((await resumeTrash(s.io, copy)).ok).toBe(false);
    s.fail.clear();
    s.fail.set(`GET ${original.url}`, 500);
    expect(await listTrash(s.io)).toMatchObject({
      items: [],
      failures: [{ url: copy, error: { status: 500 } }],
    });
    expect((await restorePhoto(s.io, copy)).ok).toBe(false);
    s.fail.clear();
    s.fail.set(`DELETE ${copy}`, 500);
    expect((await resumeTrash(s.io, copy)).ok).toBe(false);
    s.fail.clear();
    await s.io.savePhoto(
      original.url,
      { ...original, name: "Changed elsewhere" },
      { etag: original.etag as string },
    );
    expect(await resumeTrash(s.io, copy)).toMatchObject({ ok: false, error: { status: 412 } });
    expect((await listTrash(s.io)).items).toMatchObject([{ status: "needs-recovery" }]);
    expect((await s.io.loadPhoto(original.url)).photo?.name).toBe("Changed elsewhere");
    for (const url of [
      `${ROOT}outside.ttl`,
      `${s.io.root}.trash/not-turtle`,
      `${s.io.root}.trash/nested/bad.ttl`,
      `${s.io.root}.trash/missing.ttl`,
    ])
      expect((await resumeTrash(s.io, url)).ok).toBe(false);
  });
  it("allows missing legacy originals but keeps claimed restore cleanup out of move recovery", async () => {
    for (const status of [404, 410]) {
      const s = setup();
      const original = await photo(s);
      expect((await trashPhoto(s.io, original.url, "move", ACTOR, NOW)).ok).toBe(true);
      s.fail.set(`GET ${original.url}`, status);
      expect((await listTrash(s.io)).items).toMatchObject([{ status: "trashed" }]);
    }
    const s = setup();
    const original = await photo(s);
    const copy = `${s.io.root}.trash/move.ttl`;
    expect((await trashPhoto(s.io, original.url, "move", ACTOR, NOW)).ok).toBe(true);
    s.fail.set(`DELETE ${copy}`, 500);
    expect((await restorePhoto(s.io, copy)).ok).toBe(false);
    expect((await listTrash(s.io)).items).toMatchObject([
      { status: "trashed", record: { state: "restoring" } },
    ]);
    s.fail.clear();
    expect((await restorePhoto(s.io, copy)).ok).toBe(true);
    expect((await listTrash(s.io)).items).toHaveLength(0);
  });
  it("empties completed trash moves while preserving live recovery copies", async () => {
    const s = setup();
    const original = await photo(s);
    s.fail.set(`PUT ${original.url}`, 500);
    expect((await trashPhoto(s.io, original.url, "move", ACTOR, NOW)).ok).toBe(false);
    s.fail.clear();
    expect((await s.upload("other"))[0]?.ok).toBe(true);
    const other = `${s.io.root}items/other.ttl`;
    expect((await trashPhoto(s.io, other, "other-move", ACTOR, NOW)).ok).toBe(true);
    expect(
      await purgePhotos(s.io, [`${s.io.root}.trash/other-move.ttl`, `${s.io.root}.trash/gone.ttl`]),
    ).toEqual({
      purged: [`${s.io.root}.trash/other-move.ttl`],
      failures: [],
    });
    expect((await listTrash(s.io)).items).toMatchObject([
      { url: `${s.io.root}.trash/move.ttl`, status: "needs-recovery" },
    ]);
    expect((await s.pod.fetch(original.contentUrl)).status).toBe(200);
  });
  it("recognizes a committed tombstone whose response was lost", async () => {
    const s = setup();
    const original = await photo(s);
    s.lost.add(`PUT ${original.url}`);
    expect((await trashPhoto(s.io, original.url, "move", ACTOR, NOW)).ok).toBe(false);
    s.lost.clear();
    expect((await trashPhoto(s.io, original.url, "move", ACTOR, NOW)).ok).toBe(true);
    expect((await restorePhoto(s.io, `${s.io.root}.trash/move.ttl`)).ok).toBe(true);
  });
  it("refuses to save over a restore receipt it cannot read instead of dropping it (int6 pr531 F6)", async () => {
    const s = setup();
    const original = await photo(s);
    // Two distinct receipts: the reader returns undefined for an ambiguous value.
    const dataset = buildPhoto(original.url, original);
    new RestoreReceipt(`${original.url}#it`, dataset, DataFactory).restoreActivity =
      `${s.io.root}.trash/a.ttl#restore-a`;
    const second = new Store();
    new RestoreReceipt(`${original.url}#it`, second, DataFactory).restoreActivity =
      `${s.io.root}.trash/b.ttl#restore-b`;
    dataset.addQuads([...second]);
    const written = await s.io.write(original.url, dataset, { etag: original.etag as string });
    await expect(
      s.io.savePhoto(
        original.url,
        { ...original, name: "Edited" },
        {
          etag: written.etag as string,
        },
      ),
    ).rejects.toThrow("restore record");
    const kept = await s.io.read(original.url);
    expect(kept.etag).toBe(written.etag);
    // A single readable receipt is still carried over on save.
    const single = buildPhoto(original.url, original);
    new RestoreReceipt(`${original.url}#it`, single, DataFactory).restoreActivity =
      `${s.io.root}.trash/a.ttl#restore-a`;
    const rewritten = await s.io.write(original.url, single, { etag: kept.etag as string });
    await s.io.savePhoto(
      original.url,
      { ...original, name: "Edited" },
      {
        etag: rewritten.etag as string,
      },
    );
    const saved = await s.io.read(original.url);
    expect(
      new RestoreReceipt(`${original.url}#it`, saved.dataset, DataFactory).restoreActivity,
    ).toBe(`${s.io.root}.trash/a.ttl#restore-a`);
  });
  it("fences unrelated, changed and claimed recovery records", async () => {
    for (const scenario of ["actor", "url", "state", "changed", "tombstone", "legacy"]) {
      const s = setup();
      const original = await photo(s);
      const copy = `${s.io.root}.trash/move.ttl`;
      await s.io.ensureContainers([".trash/"]);
      await s.io.write(
        copy,
        buildTrash(copy, original, {
          originalUrl: scenario === "url" ? `${s.io.root}items/other.ttl` : original.url,
          actor: scenario === "actor" ? `${ROOT}other` : ACTOR,
          trashedAt: NOW,
          ...(scenario === "state" ? { state: "restoring" as const } : {}),
          ...(scenario === "legacy" ? {} : { restoreActivity: `${copy}#receipt` }),
        }),
        { create: true },
      );
      if (scenario === "changed")
        await s.io.savePhoto(
          original.url,
          { ...original, name: "Changed" },
          { etag: original.etag as string },
        );
      if (scenario === "tombstone" || scenario === "legacy") {
        const dataset = new Store();
        new RestoreReceipt(`${original.url}#it`, dataset, DataFactory).restoreActivity =
          `${copy}#other`;
        await s.io.write(original.url, dataset, { etag: original.etag as string });
      }
      const outcome = await trashPhoto(s.io, original.url, "move", ACTOR, NOW);
      expect(outcome).toMatchObject({ ok: false, error: { status: 412 } });
      expect((await listTrash(s.io)).items).toHaveLength(1);
    }
    const s = setup();
    s.fail.set(`GET ${s.io.root}.trash/move.ttl`, 500);
    expect(await trashPhoto(s.io, `${s.io.root}items/photo.ttl`, "move", ACTOR, NOW)).toMatchObject(
      { ok: false, error: { status: 500 } },
    );
    expect((await trashPhoto(s.io, `${s.io.root}items/photo.ttl`, "../bad", ACTOR, NOW)).ok).toBe(
      false,
    );
  });
  it("never cleans up an identical pre-existing original reused after a collision", async () => {
    const s = setup();
    const url = `${s.io.root}originals/photo.png`;
    await s.pod.fetch(url, { method: "PUT", body: png, headers: { "content-type": "image/png" } });
    const original = await s.pod.fetch(url);
    expect((await s.upload())[0]).toMatchObject({ ok: false, error: { status: 412 } });
    s.fail.set(`PUT ${s.io.root}thumbs/photo.webp`, 503);
    expect((await s.upload())[0]).toMatchObject({ ok: false, error: { status: 503 } });
    const current = await s.pod.fetch(url);
    expect(current.status).toBe(200);
    expect(current.headers.get("etag")).toBe(original.headers.get("etag"));
    expect(await current.arrayBuffer()).toEqual(await original.arrayBuffer());
  });
  it("resumes retained upload binaries using ownership validators and keeps the original timestamp", async () => {
    const s = setup();
    s.fail.set(`PUT ${s.io.root}thumbs/photo.webp`, 500);
    s.fail.set(`DELETE ${s.io.root}originals/photo.png`, 500);
    expect((await s.upload())[0]?.ok).toBe(false);
    for (const changes of [
      { original: new Blob(["other"], { type: "image/png" }) },
      { name: "renamed" },
    ])
      expect((await s.upload("photo", NOW, changes))[0]?.ok).toBe(false);
    expect(
      (
        await uploadFiles(s.io, [{ name: "photo.png", original: png }], {
          verifyDestination: async () => true,
          confirmWrite: async () => true,
          encoder,
          stripLocation: false,
          now: NOW,
          id: () => "photo",
        })
      )[0]?.ok,
    ).toBe(false);
    s.fail.clear();
    expect((await s.upload("photo", "2026-11-02T12:00:00Z"))[0]).toMatchObject({ ok: true });
    expect((await s.io.loadPhoto(`${s.io.root}items/photo.ttl`)).photo?.created).toBe(NOW);
    expect(s.io.createdBinaries.size).toBe(0);
    expect(s.io.uploads.size).toBe(0);
  });
  it("resumes after cleanup deleted only the original and when a retained binary disappeared", async () => {
    const s = setup();
    s.fail.set(`PUT ${s.io.root}items/photo.ttl`, 500);
    s.fail.set(`DELETE ${s.io.root}thumbs/photo.webp`, 500);
    expect((await s.upload())[0]?.ok).toBe(false);
    const thumb = `${s.io.root}thumbs/photo.webp`;
    await s.pod.fetch(thumb, { method: "DELETE" });
    s.fail.clear();
    expect((await s.upload())[0]?.ok).toBe(true);
  });
  it("never overwrites or deletes a partial binary changed by another client", async () => {
    const s = setup();
    s.fail.set(`PUT ${s.io.root}thumbs/photo.webp`, 500);
    s.fail.set(`DELETE ${s.io.root}originals/photo.png`, 500);
    expect((await s.upload())[0]?.ok).toBe(false);
    const url = `${s.io.root}originals/photo.png`;
    await s.pod.fetch(url, {
      method: "PUT",
      headers: { "content-type": "image/png" },
      body: "replacement",
    });
    s.fail.clear();
    expect((await s.upload())[0]).toMatchObject({ ok: false, error: { status: 412 } });
    expect(await (await s.pod.fetch(url)).text()).toBe("replacement");
    expect(await s.io.ownedBinary(url)).toBeNull();
    s.io.createdBinaries.delete(url);
    expect(await s.io.ownedBinary(url)).toBeNull();
  });
  it("retains partial uploads when a validator check fails", async () => {
    const s = setup();
    const original = `${s.io.root}originals/photo.png`;
    s.fail.set(`PUT ${s.io.root}thumbs/photo.webp`, 500);
    s.fail.set(`GET ${s.io.root}items/photo.ttl`, 500);
    expect((await s.upload())[0]?.ok).toBe(false);
    s.fail.set(`HEAD ${original}`, 500);
    expect((await s.upload())[0]).toMatchObject({ ok: false, error: { status: 500 } });
    s.fail.clear();
    expect((await s.upload())[0]?.ok).toBe(true);
  });
  it("recognizes a completed metadata write, immediately or on retry after an unreadable response", async () => {
    for (const unreadable of [false, true]) {
      const s = setup();
      const metadata = `${s.io.root}items/photo.ttl`;
      s.lost.add(`PUT ${metadata}`);
      if (unreadable) s.fail.set(`GET ${metadata}`, 500);
      const first = await s.upload();
      expect(first[0]?.ok).toBe(!unreadable);
      if (unreadable) {
        s.lost.clear();
        s.fail.clear();
        expect((await s.upload())[0]?.ok).toBe(true);
      }
      expect((await listLibrary(s.io)).items).toHaveLength(1);
      expect(s.io.createdBinaries.size).toBe(0);
    }
  });
  it("requires both owned binaries and matching metadata before recognizing completion", async () => {
    for (const changed of ["original", "thumbnail", "metadata"]) {
      const s = setup();
      const metadata = `${s.io.root}items/photo.ttl`;
      s.lost.add(`PUT ${metadata}`);
      s.fail.set(`GET ${metadata}`, 500);
      expect((await s.upload())[0]?.ok).toBe(false);
      s.lost.clear();
      s.fail.clear();
      if (changed === "metadata") {
        const loaded = await s.io.loadPhoto(metadata);
        if (!loaded.photo) throw new Error("Missing fixture");
        await s.io.savePhoto(
          metadata,
          { ...loaded.photo, name: "Unrelated" },
          { etag: loaded.etag as string },
        );
      } else {
        const url =
          changed === "original"
            ? `${s.io.root}originals/photo.png`
            : `${s.io.root}thumbs/photo.webp`;
        await s.pod.fetch(url, { method: "PUT", body: "replacement" });
      }
      expect((await s.upload())[0]?.ok).toBe(false);
    }
  });
});
