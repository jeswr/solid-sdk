// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6

import type { TypeIndex } from "@jeswr/pod-type-index";
import { type Entry, type StorageClient, StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createWalletRepository,
  limitedText,
  WalletPrivacyError,
  WalletUnsupportedError,
  walletItem,
} from "../src/index.js";

const owner = "https://pod.example/profile#me";
const permissions = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn() }));
vi.mock("@jeswr/pod-access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@jeswr/pod-access")>()),
  checkOwnerOnly: permissions.read,
}));
vi.mock("@jeswr/pod-access/roles", () => ({
  setGrants: permissions.write,
}));
const typeIndexFactory = vi.hoisted(() => ({ override: undefined as undefined | (() => never) }));
vi.mock("@jeswr/pod-type-index", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@jeswr/pod-type-index")>();
  return {
    ...actual,
    createTypeIndex: (...args: Parameters<typeof actual.createTypeIndex>) => {
      if (typeIndexFactory.override) return typeIndexFactory.override();
      return actual.createTypeIndex(...args);
    },
  };
});
const data = {
  name: "Test passport",
  kind: "passport" as const,
  created: new Date("2026-11-11"),
  modified: new Date("2026-11-11"),
};
function fixture(protocol: "solid" | "lws" = "solid") {
  const storage = createMemoryStorage({ root: "https://pod.example/", protocol });
  const typeIndex = { register: vi.fn(async () => undefined) } as unknown as TypeIndex;
  const repository = createWalletRepository({ storage, fetch: vi.fn(), webId: owner, typeIndex });
  return { storage, typeIndex, repository };
}
beforeEach(() => {
  typeIndexFactory.override = undefined;
  // As the real check does, refuse a resource that isn't there; anything that is counts as private.
  permissions.read
    .mockReset()
    .mockImplementation(async ({ storage, url }: { storage: StorageClient; url: string }) =>
      storage.head(url).then(
        () => ({ private: true }),
        () => refusedFor("unknown"),
      ),
    );
  permissions.write.mockReset().mockResolvedValue({ applied: [], failed: [] });
});
it("provisions empty folders through pod-access and registers only the private index", async () => {
  const { repository, typeIndex } = fixture();
  await repository.initialise();
  await repository.initialise();
  expect(permissions.write).toHaveBeenCalledTimes(4);
  expect(typeIndex.register).toHaveBeenCalledWith(
    "https://schema.org/DigitalDocument",
    { container: repository.base },
    { index: "private" },
  );
  expect(await repository.list()).toEqual([]);
});
it("refuses shared, unknown and unsupported access before records are written", async () => {
  const { repository } = fixture();
  permissions.read.mockResolvedValue({ private: false, reasons: [] });
  await expect(repository.initialise()).rejects.toBeInstanceOf(WalletPrivacyError);
  const other = fixture();
  permissions.write.mockResolvedValue({ failed: [{}] });
  await expect(other.repository.initialise()).rejects.toBeInstanceOf(WalletPrivacyError);
  await expect(fixture("lws").repository.initialise()).rejects.toThrow(/Solid storage/);
});
const refusedFor = (...reasons: string[]) => ({
  private: false,
  reasons: reasons.map((reason) => ({ subject: "unknown", modes: [], reason })),
});
it.each([
  "unsupported-model",
  "unrepresentable",
  "not-storage-root",
])("reports %s as an unsupported pod before provisioning any folder", async (reason) => {
  const { repository, storage, typeIndex } = fixture();
  const create = vi.spyOn(storage, "create");
  permissions.read.mockResolvedValue(refusedFor(reason));
  const failure = repository.initialise();
  await expect(failure).rejects.toBeInstanceOf(WalletUnsupportedError);
  await expect(failure).rejects.toThrow("This pod's access setup isn't supported by Wallet yet.");
  await expect(failure).rejects.not.toBeInstanceOf(WalletPrivacyError);
  expect(permissions.read).toHaveBeenCalledOnce();
  expect(permissions.read).toHaveBeenCalledWith(
    expect.objectContaining({ url: storage.root, ownerWebId: owner }),
  );
  expect(create).not.toHaveBeenCalled();
  expect(permissions.write).not.toHaveBeenCalled();
  expect(typeIndex.register).not.toHaveBeenCalled();
  // An existing wallet that later reports the same reason is not called shared either.
  await expect(repository.assertPrivate()).rejects.toBeInstanceOf(WalletUnsupportedError);
  await expect(fixture("lws").repository.initialise()).rejects.toBeInstanceOf(
    WalletUnsupportedError,
  );
});
it("keeps the shared-storage error for real sharing, unknown and mixed refusals", async () => {
  for (const reasons of [["non-owner"], ["unknown"], ["non-owner", "unrepresentable"], []]) {
    const { repository } = fixture();
    permissions.read.mockResolvedValue(refusedFor(...reasons));
    await expect(repository.assertPrivate()).rejects.toBeInstanceOf(WalletPrivacyError);
    // Sharing on the storage root itself does not block provisioning the private wallet.
    permissions.read.mockImplementation(async ({ url }: { url: string }) =>
      url === "https://pod.example/" ? refusedFor(...reasons) : { private: true },
    );
    await repository.initialise();
  }
});
it("skips the root support check on WAC, where the wallet folder's own ACL governs", async () => {
  const memory = createMemoryStorage({ root: "https://pod.example/" });
  const storage = {
    ...memory,
    features: {
      ...memory.features,
      accessControl: { state: "available", detail: { model: "wac" }, evidence: "fixture" },
    },
  } as typeof memory;
  const typeIndex = { register: vi.fn(async () => undefined) } as unknown as TypeIndex;
  await createWalletRepository({ storage, fetch: vi.fn(), webId: owner, typeIndex }).initialise();
  expect(permissions.read).not.toHaveBeenCalledWith(
    expect.objectContaining({ url: "https://pod.example/" }),
  );
});
it("propagates folder and access transport errors", async () => {
  const { storage, repository } = fixture();
  const head = vi
    .spyOn(storage, "head")
    .mockRejectedValue(
      new StorageError("forbidden", { message: "no", method: "HEAD", url: repository.base }),
    );
  await expect(repository.initialise()).rejects.toThrow("no");
  head.mockRestore();
  permissions.read.mockRejectedValueOnce(new Error("unavailable"));
  await expect(repository.assertPrivate()).rejects.toThrow("unavailable");
});
it("creates, reads, conditionally updates and deletes independent records", async () => {
  const { repository } = fixture();
  await repository.initialise();
  const item = await repository.save(data);
  expect(item.etag).toBeTruthy();
  expect((await repository.list())[0]).toMatchObject(data);
  const updated = await repository.save({ ...item, name: "Updated" }, item);
  expect((await repository.read(updated.url)).name).toBe("Updated");
  await expect(repository.save(data, item)).rejects.toMatchObject({ code: "precondition-failed" });
  const noVersion = { ...updated, etag: null };
  await repository.save(data, noVersion);
  await expect(repository.remove(noVersion)).rejects.toMatchObject({ code: "precondition-failed" });
  const latest = await repository.read(updated.url);
  await repository.remove({ ...latest, etag: null });
  expect(await repository.list()).toEqual([]);
});
it("skips and reports an item of an unknown kind, leaves its file as it is and never writes one", async () => {
  const { repository, storage } = fixture();
  await repository.initialise();
  const known = await repository.save(data);
  const body = (await walletItem.serialize(known.url, data)).replace('"passport"', '"gift-card"');
  expect(body).toContain('"gift-card"');
  const newer = await storage.create(repository.base, body, {
    name: "newer.ttl",
    contentType: "text/turtle",
  });
  const skipped: string[] = [];
  expect((await repository.list((url) => skipped.push(url))).map(({ url }) => url)).toEqual([
    known.url,
  ]);
  expect(skipped).toEqual([newer.url]);
  await expect(repository.read(newer.url)).rejects.toThrow(/invalid metadata/);
  const kept = await storage.read(newer.url);
  expect(await new Response(kept.body).text()).toBe(body);
  const unknown = { ...data, kind: "gift-card" } as unknown as typeof data;
  await expect(repository.save(unknown)).rejects.toThrow(/valid kind/);
});
it("rejects invalid metadata and non-wallet item addresses", async () => {
  const { storage, repository } = fixture();
  await repository.initialise();
  const file = await storage.create(repository.base, "", {
    name: "broken.ttl",
    contentType: "text/turtle",
  });
  await expect(repository.read(file.url)).rejects.toThrow(/invalid metadata/);
  for (const address of [
    "https://evil.example/a.ttl",
    repository.base,
    `${repository.files}a.ttl`,
    `${repository.base}a.ttl?query=1`,
    `${repository.base}a.ttl#it`,
    `${repository.base}a.json`,
  ]) {
    await expect(repository.read(address)).rejects.toThrow();
  }
});
it("refuses a new record that changed before its initial metadata write", async () => {
  const { storage, repository } = fixture();
  await repository.initialise();
  const realRead = storage.read.bind(storage);
  vi.spyOn(storage, "read").mockImplementation(async (url, options) => {
    const result = await realRead(url, options);
    return { ...result, etag: null };
  });
  await expect(repository.save(data)).rejects.toThrow(/changed before/);
});
it("accepts only bounded image and PDF attachments, scopes previews, and checks the response media type", async () => {
  const { storage, repository } = fixture();
  await repository.initialise();
  for (const type of ["image/jpeg", "image/png", "image/webp", "application/pdf"]) {
    const url = await repository.upload(new Blob(["test"], { type }));
    expect(await (await repository.preview(url)).text()).toBe("test");
  }
  await expect(repository.upload(new Blob(["html"], { type: "text/html" }))).rejects.toThrow(
    /Choose/,
  );
  await expect(
    repository.upload(new Blob([new Uint8Array(10_485_761)], { type: "image/png" })),
  ).rejects.toThrow(/Choose/);
  await expect(repository.preview("https://evil.example/file")).rejects.toThrow();
  const html = await storage.create(repository.files, "x", { contentType: "image/svg+xml" });
  await expect(repository.preview(html.url)).rejects.toThrow(/safely/);
  const big = await storage.create(repository.files, new Uint8Array(10_485_761), {
    contentType: "image/png",
  });
  await expect(repository.preview(big.url)).rejects.toThrow(/10 MiB/);
  await expect(repository.credential("https://evil.example/vc.json")).rejects.toThrow();
  await expect(repository.storeCredential("{}")).rejects.toThrow();
});
describe("bounded original JSON reads", () => {
  it("handles empty, multibyte and chunked input with a strict byte budget", async () => {
    expect(await limitedText(null)).toBe("");
    const bytes = new TextEncoder().encode("£test");
    expect(
      await limitedText(
        new ReadableStream({
          start(c) {
            c.enqueue(bytes.slice(0, 1));
            c.enqueue(bytes.slice(1));
            c.close();
          },
        }),
        6,
      ),
    ).toBe("£test");
    await expect(limitedText(new Blob(["too big"]).stream(), 2)).rejects.toThrow(/large/);
    await expect(limitedText(new Blob([new Uint8Array([255])]).stream())).rejects.toThrow();
    await expect(
      limitedText(
        new ReadableStream({
          start(c) {
            c.error(new Error("stream failed"));
          },
        }),
      ),
    ).rejects.toThrow(/stream failed/);
  });
});

