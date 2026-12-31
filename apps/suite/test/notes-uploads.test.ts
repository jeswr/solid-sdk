// AUTHORED-BY GPT-6.3 Astra
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createNotesStore } from "../src/apps/notes/lib/model/store";
import { CAPTURE_QUEUE_PREFIX } from "../src/apps/notes/lib/offline/keys";
import { unfinishedUploads } from "../src/apps/notes/lib/offline/uploads";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { purgeDeviceKeys } from "../src/lib/session/device-storage";
import "./drive-ui-dom";

const root = "https://uploads.example/alice/";
const webId = `${root}profile/card#me`;
const media = `${root}notes/media/`;
const day = 86_400_000;
const later = (days = 31) => vi.setSystemTime(Date.now() + days * day);
const file = (type = "image/png") => new Blob(["first"], { type });
const receipts = () =>
  Object.keys(localStorage).filter((key) => key.startsWith("suite.notes.uploads.v1:"));

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  localStorage.clear();
});

function fixture() {
  const pod = createDemoPod({ root });
  const fetch = vi.fn(pod.fetch);
  const open = (owner = webId, podRoot = root) =>
    createNotesStore({ fetch, webId: owner, podRoot });
  const store = open();
  const tidy = (inUse = () => [] as string[]) =>
    open().tidyUploads(
      () => true,
      inUse,
      () => [],
    );
  const deleted = () => fetch.mock.calls.filter(([, init]) => init?.method === "DELETE");
  return { pod, fetch, open, store, tidy, deleted };
}

it("rechecks only unclaimed creates after 30 days, including recordings and late replies", async () => {
  const { store, fetch, pod, deleted, tidy, open } = fixture();
  const upload = store.uploadImage(file("audio/webm;codecs=opus"));
  const picture = await store.uploadImage(file());
  const voice = await upload;
  const kept = await store.uploadImage(file());
  const manual = `${media}${crypto.randomUUID()}.png`;
  await pod.fetch(manual, { method: "PUT", body: file() });
  await store.create({ title: "Keep", body: `<img src="${kept}">` });
  expect(receipts()).toHaveLength(2);
  const etags = new Map<string, string | null>();
  for (const src of [picture, voice])
    etags.set(src, (await pod.fetch(src, { method: "HEAD" })).headers.get("etag"));
  fetch.mockClear();
  later(29);
  await tidy();
  later(1);
  for (const other of [open(`${root}other`), open(webId, `${root}second/`)])
    await other.tidyUploads(
      () => true,
      () => [],
      () => [],
    );
  await store.tidyUploads(
    () => false,
    () => [],
    () => [],
  );
  expect(fetch).not.toHaveBeenCalled();
  expect(await tidy()).toEqual({ deleted: 2, failed: 0, kept: 0 });
  expect(deleted()).toHaveLength(2);
  for (const [url, options] of deleted()) {
    expect(etags.has(String(url))).toBe(true);
    expect(options?.headers).toEqual({ "if-match": etags.get(String(url)) });
  }
  for (const url of [manual, kept]) expect(await (await pod.fetch(url)).text()).toBe("first");
  expect(receipts()).toHaveLength(0);
  fetch.mockClear();
  await tidy();
  expect(fetch).not.toHaveBeenCalled();
});

it("protects a waiting picture id, device drafts and text in memory, then tidies after discard", async () => {
  const { store, fetch, tidy } = fixture();
  const id = crypto.randomUUID();
  const picture = await store.uploadImage(file(), id);
  const voice = await store.uploadImage(file("audio/ogg"));
  const drawing = await store.uploadImage(file());
  localStorage.setItem(`${CAPTURE_QUEUE_PREFIX}one`, JSON.stringify({ pictures: [{ id }] }));
  localStorage.setItem("notes-capture-draft:two", JSON.stringify({ images: [{ src: voice }] }));
  later();
  fetch.mockClear();
  await tidy(() => [drawing]);
  expect(fetch).not.toHaveBeenCalled();
  expect(receipts()).toHaveLength(3);
  localStorage.removeItem(`${CAPTURE_QUEUE_PREFIX}one`);
  localStorage.removeItem("notes-capture-draft:two");
  expect(await tidy(() => [picture])).toMatchObject({ deleted: 2 });
  expect(await tidy()).toMatchObject({ deleted: 1 });
});

it("does not claim an existing upload on retry or overwrite a different picture", async () => {
  const { store, pod, deleted, tidy } = fixture();
  const id = crypto.randomUUID();
  const url = `${media}${id}.png`;
  await pod.fetch(url, { method: "PUT", body: file() });
  expect(await store.uploadImage(file(), id)).toBe(url);
  await expect(store.uploadImage(new Blob(["other"], { type: "image/png" }), id)).rejects.toThrow();
  later();
  await tidy();
  expect(deleted()).toEqual([]);
  expect(await (await pod.fetch(url)).text()).toEqual("first");
  expect(receipts()).toEqual([]);
});

