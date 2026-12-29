// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { assertWithinPodScope, normalizePodBase } from "@jeswr/guarded-fetch";
import { createOwnerOnlySweep, type OwnerOnlySweep } from "@jeswr/pod-access";
import { createTypeIndex, type TypeIndex } from "@jeswr/pod-type-index";
import {
  createPodClient,
  type StorageClient,
  StorageError,
  type WriteResult,
} from "@jeswr/storage-client";
import { createSolidBackend } from "@jeswr/storage-client/solid";
import { createBreather } from "./breather.js";
import {
  ENTRY_CLASS,
  type EntryData,
  entryEntity,
  fromStored,
  serializeEntry,
  validateEntry,
} from "./model.js";
import {
  type JournalAcpDialect,
  JournalPhotoLeftError,
  JournalPrivacyError,
  protectJournal,
  verifyJournalResource,
} from "./privacy.js";
import { privateJournalIndex } from "./registration.js";

export interface JournalEntry extends EntryData {
  url: string;
  etag: string | null;
}
export interface JournalListOptions {
  onPrivacySkip?: (url: string) => void;
  /**
   * Called each time another entry has been read, which starts with those written last, with a
   * way to get all of them so far. Never called before the folder has passed its privacy check.
   */
  onProgress?: (soFar: () => JournalEntry[]) => void;
  /**
   * Take an entry this store has already read when the folder's listing says that it has not
   * been written since, instead of reading it and checking its access again.
   */
  onlyChanged?: boolean;
}
export interface JournalStore {
  readonly container: string;
  readonly registrationWarning?: string | undefined;
  /**
   * Create or verify the private folder, then register it in the private Type Index. With
   * `opening`, the entries are read alongside the folder check, the next `list()` publishes
   * them without checking the folder a second time, and registering is left to `register()`.
   */
  initialize(options?: { opening?: boolean }): Promise<void>;
  /** Add the initialised folder to the private Type Index, updating `registrationWarning`. */
  register(): Promise<void>;
  makePrivate(): Promise<void>;
  list(options?: JournalListOptions): Promise<JournalEntry[]>;
  read(url: string): Promise<JournalEntry>;
  save(data: EntryData, existing?: JournalEntry): Promise<JournalEntry>;
  remove(entry: JournalEntry): Promise<void>;
  attach(file: Blob): Promise<string>;
  photo(url: string): Promise<Blob>;
}
export const PHOTO_TYPES: ReadonlySet<string> = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);
export const PHOTO_MAX_BYTES = 10 * 1024 * 1024;
const ENTRY_MAX_BYTES = 16 * 1024 * 1024;
const LIST_CONCURRENCY = 12;
/** Photos asked for within this time of each other are on one page: they share policy reads. */
const PHOTO_SWEEP_MS = 5000;
/** Times in a listing are to the second: a later write in the same second would look the same. */
const SETTLED_MS = 2000;
/** One reading of the folder. */
interface Observed {
  checked: Promise<void>;
  entries: Promise<JournalEntry[]>;
  /** The entries read so far. */
  soFar: JournalEntry[];
  /** Called with each entry read. */
  progress?: () => void;
}
const newestFirst = (entries: JournalEntry[]) =>
  entries.sort((a, b) => b.created.getTime() - a.created.getTime() || a.url.localeCompare(b.url));
/** Run `work` over every item, `LIST_CONCURRENCY` at a time; the first failure or an abort ends it. */
async function forEachConcurrent<T>(
  items: readonly T[],
  signal: AbortSignal,
  work: (item: T) => Promise<void>,
): Promise<void> {
  const queue = items.values();
  let failed = false;
  const worker = async () => {
    for (const item of queue) {
      if (failed || signal.aborted) return;
      try {
        await work(item);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: LIST_CONCURRENCY }, worker));
}
async function entryBody(url: string, data: EntryData): Promise<string> {
  const body = await serializeEntry(url, data);
  if (new TextEncoder().encode(body).byteLength > ENTRY_MAX_BYTES)
    throw new RangeError("Journal entry exceeds the 16 MiB limit");
  return body;
}
export function validatePhoto(file: Blob): void {
  if (!PHOTO_TYPES.has(file.type) || file.size === 0 || file.size > PHOTO_MAX_BYTES)
    throw new TypeError("Choose a JPG, PNG, WebP or GIF photo up to 10 MB");
}

