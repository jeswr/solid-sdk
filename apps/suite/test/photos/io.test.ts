// AUTHORED-BY Codex GPT-6.1-Sol
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { PodScopeError } from "@jeswr/guarded-fetch";
import { Store } from "n3";
import { expect, it, vi } from "vitest";
import { PhotoIoError, photoStorage } from "../../src/apps/photos/lib/model/io.js";
import { purgePhoto, restorePhoto, trashPhoto } from "../../src/apps/photos/lib/model/trash.js";
import type { ImageEncoder } from "../../src/apps/photos/lib/model/upload.js";
import { tiffFixture } from "./fixtures.js";
import { mockPod } from "./pod.js";

/** These tests exercise storage, not owner-only policy: every destination passes. */
const ownerOnly = async () => true;

const storage = "https://pod.example/";
const url = `${storage}photos/items/a.ttl`;
const photo = {
  name: "Test",
  contentUrl: `${storage}photos/originals/a.jpg`,
  keywords: [],
  exif: {},
};
const now = "2026-10-25T00:00:00.000Z";
const allow = async () => true;
const encoder: ImageEncoder = {
  dimensions: async () => ({ width: 4000, height: 3000 }),
  thumbnail: async () => new Blob(["webp"], { type: "image/webp" }),
  stripLocation: async (blob) => blob,
};
it("continues following in-scope photo reads", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(
    async (): Promise<Response> =>
      fetch.mock.calls.length === 1
        ? new Response(null, { status: 307, headers: { location: "next.ttl" } })
        : new Response("", { headers: { "content-type": "text/turtle", etag: '"v2"' } }),
  );
  expect(
    (await photoStorage(fetch, storage, { verifyDestination: ownerOnly }).read(url)).etag,
  ).toBe('"v2"');
  expect(fetch.mock.calls.map(([input]) => input)).toEqual([
    url,
    `${storage}photos/items/next.ttl`,
  ]);
});
for (const operation of ["PUT", "container PUT", "DELETE"] as const) {
  it.each([
    303, 307,
  ])(`refuses %s on photo ${operation} without false success or replay`, async (status) => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      async (): Promise<Response> =>
        fetch.mock.calls.length === 1
          ? new Response(null, { status, headers: { location: "next.ttl" } })
          : new Response(null, { status: 200 }),
    );
    const io = photoStorage(fetch, storage, { verifyDestination: ownerOnly });
    await expect(
      operation === "PUT"
        ? io.savePhoto(url, photo, { create: true })
        : operation === "container PUT"
          ? io.ensureContainers([""])
          : io.remove(url, '"v1"'),
    ).rejects.toBeInstanceOf(PodScopeError);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]?.[1]?.method).toBe(operation === "DELETE" ? "DELETE" : "PUT");
  });
}
it("loads/saves photo and album through typed parsing and conditional Turtle writes", async () => {
  const pod = mockPod();
  const io = photoStorage(pod.fetch, storage, { verifyDestination: ownerOnly });
  const { etag } = await io.savePhoto(url, photo, { create: true });
  expect(etag).toBe('"1"');
  const loaded = await io.loadPhoto(url);
  expect(loaded.photo).toEqual(photo);
  expect(loaded.etag).toBe(etag);
  expect(new Headers(pod.fetch.mock.calls.at(-1)?.[1]?.headers).get("cache-control")).toBe(
    "no-cache",
  );
  await io.savePhoto(url, { ...photo, name: "Updated" }, { etag: etag as string });
  await expect(io.savePhoto(url, photo, { etag: etag as string })).rejects.toMatchObject({
    status: 412,
  });
  await expect(io.savePhoto(url, photo, { create: true })).rejects.toBeInstanceOf(PhotoIoError);
  const albumUrl = `${storage}photos/albums/a.ttl`;
  const album = { name: "Album", members: [`${url}#it`] };
  await io.saveAlbum(albumUrl, album, { create: true });
  expect((await io.loadAlbum(albumUrl)).album).toEqual(album);
  expect(pod.files.get(albumUrl)?.type).toBe("text/turtle");
  await io.write(url, new Store(), { etag: '"2"' });
  expect((await io.loadPhoto(url)).photo).toBeUndefined();
  expect((await io.loadAlbum(url)).album).toBeUndefined();
});
it("creates containers safely and reads typed LDP listings", async () => {
  const pod = mockPod();
  const io = photoStorage(pod.fetch, storage, { verifyDestination: ownerOnly });
  await io.ensureContainers(["", "albums/"]);
  await io.ensureContainers(["", "albums/"]);
  const root = `${storage}photos/`;
  pod.files.set(root, {
    body: `<> <http://www.w3.org/ns/ldp#contains> <items/b.ttl>, <items/a.ttl>.`,
    type: "text/turtle",
    etag: '"listing"',
  });
  expect(await io.list(root)).toEqual([`${root}items/a.ttl`, `${root}items/b.ttl`]);
  pod.failures.set(`PUT ${root}thumbs/`, 403);
  await expect(io.ensureContainers(["thumbs/"])).rejects.toMatchObject({ status: 403 });
});
it.each([
  "BasicContainer",
  "Container",
])("accepts a container PUT conflict only after reading its LDP %s type", async (type) => {
  const pod = mockPod({ existingContainerStatus: 409 });
  const io = photoStorage(pod.fetch, storage, { verifyDestination: ownerOnly });
  const existing = {
    body: `<> a <http://www.w3.org/ns/ldp#${type}>.`,
    type: "text/turtle",
    etag: '"container"',
  };
  pod.files.set(io.root, existing);
  await io.ensureContainers([""]);
  expect(pod.files.get(io.root)).toBe(existing);
  expect(pod.fetch.mock.calls.map(([, init]) => init?.method ?? "GET")).toEqual(["PUT", "GET"]);
  expect(new Headers(pod.fetch.mock.calls[1]?.[1]?.headers).get("cache-control")).toBe("no-cache");
});
it.each([
  "",
  "<> a <http://www.w3.org/ns/ldp#Resource>.",
  "<other/> a <http://www.w3.org/ns/ldp#Container>.",
])("preserves a container conflict for a non-container representation (%j)", async (body) => {
  const pod = mockPod({ existingContainerStatus: 409 });
  const io = photoStorage(pod.fetch, storage, { verifyDestination: ownerOnly });
  const existing = { body, type: "text/turtle", etag: '"resource"' };
  pod.files.set(io.root, existing);
  await expect(io.ensureContainers(["", "thumbs/"])).rejects.toMatchObject({ status: 409 });
  expect(pod.files.get(io.root)).toBe(existing);
  expect(pod.files.has(`${io.root}thumbs/`)).toBe(false);
});
it.each([
  404, 410, 403, 503,
])("refuses a container conflict when its read-back fails with %s", async (status) => {
  const pod = mockPod();
  const io = photoStorage(pod.fetch, storage, { verifyDestination: ownerOnly });
  pod.failures.set(`PUT ${io.root}`, 409);
  pod.failures.set(`GET ${io.root}`, status);
  await expect(io.ensureContainers(["", "thumbs/"])).rejects.toMatchObject({
    status: status === 404 || status === 410 ? 409 : status,
  });
  expect(pod.files.size).toBe(0);
});
it("refuses malformed container RDF types after a PUT conflict", async () => {
  const pod = mockPod({ existingContainerStatus: 409 });
  const io = photoStorage(pod.fetch, storage, { verifyDestination: ownerOnly });
  pod.files.set(io.root, {
    body: '<> a "container".',
    type: "text/turtle",
    etag: '"malformed"',
  });
  await expect(io.ensureContainers(["", "thumbs/"])).rejects.toThrow();
  expect(pod.files.size).toBe(1);
});
it("uses ETags for deletion and exposes fetch/HTTP errors", async () => {
  const pod = mockPod();
  const io = photoStorage(pod.fetch, storage, { verifyDestination: ownerOnly });
  const { etag } = await io.savePhoto(url, photo, { create: true });
  await expect(io.savePhoto(url, photo, { etag: " " })).rejects.toThrow(TypeError);
  await expect(io.remove(url, "stale")).rejects.toMatchObject({ status: 412 });
  await io.remove(url, etag as string);
  pod.failures.set(`DELETE ${url}`, 404);
  await io.remove(url, "x");
  pod.failures.set(`DELETE ${url}`, 410);
  await io.remove(url, "x");
  await expect(io.loadPhoto(url)).rejects.toBeInstanceOf(RdfFetchError);
  pod.fetch.mockRejectedValueOnce(new Error("offline"));
  await expect(io.savePhoto(url, photo, { create: true })).rejects.toThrow("offline");
});
it("rejects scope escapes before fetch and follows no foreign redirects", async () => {
  const pod = mockPod();
  const io = photoStorage(pod.fetch, storage, { verifyDestination: ownerOnly });
  await expect(
    io.savePhoto(`${storage}other/a.ttl`, photo, { create: true }),
  ).rejects.toBeInstanceOf(PodScopeError);
  await expect(io.loadPhoto("https://evil.example/x.ttl")).rejects.toThrow();
  expect(pod.fetch).not.toHaveBeenCalled();
  pod.fetch.mockResolvedValueOnce(
    new Response(null, { status: 302, headers: { location: "https://evil.example/x.ttl" } }),
  );
  await expect(io.loadPhoto(url)).rejects.toThrow();
  expect(pod.fetch).toHaveBeenCalledTimes(1);
  expect(() =>
    photoStorage(pod.fetch, storage.slice(0, -1), { verifyDestination: ownerOnly }),
  ).toThrow();
  expect(() =>
    photoStorage(pod.fetch, `${storage}?x/`, { verifyDestination: ownerOnly }),
  ).toThrow();
  expect(() =>
    photoStorage(pod.fetch, `${storage}#x/`, { verifyDestination: ownerOnly }),
  ).toThrow();
});
it("uploads original, thumbnail, then metadata with create-only preconditions", async () => {
  const pod = mockPod();
  const io = photoStorage(pod.fetch, storage, { verifyDestination: ownerOnly });
  const input = {
    id: "a",
    name: "TIFF",
    original: new Blob([tiffFixture()], { type: "image/tiff" }),
    stripLocation: false,
  };
  const [uploaded] = await io.uploadPhotos([input], encoder, now, allow, allow);
  expect(uploaded?.photo.contentUrl).toBe(`${storage}photos/originals/a.tif`);
  expect((await io.loadPhoto(url)).photo?.thumbnailUrl).toBe(`${storage}photos/thumbs/a.webp`);
  expect([...pod.files.keys()].slice(-3)).toEqual([
    `${storage}photos/originals/a.tif`,
    `${storage}photos/thumbs/a.webp`,
    url,
  ]);
  expect(await io.uploadPhotos([], encoder, now, allow, allow)).toEqual([]);
  await expect(io.uploadPhotos([input], encoder, now, allow, allow)).rejects.toMatchObject({
    status: 412,
  });
  const next = { ...input, id: "b" };
  pod.failures.set(`PUT ${storage}photos/thumbs/b.webp`, 507);
  await expect(io.uploadPhotos([next], encoder, now, allow, allow)).rejects.toMatchObject({
    status: 507,
  });
  expect(pod.files.has(`${storage}photos/items/b.ttl`)).toBe(false);
});