it("checks linked preferences and index access during real private registration", async () => {
  const storage = createMemoryStorage({ root: "https://pod.example/" });
  await storage.create(storage.root, "<#me> a <http://xmlns.com/foaf/0.1/Person> .", {
    name: "profile",
    contentType: "text/turtle",
  });
  const repository = createWalletRepository({
    storage,
    // A new list is looked at once more after it is made.
    fetch: vi.fn(async () => new Response()),
    webId: owner,
  });
  await repository.initialise();
  await repository.initialise();
  const { createTypeIndex } = await import("@jeswr/pod-type-index");
  const index = createTypeIndex({ storage, features: storage.features, profile: owner });
  await index.unregister(
    "https://schema.org/DigitalDocument",
    { container: repository.base },
    { index: "private" },
  );
  await repository.initialise();
  const write = vi.spyOn(storage, "writeRdf");
  permissions.read.mockImplementation(async ({ url }: { url: string }) =>
    url.endsWith("privateTypeIndex.ttl")
      ? { private: false, reasons: [{ subject: "public", modes: ["read"], reason: "non-owner" }] }
      : { private: true },
  );
  // A shared index never blocks the wallet and is never written to.
  await repository.initialise();
  expect(repository.registration).toEqual({ state: "failed", reason: "shared" });
  expect(write).not.toHaveBeenCalled();
  await repository.save(data);
  permissions.read.mockResolvedValue({ private: true });
  expect(await repository.retryRegistration()).toEqual({ state: "registered" });
});
it("opens and stays usable when the WebID profile is outside the storage", async () => {
  const storage = createMemoryStorage({ root: "https://pod.example/" });
  const repository = createWalletRepository({
    storage,
    fetch: vi.fn(),
    webId: "https://id.example/card#me",
  });
  expect(repository.registration).toEqual({ state: "unavailable" });
  await repository.initialise();
  expect(repository.registration).toEqual({ state: "unavailable" });
  expect(await repository.retryRegistration()).toEqual({ state: "unavailable" });
  // Nothing is registered, so the settings folder is not provisioned for it either.
  await expect(storage.head("https://pod.example/settings/")).rejects.toMatchObject({
    code: "not-found",
  });
  const item = await repository.save(data);
  expect((await repository.list())[0]).toMatchObject(data);
  await repository.remove(item);
  expect(await repository.list()).toEqual([]);
});
it("reports registration state and rethrows unexpected Type Index constructor errors", async () => {
  const { repository } = fixture();
  expect(repository.registration).toEqual({ state: "pending" });
  // Retrying before the wallet folders are verified registers nothing.
  expect(await repository.retryRegistration()).toEqual({ state: "pending" });
  await repository.initialise();
  expect(repository.registration).toEqual({ state: "registered" });
  typeIndexFactory.override = () => {
    throw new StorageError("forbidden", { method: "GET", url: "https://pod.example/" });
  };
  const storage = createMemoryStorage({ root: "https://pod.example/" });
  expect(() => createWalletRepository({ storage, fetch: vi.fn(), webId: owner })).toThrow(
    StorageError,
  );
  typeIndexFactory.override = () => {
    throw new TypeError("broken");
  };
  expect(() => createWalletRepository({ storage, fetch: vi.fn(), webId: owner })).toThrow("broken");
});
it("opens and stays usable when settings/ is shared, registering nothing", async () => {
  const { repository, typeIndex, storage } = fixture();
  await storage.create(storage.root, null, { name: "settings", kind: "container" });
  const existing = permissions.read.getMockImplementation() as typeof permissions.read;
  permissions.read.mockImplementation(async (options: { url: string }) =>
    options.url === "https://pod.example/settings/"
      ? { private: false, reasons: [{ subject: "public", modes: ["read"], reason: "non-owner" }] }
      : existing(options),
  );
  await repository.initialise();
  expect(repository.registration).toEqual({ state: "failed", reason: "shared" });
  expect(typeIndex.register).not.toHaveBeenCalled();
  // The wallet folders were provisioned and verified: the wallet stays fully usable.
  await repository.assertPrivate();
  const item = await repository.save(data);
  expect((await repository.list())[0]).toMatchObject(data);
  await repository.remove(item);
  // A transport failure while checking settings/ is a failed registration, not sharing.
  permissions.read.mockImplementation(async ({ url }: { url: string }) => {
    if (url === "https://pod.example/settings/") throw new Error("unreachable");
    return { private: true };
  });
  expect(await repository.retryRegistration()).toEqual({ state: "failed", reason: "unknown" });
  permissions.read.mockImplementation(async ({ url }: { url: string }) =>
    url === "https://pod.example/settings/" ? refusedFor("unsupported-model") : { private: true },
  );
  expect(await repository.retryRegistration()).toEqual({ state: "failed", reason: "unsupported" });
  // Retrying once settings/ is private registers.
  permissions.read.mockResolvedValue({ private: true });
  expect(await repository.retryRegistration()).toEqual({ state: "registered" });
  expect(typeIndex.register).toHaveBeenCalledTimes(1);
  permissions.read.mockResolvedValue(refusedFor("unsupported-model"));
  await expect(repository.assertPrivate()).rejects.toBeInstanceOf(WalletUnsupportedError);
});
it("keeps the wallet usable when the index write fails, and keeps the error code only", async () => {
  const { repository, typeIndex } = fixture();
  vi.mocked(typeIndex.register).mockRejectedValueOnce(
    new StorageError("forbidden", {
      method: "PUT",
      url: "https://pod.example/",
      message: "secret",
    }),
  );
  await repository.initialise();
  expect(repository.registration).toEqual({ state: "failed", reason: "forbidden" });
  expect(JSON.stringify(repository.registration)).not.toContain("secret");
  await repository.save(data);
  expect(await repository.retryRegistration()).toEqual({ state: "registered" });
});
it("still refuses to write when the wallet folders themselves are shared", async () => {
  const { repository } = fixture();
  await repository.initialise();
  permissions.read.mockResolvedValue({
    private: false,
    reasons: [{ subject: "public", modes: ["read"], reason: "non-owner" }],
  });
  await expect(repository.save(data)).rejects.toBeInstanceOf(WalletPrivacyError);
  await expect(repository.initialise()).rejects.toBeInstanceOf(WalletPrivacyError);
});
it("handles a concurrent folder creator but rejects a server-assigned different location", async () => {
  const { repository, storage } = fixture();
  await repository.initialise();
  vi.spyOn(storage, "head").mockRejectedValueOnce(
    new StorageError("not-found", { method: "HEAD", url: repository.base, status: 404 }),
  );
  await repository.initialise();
  const assigned = fixture();
  const actualCreate = assigned.storage.create.bind(assigned.storage);
  vi.spyOn(assigned.storage, "create").mockImplementation(async (...args) => ({
    ...(await actualCreate(...args)),
    url: "https://pod.example/assigned/",
  }));
  await expect(assigned.repository.initialise()).rejects.toThrow(/unsupported wallet location/);
  const child = fixture();
  const childCreate = child.storage.create.bind(child.storage);
  vi.spyOn(child.storage, "create").mockImplementation(async (...args) => {
    const created = await childCreate(...args);
    return args[2]?.name === "files"
      ? { ...created, url: "https://pod.example/wallet/assigned/" }
      : created;
  });
  await expect(child.repository.initialise()).rejects.toThrow(/unsupported wallet folder/);
});
it("refuses invalid required metadata, ignores unrelated files and fails rather than truncating a large list", async () => {
  const { repository, storage } = fixture();
  await repository.initialise();
  await expect(repository.save({ ...data, name: "  " })).rejects.toThrow(/needs a name/);
  await storage.create(repository.base, "{}", {
    name: "unrelated.json",
    contentType: "application/json",
  });
  expect(await repository.list()).toEqual([]);
  await repository.save(data);
  const entries: Entry[] = [];
  for await (const entry of storage.listAll(repository.base))
    if (entry.url.endsWith(".ttl")) entries.push(entry);
  vi.spyOn(storage, "listAll").mockImplementation(async function* () {
    for (let index = 0; index < 501; index++) yield entries[0] as NonNullable<(typeof entries)[0]>;
  });
  await expect(repository.list()).rejects.toThrow(/500 documents/);
});
it("reads bounded original credential bytes and permits an empty supported preview", async () => {
  const { repository, storage } = fixture();
  await repository.initialise();
  const { credentialToJsonLd, generateKeyPairForSuite, issue } = await import("@jeswr/solid-vc");
  const key = await generateKeyPairForSuite(`${owner}#key`, "Ed25519");
  const vc = await issue({ credential: { issuer: owner, credentialSubject: { id: owner } }, key });
  const source = `\n${JSON.stringify({ ...credentialToJsonLd(vc), proof: vc.proof })}\n`;
  const url = await repository.storeCredential(source);
  expect(await repository.credential(url)).toBe(source);
  const named = await repository.storeCredential(source, "demo-credential.json");
  expect(named).toBe(new URL("demo-credential.json", repository.credentials).href);
  await expect(repository.storeCredential(source, "demo-credential.json")).rejects.toMatchObject({
    code: "conflict",
  });
  for (const name of ["../escape.json", "demo.ttl", "a/b.json", ""])
    await expect(repository.storeCredential(source, name)).rejects.toThrow(/ending in \.json/);
  const preview = await repository.upload(new Blob([], { type: "image/png" }));
  const actualRead = storage.read.bind(storage);
  vi.spyOn(storage, "read").mockImplementation(async (...args) => ({
    ...(await actualRead(...args)),
    body: null,
  }));
  expect((await repository.preview(preview)).size).toBe(0);
});

