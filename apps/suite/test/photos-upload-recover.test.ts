// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// What a later visit does with an upload that an earlier one began, against the demo pod.
import { expect, it, vi } from "vitest";
import { photoDataStorage } from "../src/apps/photos/lib/data/storage";
import { uploadWork } from "../src/apps/photos/state/upload-work";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";

const encoder = vi.hoisted(() => ({
  readMovie: vi.fn(async (original: Blob, strip: boolean) => ({
    metadata: {},
    ...(strip && { stripped: new Blob(["bare movie"], { type: original.type }) }),
  })),
  dimensions: async () => ({ width: 160, height: 100 }),
  stripLocation: async () => new Blob(["bare"], { type: "image/png" }),
  thumbnail: async () => new Blob(["thumb"], { type: "image/webp" }),
}));
vi.mock("../src/apps/photos/lib/browser/encoder", async (load) => ({
  ...(await load<object>()),
  browserEncoder: encoder,
}));
const ROOT = "https://recover.demo.pod/";
const ITEM = `${ROOT}photos/items/one.ttl`;
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);
function setup() {
  const pod = createDemoPod({ root: ROOT });
  /** The status that the pod answers instead, for a request that this names. */
  const fails = { status: 0, when: (_url: string, _method: string) => false };
  const session = {
    mode: "demo",
    webId: `${ROOT}profile#me`,
    storageUrl: ROOT,
    displayName: "Me",
    fetch: async (input, init) =>
      fails.when(String(input), init?.method ?? "GET")
        ? new Response(null, { status: fails.status })
        : pod.fetch(input, init),
    subscribe: () => () => {},
    reset: async () => {},
  } satisfies PodSession;
  const refused = new Set<string>();
  const checked: string[] = [];
  /** Each visit has its own memory of what it sent. */
  const visit = () =>
    uploadWork({
      session,
      options: { verifyDestination: async () => true },
      verifyDestination: async () => true,
      confirmWrite: async (url) => {
        checked.push(url);
        return ![...refused].some((part) => url.includes(part));
      },
      photos: async () => [],
    });
  const send = (work: ReturnType<typeof visit>, stripLocation: boolean) =>
    work.upload(
      {
        id: "one",
        name: "a.png",
        original: new Blob([PNG], { type: "image/png" }),
        stripLocation,
        added: new Date("2026-12-24T10:00:00Z"),
      },
      () => {},
    );
  const has = async (url: string) => (await pod.fetch(url, { method: "HEAD" })).ok;
  const original = async () => (await pod.fetch(`${ROOT}photos/originals/one.png`)).text();
  return { session, pod, visit, send, has, original, refused, checked, fails };
}

it("counts a photo that arrived as uploaded only once all of it is confirmed private", async () => {
  // The next visit only asked whether it could be read, and dropped the warning.
  const s = setup();
  expect(await s.send(s.visit(), false)).toMatchObject({ ok: true });
  s.checked.length = 0;
  expect(await s.visit().recover("one", false)).toBe(true);
  expect(s.checked).toEqual([
    ITEM,
    expect.stringContaining("/originals/one."),
    expect.stringContaining("/thumbs/one."),
  ]);
  for (const part of ["/items/", "/originals/", "/thumbs/"]) {
    s.refused.clear();
    s.refused.add(part);
    await expect(s.visit().recover("one", false)).rejects.toMatchObject({
      name: "PrivateWriteUnconfirmedError",
      message: expect.stringContaining("Check who can access your Photos folder."),
    });
    // The person may have shared it meanwhile, so it is not removed.
    expect(await s.has(ITEM)).toBe(true);
  }
});

it("removes what was sent with the other choice, and sends the photo again", async () => {
  // "Try again" failed each time with a reason that wasn't the reason.
  const s = setup();
  const work = s.visit();
  expect(await s.send(work, false)).toMatchObject({ ok: true });
  expect(await s.original()).not.toBe("bare");
  expect(await work.recover("one", true)).toBe(false);
  expect(await s.has(ITEM)).toBe(false);
  expect(await s.send(work, true)).toMatchObject({ ok: true });
  expect(await s.original()).toBe("bare");
});

it.each([
  "items/one.ttl",
  "originals/one.png",
  "thumbs/one.webp",
])("retries a location change after a refused deletion of %s without sweeping other files", async (path) => {
  const s = setup();
  const work = s.visit();
  expect((await s.send(work, false)).ok).toBe(true);
  const unrelated = `${ROOT}photos/originals/one.jpg`;
  await s.pod.fetch(unrelated, { method: "PUT", body: "another" });
  Object.assign(s.fails, {
    status: 403,
    when: (url: string, method: string) => method === "DELETE" && url === `${ROOT}photos/${path}`,
  });
  await expect(work.recover("one", true)).rejects.toMatchObject({ status: 403 });
  expect(await s.has(`${ROOT}photos/${path}`)).toBe(true);
  s.fails.when = () => false;
  expect(await work.recover("one", true)).toBe(false);
  expect(await s.has(ITEM)).toBe(false);
  expect(await s.has(unrelated)).toBe(true);
  expect((await s.send(work, true)).ok).toBe(true);
  expect(await s.original()).toBe("bare");
});