// Browsers that can't write WebP (Safari) make a JPEG preview. It used to be refused.
it("stores a JPEG preview under its own name and type, replaces it and purges it", async () => {
  const pod = mockPod();
  const io = photoStorage(pod.fetch, storage, { verifyDestination: ownerOnly });
  const jpeg = new Blob(["jpeg"], { type: "image/jpeg" });
  const input = {
    id: "a",
    name: "TIFF",
    original: new Blob([tiffFixture()], { type: "image/tiff" }),
    stripLocation: false,
  };
  const thumbnail = `${storage}photos/thumbs/a.jpg`;
  const inSafari = { ...encoder, thumbnail: async () => jpeg };
  const [uploaded] = await io.uploadPhotos([input], inSafari, now, allow, allow);
  expect(uploaded?.photo.thumbnailUrl).toBe(thumbnail);
  expect(pod.files.get(thumbnail)?.type).toBe("image/jpeg");
  await io.replaceThumbnail(thumbnail, new Blob(["webp"], { type: "image/webp" }));
  expect(pod.files.get(thumbnail)?.type).toBe("image/webp");
  await io.replaceThumbnail(thumbnail, jpeg);
  expect(pod.files.get(thumbnail)?.type).toBe("image/jpeg");
  await expect(
    io.replaceThumbnail(thumbnail, new Blob(["png"], { type: "image/png" })),
  ).rejects.toThrow("Expected a thumbnail");
  const trash = await trashPhoto(io, url, "a", `${storage}profile/card#me`, now);
  await purgePhoto(io, trash);
  expect(pod.files.has(thumbnail)).toBe(false);
});