it("refuses previews without a media type and cancels failed streams even when cancellation rejects", async () => {
  const { repository, storage } = fixture();
  await repository.initialise();
  const url = await repository.upload(new Blob(["x"], { type: "image/png" }));
  const read = storage.read.bind(storage);
  const spy = vi
    .spyOn(storage, "read")
    .mockImplementationOnce(async (...args) => ({ ...(await read(...args)), contentType: null }));
  await expect(repository.preview(url)).rejects.toThrow(/safely/);
  spy.mockImplementationOnce(async (...args) => ({
    ...(await read(...args)),
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(10_485_761));
      },
      cancel() {
        return Promise.reject(new Error("cancel failed"));
      },
    }),
  }));
  await expect(repository.preview(url)).rejects.toThrow(/10 MiB/);
  await expect(
    limitedText(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(2));
        },
        cancel() {
          return Promise.reject(new Error("cancel failed"));
        },
      }),
      1,
    ),
  ).rejects.toThrow(/large/);
});

it("validates byte budgets and preserves a BOM in bounded reads", async () => {
  for (const limit of [-1, Infinity, NaN, 0.5])
    await expect(limitedText(null, limit)).rejects.toThrow(/byte limit/);
  expect(await limitedText(new Blob(["\uFEFF{}\n"]).stream())).toBe("\uFEFF{}\n");
  expect(await limitedText(new Blob([]).stream(), 0)).toBe("");
});