it.each([
  false,
  true,
])("retains the right original after a page closes (strip %s)", async (stripLocation) => {
  const s = setup();
  expect((await s.send(s.visit(), stripLocation)).ok).toBe(true);
  expect(
    await s.visit().recover("one", false, {
      original: new Blob([PNG], { type: "image/png" }),
      stripLocation,
    }),
  ).toBe(true);
});

it("checks a stripped movie on a later visit with the same worker used for upload", async () => {
  const s = setup();
  const original = new Blob(["Movie"], { type: "video/mp4" });
  const file = { id: "one", name: "Movie.mp4", original, stripLocation: true, added: new Date() };
  expect(await s.visit().upload(file, () => {})).toMatchObject({ ok: true });
  encoder.readMovie.mockClear();
  expect(await s.visit().recover("one", false, file)).toBe(true);
  expect(encoder.readMovie).toHaveBeenCalledExactlyOnceWith(original, true);
});

it("refuses a change while an album needs the photo", async () => {
  const s = setup();
  const work = s.visit();
  expect((await s.send(work, false)).ok).toBe(true);
  const io = photoDataStorage(s.pod.fetch, ROOT, { verifyDestination: async () => true });
  await io.saveAlbum(
    `${io.root}albums/pinned.ttl`,
    { name: "Mine", members: [`${ITEM}#it`] },
    { create: true },
  );
  await expect(work.recover("one", true)).rejects.toMatchObject({ status: 412 });
  expect(await s.has(ITEM)).toBe(true);
  expect(await s.has(`${io.root}originals/one.png`)).toBe(true);
});

it("forgets an upload that failed at the pod, so that it can be sent with another choice", async () => {
  const s = setup();
  const work = s.visit();
  Object.assign(s.fails, {
    status: 507,
    when: (url: string, method: string) => method === "PUT" && url === ITEM,
  });
  expect(await s.send(work, false)).toMatchObject({ ok: false, error: { status: 507 } });
  s.fails.when = () => false;
  expect(await work.recover("one", true)).toBe(false);
  expect(await s.send(work, true)).toMatchObject({ ok: true });
  expect(await s.original()).toBe("bare");
});

it("passes on a pod that can't say whether the photo is there", async () => {
  const s = setup();
  Object.assign(s.fails, { status: 503, when: () => true });
  await expect(s.visit().recover("one", false)).rejects.toMatchObject({ status: 503 });
});

it("does not sweep files with the same prefix when a visit resumes an unfinished upload", async () => {
  const s = setup();
  const files = ["originals/one.png", "originals/one.png.bak", "thumbs/one.webp"];
  for (const path of files)
    await s.pod.fetch(`${ROOT}photos/${path}`, { method: "PUT", body: "someone else's" });
  expect(await s.visit().recover("one", false)).toBe(false);
  for (const path of files)
    expect(await (await s.pod.fetch(`${ROOT}photos/${path}`)).text()).toBe("someone else's");
});

it.each([
  "missing thumbnail",
  "changed bytes",
  "other file",
])("does not discard the queued copy just because a private item has the same id (%s)", async (scenario) => {
  const s = setup();
  expect(await s.send(s.visit(), false)).toMatchObject({ ok: true });
  const queued = { original: new Blob([PNG], { type: "image/png" }), stripLocation: false };
  if (scenario === "missing thumbnail")
    await s.pod.fetch(`${ROOT}photos/thumbs/one.webp`, { method: "DELETE" });
  if (scenario === "changed bytes")
    await s.pod.fetch(`${ROOT}photos/originals/one.png`, { method: "PUT", body: "different" });
  if (scenario === "other file") queued.original = new Blob(["another"], { type: "image/png" });
  await expect(s.visit().recover("one", false, queued)).rejects.toMatchObject({ status: 412 });
  expect(await s.has(ITEM)).toBe(true);
});