const strongVersion = (value: string | null): value is string =>
  typeof value === "string" && /^"[!#-~\u0080-\u00ff]*"$/.test(value);
const writtenVersion = ({ etag, etagSource }: WriteResult) =>
  etagSource === "response" && strongVersion(etag) ? etag : null;

/** A follow-up HEAD may already describe a replacement. Delete only the failed upload. */
async function uploadedVersion(storage: StorageClient, result: WriteResult, file: Blob) {
  const own = result.etagSource === "response" && result.etag;
  const etag = own || (await storage.head(result.url, { revalidate: true })).etag;
  if (!strongVersion(etag)) throw new Error("The server gave no version of the photo to delete");
  if (own) return etag;
  const read = await storage.read(result.url, {
    maxBytes: file.size,
    headers: { "Cache-Control": "no-cache" },
  });
  const saved = await read.blob();
  const bytes = new Uint8Array(await saved.arrayBuffer());
  const original = new Uint8Array(await file.arrayBuffer());
  if (
    read.etag !== etag ||
    saved.type !== file.type ||
    bytes.length !== original.length ||
    !bytes.every((byte, i) => byte === original[i])
  )
    throw new Error("The photo changed after it was uploaded");
  return etag;
}

/** Accepts public storage/index interfaces so consumers can test without HTTP or authentication. */
export function createJournalStore(
  storage: StorageClient,
  index: TypeIndex | null,
  owner: string,
  fetch: typeof globalThis.fetch,
  options: { acpDialect?: JournalAcpDialect } = {},
): JournalStore {
  const { acpDialect } = options;
  const interrupted = new WeakMap<EntryData, { url: string; etag: string | null }>();
  let container = new URL("journal/", storage.root).href;
  let registrationWarning: string | undefined;
  /** What `initialize({ opening: true })` read; one listing takes it, any write drops it. */
  let opened: { observed: Observed; skipped: string[] } | undefined;
  /** What the listings read, with the time of writing that the folder gave for each. */
  const known = new Map<string, { entry: JournalEntry; written: number }>();
  let photos: { sweep: OwnerOnlySweep; until: number } | undefined;
  const privacy = (seal = false) =>
    protectJournal(storage, container, owner, fetch, seal, acpDialect);
  const owned = (url: string) => {
    const canonical = assertWithinPodScope(container, url, { allowRoot: false });
    if (
      canonical !== url ||
      new URL(url).search ||
      new URL(url).hash ||
      new URL(".", url).href !== container
    )
      throw new TypeError("Resource is outside your journal");
  };
  const parseEntry = async (url: string): Promise<JournalEntry | null> => {
    const read = await storage.readRdf(url, { maxBytes: ENTRY_MAX_BYTES });
    if (read.dataset.size === 0) return null;
    const data = entryEntity.parse(url, read.dataset);
    if (!data) throw new Error("A journal entry couldn't be read. Your data has not been changed.");
    return { ...fromStored(data), url, etag: read.etag };
  };
  const readEntry = async (url: string): Promise<JournalEntry | null> => {
    owned(url);
    await verifyJournalResource(storage, url, owner, acpDialect);
    return parseEntry(url);
  };
  const readEntries = async (
    sweep: OwnerOnlySweep,
    signal: AbortSignal,
    entries: JournalEntry[],
    arrived: () => void,
    { onPrivacySkip, onlyChanged }: JournalListOptions,
  ): Promise<JournalEntry[]> => {
    const started = Date.now();
    const found: { url: string; written: number }[] = [];
    for await (const item of storage.listAll(container, { maxBytes: 4 * 1024 * 1024 })) {
      if (item.kind === "container" || !new URL(item.url).pathname.endsWith(".ttl")) continue;
      owned(item.url);
      found.push({ url: item.url, written: item.modified?.getTime() ?? 0 });
    }
    // The latest words are what a journal opens on.
    found.sort((a, b) => b.written - a.written);
    const seen = new Map(known);
    known.clear();
    const breathe = createBreather();
    await forEachConcurrent(found, signal, async ({ url, written }) => {
      const before = onlyChanged ? seen.get(url) : undefined;
      if (before?.written === written) {
        known.set(url, before);
        entries.push(before.entry);
        return;
      }
      // Read alongside the check, but let nothing out unless the check passes.
      const [checked, read] = await Promise.allSettled([
        verifyJournalResource(storage, url, owner, acpDialect, sweep),
        parseEntry(url),
      ]);
      if (checked.status === "rejected") {
        // Without a reporting consumer, refuse an incomplete export/list entirely.
        if (!(checked.reason instanceof JournalPrivacyError) || !onPrivacySkip)
          throw checked.reason;
        onPrivacySkip(url);
      } else if (read.status === "rejected") throw read.reason;
      else if (read.value) {
        if (written && written < started - SETTLED_MS)
          known.set(url, { entry: read.value, written });
        entries.push(read.value);
        arrived();
      }
      await breathe();
    });
    return newestFirst([...entries]);
  };
  /** Check the folder and read its entries together. `entries` is only for after `checked`. */
  const observe = (options: JournalListOptions): Observed => {
    const sweep = createOwnerOnlySweep();
    const stop = new AbortController();
    const soFar: JournalEntry[] = [];
    const observed = { soFar } as Observed;
    const entries = readEntries(sweep, stop.signal, soFar, () => observed.progress?.(), options);
    const checked = protectJournal(storage, container, owner, fetch, false, acpDialect, sweep);
    // Either can be abandoned: a refused folder's entries, or a check of a folder not yet made.
    entries.catch(() => {});
    checked.catch(() => stop.abort());
    return Object.assign(observed, { checked, entries });
  };
  /** Report what a checked reading has so far, and then each entry as it arrives. */
  const follow = (observed: Observed, onProgress: JournalListOptions["onProgress"]) => {
    if (!onProgress) return;
    observed.progress = () => onProgress(() => newestFirst([...observed.soFar]));
    if (observed.soFar.length) observed.progress();
  };
  const register = async () => {
    registrationWarning = undefined;
    try {
      await index?.register(ENTRY_CLASS, { container }, { index: "private" });
    } catch (error) {
      if (error instanceof JournalPrivacyError) registrationWarning = error.message;
      else if (error instanceof StorageError && error.code === "invalid-response")
        registrationWarning =
          "Journal registration needs a valid private Type Index and preferences document.";
      else throw error;
    }
  };
  return {
    get container() {
      return container;
    },
    get registrationWarning() {
      return registrationWarning;
    },
    async initialize({ opening = false } = {}) {
      opened = undefined;
      const skipped: string[] = [];
      // An existing folder is checked while it is looked up. Both this verdict and the entries
      // are dropped when the folder is missing: the folder made below gets a check of its own.
      const lookup = storage.head(container);
      const first = opening ? observe({ onPrivacySkip: (url) => skipped.push(url) }) : undefined;
      const checked = first?.checked ?? privacy();
      checked.catch(() => {});
      try {
        await lookup;
        await checked;
        if (first) opened = { observed: first, skipped };
      } catch (error) {
        if (!(error instanceof StorageError) || error.code !== "not-found") throw error;
        let created = false;
        try {
          container = (
            await storage.create(storage.root, null, { name: "journal", kind: "container" })
          ).url;
          created = true;
        } catch (cause) {
          if (!(cause instanceof StorageError) || cause.code !== "conflict") throw cause;
          await storage.head(container);
        }
        await privacy(created);
      }
      if (!opening) await register();
    },
    register,
    async makePrivate() {
      await privacy(true);
    },
    async list({ onPrivacySkip, onProgress, onlyChanged } = {}) {
      const first = opened;
      opened = undefined;
      if (first) {
        follow(first.observed, onProgress);
        const entries = await first.observed.entries;
        if (first.skipped.length && !onPrivacySkip)
          throw new JournalPrivacyError("Couldn't verify private journal entry access");
        for (const url of first.skipped) onPrivacySkip?.(url);
        return entries;
      }
      const skipped: string[] = [];
      const observed = observe({
        ...(onPrivacySkip && { onPrivacySkip: (url) => void skipped.push(url) }),
        ...(onlyChanged && { onlyChanged }),
      });
      await observed.checked;
      follow(observed, onProgress);
      const listed = await observed.entries;
      // Reported only now: a folder that fails its check says nothing about what it holds.
      for (const url of skipped) onPrivacySkip?.(url);
      return listed;
    },
    async read(url) {
      owned(url);
      await privacy();
      const entry = await readEntry(url);
      if (!entry) throw new Error("The entry is no longer available. Your words are kept here.");
      return entry;
    },
    async save(data, existing) {
      opened = undefined;
      const clean = validateEntry(data);
      await privacy();
      if (existing) {
        owned(existing.url);
        await verifyJournalResource(storage, existing.url, owner, acpDialect);
        if (!strongVersion(existing.etag)) throw new Error("Reload this entry before editing it");
        const result = await storage.write(existing.url, await entryBody(existing.url, clean), {
          contentType: "text/turtle",
          ifMatch: existing.etag,
        });
        return {
          ...clean,
          url: result.url,
          etag: writtenVersion(result),
        };
      }
      // Retain the returned URL after an interrupted write so retry cannot duplicate a
      // committed entry whose response was lost. Successful saves release this identity.
      let reservation = interrupted.get(data);
      // Check size before reserving a URL. Re-serialize if the pod assigns another name.
      const name = `${crypto.randomUUID()}.ttl`;
      const proposed = reservation?.url ?? new URL(name, container).href;
      let turtle = await entryBody(proposed, clean);
      if (!reservation) {
        const created = await storage.create(container, "", {
          name,
          contentType: "text/turtle",
        });
        owned(created.url);
        if (created.url !== proposed) turtle = await entryBody(created.url, clean);
        reservation = {
          url: created.url,
          etag: writtenVersion(created),
        };
        interrupted.set(data, reservation);
      }
      const { url } = reservation;
      const changed = (cause?: unknown) =>
        new StorageError("precondition-failed", {
          url,
          method: "PUT",
          message: "The interrupted journal entry changed. Save your draft as a new entry.",
          cause,
        });
      await verifyJournalResource(storage, url, owner, acpDialect);
      const { body, etag, contentType } = await storage
        .read(url, { maxBytes: ENTRY_MAX_BYTES, headers: { "Cache-Control": "no-cache" } })
        .then(async (read) => ({
          body: await read.text(),
          etag: read.etag,
          contentType: read.contentType,
        }))
        .catch((error: unknown) => {
          if (error instanceof StorageError && error.code === "payload-too-large")
            throw changed(error);
          throw error;
        });
      if (!etag) throw new Error("Couldn't create an empty journal entry safely");
      if (!strongVersion(etag)) throw changed();
      if (body.length) {
        const recovered = await entryEntity
          .parseDocument(url, body, contentType)
          .catch(() => undefined);
        if (!recovered || (await serializeEntry(url, recovered)) !== turtle) throw changed();
        interrupted.delete(data);
        return { ...fromStored(recovered), url, etag };
      }
      if (reservation.etag && reservation.etag !== etag) throw changed();
      reservation.etag = etag;
      await verifyJournalResource(storage, url, owner, acpDialect);
      const result = await storage.write(url, turtle, {
        contentType: "text/turtle",
        ifMatch: etag,
      });
      interrupted.delete(data);
      return {
        ...clean,
        url: result.url,
        etag: writtenVersion(result),
      };
    },

    async remove(entry) {
      opened = undefined;
      owned(entry.url);
      if (!strongVersion(entry.etag)) throw new Error("Reload this entry before deleting it");
      await privacy();
      await verifyJournalResource(storage, entry.url, owner, acpDialect);
      await storage.delete(entry.url, { ifMatch: entry.etag });
    },
    async attach(file) {
      validatePhoto(file);
      await privacy();
      const extension = file.type.slice(6).replace("jpeg", "jpg");
      const result = await storage.create(container, file, {
        name: `${crypto.randomUUID()}.${extension}`,
        contentType: file.type,
      });
      owned(result.url);
      // Confirm the new photo is private after the write (C-7); remove it, unchanged, if not.
      try {
        await verifyJournalResource(storage, result.url, owner, acpDialect);
      } catch (error) {
        try {
          // Some servers, such as Community Solid Server, give no version for a write.
          const etag = await uploadedVersion(storage, result, file);
          await storage.delete(result.url, { ifMatch: etag });
        } catch (cause) {
          if (!(cause instanceof StorageError && cause.code === "not-found"))
            throw new JournalPhotoLeftError(result.url, { cause: error });
        }
        throw error;
      }
      return result.url;
    },
    async photo(url) {
      owned(url);
      if (!photos || photos.until < Date.now())
        photos = { sweep: createOwnerOnlySweep(), until: Date.now() + PHOTO_SWEEP_MS };
      const { sweep } = photos;
      await protectJournal(storage, container, owner, fetch, false, acpDialect, sweep);
      await verifyJournalResource(storage, url, owner, acpDialect, sweep);
      const read = await storage.read(url, { maxBytes: PHOTO_MAX_BYTES });
      if (!PHOTO_TYPES.has(read.contentType?.split(";")[0] ?? "")) {
        void read.body?.cancel().catch(() => {});
        throw new Error("This attachment isn't a supported photo");
      }
      const blob = await read.blob();
      validatePhoto(blob);
      return blob;
    },
  };
}