it("keeps a linked upload even when its note write lost the reply, and keeps replaced files", async () => {
  const { pod, store, fetch, tidy, deleted } = fixture();
  const used = await store.uploadImage(file());
  const changed = await store.uploadImage(file("audio/mp4"));
  fetch.mockImplementation(async (input, init) => {
    const response = await pod.fetch(input, init);
    if (init?.method === "PUT" && String(input).endsWith(".ttl"))
      throw new TypeError("Failed to fetch");
    return response;
  });
  await expect(store.create({ title: "Trip", body: `<img src="${used}">` })).rejects.toThrow();
  await pod.fetch(changed, {
    method: "PUT",
    headers: { "content-type": "audio/mp4" },
    body: new Blob(["later"], { type: "audio/mp4" }),
  });
  later();
  expect(await tidy()).toEqual({ deleted: 0, failed: 0, kept: 2 });
  expect(deleted()).toEqual([]);
  expect(await (await pod.fetch(changed)).text()).toBe("later");
  expect((await store.list("active"))[0]?.body).toContain(used);
});

it("keeps a recording linked from Trash by another device during the final version check", async () => {
  const { store, tidy, fetch, pod, deleted } = fixture();
  const src = await store.uploadImage(file("audio/ogg"));
  const other = createNotesStore({ webId: `${root}second#me`, podRoot: root, fetch: pod.fetch });
  later();
  fetch.mockImplementation(async (input, init) => {
    const answer = await pod.fetch(input, init);
    if (input === src && init?.method === "HEAD") {
      const note = await other.create({
        title: "Weather",
        body: `<p><a href="${src}">Listen</a></p>`,
      });
      await other.trash(note);
      expect(receipts()).toHaveLength(1);
    }
    return answer;
  });
  expect(await tidy()).toMatchObject({ kept: 1 });
  expect(deleted()).toHaveLength(0);
  expect((await other.list("trashed"))[0]?.body).toContain(src);
  expect(pod.has(src)).toBe(true);
});

it("requires the original receipt even if a different tab withdraws it during the final checks", async () => {
  const { store, tidy, deleted, fetch, pod } = fixture();
  const src = await store.uploadImage(file());
  later();
  fetch.mockImplementation(async (input, init) => {
    const answer = await pod.fetch(input, init);
    if (input === src && init?.method === "HEAD") {
      expect(receipts()).toHaveLength(1);
      localStorage.removeItem(receipts()[0] as string);
    }
    return answer;
  });
  expect(await tidy()).toMatchObject({ kept: 1 });
  expect(deleted()).toEqual([]);
});

it("leaves receipts alone if the session ends during the last outbox check", async () => {
  const { store, deleted } = fixture();
  await store.uploadImage(file());
  later();
  let checks = 0;
  const result = await store.tidyUploads(
    () => checks < 2,
    () => [],
    () => {
      checks++;
      return [];
    },
  );
  expect(result).toMatchObject({ stopped: "offline", deleted: 0 });
  expect(receipts()).toHaveLength(1);
  expect(deleted()).toEqual([]);
});

it("keeps the receipt across an interrupted version check and retires it for a missing file", async () => {
  const { store, pod, fetch, tidy, deleted } = fixture();
  const src = await store.uploadImage(file());
  later();
  let status = 503;
  fetch.mockImplementation(async (input, init) =>
    input === src && init?.method === "HEAD"
      ? new Response(null, { status })
      : pod.fetch(input, init),
  );
  expect(await tidy()).toMatchObject({ stopped: "failed", failed: 1 });
  expect(receipts()).toHaveLength(1);
  status = 403;
  expect(await tidy()).toMatchObject({ stopped: "failed", denied: true });
  expect(receipts()).toHaveLength(1);
  status = 410;
  expect(await tidy()).toMatchObject({ kept: 1 });
  expect(receipts()).toHaveLength(0);
  expect(deleted()).toHaveLength(0);
});

it("defers while the outbox is waiting or a file is unreadable, and retries after a refusal", async () => {
  const { store, pod, fetch, tidy, deleted } = fixture();
  const src = await store.uploadImage(file());
  later();
  await expect(
    store.tidyUploads(
      () => true,
      () => [],
      () => [{ op: "write", url: root }],
    ),
  ).rejects.toThrow("offline");
  fetch.mockImplementationOnce(async () => new Response(null, { status: 403 }));
  await expect(tidy()).rejects.toMatchObject({ status: 403 });
  fetch.mockImplementation(async (input, init) =>
    input === src && init?.method === "DELETE"
      ? new Response(null, { status: 403 })
      : pod.fetch(input, init),
  );
  expect(await tidy()).toMatchObject({ denied: true, failed: 1 });
  expect(receipts()).toHaveLength(1);
  expect(deleted()).toHaveLength(1);
  fetch.mockImplementation(pod.fetch);
  expect(await tidy()).toMatchObject({ deleted: 1 });
});