it("uploads batches and later photos, then recovers trash with CSS response behavior", async () => {
  const pod = mockPod({ existingContainerStatus: 409, putEtags: false });
  const io = photoStorage(pod.fetch, storage, { verifyDestination: ownerOnly });
  const input = {
    id: "a",
    name: "TIFF",
    original: new Blob([tiffFixture()], { type: "image/tiff" }),
    stripLocation: false,
  };
  expect(
    await io.uploadPhotos([input, { ...input, id: "b" }], encoder, now, allow, allow),
  ).toHaveLength(2);
  expect(await io.uploadPhotos([{ ...input, id: "c" }], encoder, now, allow, allow)).toHaveLength(
    1,
  );
  const actor = `${storage}profile/card#me`;
  const trash = await trashPhoto(io, url, "a", actor, now);
  expect(await restorePhoto(io, trash)).toBe(url);
  await trashPhoto(io, url, "a", actor, now);
  await purgePhoto(io, trash);
  expect(pod.files.has(trash)).toBe(false);
  expect(pod.files.has(`${io.root}originals/a.tif`)).toBe(false);
  expect(pod.files.has(`${io.root}thumbs/a.webp`)).toBe(false);
  for (const id of ["b", "c"])
    expect((await io.loadPhoto(`${io.root}items/${id}.ttl`)).photo?.name).toBe("TIFF");
});

