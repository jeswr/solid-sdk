// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { assertWithinPodScope } from "@jeswr/guarded-fetch";
import {
  checkOwnerOnly,
  createOwnerOnlySweep,
  type OwnerOnlyOptions,
  type OwnerOnlyResult,
  type OwnerOnlySweep,
} from "@jeswr/pod-access";
import { setGrants } from "@jeswr/pod-access/roles";
import { createTypeIndex, type TypeIndex } from "@jeswr/pod-type-index";
import { type StorageClient, StorageError, type WriteResult } from "@jeswr/storage-client";
import { MAX_CREDENTIAL_BYTES, parseCredential } from "./credential.js";
import { WALLET_CLASS, type WalletItemData, walletItem } from "./model.js";
export interface WalletRecord extends WalletItemData {
  url: string;
  etag: string | null;
}
/**
 * Type Index registration is discovery metadata, never a precondition for using the wallet.
 * `unavailable`: the WebID profile is outside this storage. `failed` keeps only a reason code
 * (`shared` when `settings/` or the index is not verifiably owner-only, `unsupported` when its
 * access model cannot be checked, else the storage error code); `retryRegistration()` tries again.
 */
export type WalletRegistration =
  | { state: "pending" }
  | { state: "registered" }
  | { state: "unavailable" }
  | { state: "failed"; reason: string };
export class WalletPrivacyError extends Error {
  constructor() {
    super(
      "Wallet storage is shared, or its effective access could not be confirmed. Make it owner-only in Permissions before saving documents.",
    );
    this.name = "WalletPrivacyError";
  }
}
/**
 * The settings folder or Type Index document Wallet registers itself in is shared, or its access
 * could not be confirmed. The wallet folders themselves are not implicated.
 */