it("skips and reports empty or unrelated RDF records while preserving valid items", async () => {
  const { repository, storage } = fixture();
  await repository.initialise();
  const good = await repository.save(data);
  const empty = await storage.create(repository.base, "", {
    name: "empty.ttl",
    contentType: "text/turtle",
  });
  const stray = await storage.create(repository.base, '<> <https://schema.org/name> "Other app".', {
    name: "stray.ttl",
    contentType: "text/turtle",
  });
  const report = vi.fn();
  expect(await repository.list(report)).toEqual([expect.objectContaining(good)]);
  expect(report.mock.calls.map(([url]) => url).sort()).toEqual([empty.url, stray.url].sort());
});
it("says nothing about the records of a folder that turns out to be shared", async () => {
  const { repository, storage } = fixture();
  await repository.initialise();
  await storage.create(repository.base, "", { name: "empty.ttl", contentType: "text/turtle" });
  permissions.read.mockImplementation(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    return refusedFor("non-owner");
  });
  const report = vi.fn();
  await expect(repository.list(report)).rejects.toThrow(WalletPrivacyError);
  expect(report).not.toHaveBeenCalled();
});
it("cleans up its empty resource after a failed first metadata write", async () => {
  const { repository, storage } = fixture();
  await repository.initialise();
  vi.spyOn(storage, "write").mockRejectedValueOnce(new Error("first write failed"));
  await expect(repository.save(data)).rejects.toThrow("first write failed");
  const files = [];
  for await (const entry of storage.listAll(repository.base))
    if (entry.url.endsWith(".ttl")) files.push(entry.url);
  expect(files).toEqual([]);
});
it("recovers missing PUT validators through HEAD for subsequent edits and deletes", async () => {
  const { repository, storage } = fixture();
  await repository.initialise();
  const write = storage.write.bind(storage);
  vi.spyOn(storage, "write").mockImplementation(async (...args) => ({
    ...(await write(...args)),
    etag: null,
  }));
  const head = vi.spyOn(storage, "head");
  const saved = await repository.save(data);
  expect(saved.etag).toBeTruthy();
  expect(head).toHaveBeenCalledWith(saved.url);
  const updated = await repository.save({ ...data, name: "Edited" }, saved);
  expect(updated.etag).toBeTruthy();
  await repository.remove(updated);
  expect(await repository.list()).toEqual([]);
});

