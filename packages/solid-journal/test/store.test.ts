// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex (GPT-6.1 Sol)

import type { TypeIndex } from "@jeswr/pod-type-index";
import { createPodClient, type PodClient, StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { beforeEach, expect, it, vi } from "vitest";
import { entryEntity } from "../src/model.js";
import {
  JournalPhotoLeftError,
  JournalPrivacyError,
  protectJournal,
  verifyJournalResource,
} from "../src/privacy.js";
import { createJournalStore, openJournal, validatePhoto } from "../src/store.js";

vi.mock("../src/privacy.js", async (original) => ({
  ...(await original<typeof import("../src/privacy.js")>()),
  protectJournal: vi.fn(async () => {}),
  verifyJournalResource: vi.fn(async () => {}),
}));
vi.mock("@jeswr/storage-client", async (original) => ({
  ...(await original<typeof import("@jeswr/storage-client")>()),
  createPodClient: vi.fn(),
}));
const root = "https://pod.example/";
const owner = `${root}profile#me`;
const data = { created: new Date("2026-11-11"), text: "A good day." };
function fixture(protocol: "solid" | "lws" = "solid") {
  const storage = createMemoryStorage({ root, protocol, pageSize: 2 });
  const index: TypeIndex = {
    register: vi.fn(async () => undefined),
    find: vi.fn(),
    findAll: vi.fn(),
    findRegistrations: vi.fn(),
    findAllRegistrations: vi.fn(),
    unregister: vi.fn(),
    listClasses: vi.fn(),
  };
  return { storage, index, store: createJournalStore(storage, index, owner, vi.fn()) };
}
beforeEach(() => vi.clearAllMocks());
it("initialises once, respects returned container URLs and registers privately", async () => {
  const { storage, index, store } = fixture();
  const create = vi.spyOn(storage, "create");
  await store.initialize();
  await store.initialize();
  expect(create).toHaveBeenCalledTimes(1);
  expect(index.register).toHaveBeenCalledWith(
    entryEntity.typeIri,
    { container: store.container },
    { index: "private" },
  );
  expect(protectJournal).toHaveBeenCalledWith(
    storage,
    store.container,
    owner,
    expect.any(Function),
    true,
    undefined,
  );
  const other = fixture("lws");
  await other.store.initialize();
  expect(other.store.container).toMatch(/^https:\/\/pod.example\//);
});
it("handles container creation races, and propagates non-404, failed create and privacy errors", async () => {
  const { storage, store } = fixture();
  const head = vi.spyOn(storage, "head");
  head.mockRejectedValueOnce(new Error("offline"));
  await expect(store.initialize()).rejects.toThrow("offline");
  vi.spyOn(storage, "create").mockImplementationOnce(async () => {
    throw new Error("quota");
  });
  await expect(store.initialize()).rejects.toThrow("quota");
  const originalCreate = storage.create;
  vi.spyOn(storage, "create").mockImplementationOnce(async (container, body, opts) => {
    await originalCreate(container, body, opts);
    throw new StorageError("conflict", { url: container, method: "PUT" });
  });
  await store.initialize();
  vi.mocked(protectJournal).mockRejectedValueOnce(new Error("shared"));
  await expect(store.list()).rejects.toThrow("shared");
});
it("serializes the server-assigned URL after the size preflight", async () => {
  const { storage, store } = fixture();
  await store.initialize();
  const create = storage.create.bind(storage);
  vi.spyOn(storage, "create").mockImplementationOnce((parent, body, opts) =>
    create(parent, body, { ...opts, name: "assigned.ttl" }),
  );
  const saved = await store.save(data);
  expect(saved.url).toBe(`${store.container}assigned.ttl`);
  expect(await store.read(saved.url)).toEqual(saved);
});
it("prevents an entry from growing past its UTF-8 read budget", async () => {
  const { store, storage } = fixture();
  await store.initialize();
  const original = await store.save(data);
  const create = vi.spyOn(storage, "create");
  const large = { ...data, text: "é".repeat(8 * 1024 * 1024) };
  await expect(store.save(large, original)).rejects.toThrow(RangeError);
  await expect(store.save(large)).rejects.toThrow(RangeError);
  expect(create).not.toHaveBeenCalled();
  expect((await store.read(original.url)).text).toBe(data.text);
});
it("passes a trusted ACP dialect to every privacy check, and none by default", async () => {
  const { storage, store } = fixture();
  await store.initialize();
  const entry = await store.save(data);
  vi.mocked(verifyJournalResource).mockClear();
  await store.read(entry.url);
  expect(verifyJournalResource).toHaveBeenCalledWith(storage, entry.url, owner, undefined);
  const acp = createJournalStore(storage, null, owner, vi.fn(), { acpDialect: "ess" });
  await acp.initialize();
  expect(protectJournal).toHaveBeenLastCalledWith(
    storage,
    acp.container,
    owner,
    expect.any(Function),
    false,
    "ess",
  );
  await acp.read(entry.url);
  expect(verifyJournalResource).toHaveBeenLastCalledWith(storage, entry.url, owner, "ess");
  vi.mocked(createPodClient).mockResolvedValue({
    storage,
    features: storage.features,
    description: { protocol: "solid" },
  } as PodClient);
  const opened = await openJournal(vi.fn(), root, owner, { acpDialect: "css" });
  await opened.list();
  expect(protectJournal).toHaveBeenLastCalledWith(
    storage,
    opened.container,
    owner,
    expect.any(Function),
    false,
    "css",
    expect.anything(), // The sweep that shares this listing's policy reads.
  );
});
it("round-trips and conditionally edits/deletes entries, preserving date order over all pages", async () => {
  const { storage, store } = fixture();
  await store.initialize();
  const first = await store.save(data);
  const later = await store.save({ ...data, created: new Date("2026-11-12") });
  await store.save({ ...data, text: "Third" });
  await storage.create(store.container, "photo", { name: "x.jpg", contentType: "image/jpeg" });
  await storage.create(store.container, null, { name: "folder", kind: "container" });
  const list = await store.list();
  expect(list).toHaveLength(3);
  expect(list[0]?.url).toBe(later.url);
  const next = await store.save({ ...data, text: "Edited" }, first);
  expect(next.text).toBe("Edited");
  await expect(store.save(data, first)).rejects.toMatchObject({ code: "precondition-failed" });
  await expect(store.save(data, { ...next, etag: null })).rejects.toThrow("Reload");
  await expect(store.remove({ ...next, etag: null })).rejects.toThrow("Reload");
  await store.remove(next);
  expect(await store.list()).toHaveLength(2);
  await expect(store.remove({ ...next, url: `${root}elsewhere.ttl` })).rejects.toThrow();
});
it("reports entries as they arrive, the last written first, once the folder is checked", async () => {
  let now = Date.parse("2026-11-20T10:00:00Z");
  const storage = createMemoryStorage({ root, protocol: "solid", clock: () => now });
  const store = createJournalStore(storage, null, owner, vi.fn());
  await store.initialize();
  for (const text of ["First", "Second", "Third"]) {
    now += 60_000;
    await store.save({ ...data, text });
  }
  const reads = vi.spyOn(storage, "readRdf");
  const counts: number[] = [];
  await store.list({ onProgress: (soFar) => counts.push(soFar().length) });
  expect(counts).toEqual([1, 2, 3]);
  const [first] = reads.mock.calls;
  expect((await store.read(first?.[0] as string)).text).toBe("Third");

  // Opening reads ahead: a listing that joins late starts with what is already there.
  await store.initialize({ opening: true });
  await new Promise((resolve) => setTimeout(resolve, 20));
  const late: number[] = [];
  await store.list({ onProgress: (soFar) => late.push(soFar().length) });
  expect(late).toEqual([3]);

  // A folder that fails its check says nothing about what it holds.
  vi.mocked(protectJournal).mockRejectedValueOnce(new JournalPrivacyError("shared"));
  const never = vi.fn();
  await expect(store.list({ onProgress: never })).rejects.toThrow("shared");
  expect(never).not.toHaveBeenCalled();
});
it("reads only the entries written since it last listed them, when asked", async () => {
  let now = Date.parse("2026-11-20T10:00:00Z");
  const storage = createMemoryStorage({ root, protocol: "solid", clock: () => now });
  const store = createJournalStore(storage, null, owner, vi.fn());
  await store.initialize();
  const kept = await store.save({ ...data, text: "Kept" });
  const edited = await store.save({ ...data, text: "Edited" });
  const removed = await store.save({ ...data, text: "Removed" });
  await store.list();
  now += 60_000;
  await store.save({ ...data, text: "Edited again" }, edited);
  await store.remove(removed);
  const reads = vi.spyOn(storage, "readRdf");
  const texts = async (options = {}) => (await store.list(options)).map(({ text }) => text).sort();
  expect(await texts({ onlyChanged: true })).toEqual(["Edited again", "Kept"]);
  expect(reads.mock.calls.map(([url]) => url)).toEqual([edited.url]);
  // Without being asked, everything is read and checked again.
  reads.mockClear();
  await texts();
  expect(reads.mock.calls.map(([url]) => url)).toContain(kept.url);

  // Something written within the same second as its listing could change again unseen, and a
  // folder that gives no times can't say what changed.
  now = Date.now();
  await store.save({ ...data, text: "Just now" }, (await store.list())[0]);
  await store.list();
  reads.mockClear();
  await store.list({ onlyChanged: true });
  expect(reads).toHaveBeenCalledTimes(1);
  const { listAll } = storage;
  vi.spyOn(storage, "listAll").mockImplementation(async function* (...args) {
    for await (const item of listAll(...args)) yield { ...item, modified: null };
  });
  await store.list();
  reads.mockClear();
  await store.list({ onlyChanged: true });
  expect(reads).toHaveBeenCalledTimes(2);
});
it("shares policy reads between the photos of one page, and not for long", async () => {
  const { store } = fixture();
  await store.initialize();
  const url = await store.attach(new Blob(["photo"], { type: "image/png" }));
  vi.mocked(verifyJournalResource).mockClear();
  const now = vi.spyOn(Date, "now").mockReturnValue(1000);
  await store.photo(url);
  await store.photo(url);
  now.mockReturnValue(60_000);
  await store.photo(url);
  now.mockRestore();
  const sweeps = vi.mocked(verifyJournalResource).mock.calls.map((call) => call[4]);
  expect(sweeps[0]).toBeDefined();
  expect(sweeps[1]).toBe(sweeps[0]);
  expect(sweeps[2]).not.toBe(sweeps[0]);
});
it("rejects invalid records, empty placeholder races, missing validators and partial list failures", async () => {
  const { storage, store } = fixture();
  await store.initialize();
  await expect(store.save({ ...data, text: " " })).rejects.toThrow();
  vi.spyOn(storage, "read").mockResolvedValueOnce({
    ...(await storage.head(store.container)),
    text: async () => "",
    etag: null,
  });
  await expect(store.save(data)).rejects.toThrow("safely");
  vi.spyOn(storage, "read").mockResolvedValueOnce({
    ...(await storage.head(store.container)),
    text: async () => "not empty",
  });
  await expect(store.save(data)).rejects.toThrow();
  const url = `${store.container}malformed.ttl`;
  await storage.create(store.container, await entryEntity.serialize(url, { ...data, text: "" }), {
    name: "malformed.ttl",
    contentType: "text/turtle",
  });
  await expect(store.list()).rejects.toThrow("couldn't be read");
});
it("accepts only bounded inert photo types and confines all attachment URLs", async () => {
  const { storage, store } = fixture();
  await store.initialize();
  for (const type of ["image/jpeg", "image/png", "image/webp", "image/gif"]) {
    const url = await store.attach(new Blob(["photo"], { type }));
    expect((await store.photo(url)).type).toBe(type);
  }
  for (const photo of [
    new Blob([], { type: "image/png" }),
    new Blob(["svg"], { type: "image/svg+xml" }),
    new Blob([new Uint8Array(10 * 1024 * 1024 + 1)], { type: "image/jpeg" }),
  ])
    expect(() => validatePhoto(photo)).toThrow();
  validatePhoto(new Blob([new Uint8Array(10 * 1024 * 1024)], { type: "image/png" }));
  for (const url of [
    "https://foreign.example/a.png",
    `${store.container}../profile/card`,
    `${store.container}photo.png?x=1`,
    `${store.container}photo.png#x`,
    `${store.container}nested/photo.png`,
    store.container,
  ])
    await expect(store.photo(url)).rejects.toThrow();
  const text = await storage.create(store.container, "text", {
    name: "text.txt",
    contentType: "text/plain",
  });
  await expect(store.photo(text.url)).rejects.toThrow("supported photo");
});
it("uses discovery for real pods and refuses unsupported private provisioning on LWS", async () => {
  const { storage } = fixture();
  vi.mocked(createPodClient).mockResolvedValue({
    storage,
    features: storage.features,
    description: { protocol: "solid" },
  } as PodClient);
  const store = await openJournal(vi.fn(), root, owner);
  expect(store.container).toBe(`${root}journal/`);
  vi.mocked(createPodClient).mockResolvedValue({
    storage,
    features: storage.features,
    description: { protocol: "lws" },
  } as PodClient);
  await expect(openJournal(vi.fn(), root, owner)).rejects.toThrow("Solid pod");
  expect((await openJournal(vi.fn(), root, owner, { solidFixture: true })).container).toBe(
    `${root}journal/`,
  );
});

it("refuses to provision when the discovered Solid root differs from the selected pod", async () => {
  const { storage } = fixture();
  const create = vi.spyOn(storage, "create");
  vi.mocked(createPodClient).mockResolvedValue({
    storage,
    features: storage.features,
    description: { protocol: "solid" },
  } as PodClient);
  await expect(openJournal(vi.fn(), `${root}alice/`, owner)).rejects.toThrow(
    "does not match the discovered storage root",
  );
  expect(create).not.toHaveBeenCalled();
});

it("opens and provisions a journal with a WebID hosted outside the selected pod", async () => {
  const { storage } = fixture();
  vi.mocked(createPodClient).mockResolvedValue({
    storage,
    features: storage.features,
    description: { protocol: "solid" },
  } as PodClient);
  const fetch = vi.fn();
  const foreignOwner = "https://identity.example/profile#me";
  const store = await openJournal(fetch, root, foreignOwner);
  await store.initialize();
  expect(store.container).toBe(`${root}journal/`);
  expect(protectJournal).toHaveBeenCalledWith(
    storage,
    store.container,
    foreignOwner,
    fetch,
    true,
    undefined,
  );
  expect(fetch).not.toHaveBeenCalled();
  expect(await store.save(data)).toMatchObject({ text: data.text });
});

it("retries a lost write response without creating a second entry", async () => {
  const { storage, store } = fixture();
  await store.initialize();
  const write = storage.write;
  vi.spyOn(storage, "write").mockImplementationOnce(async (...args) => {
    await write(...args);
    throw new Error("response lost");
  });
  await expect(store.save(data)).rejects.toThrow("response lost");
  const recovered = await store.save(data);
  expect(recovered.text).toBe(data.text);
  expect(await store.list()).toHaveLength(1);
});

it("refuses to reuse a reserved empty entry after its ETag changes", async () => {
  const { storage, store } = fixture();
  await store.initialize();
  const write = vi.spyOn(storage, "write").mockRejectedValueOnce(new Error("offline"));
  await expect(store.save(data)).rejects.toThrow("offline");
  const [url, , options] = write.mock.calls[0] ?? [];
  if (!url || !options) throw new Error("Missing reserved entry");
  await storage.write(url, "", options);
  await expect(store.save(data)).rejects.toMatchObject({ code: "precondition-failed" });
  expect(write).toHaveBeenCalledTimes(2);
});

it("classifies an oversized reserved entry body as a create conflict", async () => {
  const { storage, store } = fixture();
  await store.initialize();
  const write = vi.spyOn(storage, "write").mockRejectedValueOnce(new Error("offline"));
  await expect(store.save(data)).rejects.toThrow("offline");
  const url = write.mock.calls[0]?.[0];
  if (!url) throw new Error("Missing reserved entry");
  vi.spyOn(storage, "read").mockRejectedValueOnce(
    new StorageError("payload-too-large", { method: "GET", url }),
  );
  await expect(store.save(data)).rejects.toMatchObject({
    code: "precondition-failed",
    cause: { code: "payload-too-large" },
  });
  expect(write).toHaveBeenCalledOnce();
});

it("reads one private entry with its ETag without listing unrelated shared entries", async () => {
  const { storage, store } = fixture();
  await store.initialize();
  const saved = await store.save(data);
  const other = await store.save({ ...data, text: "Other" });
  vi.mocked(verifyJournalResource).mockImplementation(async (_, url) => {
    if (url === other.url) throw new JournalPrivacyError("shared");
  });
  const listing = vi.spyOn(storage, "listAll");
  const reads = vi.spyOn(storage, "readRdf");
  expect(await store.read(saved.url)).toEqual(saved);
  expect(listing).not.toHaveBeenCalled();
  expect(reads).toHaveBeenCalledExactlyOnceWith(
    saved.url,
    expect.objectContaining({ maxBytes: expect.any(Number) }),
  );
  await expect(store.read(other.url)).rejects.toThrow("shared");
  expect(reads).toHaveBeenCalledOnce();
  await expect(store.read("https://foreign.example/one.ttl")).rejects.toThrow("escapes");
  await expect(store.read(`${store.container}nested/one.ttl`)).rejects.toThrow("outside");
  await expect(store.read(`${store.container}missing.ttl`)).rejects.toMatchObject({
    code: "not-found",
  });
  const empty = await storage.create(store.container, "", {
    name: "empty.ttl",
    contentType: "text/turtle",
  });
  await expect(store.read(empty.url)).rejects.toThrow("no longer available");
  const invalid = await storage.create(
    store.container,
    await entryEntity.serialize(`${store.container}invalid.ttl`, { ...data, text: "" }),
    { name: "invalid.ttl", contentType: "text/turtle" },
  );
  await expect(store.read(invalid.url)).rejects.toThrow("couldn't be read");
});

it("reports private registration failures and clears the warning after a successful retry", async () => {
  const { index, store } = fixture();
  expect(store.registrationWarning).toBeUndefined();
  const denied = new JournalPrivacyError("Private preferences need review");
  const invalid = new StorageError("invalid-response", { method: "PUT", url: root });
  const conflict = new StorageError("conflict", { method: "PUT", url: root });
  vi.mocked(index.register)
    .mockRejectedValueOnce(denied)
    .mockRejectedValueOnce(invalid)
    .mockRejectedValueOnce(conflict);
  await store.initialize();
  expect(store.registrationWarning).toBe(denied.message);
  await store.initialize();
  expect(store.registrationWarning).toContain("valid private Type Index and preferences");
  await expect(store.initialize()).rejects.toBe(conflict);
  await store.initialize();
  expect(store.registrationWarning).toBeUndefined();
});

it("propagates registration setup errors other than an out-of-scope profile", async () => {
  const { storage } = fixture();
  const { features } = fixture("lws").storage;
  vi.mocked(createPodClient).mockResolvedValue({
    storage: { ...storage, features },
    features,
    description: { protocol: "solid" },
  } as PodClient);
  await expect(openJournal(vi.fn(), root, owner)).rejects.toThrow("Storage and features protocols");
});

it("uses a fresh reservation read but discards follow-up validators on save results", async () => {
  const { storage, store } = fixture();
  await store.initialize();
  const create = storage.create;
  let reservationEtag: string | null = null;
  vi.spyOn(storage, "create").mockImplementation(async (...args) => {
    const result = await create(...args);
    reservationEtag = result.etag;
    return { ...result, etag: '"from-follow-up"', etagSource: "follow-up" };
  });
  const write = storage.write;
  vi.spyOn(storage, "write").mockImplementation(async (...args) => ({
    ...(await write(...args)),
    etagSource: "follow-up",
  }));
  const saved = await store.save(data);
  expect(saved).toMatchObject({ text: data.text, etag: null });
  const fresh = await store.read(saved.url);
  expect(fresh.etag).toMatch(/^".+"$/);
  expect(reservationEtag).toMatch(/^".+"$/);
  expect(storage.write).toHaveBeenCalledWith(
    saved.url,
    expect.any(String),
    expect.objectContaining({ ifMatch: reservationEtag }),
  );
  expect(await store.save({ ...data, text: "Edited" }, fresh)).toMatchObject({
    url: saved.url,
    text: "Edited",
    etag: null,
  });
  expect(await store.read(saved.url)).toMatchObject({ text: "Edited" });
});

it("saves against the fresh strong version of an empty reservation with a weak PUT ETag", async () => {
  const { storage, store } = fixture();
  await store.initialize();
  const { create } = storage;
  vi.spyOn(storage, "create").mockImplementationOnce(async (...args) => ({
    ...(await create(...args)),
    etag: 'W/"weak"',
  }));
  const write = vi.spyOn(storage, "write");
  const saved = await store.save(data);
  expect(write).toHaveBeenCalledExactlyOnceWith(
    saved.url,
    expect.any(String),
    expect.objectContaining({ ifMatch: expect.stringMatching(/^".+"$/) }),
  );
  expect(await store.read(saved.url)).toEqual(saved);
});

it("never uses a weak read for the reservation, an edit or a deletion", async () => {
  const { storage, store } = fixture();
  await store.initialize();
  const original = await store.save(data);
  const weak = { ...original, etag: 'W/"weak"' };
  const { read } = storage;
  vi.spyOn(storage, "read").mockImplementationOnce(async (...args) => ({
    ...(await read(...args)),
    etag: weak.etag,
  }));
  const write = vi.spyOn(storage, "write");
  const remove = vi.spyOn(storage, "delete");
  await expect(store.save(data)).rejects.toMatchObject({ code: "precondition-failed" });
  await expect(store.save(data, weak)).rejects.toThrow("Reload");
  await expect(store.remove(weak)).rejects.toThrow("Reload");
  expect(write).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
});

it("preserves a reservation when its fresh read fails with a transport error", async () => {
  const { storage, store } = fixture();
  await store.initialize();
  const offline = new Error("offline");
  const create = vi.spyOn(storage, "create");
  const write = vi.spyOn(storage, "write");
  vi.spyOn(storage, "read").mockRejectedValueOnce(offline);
  await expect(store.save(data)).rejects.toBe(offline);
  expect(write).not.toHaveBeenCalled();
  expect(await store.save(data)).toMatchObject({ text: data.text });
  expect(create).toHaveBeenCalledOnce();
});

it("refuses an untyped attachment even if cancelling its unread body fails", async () => {
  const { storage, store } = fixture();
  await store.initialize();
  const { url } = await storage.create(store.container, "photo", {
    name: "photo.png",
    contentType: "image/png",
  });
  const cancel = vi.fn().mockRejectedValue(new Error("connection dropped"));
  const result = await storage.read(url);
  const blob = vi.fn(result.blob);
  vi.spyOn(storage, "read").mockResolvedValueOnce({
    ...result,
    blob,
    body: new ReadableStream({ cancel }),
    contentType: null,
  });
  await expect(store.photo(url)).rejects.toThrow("supported photo");
  expect(cancel).toHaveBeenCalledOnce();
  expect(blob).not.toHaveBeenCalled();
});
// sst-6ih2 (C-7): a new photo is confirmed private after the write, and removed if it is not.
async function unconfirmed(tagged: boolean | "weak") {
  const { storage, store } = fixture();
  await store.initialize();
  const create = storage.create.bind(storage);
  vi.spyOn(storage, "create").mockImplementationOnce(async (...args) => {
    const made = await create(...args);
    if (tagged === "weak") return { ...made, etag: 'W/"weak"' };
    return tagged ? made : { ...made, etag: null, etagSource: "follow-up" };
  });
  const failure = new JournalPrivacyError("shared");
  vi.mocked(verifyJournalResource).mockRejectedValueOnce(failure);
  return {
    storage,
    failure,
    attach: () => store.attach(new Blob(["photo"], { type: "image/png" })),
    left: async () =>
      (await storage.list(store.container)).items.filter((item) => item.url.endsWith(".png")),
  };
}
// Without an ETag in the response, the photo used to stay in the pod and nothing said so.
it.each([
  true,
  false,
])("removes a new photo that is not private (response ETag: %s)", async (tagged) => {
  const { storage, attach, left } = await unconfirmed(tagged);
  await expect(attach()).rejects.toThrow("shared");
  expect(verifyJournalResource).toHaveBeenCalledWith(
    storage,
    expect.stringMatching(/\.png$/),
    owner,
    undefined,
  );
  expect(await left()).toHaveLength(0);
});
it.each([
  "different bytes",
  "different type",
  "changed since HEAD",
  "read refused",
  "weak",
])("leaves the picture and warns if photo cleanup is unsafe (%s)", async (step) => {
  const { storage, attach, failure, left } = await unconfirmed(step === "weak" ? "weak" : false);
  const { head, read } = storage;
  const remove = vi.spyOn(storage, "delete");
  vi.spyOn(storage, "head").mockImplementationOnce(async (url, options) => {
    const original = await head(url, options);
    if (!original.etag) throw new Error("Missing test version");
    if (step === "different bytes" || step === "different type")
      await storage.write(url, step === "different bytes" ? "other" : "photo", {
        contentType: step === "different type" ? "image/jpeg" : "image/png",
        ifMatch: original.etag,
      });
    const result = await head(url, options);
    if (step === "changed since HEAD")
      await storage.write(url, "photo", { contentType: "image/png", ifMatch: original.etag });
    return result;
  });
  if (step === "read refused")
    vi.spyOn(storage, "read").mockRejectedValueOnce(new Error("refused"));
  await expect(attach()).rejects.toMatchObject({
    cause: failure,
    url: expect.stringMatching(/\.png$/),
  });
  expect(remove).not.toHaveBeenCalled();
  const [photo] = await left();
  if (!photo) throw new Error("Missing photo");
  const existing = await read(photo.url);
  expect(existing.contentType).toBe(step === "different type" ? "image/jpeg" : "image/png");
  expect(await existing.text()).toBe(step === "different bytes" ? "other" : "photo");
});

it("keeps the privacy failure when the photo is gone already", async () => {
  const { storage, attach, failure } = await unconfirmed(true);
  vi.spyOn(storage, "delete").mockRejectedValueOnce(
    new StorageError("not-found", { url: root, method: "DELETE" }),
  );
  await expect(attach()).rejects.toBe(failure);
});
it.each([
  "refused",
  "unversioned",
])("says where a photo is that could not be removed again (%s)", async (how) => {
  const { storage, attach, left, failure } = await unconfirmed(how === "refused");
  if (how === "refused") vi.spyOn(storage, "delete").mockRejectedValueOnce(new Error("offline"));
  else {
    const head = storage.head.bind(storage);
    vi.spyOn(storage, "head").mockImplementationOnce(async (...args) => ({
      ...(await head(...args)),
      etag: null,
    }));
  }
  const error = await attach().catch((cause) => cause);
  const [photo] = await left();
  expect(error).toBeInstanceOf(JournalPhotoLeftError);
  expect(error).toMatchObject({ url: photo?.url, cause: failure });
  expect(error.message).toContain(`still in your pod`);
  expect(error.message).toContain(photo?.url);
});
it("lists and reads an entry of only a photo, without words", async () => {
  const { store } = fixture();
  await store.initialize();
  const image = await store.attach(new Blob(["photo"], { type: "image/png" }));
  const saved = await store.save({ created: data.created, text: "", images: [image] });
  expect(saved).toMatchObject({ text: "", images: [image] });
  expect(await store.read(saved.url)).toMatchObject({ text: "", images: [image] });
  expect((await store.list())[0]).toMatchObject({ text: "", images: [image] });
});