export class WalletIndexPrivacyError extends WalletPrivacyError {
  constructor() {
    super();
    this.name = "WalletIndexPrivacyError";
    this.message =
      "The settings folder that holds your private Type Index is shared, or its effective access could not be confirmed. Make settings/ owner-only in Permissions so Wallet can register itself there. Your wallet folders were not changed.";
  }
}
/** The pod's access model cannot be checked by Wallet; changing Permissions would not help. */
export class WalletUnsupportedError extends Error {
  constructor(message = "This pod's access setup isn't supported by Wallet yet.") {
    super(message);
    this.name = "WalletUnsupportedError";
  }
}
const UNSUPPORTED_REASONS: readonly string[] = [
  "unsupported-model",
  "unrepresentable",
  "not-storage-root",
];
type Refused = Extract<OwnerOnlyResult, { private: false }>;
/** Only refusals that are entirely about the access model; any sharing keeps the privacy error. */
function unsupported(result: Refused): boolean {
  return (
    result.reasons.length > 0 &&
    result.reasons.every((reason) => UNSUPPORTED_REASONS.includes(reason.reason))
  );
}
function registrationFailure(error: unknown): string {
  if (error instanceof WalletPrivacyError) return "shared";
  if (error instanceof WalletUnsupportedError) return "unsupported";
  return error instanceof StorageError ? error.code : "unknown";
}
export async function limitedText(
  body: ReadableStream<Uint8Array> | null,
  limit = MAX_CREDENTIAL_BYTES,
): Promise<string> {
  if (!Number.isSafeInteger(limit) || limit < 0)
    throw new TypeError("The byte limit must be a whole non-negative number");
  if (!body) return "";
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      length += part.value.byteLength;
      if (length > limit) throw new TypeError("This file is too large");
      chunks.push(part.value);
    }
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
}
const LIST_CONCURRENCY = 12;
/** `work` over every item in order, a dozen at a time; the first failure or an abort ends it. */
async function mapBounded<T, U>(
  items: readonly T[],
  signal: AbortSignal,
  work: (item: T) => Promise<U>,
): Promise<U[]> {
  const results = new Array<U>(items.length);
  const queue = items.entries();
  let failed = false;
  const worker = async () => {
    for (const [position, item] of queue) {
      if (failed || signal.aborted) return;
      try {
        results[position] = await work(item);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: LIST_CONCURRENCY }, worker));
  return results;
}
export function createWalletRepository(options: {
  storage: StorageClient;
  fetch: typeof fetch;
  webId: string;
  typeIndex?: TypeIndex;
  /** Supply only from independently trusted deployment configuration. */
  acpDialect?: OwnerOnlyOptions["acpDialect"];
}) {
  const { storage, fetch: transport, webId } = options;
  const base = new URL("wallet/", storage.root).href;
  const roles = { fetch: transport, root: storage.root, kind: "folder" as const };
  const paths = {
    base,
    files: new URL("files/", base).href,
    credentials: new URL("credentials/", base).href,
  };
  const profileDocument = new URL(webId);
  profileDocument.hash = "";
  // The Type Index SDK delegates privacy to its caller. Check every linked
  // preferences/index document, including custom locations, before using it.
  const privateIndexStorage: StorageClient = {
    ...storage,
    async readRdf(url, readOptions) {
      const result = await storage.readRdf(url, readOptions);
      if (url !== profileDocument.href) await privateIndexAccess(url);
      return result;
    },
    async writeRdf(url, dataset, writeOptions) {
      if (url !== profileDocument.href) await privateIndexAccess(url);
      return storage.writeRdf(url, dataset, writeOptions);
    },
    async create(parent, body, createOptions) {
      await privateIndexAccess(parent);
      return storage.create(parent, body, createOptions);
    },
  };
  // A WebID outside this storage cannot be registered through it: the Type Index SDK throws a
  // `scope` error synchronously. That only disables discovery metadata, never the wallet.
  let index: TypeIndex | undefined = options.typeIndex;
  if (!index) {
    try {
      index = createTypeIndex({
        storage: privateIndexStorage,
        features: storage.features,
        profile: webId,
        fetch: transport,
      });
    } catch (error) {
      if (!(error instanceof StorageError) || error.code !== "scope") throw error;
    }
  }
  let registration: WalletRegistration = index ? { state: "pending" } : { state: "unavailable" };
  /** Set once the wallet folders are provisioned and verified owner-only. */
  let provisioned = false;
  /** What `initialise({ opening: true })` read; one listing takes it, any write drops it. */
  let opened: { items: Promise<WalletRecord[]>; invalid: string[] } | undefined;
  function ownerOnly(url: string, sweep?: OwnerOnlySweep) {
    return checkOwnerOnly({
      storage,
      url,
      ownerWebId: webId,
      ...(options.acpDialect ? { acpDialect: options.acpDialect } : {}),
      sweep,
    });
  }
  async function privateAccess(url: string, sweep?: OwnerOnlySweep) {
    const result = await ownerOnly(url, sweep);
    if (!result.private)
      throw unsupported(result) ? new WalletUnsupportedError() : new WalletPrivacyError();
  }
  /** Same check, but a refusal names the Type Index location rather than the wallet folders. */
  async function privateIndexAccess(url: string) {
    try {
      await privateAccess(url);
    } catch (error) {
      if (error instanceof WalletPrivacyError) throw new WalletIndexPrivacyError();
      throw error;
    }
  }
  // Runs before any folder is provisioned. A WAC wallet folder gets its own ACL, so nothing
  // above it is consulted. ACP always evaluates up to the storage root, so a model, dialect
  // or root that checkOwnerOnly cannot represent there would refuse every later check.
  // Sharing reasons are left to the checks on each provisioned folder.
  async function assertSupported() {
    const access = storage.features.accessControl;
    if (access.state === "available" && access.detail.model === "wac") return;
    const result = await ownerOnly(storage.root);
    if (!result.private && unsupported(result)) throw new WalletUnsupportedError();
  }
  async function container(parent: string, name: string): Promise<string> {
    const expected = new URL(`${name}/`, parent).href;
    try {
      await storage.head(expected);
      return expected;
    } catch (error) {
      if (!(error instanceof StorageError) || error.code !== "not-found") throw error;
    }
    try {
      const created = await storage.create(parent, null, { name, kind: "container" });
      const result = await setGrants(
        [created.url],
        [{ agent: { type: "webid", id: webId }, role: "manager", inherited: false, source: "" }],
        { ...roles, webId, ownOnly: true },
      );
      if (result.failed.length) throw new WalletPrivacyError();
      return created.url;
    } catch (error) {
      if (!(error instanceof StorageError) || error.code !== "conflict") throw error;
      return expected;
    }
  }
  /** Check the three folders together. Pass a `sweep` only for a listing, never before a write. */
  async function verifyFolders(sweep?: OwnerOnlySweep) {
    const checks = await Promise.allSettled(
      Object.values(paths).map((location) => privateAccess(location, sweep)),
    );
    // Report the outermost refusal, whichever check answered first.
    for (const check of checks) if (check.status === "rejected") throw check.reason;
  }
  const assertPrivate = () => verifyFolders();
  function itemUrl(value: string): string {
    const safe = assertWithinPodScope(base, value, { allowRoot: false });
    const url = new URL(safe);
    if (url.search || url.hash || !url.pathname.endsWith(".ttl") || new URL(".", url).href !== base)
      throw new TypeError("Not a wallet item");
    return safe;
  }
  async function read(url: string): Promise<WalletRecord> {
    const result = await storage.readRdf(itemUrl(url));
    const data = walletItem.parse(url, result.dataset);
    if (!data) throw new TypeError("This wallet item has invalid metadata");
    return { ...data, url, etag: result.etag };
  }
  /**
   * Provision and verify the wallet folders, then register them. With `opening`, the documents
   * are read alongside the folder checks, the next `list()` returns them without checking the
   * folders a second time, and registering is left to `retryRegistration()`.
   */
  async function initialise({ opening = false }: { opening?: boolean } = {}) {
    opened = undefined;
    if (storage.protocol !== "solid")
      throw new WalletUnsupportedError(
        "Wallet currently needs Solid storage with readable WAC or ACP permissions",
      );
    await assertSupported();
    // Folders that already exist and pass their checks need nothing else. Anything short of that
    // goes through provisioning below, folder by folder, which decides what to report.
    const invalid: string[] = [];
    const first = opening ? observe((url) => invalid.push(url)) : undefined;
    try {
      await (first?.checked ?? verifyFolders(createOwnerOnlySweep()));
      if (first) opened = { items: first.items, invalid };
    } catch {
      await provision();
    }
    provisioned = true;
    if (!opening) await register();
  }
  async function provision() {
    const actual = await container(storage.root, "wallet");
    if (actual !== base) throw new Error("The pod assigned an unsupported wallet location");
    await privateAccess(base);
    // Side by side: neither rests on the other, and each takes a dozen requests in a row.
    const children = await Promise.allSettled(
      (["files", "credentials"] as const).map(async (name) => {
        const actualChild = await container(base, name);
        if (actualChild !== paths[name])
          throw new Error("The pod assigned an unsupported wallet folder");
        await privateAccess(actualChild);
      }),
    );
    for (const child of children) if (child.status === "rejected") throw child.reason;
  }
  /**
   * Best effort and never throws. Nothing is registered into `settings/` or an index that is not
   * verified owner-only; the wallet folders were already verified and are never touched here.
   */
  async function register(): Promise<WalletRegistration> {
    if (!index || !provisioned) return registration;
    try {
      // The index library requires the private destination to be provisioned by its caller.
      const settings = await container(storage.root, "settings");
      await privateIndexAccess(settings);
      await index.register(WALLET_CLASS, { container: base }, { index: "private" });
      registration = { state: "registered" };
    } catch (error) {
      registration = { state: "failed", reason: registrationFailure(error) };
    }
    return registration;
  }
  async function readItems(
    signal: AbortSignal,
    onInvalidRecord?: (url: string) => void,
  ): Promise<WalletRecord[]> {
    const urls: string[] = [];
    for await (const entry of storage.listAll(base, { maxBytes: 2_097_152 })) {
      if (entry.kind === "container" || !entry.url.endsWith(".ttl")) continue;
      if (urls.length === 500)
        throw new Error(
          "This wallet has more than 500 documents; the list could not be loaded completely",
        );
      urls.push(itemUrl(entry.url));
    }
    const items = await mapBounded(urls, signal, async (url) => {
      try {
        return await read(url);
      } catch (error) {
        if (
          !(error instanceof TypeError) &&
          !(error instanceof StorageError && ["not-rdf", "not-found"].includes(error.code))
        )
          throw error;
        onInvalidRecord?.(url);
        return undefined;
      }
    });
    return items.filter((item) => item !== undefined);
  }
  /** Check the folders and read the documents together. `items` is only for after `checked`. */
  function observe(onInvalidRecord?: (url: string) => void) {
    const stop = new AbortController();
    const checked = verifyFolders(createOwnerOnlySweep());
    const items = readItems(stop.signal, onInvalidRecord);
    // The documents of a refused or missing folder are abandoned.
    items.catch(() => {});
    checked.catch(() => stop.abort());
    return { checked, items };
  }
  async function list(onInvalidRecord?: (url: string) => void): Promise<WalletRecord[]> {
    const first = opened;
    opened = undefined;
    if (first) {
      const items = await first.items;
      for (const url of first.invalid) onInvalidRecord?.(url);
      return items;
    }
    const invalid: string[] = [];
    const { checked, items } = observe((url) => void invalid.push(url));
    await checked;
    const listed = await items;
    // Reported only now: a folder that fails its check says nothing about what it holds.
    for (const url of invalid) onInvalidRecord?.(url);
    return listed;
  }
  // A missing mutation validator requires a fresh HEAD, bound to matching metadata.
  // Never attach another writer's version to our older local representation.
  async function version(item: WalletRecord): Promise<string> {
    if (item.etag) return item.etag;
    const head = await storage.head(item.url);
    if (!head.etag)
      throw new Error("This item has no version; reload it before editing or deleting");
    const current = await read(item.url);
    if (
      current.etag !== head.etag ||
      (await walletItem.serialize(item.url, current)) !==
        (await walletItem.serialize(item.url, item))
    )
      throw new StorageError("precondition-failed", { method: "HEAD", url: item.url });
    return head.etag;
  }
  async function savedRecord(
    data: WalletItemData,
    result: Pick<WriteResult, "url" | "etag" | "etagSource">,
  ): Promise<WalletRecord> {
    const item = { ...data, url: result.url, etag: result.etag };
    if (!item.etag || result.etagSource === "follow-up") {
      item.etag = null;
      // The PUT has already committed; a failed follow-up must not roll it back in the UI.
      try {
        item.etag = await version(item);
      } catch {
        /* Retry validation before the next mutation. */
      }
    }
    return item;
  }
  async function save(
    data: WalletItemData,
    existing?: WalletRecord,
    name?: string,
  ): Promise<WalletRecord> {
    const validationUrl = new URL("validation.ttl", base).href;
    if (!walletItem.parse(validationUrl, walletItem.build(validationUrl, data)))
      throw new TypeError("This document needs a name, valid kind and timestamps");
    opened = undefined;
    await assertPrivate();
    const id = existing?.url;
    if (id) {
      await privateAccess(itemUrl(id));
      const etag = await version(existing);
      const result = await storage.write(id, await walletItem.serialize(id, data), {
        contentType: "text/turtle",
        ifMatch: etag,
      });
      return savedRecord(data, result);
    }
    if (name !== undefined && !/^[a-zA-Z0-9_-]+\.ttl$/.test(name))
      throw new TypeError("Choose a wallet item filename ending in .ttl");
    const created = await storage.create(base, null, {
      name: name ?? `${crypto.randomUUID()}.ttl`,
      contentType: "text/turtle",
    });
    let emptyEtag: string | undefined;
    try {
      const current = await storage.read(created.url);
      if (!current.etag || (await current.bytes()).length !== 0)
        throw new Error("The new record changed before it could be saved");
      emptyEtag = current.etag;
      const result = await storage.write(
        created.url,
        await walletItem.serialize(created.url, data),
        {
          contentType: "text/turtle",
          ifMatch: emptyEtag,
        },
      );
      return savedRecord(data, result);
    } catch (error) {
      // Delete only the exact empty version we observed, never a concurrent update
      // or a successfully committed PUT whose response was lost.
      if (emptyEtag) await storage.delete(created.url, { ifMatch: emptyEtag }).catch(() => {});
      throw error;
    }
  }
  async function remove(item: WalletRecord) {
    opened = undefined;
    await assertPrivate();
    await privateAccess(itemUrl(item.url));
    await storage.delete(item.url, { ifMatch: await version(item) });
    // Blobs and VC resources stay available for undo. Permanent orphan cleanup is separate.
  }
  async function upload(file: Blob) {
    if (
      !["image/jpeg", "image/png", "image/webp", "application/pdf"].includes(file.type) ||
      file.size > 10_485_760
    )
      throw new TypeError("Choose a JPEG, PNG, WebP or PDF up to 10 MiB");
    await assertPrivate();
    return (
      await storage.create(paths.files, file, { name: crypto.randomUUID(), contentType: file.type })
    ).url;
  }
  /** A stable `name` makes a seed create-only: a second store fails with a conflict. */
  async function storeCredential(source: string, name?: string) {
    if (name !== undefined && !/^[a-zA-Z0-9_-]+\.json$/.test(name))
      throw new TypeError("Choose a credential filename ending in .json");
    await parseCredential(source);
    await assertPrivate();
    return (
      await storage.create(paths.credentials, source, {
        name: name ?? `${crypto.randomUUID()}.json`,
        contentType: "application/ld+json",
      })
    ).url;
  }
  async function credential(url: string) {
    const safe = assertWithinPodScope(paths.credentials, url, { allowRoot: false });
    return limitedText((await storage.read(safe, { accept: "application/ld+json" })).body);
  }
  async function preview(url: string): Promise<Blob> {
    const safe = assertWithinPodScope(paths.files, url, { allowRoot: false });
    const result = await storage.read(safe);
    const type = result.contentType?.split(";")[0]?.trim().toLowerCase() ?? "";
    if (!["image/jpeg", "image/png", "image/webp", "application/pdf"].includes(type))
      throw new TypeError("This file type cannot be previewed safely");
    const reader = result.body?.getReader();
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let size = 0;
    if (reader)
      try {
        for (;;) {
          const part = await reader.read();
          if (part.done) break;
          size += part.value.length;
          if (size > 10_485_760) throw new TypeError("Preview is larger than 10 MiB");
          chunks.push(new Uint8Array(part.value));
        }
      } catch (error) {
        void reader.cancel().catch(() => {});
        throw error;
      } finally {
        reader.releaseLock();
      }
    return new Blob(chunks, { type });
  }
  return {
    ...paths,
    get registration(): WalletRegistration {
      return registration;
    },
    initialise,
    retryRegistration: register,
    assertPrivate,
    list,
    read,
    save,
    remove,
    upload,
    storeCredential,
    credential,
    preview,
  };
}
export type WalletRepository = ReturnType<typeof createWalletRepository>;