it("skips non-RDF and vanished entries but propagates access and transport failures", async () => {
  const { repository, storage } = fixture();
  await repository.initialise();
  const item = await repository.save(data);
  const read = vi.spyOn(storage, "readRdf");
  for (const code of ["not-rdf", "not-found"] as const) {
    read.mockRejectedValueOnce(new StorageError(code, { method: "GET", url: item.url }));
    expect(await repository.list()).toEqual([]);
  }
  for (const error of [
    new StorageError("forbidden", { method: "GET", url: item.url }),
    new Error("offline"),
  ]) {
    read.mockRejectedValueOnce(error);
    await expect(repository.list()).rejects.toBe(error);
  }
});
it("uses stable create-only names and rejects unsafe or non-Turtle names", async () => {
  const { repository } = fixture();
  await repository.initialise();
  for (const name of ["../bad.ttl", "bad.json", "a/b.ttl", ""])
    await expect(repository.save(data, undefined, name)).rejects.toThrow(/filename/);
  const saved = await repository.save(data, undefined, "demo-passport.ttl");
  expect(saved.url).toBe(`${repository.base}demo-passport.ttl`);
  await expect(repository.save(data, undefined, "demo-passport.ttl")).rejects.toMatchObject({
    code: "conflict",
  });
});
it("retains a committed save if follow-up HEAD has no validator, and retries before later mutations", async () => {
  const { repository, storage } = fixture();
  await repository.initialise();
  const write = storage.write.bind(storage);
  vi.spyOn(storage, "write").mockImplementationOnce(async (...args) => ({
    ...(await write(...args)),
    etag: null,
  }));
  const head = storage.head.bind(storage);
  vi.spyOn(storage, "head").mockImplementation(async (...args) => ({
    ...(await head(...args)),
    etag: null,
  }));
  const saved = await repository.save(data);
  expect(saved.etag).toBeNull();
  expect((await repository.read(saved.url)).name).toBe(data.name);
  await expect(repository.save(data, saved)).rejects.toThrow(/no version/);
  await expect(repository.remove(saved)).rejects.toThrow(/no version/);
  vi.mocked(storage.head).mockRestore();
  await repository.remove(saved);
});
it("refuses a validator that changes between HEAD and reading metadata", async () => {
  const { repository, storage } = fixture();
  await repository.initialise();
  const saved = await repository.save(data);
  const head = storage.head.bind(storage);
  const { walletItem } = await import("../src/index.js");
  permissions.read.mockResolvedValue({ private: true });
  vi.spyOn(storage, "head").mockImplementationOnce(async (url) => {
    const result = await head(url);
    await storage.write(url, await walletItem.serialize(url, { ...data, name: "Concurrent" }), {
      contentType: "text/turtle",
      ifMatch: result.etag as string,
    });
    return result;
  });
  await expect(repository.remove({ ...saved, etag: null })).rejects.toMatchObject({
    code: "precondition-failed",
  });
  expect((await repository.read(saved.url)).name).toBe("Concurrent");
});
it("never cleans up a concurrently changed resource or a committed write with a lost response", async () => {
  const { repository, storage } = fixture();
  await repository.initialise();
  const write = storage.write.bind(storage);
  vi.spyOn(storage, "write").mockImplementationOnce(async (...args) => {
    await write(...args);
    throw new Error("response lost");
  });
  await expect(repository.save(data)).rejects.toThrow("response lost");
  expect(await repository.list()).toHaveLength(1);
  const read = storage.read.bind(storage);
  const { walletItem } = await import("../src/index.js");
  vi.spyOn(storage, "read").mockImplementationOnce(async (url) => {
    const result = await read(url);
    await write(url, await walletItem.serialize(url, { ...data, name: "Concurrent" }), {
      contentType: "text/turtle",
      ifMatch: result.etag as string,
    });
    return read(url);
  });
  await expect(repository.save(data)).rejects.toThrow(/changed before/);
  expect((await repository.list()).map((item) => item.name).sort()).toEqual([
    "Concurrent",
    data.name,
  ]);
});