it.each([
  "item",
  "original",
  "account",
])("keeps the queued copy when the %s changes during confirmation", async (change) => {
  const s = setup();
  expect((await s.send(s.visit(), false)).ok).toBe(true);
  let active = true;
  Object.assign(s.session, { active: () => active });
  const url = `${ROOT}photos/originals/one.png`;
  const thumb = `${ROOT}photos/thumbs/one.webp`;
  let changed = false;
  s.session.fetch = async (input, init) => {
    const response = await s.pod.fetch(input, init);
    if (String(input) === thumb && init?.method === "HEAD" && !changed) {
      changed = true;
      if (change === "account") active = false;
      else await s.pod.fetch(change === "item" ? ITEM : url, { method: "DELETE" });
    }
    return response;
  };
  const queued = { original: new Blob([PNG], { type: "image/png" }), stripLocation: false };
  await expect(s.visit().recover("one", false, queued)).rejects.toMatchObject({
    status: change === "account" ? 401 : 412,
  });
  expect(changed).toBe(true);
});

it.each([
  "another visit",
  "new original",
  "changed item",
])("leaves the whole photo alone on a location change without proof of creation (%s)", async (scenario) => {
  const s = setup();
  const work = s.visit();
  expect(await s.send(work, false)).toMatchObject({ ok: true });
  if (scenario === "new original")
    await s.pod.fetch(`${ROOT}photos/originals/one.png`, { method: "PUT", body: "new" });
  if (scenario === "changed item") {
    const io = photoDataStorage(s.pod.fetch, ROOT, { verifyDestination: async () => true });
    const { photo, etag } = await io.loadPhoto(ITEM);
    if (!photo || !etag) throw new Error("Missing photo");
    await io.savePhoto(ITEM, { ...photo, name: "After" }, { etag });
  }
  const retry = scenario === "another visit" ? s.visit() : work;
  await expect(retry.recover("one", true)).rejects.toMatchObject({ status: 412 });
  expect(await s.has(ITEM)).toBe(true);
  expect(await s.has(`${ROOT}photos/thumbs/one.webp`)).toBe(true);
  expect(await s.has(`${ROOT}photos/originals/one.png`)).toBe(true);
});

const warning = vi.hoisted(() => vi.fn());
vi.mock("@jeswr/suite-ui", () => ({ toast: { error: warning } }));
it("checks for references published while verifying an unversioned original", async () => {
  const s = setup();
  const original = `${ROOT}photos/originals/one.png`;
  const io = photoDataStorage(s.pod.fetch, ROOT, { verifyDestination: async () => true });
  let published = false;
  s.session.fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith(".webp") && init?.method === "PUT") return new Response(null, { status: 503 });
    const response = await s.pod.fetch(input, init);
    if (url === original && init?.method === "PUT") response.headers.delete("etag");
    if (url === original && (init?.method ?? "GET") === "GET" && !published) {
      await io.savePhoto(
        `${io.root}items/another.ttl`,
        { contentUrl: original, name: "Other", exif: {}, keywords: [] },
        { create: true },
      );
      published = true;
    }
    return response;
  };
  const work = s.visit();
  expect((await s.send(work, false)).ok).toBe(false);
  await work.abandon?.("one", "a.png");
  expect(published).toBe(true);
  expect(await s.has(original)).toBe(true);
});
it.each([
  "clean",
  "weak",
  "changed",
  "collision",
  "metadata",
  "library",
  "get",
  "delete",
  "unapplied",
  "race",
  "unknown",
])("cleans up only a stopped upload's verified files when PUT omits the tag (%s)", async (condition) => {
  warning.mockClear();
  const s = setup();
  const work = s.visit();
  const original = `${ROOT}photos/originals/one.png`;
  if (condition === "collision")
    await s.pod.fetch(original, {
      method: "PUT",
      body: PNG,
      headers: { "content-type": "image/png" },
    });
  const send = s.session.fetch;
  const deletions: string[] = [];
  let saved = "";
  s.session.fetch = async (input, init) => {
    const url = String(input);
    if (url === original && init?.method === "DELETE") {
      deletions.push(url);
      expect(new Headers(init.headers).get("if-match")).toBe(saved);
      if (condition === "delete") return new Response(null, { status: 503 });
      if (condition === "unapplied") return new Response(null, { status: 204 });
      if (condition === "race") await s.pod.fetch(url, { method: "PUT", body: "replacement" });
    }
    if (url === original && !init?.method && condition === "get") throw new TypeError("Offline");
    if (url === ITEM && init?.method === "HEAD" && condition === "metadata")
      return new Response(null, { status: 200 });
    if (url.endsWith("/items/") && condition === "library" && init?.method !== "PUT")
      return new Response(null, { status: 403 });
    const response = await send(input, init);
    if (url === original) {
      if (init?.method === "PUT") {
        saved = response.headers.get("etag") ?? "";
        response.headers.delete("etag");
      } else if (condition === "weak") response.headers.set("etag", 'W/"weak"');
    }
    return response;
  };
  const attempt = s.visit();
  Object.assign(s.fails, {
    status: 503,
    when: (url: string, method: string) => url.endsWith(".webp") && method === "PUT",
  });
  expect((await s.send(attempt, false)).ok).toBe(false);
  if (condition === "changed") await s.pod.fetch(original, { method: "PUT", body: "new" });
  await (condition === "unknown" ? work : attempt).abandon?.("one", "a.png");
  expect(await s.has(original)).toBe(condition !== "clean");
  expect(deletions.length).toBe(
    ["clean", "delete", "unapplied", "race"].includes(condition) ? 1 : 0,
  );
  if (condition === "clean") expect(warning).not.toHaveBeenCalled();
  else expect(warning).toHaveBeenCalledWith(expect.stringContaining("one"));
});