it.each([
  "unchanged",
  "same size",
  "no version",
  "refused",
  "replaced",
  "short",
  "resized",
])("checks the bytes only for an unused file when PUT omitted its version (%s)", async (state) => {
  const { store, pod, fetch, deleted, tidy } = fixture();
  fetch.mockImplementation(async (input, init) => {
    const response = await pod.fetch(input, init);
    if (String(input).startsWith(media) && init?.method === "PUT") response.headers.delete("etag");
    return response;
  });
  const src = await store.uploadImage(file("audio/webm"));
  const saved = await store.uploadImage(file());
  await store.create({ title: "Letter", body: `<img src="${saved}">` });
  expect(receipts()).toHaveLength(1);
  const receipt = JSON.parse(localStorage.getItem(receipts()[0] as string) as string);
  expect(receipt).toMatchObject({ etag: null, hash: expect.stringMatching(/^[a-f0-9]{64}$/) });
  expect(fetch.mock.calls.filter(([url]) => url === src || url === saved)).toHaveLength(2);
  if (state === "same size" || state === "resized")
    await pod.fetch(src, {
      method: "PUT",
      headers: { "content-type": "audio/webm" },
      body: new Blob([state === "same size" ? "other" : "larger"], { type: "audio/webm" }),
    });
  const version = (await pod.fetch(src, { method: "HEAD" })).headers.get("etag");
  later();
  const checks: (string | null)[] = [];
  fetch.mockImplementation(async (input, init) => {
    const response = await pod.fetch(input, init);
    if (input !== src) return response;
    if (init?.method === "HEAD" && state === "no version") response.headers.delete("etag");
    if ((init?.method ?? "GET") === "GET") {
      checks.push(new Headers(init?.headers).get("if-match"));
      if (state === "refused") return new Response(null, { status: 403 });
      if (state === "replaced")
        return new Response(
          new ReadableStream({
            cancel: () => Promise.reject(new Error("Already closed")),
          }),
          { headers: { etag: '"later"' } },
        );
      if (state === "short") return new Response("cut", { headers: response.headers });
    }
    return response;
  });
  const result = await tidy();
  expect(checks).toEqual(["no version", "resized"].includes(state) ? [] : [version]);
  if (state === "refused") expect(result).toMatchObject({ denied: true, stopped: "failed" });
  if (state === "unchanged") {
    expect(deleted()).toHaveLength(1);
    expect(deleted()[0]?.[0]).toBe(src);
    expect(new Headers(deleted()[0]?.[1]?.headers).get("if-match")).toBe(version);
  } else expect(deleted()).toHaveLength(0);
  expect(pod.has(saved)).toBe(true);
  expect(pod.has(src)).toBe(state !== "unchanged");
});

it("ignores damaged, weak, unscoped or unknown uploads and clears receipts on sign-out", async () => {
  const { store, tidy, fetch } = fixture();
  const uploads = unfinishedUploads(webId, root);
  const url = `${media}${crypto.randomUUID()}.png`;
  await expect(store.uploadImage(file(), "../another")).rejects.toBeInstanceOf(RangeError);
  await unfinishedUploads(webId, root, () => false).created(url, '"late"', file());
  const unavailable = file();
  vi.spyOn(unavailable, "arrayBuffer").mockRejectedValue(new Error("unavailable"));
  await uploads.created(url, null, unavailable);
  await uploads.created(url, 'W/"old"', unavailable);
  await uploads.created(`${media}not-mine.png`, '"one"', file());
  await uploads.created(url.replace("alice", "other"), '"one"', file());
  expect(receipts()).toEqual([]);
  await uploads.created(url.replace(".png", ".pdf"), '"one"', file());
  await uploads.created(url, '"one"', file());
  const entry = receipts().find((key) => key.endsWith('.png"]')) as string;
  localStorage.setItem(entry.replace(".png", "/bad.png"), "{}");
  localStorage.setItem(entry.replace(".png", ".gif"), "");
  later();
  for (const bad of ["{}", "broken", JSON.stringify({ etag: "*", at: 1, bytes: 5 })]) {
    localStorage.setItem(entry, bad);
    await tidy();
  }
  expect(fetch).not.toHaveBeenCalled();
  purgeDeviceKeys({ id: "owner", kind: "solid", storageUrl: root, webId });
  expect(receipts()).toHaveLength(0);
  const set = vi.spyOn(window.Storage.prototype, "setItem").mockImplementation(() => {
    throw Error("blocked");
  });
  const src = await store.uploadImage(file());
  set.mockRestore();
  expect(receipts()).toHaveLength(0);
  const remove = vi.spyOn(window.Storage.prototype, "removeItem").mockImplementation(() => {
    throw Error("blocked");
  });
  await store.create({ title: "Still saved", body: `<img src="${src}"><img src="${media}a.png">` });
  remove.mockRestore();
});