export async function openJournal(
  fetch: typeof globalThis.fetch,
  storageUrl: string,
  owner: string,
  options: { solidFixture?: boolean; acpDialect?: JournalAcpDialect } = {},
): Promise<JournalStore> {
  const root = normalizePodBase(storageUrl);
  let storage: StorageClient;
  if (options.solidFixture) {
    // The browser demo implements WAC but has no discovery document.
    const fixture = createSolidBackend({ fetch, root });
    storage = {
      ...fixture,
      features: {
        ...fixture.features,
        accessControl: { state: "available", evidence: "demo", detail: { model: "wac" } },
      },
    };
  } else {
    const client = await createPodClient({ fetch, storage: root });
    if (client.description.protocol !== "solid")
      throw new Error("Private journal provisioning currently needs a Solid pod");
    if (client.storage.root !== root)
      throw new JournalPrivacyError("The selected pod does not match the discovered storage root.");
    storage = client.storage;
  }
  let index: TypeIndex | null = null;
  try {
    const guarded = privateJournalIndex(storage, owner);
    index = createTypeIndex({ storage: guarded, features: guarded.features, profile: owner });
  } catch (error) {
    // A profile on a separate host cannot be registered through this pod.
    if (!(error instanceof StorageError) || error.code !== "scope") throw error;
  }
  return createJournalStore(storage, index, owner, fetch, {
    ...(options.acpDialect && { acpDialect: options.acpDialect }),
  });
}