it.each([
  "both",
  "lost reply",
  "trash unavailable",
  "thumbnail changed",
  "original refused",
  "thumbnail refused",
])("checks each binary after the last upload step fails (%s)", async (condition) => {
  warning.mockClear();
  const s = setup();
  const original = `${ROOT}photos/originals/one.png`;
  const thumbnail = `${ROOT}photos/thumbs/one.webp`;
  const tags = new Map<string, string | null>();
  const removed: string[] = [];
  s.session.fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith("/.trash/") && condition === "trash unavailable")
      return new Response(null, { status: 403 });
    if (init?.method === "DELETE") {
      removed.push(url);
      expect(new Headers(init.headers).get("if-match")).toBe(tags.get(url));
      if (
        (condition === "original refused" && url === original) ||
        (condition === "thumbnail refused" && url === thumbnail)
      )
        return new Response(null, { status: 403 });
    }
    if (url === ITEM && init?.method === "PUT") {
      if (condition === "lost reply") await s.pod.fetch(input, init);
      throw new TypeError("No reply");
    }
    const result = await s.pod.fetch(input, init);
    if (init?.method === "PUT" && (url === original || url === thumbnail)) {
      tags.set(url, result.headers.get("etag"));
      result.headers.delete("etag");
    }
    return result;
  };
  const work = s.visit();
  expect(await s.send(work, false)).toMatchObject({ ok: false });
  expect(tags.size).toBe(2);
  if (condition === "thumbnail changed")
    await s.pod.fetch(thumbnail, { method: "PUT", body: "new" });
  await work.abandon?.("one", "a.png");
  const uncertain = condition === "lost reply" || condition === "trash unavailable";
  expect(removed).toEqual(
    uncertain ? [] : condition === "thumbnail changed" ? [original] : [original, thumbnail],
  );
  expect(await s.has(ITEM)).toBe(condition === "lost reply");
  expect(await s.has(original)).toBe(uncertain || condition === "original refused");
  expect(await s.has(thumbnail)).toBe(
    uncertain || condition === "thumbnail changed" || condition === "thumbnail refused",
  );
  if (condition === "both") expect(warning).not.toHaveBeenCalled();
  else {
    expect(warning).toHaveBeenCalledOnce();
    const [message] = warning.mock.calls[0] ?? [];
    expect(message.includes("originals/one.png")).toBe(await s.has(original));
    expect(message.includes("thumbs/one.webp")).toBe(await s.has(thumbnail));
  }
});

it.each([
  "before cleanup",
  "before deletion",
  "after the original",
])("does not continue cleanup or show another account a file name after sign-out %s", async (when) => {
  warning.mockClear();
  const s = setup();
  const original = `${ROOT}photos/originals/one.png`;
  const thumbnail = `${ROOT}photos/thumbs/one.webp`;
  let active = true;
  Object.assign(s.session, { active: () => active });
  const removed: string[] = [];
  s.session.fetch = async (input, init) => {
    const url = String(input);
    if (url === ITEM && init?.method === "PUT") return new Response(null, { status: 503 });
    if (init?.method === "DELETE") removed.push(url);
    const response = await s.pod.fetch(input, init);
    if (init?.method === "PUT" && [original, thumbnail].includes(url))
      response.headers.delete("etag");
    if (when === "before deletion" && url === ITEM && init?.method === "HEAD") active = false;
    if (when === "after the original" && url === original && init?.method === "DELETE")
      active = false;
    return response;
  };
  const work = s.visit();
  expect((await s.send(work, false)).ok).toBe(false);
  if (when === "before cleanup") active = false;
  await work.abandon?.("one", "My private photo.png");
  expect(active).toBe(false);
  expect(removed).toEqual(when === "after the original" ? [original] : []);
  expect(await s.has(thumbnail)).toBe(true);
  expect(warning).not.toHaveBeenCalled();
});