it("does not adopt a backend follow-up ETag belonging to a concurrent writer", async () => {
  const { repository, storage } = fixture();
  await repository.initialise();
  const write = storage.write.bind(storage);
  const { walletItem } = await import("../src/index.js");
  vi.spyOn(storage, "write").mockImplementationOnce(async (...args) => {
    const own = await write(...args);
    const other = await write(
      own.url,
      await walletItem.serialize(own.url, { ...data, name: "Someone else's edit" }),
      { contentType: "text/turtle", ifMatch: own.etag as string },
    );
    return { ...other, etagSource: "follow-up" };
  });
  const saved = await repository.save(data);
  expect(saved.etag).toBeNull();
  await expect(repository.save(data, saved)).rejects.toMatchObject({ code: "precondition-failed" });
  await expect(repository.remove(saved)).rejects.toMatchObject({ code: "precondition-failed" });
  expect((await repository.read(saved.url)).name).toBe("Someone else's edit");
});

/** An existing wallet of `count` documents, observed through a second repository. */
async function reopening(count: number) {
  const { storage, typeIndex, repository } = fixture();
  await repository.initialise();
  for (let i = 0; i < count; i++)
    await repository.save({ ...data, name: `Document ${i}` }, undefined, `item-${i}.ttl`);
  vi.mocked(typeIndex.register).mockClear();
  permissions.read.mockClear();
  permissions.write.mockClear();
  const reopened = createWalletRepository({ storage, fetch: vi.fn(), webId: owner, typeIndex });
  return { storage, typeIndex, repository: reopened };
}
it("opens with one check per folder and one listing, and leaves registration to the caller", async () => {
  const { storage, typeIndex, repository } = await reopening(2);
  const listing = vi.spyOn(storage, "listAll");
  await repository.initialise({ opening: true });
  expect(await repository.list()).toHaveLength(2);
  const folders = [repository.base, repository.files, repository.credentials];
  const checks = permissions.read.mock.calls.map(([call]) => call);
  expect(folders.map((url) => checks.filter((call) => call.url === url).length)).toEqual([1, 1, 1]);
  expect(checks.filter((call) => folders.includes(call.url)).every((call) => call.sweep)).toBe(
    true,
  );
  expect(listing).toHaveBeenCalledOnce();
  expect(permissions.write).not.toHaveBeenCalled();
  expect(typeIndex.register).not.toHaveBeenCalled();
  expect(await repository.retryRegistration()).toEqual({ state: "registered" });
  // The opening's documents are spent: a folder shared since then is noticed.
  permissions.read.mockResolvedValue(refusedFor("non-owner"));
  await expect(repository.list()).rejects.toBeInstanceOf(WalletPrivacyError);
});
it("never hands out what an opening read from a wallet that turned out to be shared", async () => {
  const { storage, repository } = await reopening(1);
  const read = vi.spyOn(storage, "readRdf");
  permissions.read.mockImplementation(async ({ url }: { url: string }) => {
    if (url !== storage.root) await vi.waitFor(() => expect(read).toHaveBeenCalled());
    return url === repository.files ? refusedFor("non-owner") : { private: true };
  });
  await expect(repository.initialise({ opening: true })).rejects.toBeInstanceOf(WalletPrivacyError);
  await expect(repository.list()).rejects.toBeInstanceOf(WalletPrivacyError);
});
it("checks folders without a shared sweep before every write", async () => {
  const { repository } = await reopening(0);
  await repository.initialise({ opening: true });
  permissions.read.mockClear();
  const saved = await repository.save(data);
  await repository.upload(new Blob(["x"], { type: "image/png" }));
  await repository.remove(saved);
  expect(permissions.read).toHaveBeenCalled();
  for (const [call] of permissions.read.mock.calls) expect(call.sweep).toBeUndefined();
});
it("drops an opening's documents after a write, and replays the ones it could not read", async () => {
  const { storage, repository } = await reopening(1);
  await repository.initialise({ opening: true });
  const saved = await repository.save(data);
  expect(await repository.list()).toHaveLength(2);
  await repository.initialise({ opening: true });
  await repository.remove(saved);
  expect(await repository.list()).toHaveLength(1);
  const broken = await storage.create(repository.base, "", {
    name: "broken.ttl",
    contentType: "text/turtle",
  });
  await repository.initialise({ opening: true });
  const skipped = vi.fn();
  expect(await repository.list(skipped)).toHaveLength(1);
  expect(skipped).toHaveBeenCalledExactlyOnceWith(broken.url);
  await repository.initialise({ opening: true });
  expect(await repository.list()).toHaveLength(1);
});
it("reads a dozen documents at once, keeps their order and stops when the folders are refused", async () => {
  const { storage, repository } = await reopening(30);
  await repository.initialise();
  const listed: string[] = [];
  for await (const { url } of storage.listAll(repository.base))
    if (url.endsWith(".ttl")) listed.push(url);
  const readRdf = storage.readRdf.bind(storage);
  let active = 0;
  let peak = 0;
  const read = vi.spyOn(storage, "readRdf").mockImplementation(async (url, options) => {
    peak = Math.max(peak, ++active);
    // Later documents answer first.
    await new Promise((resolve) => setTimeout(resolve, 20 - (read.mock.calls.length % 12)));
    active--;
    return readRdf(url, options);
  });
  expect((await repository.list()).map(({ url }) => url)).toEqual(listed);
  expect(peak).toBe(12);
  read.mockClear();
  permissions.read.mockResolvedValue(refusedFor("non-owner"));
  await expect(repository.list()).rejects.toBeInstanceOf(WalletPrivacyError);
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(read.mock.calls.length).toBeLessThanOrEqual(12);
});
it("accepts a folder another tab created first, without resealing it", async () => {
  const { storage, repository } = fixture();
  const create = storage.create.bind(storage);
  vi.spyOn(storage, "create").mockImplementationOnce(async (...args) => {
    await create(...args);
    throw new StorageError("conflict", { method: "PUT", url: repository.base });
  });
  await repository.initialise({ opening: true });
  // Only the files and credentials folders were made, and sealed, here.
  expect(permissions.write).toHaveBeenCalledTimes(2);
  expect(await repository.list()).toEqual([]);
});