it.each([
  "https://pod.example:443/",
  "https://POD.example/",
])("uses canonical photo identities from upload through purge for %s", async (base) => {
  const pod = mockPod();
  const io = photoStorage(pod.fetch, base, { verifyDestination: ownerOnly });
  const [uploaded] = await io.uploadPhotos(
    [
      {
        id: "a",
        name: "TIFF",
        original: new Blob([tiffFixture()], { type: "image/tiff" }),
        stripLocation: false,
      },
    ],
    encoder,
    now,
    allow,
    allow,
  );
  expect(io.root).toBe(`${storage}photos/`);
  expect(uploaded?.itemUrl).toBe(url);
  expect(uploaded?.photo.contentUrl).toBe(`${io.root}originals/a.tif`);
  expect(uploaded?.photo.thumbnailUrl).toBe(`${io.root}thumbs/a.webp`);
  pod.files.set(io.root, {
    body: `<> <http://www.w3.org/ns/ldp#contains> <items/a.ttl>.`,
    type: "text/turtle",
    etag: '"listing"',
  });
  const [listed] = await io.list(io.root);
  expect(listed).toBe(url);
  expect((await io.loadPhoto(listed as string)).photo).toEqual(uploaded?.photo);
  const trash = await trashPhoto(io, url, "a", `${storage}profile/card#me`, now);
  await purgePhoto(io, trash);
  expect(pod.files.has(trash)).toBe(false);
  expect(pod.files.has(`${io.root}originals/a.tif`)).toBe(false);
  expect(pod.files.has(`${io.root}thumbs/a.webp`)).toBe(false);
});
