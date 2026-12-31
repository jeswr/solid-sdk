// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import { classifyError } from "@jeswr/suite-sdk/errors";
import { Container } from "@solid/object";
import { DataFactory, Store } from "n3";
import { isomorphic } from "rdf-isomorphic";
import { PrivateContainerError } from "@/lib/private-container-error";
import type { AddressBookData, ContactData, ContactGroupData } from "../lib/model";
// The model barrel also exports the server-side DAV importer. Keep the browser graph
// on its client-safe modules so bundlers never pull in Node's HTTP implementation.
import { ContactsModel, newGroupUrl, newPersonUrl } from "../lib/model/book";
import { validateContact } from "../lib/model/data";
import { discoverContacts } from "../lib/model/discovery";
import {
  absentOr,
  discardCreated,
  ensureDeleted,
  ensureReplaced,
  membership,
  openDocument,
  personLink,
  type SavedDocument,
  saveDocument,
} from "../lib/model/intent";
import {
  ContactPhotoError,
  isStoredPhoto,
  newPhotoUrl,
  preparePhoto,
  removePhoto,
  storePhoto,
} from "../lib/model/photo";
import {
  ContactsTransport,
  ContactsWriteError,
  indexReplacement,
  PartialWriteError,
  replacement,
  rootCause,
  type Snapshot,
} from "../lib/model/transport";
import {
  isExpired,
  parseTrash,
  type TrashData,
  trashContainer,
  trashDocument,
  trashedPerson,
} from "../lib/model/trash";
import { newTypes } from "../lib/points";
import {
  applyContactPatch,
  type ContactPatch,
  decodeContactRef,
  encodeContactRef,
  isStarredName,
  STARRED_LABEL,
} from "./data";
import { addPeople, type BatchResult, batches, resumePeople } from "./import-batch";
import {
  type DeleteToken,
  IntentConflictError,
  IntentRefusedError,
  IntentRunner,
  intentName,
  newIntent,
  refusalReason,
} from "./intents";
import {
  browserIntentStorage,
  type Intent,
  IntentJournal,
  type IntentStorage,
  type MergeDuplicate,
} from "./journal";
import {
  applyMerge,
  MERGE_FIELDS,
  type MergeSelection,
  mergeContactData,
  mergedDocument,
} from "./merge";
import type { ContactsReadCache } from "./offline-cache";
import {
  type ContactsOutbox,
  changedSince,
  conflictingFields,
  contactEdits,
  contactOf,
  editConflicts,
  type Field,
  type OutboxEntry,
  patchOf,
  type RetryReview,
  retryReviews,
  type StoredFields,
  storedContact,
  withMember,
} from "./outbox";
import { ContactPhotos, readPicture } from "./photos";
import { ensureBook, listBook, optionalDocument, pointer } from "./recovery";

/**
 * A delete queued on this device (offline, or behind other queued changes): `undo` takes it out
 * of the queue before it is saved. Once saved, the trash's own token offers the undo.
 */
export interface QueuedDeleteToken {
  queued: string;
  /** The contact's document: once the delete is saved (by any tab), Undo finds it in Trash. */
  url: string;
  person?: undefined;
  labels?: undefined;
  trash?: undefined;
}
export type ContactDeleteToken = DeleteToken | QueuedDeleteToken;
/** What undoing a merge needs: the kept contact before and after, and the contacts it took in. */
export interface MergeToken {
  before: SavedDocument;
  after: SavedDocument;
  /** Labels the kept contact gained. */
  labels: string[];
  duplicates: MergeDuplicate[];
}
/** The merged contact was edited or deleted since, so undoing the merge would lose that change. */
export class MergeChangedError extends Error {
  constructor(name: string) {
    super(`“${name}” changed after the merge, so the merge can't be undone.`);
    this.name = "MergeChangedError";
  }
}

export interface ContactsData {
  book: Snapshot<AddressBookData> | null;
  books?: { url: string; title: string }[];
  people: Snapshot<ContactData>[];
  groups: Snapshot<ContactGroupData>[];
  /** App-managed trash, newest first. Trashed contacts are in no other list. */
  trash: Snapshot<TrashData>[];
  /** Some trash documents could not be read, so the trash may be missing items. */
  trashIncomplete: boolean;
  flat: { id: string; data: ContactData }[];
  incomplete: boolean;
  registrationPending: boolean;
}
export interface ContactsState {
  status: "loading" | "ready" | "error";
  data: ContactsData;
  error?: unknown;
  saving: boolean;
  /** The pod could not be reached: this is the copy saved on this device. */
  offline?: boolean;
  /** Contacts added or edited offline that wait on this device to be saved to the pod. */
  queued?: number;
  /** The queue waits for a connection (else the pod is reachable but refused it so far). */
  queuedOffline?: boolean;
  /** The last refresh failed with this: `data` is as it was read before. */
  refreshError?: unknown;
  /** Who each change that stopped part-way is about. They are tried again on every full load. */
  unfinished?: string[];
  /** A recovered contact and its queued draft changed in the same places. */
  reviews?: RetryReview[];
}
const empty = (): ContactsData => ({
  book: null,
  people: [],
  groups: [],
  trash: [],
  trashIncomplete: false,
  flat: [],
  incomplete: false,
  registrationPending: false,
});

/** Twelve workers, preserving input order. Rejections stop the load rather than hiding contacts. */
export async function mapContacts<T, R>(
  items: readonly T[],
  read: (item: T) => Promise<R>,
): Promise<R[]> {
  const result: R[] = new Array(items.length);
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(12, items.length) }, async () => {
      while (cursor < items.length) {
        const index = cursor++;
        result[index] = await read(items[index] as T);
      }
    }),
  );
  return result;
}

/** Another, different merge of these contacts is unfinished; reconciliation resumes it. */
export class PendingMergeError extends Error {
  constructor() {
    super(
      "An earlier merge of these contacts hadn't finished, so it was completed instead. Review the duplicates again.",
    );
    this.name = "PendingMergeError";
  }
}
/**
 * Why a merge rejected: nothing was written; it is journaled and resumes on the next load;
 * a conflict stopped it (unmerged contacts were kept); or the result could not be confirmed.
 */
export type MergeOutcome = "unchanged" | "pending" | "conflict" | "unknown";
export class MergeFailure extends Error {
  constructor(
    readonly outcome: MergeOutcome,
    cause: unknown,
  ) {
    super(`Contacts merge failed (${outcome}).`, { cause });
    this.name = "MergeFailure";
  }
}
const selectionKey = (selection: MergeSelection) =>
  JSON.stringify(MERGE_FIELDS.map((field) => selection[field] ?? null));

/** An edit's fields hold a value elsewhere that the person has not seen; nothing was written. */
export class EditConflictError extends Error {
  constructor(
    readonly fields: readonly Field[],
    /** The contact as it is now. */
    readonly current: ContactData,
    /** A previous add was confirmed. The open form can continue as an edit. */
    readonly created?: { url: string; base: ContactData },
  ) {
    super("This contact was changed elsewhere while you were editing it.");
    this.name = "EditConflictError";
  }
}

function addConflict(url: string, base: ContactData, patch: ContactPatch, current: ContactData) {
  const fields = editConflicts(patch, base, current);
  if (fields.length) return new EditConflictError(fields, current, { url, base });
}

// AUTHORED-BY Claude Opus 5.5
export const OFFLINE_MESSAGE =
  "You're offline. You can add, edit, label and delete contacts; reconnect to make other changes.";
export const OFFLINE_PHOTO_MESSAGE =
  "You're offline, so the photo can't be saved. Reconnect to save it, or remove the photo and save the rest.";
export const OUTBOX_MEMORY_MESSAGE =
  "This browser can't keep changes made offline. Keep this tab open until you're back online.";
/** A change was refused because the visible contacts are the saved copy, not the pod. */
export class ContactsOfflineError extends Error {
  constructor() {
    super(OFFLINE_MESSAGE);
    this.name = "ContactsOfflineError";
  }
}

const CONFLICT_REASONS = {
  deleted: "the contact was deleted.",
  label: "the label was deleted.",
  changed: "it was changed elsewhere meanwhile.",
  invalid: "with the contact's current details it isn't a valid contact.",
  access: "you can't change this address book any more.",
  refused: "your storage refused it.",
  failed: "your storage kept refusing it.",
} as const;
export type ConflictReason = keyof typeof CONFLICT_REASONS;
/** A change made offline was not saved (and was discarded): the reason says why. */
export class OfflineChangeConflict extends Error {
  /** `partly`: part of a queued add reached the pod, so the next load finishes it. */
  constructor(name: string, reason: ConflictReason, partly = false) {
    super(
      partly
        ? `Your offline change to “${name}” may still be saved: part of it was saved before it stopped, because ${CONFLICT_REASONS[reason]}`
        : `Your offline change to “${name}” wasn't saved: ${CONFLICT_REASONS[reason]}`,
    );
    this.name = "OfflineChangeConflict";
  }
}
/**
 * How many times the pod may refuse a queued change with an error that can pass (a 401 while the
 * session may still be refreshed, 408, 429, 5xx) before the change is discarded and the person
 * told. Failures to reach the pod at all are not counted: waiting for a connection is the point
 * of the queue.
 */
export const MAX_REPLAY_ATTEMPTS = 5;
/** How long a saved queued delete's trash token is kept for Undo (its toast shows for 8 s). */
export const REPLAYED_DELETE_TTL = 60_000;
/** Undo of a delete that another tab is still saving, past `ENTRY_LOCK_WAIT`. */
export const UNDO_STILL_SAVING =
  "This contact is still being moved to Trash in another tab. If it doesn't come back, restore it from Trash.";
/**
 * How long a tab waits for another tab to finish with a queued change before giving up on it
 * (review r11 L3): that tab's write may hang, and it holds the lock until it settles.
 */
export const ENTRY_LOCK_WAIT = 30_000;
/** Another tab held a queued change's lock for longer than `ENTRY_LOCK_WAIT`. */
export class EntryLockTimeout extends Error {
  constructor() {
    super("Another tab is still saving this change.");
    this.name = "EntryLockTimeout";
  }
}
/**
 * Run `work` holding the lock on one queued change (`name`), shared by every tab, so no two tabs
 * save the same change at once, or one saves it while another takes it out of the queue. With
 * `ifAvailable`, resolves `null` without running `work` when another tab holds it. Otherwise it
 * waits at most `wait` ms for the lock, then rejects with `EntryLockTimeout` and never runs
 * `work`. Where the browser has no Web Locks, `work` runs straight away.
 */
export function withEntryLock<T>(
  name: string,
  ifAvailable: boolean,
  work: () => T | Promise<T>,
  wait = ENTRY_LOCK_WAIT,
): Promise<T | null> {
  const locks = globalThis.navigator?.locks;
  if (!locks) return Promise.resolve().then(work);
  if (ifAvailable) return locks.request(name, { ifAvailable }, (lock) => (lock ? work() : null));
  const abort = new AbortController();
  let expired = false;
  return new Promise<T | null>((resolve, reject) => {
    const timer = setTimeout(() => {
      expired = true;
      abort.abort();
      reject(new EntryLockTimeout());
    }, wait);
    locks
      .request(name, { signal: abort.signal }, () => {
        clearTimeout(timer);
        // Granted after giving up (a lock that ignores the signal): leave the change alone.
        return expired ? null : work();
      })
      .then(resolve, (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      });
  });
}
/** A replayed change kept for a later attempt; the queue banner, not a toast, says so. */
class KeptForLater extends Error {
  constructor(cause: unknown) {
    super("This change waits on this device.", { cause });
    this.name = "KeptForLater";
  }
}

/**
 * What a failed replay of a queued change means. `wait`: the pod could not be reached (`network`:
 * fetch failed during the attempt, or the device is offline); kept and not counted. `retry`: a
 * refusal that may pass; kept and counted. `conflict`: already a reported conflict. Anything else
 * is the reason the change is dropped: retrying is the exception, so a change that can never be
 * saved (a validation error, a 403, a missing label) never blocks the queue.
 */
function isAbortOrTimeout(error: unknown): boolean {
  return error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError");
}

export function replayFailure(
  error: unknown,
  network = false,
): "wait" | "retry" | "conflict" | ConflictReason {
  const cause =
    error instanceof PartialWriteError || error instanceof IntentRefusedError ? error.cause : error;
  if (cause instanceof OfflineChangeConflict || cause instanceof IntentConflictError)
    return "conflict";
  if (network || cause instanceof ContactsOfflineError || cause instanceof PrivateContainerError)
    return "wait";
  const status =
    cause instanceof ContactsWriteError || cause instanceof RdfFetchError
      ? cause.status
      : undefined;
  // A timed-out or aborted request may have reached the pod: retry, and if it keeps failing
  // treat it as possibly saved, never as certainly refused (review L9).
  if (isAbortOrTimeout(cause)) return "retry";
  if (status === undefined) return cause instanceof TypeError ? "invalid" : "refused";
  if ([401, 408, 429].includes(status) || status >= 500) return "retry";
  return status === 403 ? "access" : status === 412 ? "changed" : "refused";
}

export function writeMessage(error: unknown): string {
  if (
    error instanceof IntentConflictError ||
    error instanceof IntentRefusedError ||
    error instanceof EditConflictError ||
    error instanceof ContactPhotoError ||
    error instanceof PendingMergeError ||
    error instanceof MergeChangedError ||
    error instanceof OfflineChangeConflict ||
    error instanceof PrivateContainerError
  )
    return error.message;
  if (error instanceof PartialWriteError) return writeMessage(error.cause);
  const reason = refusalReason(error);
  if (reason) return `Could not save this change: ${reason}`;
  return error instanceof ContactsWriteError && error.status === 412
    ? "This contact changed elsewhere. The latest version has been loaded; try again."
    : "Could not save your contacts. Reloaded the latest version; please try again.";
}

/** An address book and its two indexes, being read while discovery goes on. */
interface Opening {
  url: string;
  opened: ReturnType<ContactsController["openBook"]>;
}

/** Whether a write stopped because others can read the folder it would go in. */
function privacyRefusal(error: unknown): boolean {
  return error instanceof PartialWriteError
    ? privacyRefusal(error.cause)
    : error instanceof PrivateContainerError;
}

/** What one load found besides the address book itself. */
interface Load {
  /** Operations it could not finish, by record: they wait for a later load, and never fail one. */
  unfinished: Map<string, Unfinished>;
  /** People index names that differ from their contact documents, and the index as read. */
  stale?: {
    people: Snapshot<readonly { id: string }[]>;
    names: Map<string, string>;
    groups: ReturnType<ContactsModel["groupNameChanges"]>;
  };
}
interface Unfinished {
  name: string;
  destination?: string;
}
interface Mutation {
  apply(data: ContactsData): ContactsData;
  write(data: ContactsData): Promise<void>;
  /** Whether the reload after a failed write shows that the change was saved after all. */
  landed?(data: ContactsData): boolean;
  /** False for a reload, which saves nothing. */
  saves?: false;
  /** The caller deals with a failure itself, so nothing is said about it. */
  quiet?: true;
}
/** What to read after a successful write: only the documents written, everything, or nothing. */
type Reload = "written" | "all" | "none";
/** Shared index writes are serial. Visible state is the confirmed baseline plus queued intentions. */
export class ContactsController {
  readonly model: ContactsModel;
  /**
   * The same pod without the copy saved for offline reading. What a recorded change decides from
   * must be the pod's own answer: the copy once "showed" a contact that had just been unlinked,
   * so its Trash copy was deleted and it was in neither place.
   */
  private readonly live: ContactsModel;
  /** The photos that contacts keep in this storage, to show. */
  readonly photos: ContactPhotos;
  /** Photos don't go through the copy kept for offline use, which holds only text. */
  private photoFetch: typeof globalThis.fetch;
  /** Photos that a change let go of, deleted once a full read shows that nothing uses them. */
  private released: string[] = [];
  private baseline = empty();
  private pending: Mutation[] = [];
  /** Recovery can finish an add and remove its journal entry while its form is still open. */
  private interruptedAdds = new Map<string, ContactData>();
  private listeners = new Set<() => void>();
  private generation = 0;
  private refreshQueued = false;
  /** The generation of the refresh being read now, if any. */
  private refreshing = 0;
  /** Whether `baseline` was ever read: a later failure keeps it. */
  private loaded = false;
  /** Why the latest read failed, until one succeeds. */
  private loadError: unknown;
  /** Documents written (or attempted) since `baseline` was read. */
  private touched = new Set<string>();
  private writing = new Set<string>();
  private unfinished = new Map<string, Unfinished>();
  private tail: Promise<unknown> = Promise.resolve();
  /** The people index refused a name repair (403: read-only book): later loads don't retry it. */
  private indexRefused = false;
  private indexUrl: string;
  private bookUrl: string;
  private selectedBook?: string;
  private registrationPending = false;
  private runner: IntentRunner;
  private journals = new Map<string, IntentJournal>();
  private current: ContactsState = { status: "loading", data: this.baseline, saving: false };
  private offline = false;
  /** A bulk delete is being written: its caller announces it once, not once per contact. */
  private batching = false;
  /** False while the shell knows the device is offline: changes are refused before any write. */
  private online = true;
  constructor(
    fetch: typeof globalThis.fetch,
    readonly storage: string,
    readonly webId: string,
    private onError: (message: string) => void,
    private intentStorage: () => IntentStorage = browserIntentStorage,
    private onDeleted: (token: ContactDeleteToken) => void = () => {},
    private cache: ContactsReadCache | null = null,
    private outbox: ContactsOutbox | null = null,
    /**
     * Makes sure an address book's folder may be saved to, before a change is journaled: a change
     * refused part-way would stay pending, and be refused again by every load. Resolves to the
     * pod's answer when the pod could not be asked.
     */
    private prepareFolder: (folder: string) => Promise<Response | undefined> = async () =>
      undefined,
    bookName: "index.ttl" | "book.ttl" = "book.ttl",
  ) {
    this.model = new ContactsModel(this.watch(cache ? cache.wrap(fetch) : fetch), storage, {
      people: () => this.baseline.people,
      bookName,
    });
    this.live = cache ? new ContactsModel(this.watch(fetch), storage, { bookName }) : this.model;
    this.photoFetch = new ContactsTransport(storage, fetch).fetch;
    this.photos = new ContactPhotos(
      (url, signal) => readPicture(this.photoFetch, url, signal),
      (url) => isWithinPodScope(storage, url),
    );
    this.indexUrl = new URL("settings/privateTypeIndex.ttl", storage).href;
    this.bookUrl = this.model.bookUrl;
    this.runner = new IntentRunner(this.live, webId, (token) => {
      if (!this.batching) onDeleted(token);
    });
  }
  /** Where the address book is, or will be once the first change makes it. */
  get addressBookUrl() {
    return this.baseline.book?.url ?? this.bookUrl;
  }
  get canSelectBook() {
    const state = this.current;
    return (
      state.status === "ready" &&
      this.online &&
      !state.offline &&
      !state.saving &&
      !state.queued &&
      !state.unfinished
    );
  }
  /** Only a book already discovered in this pod can be selected. */
  async selectBook(url: string) {
    if (!this.canSelectBook || !this.baseline.books?.some((book) => book.url === url)) return;
    this.selectedBook = url;
    this.indexRefused = false;
    this.loaded = false;
    this.publish();
    await this.refresh();
    if (this.loadError !== undefined) {
      // A failed switch leaves the previous list and its write destination together.
      this.selectedBook = this.bookUrl = this.addressBookUrl;
      this.loaded = true;
      this.publish();
    }
  }
  /** Requests that could not reach the pod at all (fetch's own `TypeError`). */
  private networkFailures = 0;
  private watch(fetch: typeof globalThis.fetch): typeof globalThis.fetch {
    return async (input, init) => {
      const url = String(input);
      const writes = (init?.method ?? "GET") !== "GET";
      if (writes) {
        this.touched.add(url);
        this.writing.add(url);
      }
      try {
        return await fetch(input, init);
      } catch (error) {
        if (error instanceof TypeError) this.networkFailures++;
        throw error;
      } finally {
        if (writes) this.writing.delete(url);
      }
    };
  }
  /** Whether this controller is writing `url` now: a change notice for it is its own echo. */
  isWriting(url: string) {
    return this.writing.has(url);
  }
  getSnapshot = () => this.current;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish() {
    const data = this.pending.reduce((data, mutation) => mutation.apply(data), this.baseline);
    const entries = this.outbox?.list() ?? [];
    const reviews = retryReviews(entries, this.baseline.people);
    const queued = entries.length;
    const failed = this.loadError !== undefined;
    const status = this.loaded ? "ready" : failed ? "error" : "loading";
    // A queued add that stopped part-way is already counted by the queue.
    const unfinished = [...this.unfinished.values()].filter(
      ({ destination }) =>
        !entries.some(({ kind, url }) => kind === "create" && url === destination),
    );
    this.current = {
      status,
      // Queued offline changes show over everything, so a replay in flight never shows twice.
      data: this.outbox ? this.outbox.apply(data) : data,
      saving: this.pending.length > 0,
      ...(!failed ? {} : { [this.loaded ? "refreshError" : "error"]: this.loadError }),
      ...(unfinished.length ? { unfinished: unfinished.map(({ name }) => name) } : {}),
      ...(reviews.length ? { reviews } : {}),
      ...(this.offline && status === "ready" ? { offline: true } : {}),
      ...(queued
        ? { queued, ...(this.online && !this.offline ? {} : { queuedOffline: true }) }
        : {}),
    };
    for (const listener of this.listeners) listener();
  }
  private async openBook(book: Snapshot<AddressBookData>) {
    const [people, groups] = await Promise.all([
      this.model.loadPeople(book),
      this.model.loadGroups(book),
    ]);
    return { book, people, groups };
  }
  private async unregisteredBook() {
    const preferred = this.model.bookUrl;
    if (preferred.endsWith("/index.ttl")) {
      const previous = new URL("book.ttl", preferred).href;
      if (await optionalDocument(() => this.model.loadAddressBook(previous))) return previous;
    }
    return preferred;
  }
  private async discover() {
    const read = (url: string) => this.model.transport.read(url, (dataset) => dataset);
    const profile = await read(this.webId);
    const preferences = pointer(
      profile,
      this.webId,
      "http://www.w3.org/ns/pim/space#preferencesFile",
    );
    const linking = preferences ? await optionalDocument(() => read(preferences)) : profile;
    const index =
      linking && pointer(linking, this.webId, "http://www.w3.org/ns/solid/terms#privateTypeIndex");
    this.indexUrl = this.model.transport.url(index ?? this.indexUrl);
    // The first book found opens while discovery looks for the rest.
    let opening: Opening | undefined;
    const books: NonNullable<ContactsData["books"]> = [];
    try {
      // AddressBook registrations precede the potentially large Individual containers. Discovery
      // is bounded independently of the full people index load and reports truncation to the UI.
      const found = await discoverContacts(
        this.model,
        this.indexUrl,
        undefined,
        undefined,
        (document) => {
          if (this.selectedBook && this.selectedBook !== document.url) return;
          const opened = (async () => this.openBook(this.model.addressBook(document)))();
          opened.catch(() => {});
          opening = { url: document.url, opened };
          return opened.then(
            ({ people }) => people.data.map(({ id }) => id),
            () => [],
          );
        },
        (url, title) => books.push({ url, title }),
      );
      const queued = this.outbox?.list()[0]?.url;
      const waiting =
        queued && books.find(({ url }) => isWithinPodScope(new URL(".", url).href, queued));
      const selected = waiting || books.find(({ url }) => url === this.selectedBook);
      this.bookUrl = selected?.url ?? books[0]?.url ?? (await this.unregisteredBook());
      this.registrationPending = !found.books.length;
      return { ...found, books, opening };
    } catch (error) {
      if (error instanceof RdfFetchError && error.status === 404) {
        this.registrationPending = true;
        this.bookUrl = await this.unregisteredBook();
        return { flat: [] as ContactsData["flat"], incomplete: false, opening: undefined };
      }
      throw error;
    }
  }
  private journal(bookUrl: string) {
    let journal = this.journals.get(bookUrl);
    if (!journal) {
      journal = new IntentJournal(this.webId, bookUrl, this.onError, this.intentStorage);
      this.journals.set(bookUrl, journal);
    }
    return journal;
  }
  /**
   * Finish the operations an earlier page, tab or failure left. One that still can't be finished
   * is noted and left for a later load; one that conflicts or is refused is given up and reported.
   * Returns whether any was tried.
   */
  private async resume(load: Load) {
    let tried = false;
    let refused = false;
    const waiting = new Set<string>();
    for (const bookUrl of new Set([this.model.bookUrl, this.bookUrl])) {
      const journal = this.journal(bookUrl);
      try {
        await journal.lock(async () => {
          const failures = this.networkFailures;
          for (const intent of journal.list()) {
            waiting.add(intent.id);
            if (load.unfinished.has(intent.id)) continue;
            // Out of reach: the rest would only fail the same way.
            if (this.networkFailures === failures) {
              tried = true;
              try {
                if (intent.kind === "import") await resumePeople(this.live, journal, intent);
                else await this.runner.run(journal, intent);
                continue;
              } catch (error) {
                if (error instanceof IntentConflictError || error instanceof IntentRefusedError) {
                  this.onError(error.message);
                  continue;
                }
                // A folder that may not be saved to keeps the change for later, and says why once.
                if (privacyRefusal(error) && !refused) {
                  refused = true;
                  this.onError(writeMessage(error));
                }
              }
            }
            const name = await intentName(intent);
            load.unfinished.set(intent.id, { name, destination: intent.destination });
          }
        });
      } catch {
        // A record that can't be read must not hide the contacts either.
        waiting.add(bookUrl);
        load.unfinished.set(bookUrl, { name: "An earlier change" });
      }
    }
    // Finished meanwhile, by a change just made or by another tab.
    for (const id of load.unfinished.keys()) if (!waiting.has(id)) load.unfinished.delete(id);
    return tried;
  }
  /** Throws while the address book's folder may not be saved to. */
  private async checkFolder(bookUrl = this.bookUrl) {
    const folder = new URL(".", bookUrl).href;
    const refused = await this.prepareFolder(folder);
    if (refused) throw new ContactsWriteError(refused.status, folder, refused.headers.get("etag"));
  }
  private async perform(
    bookUrl: string,
    matches: (intent: Intent) => boolean,
    prepare: () => Promise<Intent>,
    blocked?: (intent: Intent) => boolean,
    chosen?: (intent: Intent) => void,
  ) {
    // Before each of several changes made as one: the folder may be shared part-way through.
    await this.checkFolder(bookUrl);
    const journal = this.journal(bookUrl);
    return journal.lock(async () => {
      const pending = journal.list();
      let intent = pending.find(matches);
      if (!intent) {
        // Never silently run (or race) a different unfinished operation on the same contacts.
        if (blocked && pending.some(blocked)) throw new PendingMergeError();
        intent = await prepare();
      }
      chosen?.(intent);
      journal.put(intent); // Must precede the first pod write.
      await this.runner.run(journal, intent);
      return intent;
    });
  }
  /** A load, from the pod or (when it cannot be reached) from the copy saved on this device. */
  private async load(discovery: boolean): Promise<ContactsData> {
    const hits = this.cache?.hits ?? 0;
    const load: Load = { unfinished: new Map() };
    // This load's own record of what it read: an overlapping or older load cannot add to it.
    const recorded = this.cache?.begin();
    try {
      const data = await this.read(discovery, load);
      const offline = this.cache !== null && this.cache.hits > hits;
      if (!offline && recorded) this.cache?.persist(recorded, discovery);
      this.offline = offline;
      this.unfinished = load.unfinished;
      if (load.stale && !offline && this.online && !this.indexRefused) this.repairIndex(load.stale);
      return data;
    } finally {
      if (recorded) this.cache?.end(recorded);
    }
  }
  private async read(discovery: boolean, load: Load): Promise<ContactsData> {
    // Recover the conventional/previous book before discovery can observe half a migration.
    const recovered = await this.resume(load);
    let discovered: Awaited<ReturnType<ContactsController["discover"]>> =
      discovery || recovered
        ? await this.discover()
        : {
            flat: this.baseline.flat,
            ...(this.baseline.books && { books: this.baseline.books }),
            incomplete: this.baseline.incomplete,
            opening: undefined,
          };
    // No ready list can hide a partially written document, even in a fresh tab/controller.
    if (await this.resume(load)) discovered = await this.discover();
    const { opening, ...found } = discovered;
    let opened: Awaited<Opening["opened"]>;
    if (opening?.url === this.bookUrl) opened = await opening.opened;
    else {
      let book: Snapshot<AddressBookData>;
      try {
        book = await this.model.loadAddressBook(this.bookUrl);
      } catch (error) {
        if (error instanceof RdfFetchError && error.status === 404) return { ...empty(), ...found };
        throw error;
      }
      opened = await this.openBook(book);
    }
    const { book, people, groups } = opened;
    // Validate book-relative references before fetching documents from an index.
    const safe = (id: string) => decodeContactRef(book.url, encodeContactRef(book.url, id));
    const [contacts, labels, trash] = await Promise.all([
      mapContacts(people.data, (entry) => this.model.loadContact(safe(entry.id))),
      mapContacts(groups.data, (entry) => this.model.loadGroup(safe(entry.id))),
      this.loadTrash(book.url),
    ]);
    const names = new Map<string, string>();
    people.data.forEach((entry, index) => {
      const name = (contacts[index] as Snapshot<ContactData>).data.name;
      // A document without a name (written by another app) never blanks the index's name.
      if (name && entry.name !== name) names.set(entry.id, name);
    });
    const copies = this.model.groupNameChanges(
      labels,
      new Map(contacts.map(({ url, data }) => [`${url}#this`, data.name])),
    );
    if (names.size || copies.length) load.stale = { people, names, groups: copies };
    return {
      book,
      ...found,
      registrationPending: this.registrationPending,
      people: contacts,
      groups: labels,
      ...trash,
    };
  }
  /** After a write: read again only the documents written; the rest stays as it was read. */
  private async readWritten(): Promise<ContactsData> {
    const load: Load = { unfinished: new Map(this.unfinished) };
    // Records left since the last full load change documents this one doesn't know of.
    if (await this.resume(load)) return this.load(true);
    this.unfinished = load.unfinished;
    const { book, people, groups, trash, trashIncomplete } = this.baseline;
    const { touched } = this;
    if (!book || this.loadError !== undefined || touched.has(book.url)) return this.load(false);
    const hits = this.cache?.hits ?? 0;
    const recorded = this.cache?.begin();
    try {
      // The documents an index lists: as read before, unless new here or written since.
      const listed = async <T>(
        indexUrl: string,
        known: Snapshot<T>[],
        index: () => Promise<Snapshot<{ id: string }[]>>,
        read: (url: string) => Promise<Snapshot<T>>,
      ) => {
        const before = new Map(known.map((item) => [item.url, item]));
        const urls = touched.has(indexUrl)
          ? (await index()).data.map(({ id }) =>
              decodeContactRef(book.url, encodeContactRef(book.url, id)),
            )
          : known.map(({ url }) => url);
        return mapContacts(urls, async (url) => {
          const item = touched.has(url) ? undefined : before.get(url);
          return item ?? read(url);
        });
      };
      const indexes = this.model.indexUrls(book);
      const inTrash = trashContainer(book.url);
      const [contacts, labels, items] = await Promise.all([
        listed(
          indexes.people,
          people,
          () => this.model.loadPeople(book),
          (url) => this.model.loadContact(url),
        ),
        listed(
          indexes.groups,
          groups,
          () => this.model.loadGroups(book),
          (url) => this.model.loadGroup(url),
        ),
        [...touched].some((url) => url.startsWith(inTrash))
          ? this.loadTrash(
              book.url,
              new Map(trash.filter(({ url }) => !touched.has(url)).map((item) => [item.url, item])),
            )
          : { trash, trashIncomplete },
      ]);
      // Gone offline since the write: show the whole saved copy, not a mix of the two.
      if (this.cache && this.cache.hits > hits) return await this.load(false);
      if (recorded) this.cache?.persist(recorded, false);
      return {
        ...this.baseline,
        registrationPending: this.registrationPending,
        people: contacts,
        groups: labels,
        ...items,
      };
    } finally {
      if (recorded) this.cache?.end(recorded);
    }
  }
  /**
   * Only the two paths made by Contacts, directly under the current address book.
   * A damaged or altered queue can write nowhere else.
   */
  private queuedDocument(url: string) {
    const folder = new URL(".", this.bookUrl).href;
    if (!this.ownDocument(url) || !url.startsWith(folder)) return false;
    const path = url.slice(folder.length);
    const match = /^(?:people\/([^/]+)\.ttl|Person\/([^/]+)\/index\.ttl)$/.exec(path);
    return (
      !!match &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
        (match[1] ?? match[2]) as string,
      )
    );
  }
  /** Whether `url` is a contact document of this address book (not its trash). */
  private ownDocument(url: string) {
    try {
      return this.trashOriginal(this.bookUrl, url) === url;
    } catch {
      return false;
    }
  }
  /** A trashed contact may only return to a person document inside its own book container. */
  private trashOriginal(bookUrl: string, original: string) {
    const url = decodeContactRef(bookUrl, encodeContactRef(bookUrl, original));
    if (url.startsWith(trashContainer(bookUrl))) throw new TypeError("Invalid contact reference");
    return url;
  }
  /**
   * List the trash container and purge expired items. Trash problems never block the address
   * book: unreadable items are reported as incomplete, and failed purges are retried next load.
   * The items `known` holds are not read again.
   */
  private async loadTrash(
    bookUrl: string,
    known: ReadonlyMap<string, Snapshot<TrashData>> = new Map(),
  ) {
    const container = trashContainer(bookUrl);
    let trashIncomplete = false;
    const listing = await absentOr(() =>
      this.model.transport.read(container, (dataset) => dataset),
    ).catch(() => {
      trashIncomplete = true;
      return undefined;
    });
    const children = listing
      ? [...new Container(listing.url, listing.dataset, DataFactory).contains]
          .map((child) => child.value)
          .filter((url) => url.startsWith(container) && !url.endsWith("/"))
      : [];
    const items = await mapContacts(children, async (url) => {
      try {
        const item =
          known.get(url) ??
          (await this.model.transport.read(url, (dataset) => parseTrash(url, dataset)));
        this.trashOriginal(bookUrl, item.data.original);
        return item;
      } catch (error) {
        // Malformed documents are not trashed contacts; anything else may be one we can't see.
        if (
          !(error instanceof TypeError || (error instanceof RdfFetchError && error.status === 404))
        )
          trashIncomplete = true;
        return undefined;
      }
    });
    const now = Date.now();
    const trash: Snapshot<TrashData>[] = [];
    for (const item of items) {
      if (!item) continue;
      if (isExpired(item.data.deletedAt, now)) {
        try {
          this.release(item.data.contact.photo);
          await ensureDeleted(this.model, item);
          continue;
        } catch {
          // Kept listed; the purge is retried on the next load.
        }
      }
      trash.push(item);
    }
    trash.sort(
      (a, b) =>
        b.data.deletedAt.getTime() - a.data.deletedAt.getTime() || a.url.localeCompare(b.url),
    );
    return { trash, trashIncomplete };
  }
  /**
   * Bring the people index's names in line with the contact documents, after the writes already
   * queued. Best effort and quiet: a failure (offline, a 412) is tried again by the next load that
   * finds the names still differ. A book that refuses the write (403: read-only) is not asked
   * again by this controller; a 401 (perhaps a session that expired) is.
   *
   * While any tab has a journaled change of this book in progress (its contact written, its index
   * not yet), the repair waits for a later load: writing the index now would make that change's
   * own index write fail as "changed elsewhere". The check and the write hold the journal's lock.
   */
  private repairIndex({ people, names, groups }: NonNullable<Load["stale"]>) {
    const journal = this.journal(this.bookUrl);
    this.tail = this.tail
      // Checked and written under the journal's lock, so no tab journals a change in between
      // (review r11 L2).
      .then(() =>
        journal.lock(async () => {
          if (journal.list().length) return;
          if (names.size) await this.model.renameIndexEntries(people, names);
          for (const { group, dataset } of groups) {
            const [etag] = await this.model.transport.commit([indexReplacement(group, dataset)]);
            // CSS can omit the ETag on PUT. A queued label edit needs the new revision.
            const repaired = etag?.startsWith('"')
              ? { ...group, dataset, etag }
              : await this.model.loadGroup(group.url);
            this.baseline = {
              ...this.baseline,
              groups: this.baseline.groups.map((current) =>
                current === group ? repaired : current,
              ),
            };
          }
        }),
      )
      .catch((error: unknown) => {
        if (error instanceof ContactsWriteError && error.status === 403) this.indexRefused = true;
      });
  }
  /** The initial restore requires an unoccupied document. Replays check the saved UID. */
  private async unoccupied(url: string) {
    await this.model.transport
      .read(url, () => {
        throw new ContactsWriteError(412, url, null);
      })
      .catch((error: unknown) => {
        if (!(error instanceof RdfFetchError && error.status === 404)) throw error;
      });
  }
  /** Read the address book again. A failure keeps what was read before (`refreshError`). */
  async refresh(discovery = true) {
    if (this.pending.length) {
      this.refreshQueued = true;
      return;
    }
    const generation = ++this.generation;
    this.refreshing = generation;
    try {
      const data = await this.load(discovery);
      if (generation !== this.generation) return;
      this.confirm(data);
      // Done, so the changes waiting to be saved don't overtake it and ask for another.
      this.refreshing = 0;
      this.publish();
      this.deleteReleased();
      this.listForOthers();
      if (!this.offline) this.flushOutbox();
    } catch (error) {
      if (generation !== this.generation) return;
      this.loadError = error;
      this.publish();
    } finally {
      if (this.refreshing === generation) this.refreshing = 0;
    }
  }
  /** Everything written so far shows in `data`, just read. */
  private confirm(data: ContactsData) {
    this.baseline = data;
    this.loaded = true;
    this.loadError = undefined;
    this.touched.clear();
  }
  /**
   * Note a photo that a change takes from a contact, before the change is written: if it fails,
   * the contact still shows the photo and it stays. Only the address book's own are deleted.
   */
  private release(url: string | undefined) {
    if (isStoredPhoto(this.bookUrl, url)) this.released.push(url);
  }
  /**
   * Delete the released photos that nothing uses, just after everything was read. Kept, for good,
   * while an item in Trash can't be read or a change is unfinished here: either may hold one. A
   * photo left behind harms nothing, so a failure is not reported.
   */
  private deleteReleased() {
    if (this.offline || !this.released.length) return;
    const urls = new Set(this.released.splice(0));
    const { people, trash, trashIncomplete } = this.pending.reduce(
      (data, mutation) => mutation.apply(data),
      this.baseline,
    );
    const journaled = [...this.journals.values()].some((journal) => journal.list().length);
    if (trashIncomplete || journaled) return;
    const used = [
      ...people.map(({ data }) => data.photo),
      ...trash.map(({ data }) => data.contact.photo),
    ];
    const waiting = JSON.stringify(this.outbox?.list().filter(({ saved }) => !saved) ?? []);
    for (const url of urls)
      if (!used.includes(url) && !waiting.includes(url))
        void removePhoto(this.photoFetch, this.bookUrl, url).catch(() => {});
  }
  /**
   * Store a picture for a contact's `photo` and resolve with its address. Give the address to
   * `discardPhoto` when no contact is saved with it after all.
   */
  async savePhoto(picture: Blob): Promise<string> {
    const offline = this.refuseOffline(OFFLINE_PHOTO_MESSAGE);
    if (offline) throw offline;
    if (this.needsBook()) await this.firstBook();
    try {
      await this.checkFolder();
      const photo = await preparePhoto(picture);
      const url = newPhotoUrl(this.bookUrl, photo);
      this.writing.add(url);
      try {
        await storePhoto(this.photoFetch, url, photo);
      } finally {
        this.writing.delete(url);
      }
      return url;
    } catch (error) {
      this.onError(
        error instanceof ContactPhotoError || privacyRefusal(error)
          ? writeMessage(error)
          : "Could not save the photo. Please try again.",
      );
      throw error;
    }
  }
  /** Delete a photo from `savePhoto` unless a contact has it. */
  async discardPhoto(url: string): Promise<void> {
    this.release(url);
    await this.refresh(false);
  }
  setOnline(online: boolean) {
    const back = online && !this.online;
    this.online = online;
    // Changes queued while the shell reported offline (over a copy from the pod) replay now.
    if (back && this.outbox?.list().length) void this.refresh();
  }
  /** The changes waiting on this device, as the shell's sync status lists them. */
  queuedItems() {
    return (
      this.outbox?.describe(
        (url) => this.current.data.people.find((person) => person.url === url)?.data.name,
      ) ?? []
    );
  }
  /** Another tab changed the queue: show it. */
  outboxChanged() {
    this.publish();
  }
  resolveRetry(review: RetryReview, keepMine: boolean) {
    return this.enqueue((outbox) => outbox.resolveRetry(review, keepMine));
  }
  /** Discard every change waiting on this device (one being saved now may still be saved). */
  discardQueued() {
    for (const entry of this.outbox?.list() ?? [])
      if (entry.kind === "create" && entry.id !== this.replaying && this.forgetCreate(entry.url))
        this.onError(
          `“${String(entry.data.name)}” may still be added: part of it was saved before you discarded it.`,
        );
    this.outbox?.clear();
    this.publish();
  }
  /** Adding and editing go to the outbox offline, and behind any changes already queued. */
  private queues() {
    if (!this.outbox) return false;
    return !this.online || this.current.offline === true || this.outbox.list().length > 0;
  }
  /** Validate and queue a change (`queue` returns whether storage kept it), then show it. */
  private enqueue(queue: (outbox: ContactsOutbox) => boolean): Promise<void> {
    try {
      if (!queue(this.outbox as ContactsOutbox)) this.onError(OUTBOX_MEMORY_MESSAGE);
    } catch (error) {
      this.onError((error as Error).message);
      return Promise.reject(error);
    }
    this.publish();
    if (this.online && !this.offline) this.flushOutbox();
    return Promise.resolve();
  }
  private flushing: Promise<void> | undefined;
  /** The queued entry being written now: later edits queue behind it instead of folding in. */
  private replaying: string | undefined;
  /**
   * Trash tokens of queued deletes this controller saved, by entry id: Undo restores them. Kept
   * while an Undo can still ask for one (`REPLAYED_DELETE_TTL`), so the map does not grow.
   */
  /** How long to wait for another tab's hold on a queued change (`ENTRY_LOCK_WAIT`). */
  private entryLockWait = ENTRY_LOCK_WAIT;
  private replayedDeletes = new Map<string, { token: DeleteToken; at: number }>();
  private replayedDelete(id: string, token: DeleteToken) {
    const now = Date.now();
    for (const [key, { at }] of this.replayedDeletes)
      if (now - at > REPLAYED_DELETE_TTL) this.replayedDeletes.delete(key);
    this.replayedDeletes.set(id, { token, at: now });
  }
  /** Entries this pass saved, shown from the queue until its reload removes them. */
  private replayed: string[] = [];
  /** Entries a new change must not fold into, because they are saved or being saved. */
  private busy() {
    return this.replaying ? [...this.replayed, this.replaying] : this.replayed;
  }
  private flushOutbox() {
    if (!this.outbox || this.flushing) return;
    this.flushing = this.replay().finally(() => {
      this.flushing = undefined;
    });
  }
  /**
   * Replay queued changes in order through the normal write paths, one at a time. A change that
   * can never be saved (a conflict, a deleted contact, a refused or invalid request) is dropped
   * and the person told. Only a failure to reach the pod, or a refusal that may pass (counted, up
   * to `MAX_REPLAY_ATTEMPTS`), stops the pass and keeps the queue.
   *
   * Saved changes stay shown from the queue until one reload of the address book after the pass,
   * not one per change. A change to a document this pass already wrote reloads first, so every
   * write is conditional on the version it replaces.
   */
  private async replay() {
    const outbox = this.outbox as ContactsOutbox;
    const done = this.replayed;
    const touched = new Set<string>();
    // Another tab saved one, so this tab does not know which documents that changed.
    let elsewhere = false;
    const reloaded = () => {
      elsewhere = false;
      outbox.remove(...done);
      done.length = 0;
      touched.clear();
      this.publish();
    };
    // On failure (offline again) the saved changes stay queued; the next pass finds them saved.
    const reload = () =>
      this.reread(elsewhere ? "all" : "written").then(
        () => {
          reloaded();
          return true;
        },
        () => {
          done.length = 0;
          return false;
        },
      );
    try {
      for (;;) {
        // Keep the draft and any changes behind it until the person chooses. Other cards can sync.
        const entry = outbox
          .list()
          .find(
            (item) =>
              !done.includes(item.id) &&
              !this.current.reviews?.some((review) => review.entry.url === item.url),
          );
        if (!entry || !this.online || this.offline) return;
        // Saved by another tab that has not reloaded yet: this pass's reload removes it.
        if (entry.saved) {
          elsewhere = true;
          done.push(entry.id);
          continue;
        }
        // The first contacts, added offline: there may still be no address book to put them in.
        if (this.needsBook()) {
          const failures = this.networkFailures;
          try {
            await this.firstBook(true);
          } catch (error) {
            this.reportNoBook(error, this.networkFailures > failures);
            return;
          }
        }
        const target = this.inBook(entry.url);
        // A delete also writes the labels the contact is in.
        const documents =
          entry.kind === "label"
            ? [entry.url, entry.label.replace(/#this$/, "")]
            : entry.kind === "delete"
              ? [
                  entry.url,
                  ...this.baseline.groups
                    .filter((group) => group.data.members?.includes(`${entry.url}#this`))
                    .map((group) => group.url),
                ]
              : [entry.url];
        if (documents.some((url) => touched.has(url))) {
          if (await reload()) continue;
          return;
        }
        // A recovered add may still have edits made after the first submission.
        // An altered queue can never add a contact outside this book's people folder.
        if (
          entry.kind === "create" &&
          (!this.queuedDocument(target) ||
            (!entry.submitted && this.baseline.people.some((p) => p.url === target)))
        ) {
          outbox.remove(entry.id);
          this.publish();
          continue;
        }
        let dropped = false;
        this.replaying = entry.id;
        try {
          // Another tab may be saving this change: wait for it. Taken out of the queue, or saved,
          // meanwhile (by another tab): nothing left to do. Read again under the lock: another
          // tab's edit may have folded into it meanwhile (review r11 L1).
          const saved = await withEntryLock(
            this.entryLock(entry.id),
            false,
            async () => {
              const stored = outbox.list().find((item) => item.id === entry.id && !item.saved);
              if (!stored) return "skipped";
              const replayed = this.replayWrite(stored);
              await this.mutate(
                {
                  apply: replayed.apply,
                  write: async (data) => {
                    const failures = this.networkFailures;
                    try {
                      await replayed.write(data);
                    } catch (error) {
                      const reported = this.replayError(
                        stored,
                        error,
                        this.networkFailures > failures,
                      );
                      dropped = !(reported instanceof KeptForLater);
                      throw reported;
                    }
                  },
                },
                "none",
              );
              // An edit folded into it during the write stays queued, to be saved after a reload.
              return outbox.markSaved(stored) ? "saved" : "folded";
            },
            this.entryLockWait,
          );
          if (saved === "skipped") continue;
          if (saved === "saved") done.push(entry.id);
          for (const url of documents) touched.add(url);
        } catch (error) {
          // Another tab is still saving it: keep it, and stop this pass (review r11 L3).
          if (error instanceof EntryLockTimeout) return;
          // A failed write reloaded the address book (`mutate`), so the changes saved so far
          // show from it. A change kept for later, or refused before writing, stops the pass.
          if (dropped) outbox.remove(entry.id);
          reloaded();
          if (!dropped || this.loadError !== undefined) return;
        } finally {
          this.replaying = undefined;
        }
      }
    } finally {
      if (done.length) await reload();
    }
  }
  /** The write that saves a queued change through the normal paths. */
  private replayWrite(entry: OutboxEntry): Mutation {
    if (entry.kind === "create")
      return this.creation(
        contactOf(entry.data),
        this.inBook(entry.url),
        entry.submitted && contactOf(entry.submitted),
      );
    if (entry.kind === "label")
      return this.labelling(`${entry.url}#this`, entry.label, entry.add, true);
    if (entry.kind === "delete")
      return this.deletion(
        `${entry.url}#this`,
        (token) => this.replayedDelete(entry.id, token),
        entry.snapshot,
      );
    return this.replayedUpdate(entry);
  }
  /** What a failed replay reports: a conflict (the change is dropped), or `KeptForLater`. */
  private replayError(entry: OutboxEntry, error: unknown, network: boolean): Error {
    // A conflicting edit can arrive after the load. Reread it and offer both versions.
    if (error instanceof EditConflictError) return new KeptForLater(error);
    const verdict = replayFailure(error, network || !this.online);
    if (verdict === "conflict") return error as Error;
    if (verdict === "wait") return new KeptForLater(error);
    if (
      verdict === "retry" &&
      (this.outbox as ContactsOutbox).attempt(entry.id) < MAX_REPLAY_ATTEMPTS
    )
      return new KeptForLater(error);
    const reason = verdict === "retry" ? "failed" : verdict;
    if (entry.kind === "create")
      return new OfflineChangeConflict(
        String(entry.data.name),
        reason,
        // A pod's own 4xx answer means the write did not land; a lost response (a fetch failure,
        // or a 5xx/408/429/401 after repeated tries) leaves it unsure.
        this.forgetCreate(entry.url, verdict === "retry" || verdict === "invalid"),
      );
    // A concurrent refresh may no longer list the contact.
    const name =
      entry.kind === "delete"
        ? String(entry.snapshot.name)
        : (this.baseline.people.find((p) => p.url === entry.url)?.data.name ?? "a contact");
    return new OfflineChangeConflict(name, reason);
  }
  /**
   * A queued add is dropped or discarded: forget its journaled create, so a later load cannot
   * create it, unless part of it may already have reached the pod (then that load finishes it).
   * A write that was being attempted counts: its response may have been lost after the pod
   * applied it (PR 866 review F2a). Such an add is kept only to be finished if that write landed.
   * `uncertain` is false when the pod refused the write outright, so it did not land.
   * Returns whether it may still be saved.
   */
  private forgetCreate(url: string, uncertain = true): boolean {
    let partly = false;
    for (const journal of this.journals.values())
      for (const intent of journal.list())
        if (intent.kind === "create" && intent.destination === url) {
          if (intent.completed.length) partly = true;
          else if (uncertain && intent.attempting) {
            partly = true;
            intent.abandoned = true;
            journal.put(intent);
          } else journal.remove(intent);
        }
    return partly;
  }
  /** Whether importing this contact is still recorded, to be finished by a later load. */
  private journaled(url: string): boolean {
    return [...this.journals.values()].some((journal) =>
      journal
        .list()
        .some(
          ({ kind, people = [], phase }) =>
            kind === "import" &&
            phase !== "rollback" &&
            people.some((person) => person.url === url),
        ),
    );
  }
  private replayedUpdate(entry: Extract<OutboxEntry, { kind: "update" }>): Mutation {
    const patch = patchOf(entry.patch);
    const id = `${entry.url}#this`;
    return {
      apply: (data) => data,
      write: async (data) => {
        const person = data.people.find((p) => `${p.url}#this` === id);
        if (!person) throw new OfflineChangeConflict(contactOf(entry.base).name, "deleted");
        if (conflictingFields(entry, person.data).length)
          throw new OfflineChangeConflict(person.data.name, "changed");
        const next = applyContactPatch(person.data, patch);
        try {
          validateContact(next, person.data);
        } catch {
          // The pod's current details (perhaps set by another app) plus this edit.
          throw new OfflineChangeConflict(person.data.name, "invalid");
        }
        if (next.photo !== person.data.photo) this.release(person.data.photo);
        await this.model.updateContact(this.book(data), person, next, data.groups);
      },
    };
  }
  /** While offline nothing is written; a refresh checks the connection again. */
  private refuseOffline(message = OFFLINE_MESSAGE) {
    if (this.online && !this.current.offline) return undefined;
    this.onError(message);
    void this.refresh();
    return new ContactsOfflineError();
  }
  /** Show the change, write it after those already waiting, then read what it changed. */
  private mutate(mutation: Mutation, reload: Reload = "written"): Promise<void> {
    const offline = this.refuseOffline();
    if (offline) return Promise.reject(offline);
    ++this.generation;
    // The refresh this overtakes is discarded, with whatever it was called to bring in.
    if (this.refreshing) this.refreshQueued = true;
    this.pending.push(mutation);
    this.publish();
    const work = this.tail.then(async () => {
      let failure: { error: unknown } | undefined;
      let writing = false;
      try {
        if (mutation.saves !== false) await this.checkFolder();
        writing = true;
        await mutation.write(this.baseline);
      } catch (error) {
        failure = { error };
      }
      if (failure || reload !== "none") {
        // Partial multi-document writes must reconcile even after failure. A conflicting edit
        // wrote nothing and has already noted the document to read.
        // Everything is read before a photo is deleted, to see that no other contact uses it.
        const written = failure
          ? failure.error instanceof EditConflictError
          : reload === "written" && !this.released.length;
        try {
          this.confirm(written ? await this.readWritten() : await this.load(false));
          if (failure && writing && mutation.landed?.(this.baseline)) failure = undefined;
          if (!written) this.deleteReleased();
        } catch (error) {
          this.loadError = error;
          // It was saved, so it stays shown until the contacts can be read again.
          if (!failure) this.baseline = mutation.apply(this.baseline);
        }
      }
      // A change from this device's queue that was never tried stays there without a word.
      const waits = !writing && this.replaying !== undefined;
      if (
        failure &&
        !waits &&
        !mutation.quiet &&
        !(failure.error instanceof KeptForLater || failure.error instanceof EditConflictError)
      )
        this.onError(writeMessage(failure.error));
      this.pending = this.pending.filter((item) => item !== mutation);
      this.publish();
      if (!this.pending.length && this.refreshQueued && reload !== "none") {
        this.refreshQueued = false;
        void this.refresh();
      }
      if (failure) throw failure.error;
    });
    this.tail = work.catch(() => undefined);
    return work;
  }
  /** Read the address book again, after the changes already waiting. Rejects when it can't be. */
  private async reread(reload: Reload) {
    await this.mutate({ apply: (data) => data, write: async () => {}, saves: false }, reload);
    if (this.loadError !== undefined) throw this.loadError;
  }
  private book(data: ContactsData) {
    if (!data.book) throw new Error("Your contacts haven't loaded yet. Try again in a moment.");
    return data.book;
  }
  /** The contacts were read, and there is no address book: the first change makes it. */
  private needsBook() {
    return this.loaded && !this.baseline.book;
  }
  private making: Promise<void> | undefined;
  /**
   * Make the address book for the first change that needs one. It is looked for again first, since
   * another device or app may have made it: a look that fails makes nothing.
   */
  private firstBook(quiet = false): Promise<void> {
    this.making ??= this.mutate({
      ...(quiet ? { quiet } : {}),
      apply: (data) => data,
      write: async () => {
        await this.discover();
        if (await optionalDocument(() => this.model.loadAddressBook(this.bookUrl))) return;
        this.bookUrl = this.model.bookUrl;
        await this.journal(this.bookUrl).lock(() => ensureBook(this.model, this.webId));
      },
    })
      .then(() => {
        if (!this.baseline.book) throw this.loadError ?? new Error("The address book is missing.");
        this.listForOthers();
      })
      .finally(() => {
        this.making = undefined;
      });
    return this.making;
  }
  private noBookReported = false;
  /**
   * The first contacts, added offline, wait for as long as the address book can't be made. Only a
   * refusal that waiting won't end is reported, once per visit.
   */
  private reportNoBook(error: unknown, network: boolean) {
    const verdict = replayFailure(error, network || !this.online);
    const passes = ["wait", "retry", "changed"].includes(verdict) && !privacyRefusal(error);
    if (passes || this.noBookReported) return;
    this.noBookReported = true;
    this.onError(writeMessage(error));
  }
  private async withBook<T>(change: () => Promise<T>): Promise<T> {
    await this.firstBook();
    return change();
  }
  /**
   * Where a contact named before there was an address book goes, if the book turned out to be
   * somewhere else.
   */
  private inBook(url: string) {
    const folder = new URL(".", this.model.bookUrl).href;
    return (url.startsWith(`${folder}people/`) || url.startsWith(`${folder}Person/`)) &&
      !this.queuedDocument(url)
      ? new URL(url.slice(folder.length), this.bookUrl).href
      : url;
  }
  private listing: Promise<void> | undefined;
  /**
   * Tell other apps where the address book is, once per visit. Contacts works without it, so a
   * failure is not reported: the next visit tries again.
   */
  private listForOthers() {
    const { book } = this.baseline;
    if (!book || !this.registrationPending || this.listing || this.offline || !this.online) return;
    this.listing = listBook(this.model, this.webId, book.url).then(
      (index) => {
        this.indexUrl = index;
        this.registrationPending = false;
        this.baseline = { ...this.baseline, registrationPending: false };
        this.publish();
      },
      () => {},
    );
  }
  private person(data: ContactsData, id: string) {
    const person = data.people.find((p) => `${p.url}#this` === id);
    if (!person) throw new Error("Contact no longer exists.");
    return person;
  }
  private group(data: ContactsData, id: string) {
    const group = data.groups.find((p) => `${p.url}#this` === id);
    if (!group) throw new Error("Label no longer exists.");
    return group;
  }
  /** The address book, made if there is none and listed for other apps as far as it can be. */
  async createBook() {
    if (this.needsBook()) await this.firstBook();
    this.listForOthers();
    await this.listing;
  }
  /** Resolves with the new contact's identifier, which `named` gives unless the address book moved. */
  create(given: ContactData, named = newPersonUrl(this.bookUrl)): Promise<string> {
    if (this.needsBook() && !this.queues()) return this.withBook(() => this.create(given, named));
    const data = { ...given, ...newTypes(given) };
    const url = this.inBook(named);
    const submitted = this.interruptedAdds.get(url);
    if (this.queues()) {
      const saved = submitted && this.current.data.people.find((person) => person.url === url);
      if (submitted && saved) {
        const conflict = addConflict(url, submitted, contactEdits(submitted, data), saved.data);
        if (conflict) return Promise.reject(conflict);
      }
      return this.enqueue((outbox) => {
        if (!this.needsBook()) this.book(this.current.data);
        if (!this.queuedDocument(url)) throw new TypeError("Invalid contact reference");
        validateContact(data);
        return outbox.queueCreate(url, data, submitted);
      }).then(() => {
        this.interruptedAdds.delete(url);
        return `${url}#this`;
      });
    }
    return this.mutate(this.creation(data, url, submitted)).then(
      () => {
        this.interruptedAdds.delete(url);
        return `${url}#this`;
      },
      (error: unknown) => {
        if (error instanceof EditConflictError || error instanceof IntentRefusedError)
          this.interruptedAdds.delete(url);
        else this.interruptedAdds.set(url, submitted ?? data);
        throw error;
      },
    );
  }
  /**
   * Add several contacts (an import) as one change: shown at once, written in batches of several
   * at a time, with one write of the people index for each batch and one reload at the end. One
   * that can't be saved doesn't stop the rest: `failed` gives its place in `contacts` and why.
   * Behind changes already queued on this device, or offline, they join the queue. `onProgress`
   * is called with how many contacts have been tried so far. `photos` gives pictures to store in
   * the address book's folder, by place; `withoutPhoto` has those whose picture wasn't saved.
   */
  async createMany(
    contacts: readonly ContactData[],
    {
      onProgress,
      photos,
    }: {
      onProgress?: (completed: number) => void;
      photos?: ReadonlyMap<number, () => Blob>;
    } = {},
  ): Promise<{
    created: string[];
    /** Failed for now, but recorded: the next load may still add them. */
    pending?: string[];
    failed: { index: number; reason: string }[];
    withoutPhoto?: number[];
  }> {
    const failed: { index: number; reason: string }[] = [];
    const items = contacts.flatMap((contact, index) => {
      const data = { ...contact, ...newTypes(contact) };
      try {
        validateContact(data);
      } catch (error) {
        failed.push({ index, reason: (error as Error).message });
        return [];
      }
      const url = newPersonUrl(this.bookUrl);
      const photo = photos?.get(index);
      return [{ index, data, url, id: `${url}#this`, ...(photo ? { photo } : {}) }];
    });
    let completed = failed.length;
    if (completed) onProgress?.(completed);
    if (!items.length) return { created: [], failed };
    if (this.needsBook() && !this.queues()) {
      try {
        await this.firstBook();
      } catch (error) {
        for (const { index } of items) failed.push({ index, reason: writeMessage(error) });
        onProgress?.(contacts.length);
        return { created: [], failed: failed.sort((a, b) => a.index - b.index) };
      }
      for (const item of items) {
        item.url = this.inBook(item.url);
        item.id = `${item.url}#this`;
      }
    }
    if (this.queues()) {
      await this.enqueue((outbox) => {
        if (!this.needsBook()) this.book(this.current.data);
        const kept = items.map(({ url, data }) => outbox.queueCreate(url, data));
        return kept.every(Boolean);
      });
      onProgress?.(contacts.length);
      // The queue on this device has no room for pictures.
      const lost = items.filter(({ photo }) => photo).map(({ index }) => index);
      return {
        created: items.map(({ id }) => id),
        failed,
        ...(lost.length ? { withoutPhoto: lost } : {}),
      };
    }
    const reasons = new Map<string, string>();
    const withoutPhoto = new Set<string>();
    let begun = false;
    await this.mutate({
      // A refused one is not shown as saved, even when the address book can't be read again.
      apply: (data) => {
        const shown = items.filter(({ url }) => !reasons.has(url));
        const added = new Set(shown.map(({ url }) => url));
        return {
          ...data,
          people: [
            ...data.people.filter(({ url }) => !added.has(url)),
            ...shown.map(({ url, data }) => ({ url, etag: null, dataset: new Store(), data })),
          ],
        };
      },
      write: async (data) => {
        const book = this.book(data);
        begun = true;
        for (const batch of batches(items, ({ data }) => JSON.stringify(data).length)) {
          const result = await this.addBatch(book, batch).catch(
            (error: unknown): BatchResult => ({
              failures: new Map(batch.map(({ url }) => [url, error])),
              withoutPhoto: new Set(),
            }),
          );
          for (const url of result.withoutPhoto) withoutPhoto.add(url);
          for (const { url } of batch) {
            const error = result.failures.get(url);
            // The contact is named beside it, so the same refusal reads the same for all of them.
            if (error !== undefined) reasons.set(url, this.batchReason(error));
            onProgress?.(++completed);
          }
        }
      },
    }).catch((error: unknown) => {
      // Refused before the first one: none was added, and all for the same reason.
      if (begun || !privacyRefusal(error)) throw error;
      for (const { url } of items) reasons.set(url, writeMessage(error));
      onProgress?.(contacts.length);
    });
    // The reload may have finished one whose write was cut short.
    const saved = new Set(this.baseline.people.map((person) => person.url));
    const created: string[] = [];
    const pending: string[] = [];
    for (const { url, id, index } of items) {
      const reason = reasons.get(url);
      if (reason === undefined || saved.has(url)) created.push(id);
      else {
        // What was begun is finished the next time contacts load.
        const begun = this.journaled(url);
        if (begun) pending.push(id);
        failed.push({
          index,
          reason: begun
            ? "It may still be added. Look for it in a while before importing it again."
            : reason,
        });
      }
    }
    const lost = items.filter(({ url }) => withoutPhoto.has(url)).map(({ index }) => index);
    return {
      created,
      failed: failed.sort((a, b) => a.index - b.index),
      ...(pending.length ? { pending } : {}),
      ...(lost.length ? { withoutPhoto: lost } : {}),
    };
  }
  private batchReason(error: unknown): string {
    const reason = refusalReason(error);
    return reason ? reason.charAt(0).toUpperCase() + reason.slice(1) : writeMessage(error);
  }
  /** One batch of an import, recorded before its first write. */
  private async addBatch(
    book: Snapshot<AddressBookData>,
    batch: readonly { url: string; data: ContactData; photo?: () => Blob }[],
  ): Promise<BatchResult> {
    // Before each batch: the folder may be shared part-way through.
    await this.checkFolder(book.url);
    const failures = new Map<string, unknown>();
    const withoutPhoto = new Set<string>();
    const photos = new Map<string, Blob>();
    const people: SavedDocument[] = [];
    const links: Record<string, string> = {};
    for (const { url, data, photo } of batch) {
      const picture = photo && (await preparePhoto(photo()).catch(() => undefined));
      if (picture) links[url] = newPhotoUrl(book.url, picture);
      else if (photo) withoutPhoto.add(url);
      try {
        const document = this.model.personDocument(
          book,
          picture ? { ...data, photo: links[url] as string } : data,
          url,
        );
        await this.model.transport.checkSize([document]);
        people.push(await saveDocument(document));
        if (picture) photos.set(url, picture);
      } catch (error) {
        failures.set(url, error);
      }
    }
    // Read before anything is recorded: out of reach, a batch is not left to be finished later.
    const current = await this.model.loadAddressBook(book.url);
    const journal = this.journal(book.url);
    const result = await journal.lock(async () => {
      const intent = newIntent("import", book.url, book.url, {
        people,
        ...(photos.size ? { photos: links } : {}),
        destinations: people.map(({ url }) => url),
      });
      journal.put(intent); // Must precede the first pod write.
      return addPeople(this.model, journal, intent, { book: current, photos });
    });
    for (const [url, error] of failures) result.failures.set(url, error);
    for (const url of withoutPhoto) result.withoutPhoto.add(url);
    return result;
  }
  /**
   * Add `data` at `url`. Tried again after a failure, perhaps with details changed since, it
   * finishes what the earlier attempt began and then brings the contact up to date.
   */
  private creation(data: ContactData, url: string, submitted?: ContactData): Mutation {
    const person = { url, etag: null, dataset: new Store(), data };
    const wanted = storedContact(data);
    const edits = submitted && contactEdits(submitted, data);
    return {
      apply: (current) => ({
        ...current,
        people: current.people.some((p) => p.url === url)
          ? current.people.map((p) =>
              p.url === url && edits ? { ...p, data: applyContactPatch(p.data, edits) } : p,
            )
          : [...current.people, person],
      }),
      landed: (current) =>
        current.people.some((p) => p.url === url && !changedSince(wanted, p.data).length),
      write: async (current) => {
        const book = this.book(current);
        let fresh = false;
        const add = () =>
          this.perform(
            book.url,
            (intent) => intent.kind === "create" && intent.destination === url,
            async () => {
              const plan = await this.model.planContact(book, data, url);
              fresh = true;
              return newIntent("create", book.url, url, {
                person: await saveDocument(plan.document),
                destinations: plan.changes.map((change) => change.url),
              });
            },
          );
        const pending = current.people.some((p) => p.url === url) ? undefined : await add();
        if (fresh) return;
        const saved = await absentOr(() => this.live.loadContact(url));
        // An add that was discarded and never reached the pod ends without adding anything.
        if (!saved) await add();
        else {
          // The first submit, not a later refresh, is what the person actually saw.
          const base = submitted ?? (pending?.person && (await openDocument(pending.person)).data);
          if (!base) return;
          const patch = edits ?? contactEdits(base, data);
          this.touched.add(url);
          const conflict = addConflict(url, base, patch, saved.data);
          if (conflict) throw conflict;
          if (changedSince(wanted, saved.data).some((field) => field in patch)) {
            const next = applyContactPatch(saved.data, patch);
            if (next.photo !== saved.data.photo) this.release(saved.data.photo);
            await this.model.updateContact(book, saved, next, current.groups);
          }
        }
      },
    };
  }
  /**
   * Change some fields. `base` is the contact as it was when the person began editing: a field
   * that holds yet another value now was changed elsewhere, and nothing is saved
   * (`EditConflictError`) until the person has chosen between them.
   */
  update(id: string, patch: ContactPatch, base?: ContactData) {
    const next = (current: ContactData) => {
      const fields = base ? editConflicts(patch, base, current) : [];
      if (fields.length) throw new EditConflictError(fields, current);
      return applyContactPatch(current, patch);
    };
    if (this.queues()) {
      const url = id.replace(/#this$/, "");
      const visible = this.current.data.people.find((p) => p.url === url && `${url}#this` === id);
      try {
        if (visible) next(visible.data);
      } catch (error) {
        return Promise.reject(error);
      }
      return this.enqueue((outbox) => {
        if (!visible) throw new Error("Contact no longer exists.");
        validateContact(applyContactPatch(visible.data, patch), visible.data);
        return outbox.queueUpdate(url, patch, visible.data, this.busy());
      });
    }
    return this.mutate({
      apply: (data) => ({
        ...data,
        people: data.people.map((p) =>
          `${p.url}#this` === id ? { ...p, data: applyContactPatch(p.data, patch) } : p,
        ),
      }),
      write: async (data) => {
        const person = this.person(data, id);
        const save = async (current: Snapshot<ContactData>) => {
          const changed = next(current.data);
          if (changed.photo !== current.data.photo) this.release(current.data.photo);
          await this.model.updateContact(this.book(data), current, changed, data.groups);
        };
        try {
          await save(person);
        } catch (error) {
          // Changed since it was last read. With a base, what changed decides.
          if (
            !base ||
            !(error instanceof ContactsWriteError) ||
            error.status !== 412 ||
            error.url !== person.url
          )
            throw error;
          await save(await this.model.loadContact(id));
        }
      },
    });
  }
  /**
   * Move a contact to the app-managed trash: one journaled intent copies its full RDF and former
   * labels into `.trash/`, then removes its memberships, index entry and document. Offline (or
   * behind other queued changes) the delete is queued with the contact as shown, and the token
   * takes it out of the queue.
   */
  delete(id: string): Promise<ContactDeleteToken> {
    if (this.queues())
      return this.queueDeletion(id).then((token) => {
        this.onDeleted(token);
        return token;
      });
    let token: DeleteToken;
    return this.mutate(
      this.deletion(id, (done) => {
        token = done;
      }),
    ).then(() => token);
  }
  private queueDeletion(id: string): Promise<QueuedDeleteToken> {
    let token: QueuedDeleteToken = { queued: "", url: "" };
    return this.enqueue((outbox) => {
      const url = id.replace(/#this$/, "");
      const visible = this.current.data.people.find((p) => p.url === url);
      if (!visible || `${url}#this` !== id) throw new Error("Contact no longer exists.");
      const queued = outbox.queueDelete(url, visible.data);
      token = { queued: queued.id, url };
      return queued.kept;
    }).then(() => token);
  }
  /**
   * The delete of `id`. A replayed one (`snapshot`: the contact as the user saw it) is skipped
   * when the contact is already gone, and refused when it changed since.
   */
  private deletion(
    id: string,
    deleted: (token: DeleteToken) => void,
    snapshot?: StoredFields,
  ): Mutation {
    const name = `${crypto.randomUUID()}.ttl`;
    const deletedAt = new Date();
    return {
      apply: (data) => {
        const person = data.people.find((p) => `${p.url}#this` === id);
        const labels = data.groups
          .filter((g) => g.data.members?.includes(id))
          .map((g) => `${g.url}#this`);
        return {
          ...data,
          people: data.people.filter((p) => p !== person),
          groups: data.groups.map((g) => ({
            ...g,
            data: { ...g.data, members: (g.data.members ?? []).filter((member) => member !== id) },
          })),
          trash: person
            ? [
                {
                  url: new URL(name, trashContainer(this.bookUrl)).href,
                  etag: null,
                  dataset: person.dataset,
                  data: { original: person.url, deletedAt, labels, contact: person.data },
                },
                ...data.trash,
              ]
            : data.trash,
        };
      },
      write: async (data) => {
        const book = this.book(data);
        // Deleted elsewhere meanwhile: what the person asked for is done.
        if (snapshot && !data.people.some((p) => `${p.url}#this` === id)) return;
        this.person(data, id);
        const remove = () =>
          this.perform(
            book.url,
            (entry) => entry.kind === "delete" && `${entry.destination}#this` === id,
            async () => {
              // This runs after all previously queued updates and reads the actual RDF to delete.
              const person = await this.model.loadContact(id);
              if (snapshot && changedSince(snapshot, person.data).length)
                throw new OfflineChangeConflict(person.data.name, "changed");
              const changes = await this.model.planDeleteContact(book, person);
              const labels = changes.slice(0, -2).map((change) => change.url);
              const url = new URL(name, trashContainer(book.url)).href;
              const dataset = trashDocument(url, person, {
                deletedAt: new Date(),
                labels: labels.map((label) => `${label}#this`),
                deletedBy: this.webId,
              });
              return newIntent("delete", book.url, person.url, {
                person: await saveDocument(person),
                trash: await saveDocument({ url, etag: null, dataset }),
                labels,
                destinations: [url, ...changes.map((change) => change.url)],
              });
            },
          );
        let intent = await remove();
        // That only undid an earlier delete which had stopped part-way: this one starts afresh.
        if (intent.completed.includes("rolled-back")) intent = await remove();
        deleted({
          person: intent.person as DeleteToken["person"],
          labels: intent.labels,
          ...(intent.trash ? { trash: intent.trash.url } : {}),
        });
      },
    };
  }
  /** Several changes shown at once and written one after another, with one reload at the end. */
  private together(mutations: readonly Mutation[]): Mutation {
    return {
      apply: (data) => mutations.reduce((next, mutation) => mutation.apply(next), data),
      write: async (data) => {
        // Try every one, so one conflict doesn't strand the rest; report the first failure.
        let failure: unknown;
        for (const mutation of mutations)
          await mutation.write(data).catch((error: unknown) => {
            failure ??= error;
          });
        if (failure !== undefined) throw failure;
      },
    };
  }
  /**
   * Move several contacts to the trash as one change. `onDeleted` is not called: the tokens of
   * the contacts that were moved (all of them, unless a write failed) are returned for one Undo.
   */
  async deleteMany(ids: readonly string[]): Promise<ContactDeleteToken[]> {
    if (this.queues()) {
      const tokens: ContactDeleteToken[] = [];
      for (const id of new Set(ids)) tokens.push(await this.queueDeletion(id));
      return tokens;
    }
    const tokens: DeleteToken[] = [];
    const batch = this.together(
      [...new Set(ids)].map((id) => this.deletion(id, (token) => tokens.push(token))),
    );
    try {
      await this.mutate({
        apply: batch.apply,
        write: async (data) => {
          this.batching = true;
          try {
            await batch.write(data);
          } finally {
            this.batching = false;
          }
        },
      });
    } catch (error) {
      if (!tokens.length) throw error;
    }
    return tokens;
  }
  /**
   * Move the contacts an import added to the trash. `ids` includes those it may still add: they are
   * finished first, so that none appears afterwards. Resolves with how many went and which are
   * `left` to try again; rejects when none could be moved. Those already gone are neither.
   */
  async undoImport(ids: readonly string[]): Promise<{ moved: number; left: string[] }> {
    const waiting = () => ids.filter((id) => this.journaled(id.replace(/#this$/, "")));
    // One that can't be finished now is `left`; the others can still go.
    if (!this.queues() && waiting().length) await this.reread("all").catch(() => {});
    const listed = () => {
      const shown = new Set(this.current.data.people.map(({ url }) => `${url}#this`));
      return ids.filter((id) => shown.has(id));
    };
    // The copy saved on this device may be older than the import: one it lacks isn't gone.
    const unknown = () => {
      if (!this.current.offline && this.loadError === undefined) return [];
      const known = new Set([
        ...listed(),
        ...this.current.data.trash.map(({ data }) => `${data.original}#this`),
      ]);
      return ids.filter((id) => !known.has(id));
    };
    const present = listed();
    const tokens = present.length ? await this.deleteMany(present) : [];
    const gone = new Set(
      tokens.map((token) => `${"queued" in token ? token.url : token.person.url}#this`),
    );
    const left = new Set([...listed(), ...waiting(), ...unknown()].filter((id) => !gone.has(id)));
    // One whose delete was cut short may have been finished by the reload, without a token.
    return { moved: present.filter((id) => !left.has(id)).length, left: [...left] };
  }
  /** Undo a bulk delete: contacts already in the trash come back together. */
  async undoMany(tokens: readonly ContactDeleteToken[]): Promise<void> {
    const trashed: string[] = [];
    // Try every one, so one that can't come back doesn't strand the rest; report the first failure.
    const failures: unknown[] = [];
    const note = (error: unknown) => void failures.push(error);
    for (const token of tokens)
      if (token.trash) trashed.push(token.trash);
      else await this.undo(token).catch(note);
    if (trashed.length)
      await this.mutate(this.together(trashed.map((url) => this.untrashing(url)))).catch(note);
    if (failures.length) throw failures[0];
  }
  /** The lock on one queued change, shared by this account's tabs. */
  private entryLock(id: string) {
    return `${(this.outbox as ContactsOutbox).key}\u0000${id}`;
  }
  /**
   * Take a queued delete out of the queue unless it is being saved (here, or in another tab:
   * `null`) or was saved. Returns whether it was taken out.
   */
  private unqueueDelete(id: string): Promise<boolean | null> {
    const outbox = this.outbox as ContactsOutbox;
    return withEntryLock(this.entryLock(id), true, () => {
      const queued = outbox.list().some((entry) => entry.id === id && !entry.saved);
      if (this.busy().includes(id) || !queued) return false;
      outbox.remove(id);
      this.publish();
      return true;
    });
  }
  /**
   * Undo a delete queued on this device. Before it is saved it just leaves the queue. Once saved
   * (by this tab or another), the contact is restored from Trash. A delete that was not saved
   * (it conflicted, or the contact was already gone) left nothing to undo.
   */
  private async undoQueued({ queued: id, url }: QueuedDeleteToken): Promise<void> {
    // Being saved now in this tab (queued behind other changes while online): wait for it.
    if (this.replaying === id) await this.flushing;
    const saved = this.replayedDeletes.get(id);
    if (saved) {
      this.replayedDeletes.delete(id);
      return this.undo(saved.token);
    }
    let unqueued = await this.unqueueDelete(id);
    // Another tab is saving it: wait for that, then look again (it may have kept it for later).
    // A tab whose write hangs is not waited on for ever (review r11 L3).
    if (unqueued === null) {
      try {
        await withEntryLock(this.entryLock(id), false, () => {}, this.entryLockWait);
      } catch (cause) {
        const error = new Error(UNDO_STILL_SAVING, { cause });
        this.onError(error.message);
        throw error;
      }
      unqueued = await this.unqueueDelete(id);
    }
    if (unqueued) return;
    // Saved or dropped, perhaps by another tab: the pod says which.
    await this.reread("all");
    const item = this.baseline.trash.find((entry) => entry.data.original === url);
    if (item) return this.restoreTrash(item.url);
    if (this.baseline.people.some((person) => person.url === url)) return;
    const error = new Error(
      "This delete can't be undone: the contact is no longer in your contacts or in Trash.",
    );
    this.onError(error.message);
    throw error;
  }
  /** Undo a delete: restore from the trash, or re-create a contact deleted before trash. */
  async undo(token: ContactDeleteToken): Promise<void> {
    if ("queued" in token) return this.undoQueued(token);
    if (token.trash) return this.restoreTrash(token.trash);
    return this.restore(
      await openDocument(token.person),
      token.labels.map((url) => `${url}#this`),
    );
  }
  /**
   * Put a trashed contact back at its original document, index entry and surviving labels, then
   * remove the trash document (`If-Match`). An occupied original document is a conflict.
   */
  restoreTrash(url: string) {
    return this.mutate(this.untrashing(url));
  }
  private untrashing(url: string): Mutation {
    return {
      apply: (data) => {
        const item = data.trash.find((entry) => entry.url === url);
        if (!item) return data;
        const id = `${item.data.original}#this`;
        const person = {
          url: item.data.original,
          etag: null,
          dataset: trashedPerson(item.url, item.dataset),
          data: item.data.contact,
        };
        return {
          ...data,
          trash: data.trash.filter((entry) => entry !== item),
          people: [...data.people, person],
          groups: data.groups.map((g) =>
            item.data.labels.includes(`${g.url}#this`)
              ? { ...g, data: { ...g.data, members: [...(g.data.members ?? []), id] } }
              : g,
          ),
        };
      },
      write: async (data) => {
        const book = this.book(data);
        await this.perform(
          book.url,
          (intent) => intent.kind === "restore" && intent.source?.url === url,
          async () => {
            const trash = await this.model.transport.read(url, (dataset) =>
              parseTrash(url, dataset),
            );
            replacement(trash); // The trash document must be conditionally deletable.
            const original = this.trashOriginal(book.url, trash.data.original);
            await this.unoccupied(original);
            const person = {
              url: original,
              etag: null,
              dataset: trashedPerson(url, trash.dataset),
            };
            await this.model.checkFits(book, person, trash.data.contact.name);
            return newIntent("restore", book.url, original, {
              person: await saveDocument(person),
              labels: trash.data.labels.map((label) => label.replace(/#this$/, "")),
              source: await saveDocument(trash),
            });
          },
        );
      },
    };
  }
  /** Delete trash documents for ever (`If-Match`); one already gone counts as deleted. */
  purge(urls: readonly string[]) {
    const targets = new Set(urls);
    return this.mutate({
      apply: (data) => ({ ...data, trash: data.trash.filter((entry) => !targets.has(entry.url)) }),
      write: async (data) => {
        // Try every item, so one conflict doesn't strand the rest; report the first failure.
        let failure: unknown;
        for (const item of data.trash)
          if (targets.has(item.url)) {
            this.release(item.data.contact.photo);
            await ensureDeleted(this.model, item).catch((error: unknown) => {
              failure ??= error;
            });
          }
        if (failure !== undefined) throw failure;
      },
    });
  }
  /** Delete everything in the trash, or only `urls`: what it held when the person was asked. */
  emptyTrash(urls = this.current.data.trash.map((entry) => entry.url)) {
    return this.purge(urls);
  }

  /** Preserve the document identity and memberships; If-None-Match protects an occupied URL. */
  restore(person: Snapshot<ContactData>, labels: readonly string[]) {
    return this.mutate(this.restoration(person, labels));
  }
  private restoration(person: Snapshot<ContactData>, labels: readonly string[]): Mutation {
    const id = `${person.url}#this`;
    return {
      apply: (data) => ({
        ...data,
        people: [...data.people, person],
        groups: data.groups.map((g) =>
          labels.includes(`${g.url}#this`)
            ? { ...g, data: { ...g.data, members: [...(g.data.members ?? []), id] } }
            : g,
        ),
      }),
      write: async (data) => {
        const book = this.book(data);
        await this.perform(
          book.url,
          (intent) => intent.kind === "restore" && intent.destination === person.url,
          async () => {
            await this.unoccupied(person.url);
            await this.model.checkFits(book, person, person.data.name);
            return newIntent("restore", book.url, person.url, {
              person: await saveDocument(person),
              labels: labels.map((label) => label.replace(/#this$/, "")),
            });
          },
        );
      },
    };
  }
  /**
   * Merge duplicates into the primary as one journaled intent: the merged primary is written
   * first (from its reviewed revision), then label memberships, then each duplicate is removed.
   * Contact points and labels are unioned from fresh RDF when the queued write starts. Resolves
   * with what `undoMerge` needs, unless this finished a merge an earlier session began.
   */
  merge(
    primary: string,
    duplicates: readonly string[],
    selection: MergeSelection,
  ): Promise<MergeToken | undefined> {
    const others = [...new Set(duplicates)].filter((other) => other !== primary);
    const documents = [primary, ...others].map((id) => id.replace(/#this$/, ""));
    const wanted = JSON.stringify([...others].sort());
    let journaled: Intent | undefined;
    let before: SavedDocument | undefined;
    return this.mutate({
      apply: (data) => applyMerge(data, primary, others, selection),
      write: async (data) => {
        const book = this.book(data);
        if (!others.length) throw new Error("Choose at least two contacts to merge.");
        for (const id of [primary, ...others]) this.person(data, id);
        await this.perform(
          book.url,
          // Resume only the identical request: same primary, duplicates and choices.
          (intent) =>
            intent.kind === "merge" &&
            `${intent.destination}#this` === primary &&
            JSON.stringify(
              (intent.duplicates as MergeDuplicate[]).map((d) => `${d.person.url}#this`).sort(),
            ) === wanted &&
            selectionKey(intent.selection as MergeSelection) === selectionKey(selection),
          async () => {
            const person = await this.model.loadContact(primary);
            const copies = await mapContacts(others, (id) => this.model.loadContact(id));
            // Every document must be conditionally writable before anything is journaled.
            for (const snapshot of [person, ...copies]) replacement(snapshot);
            const merged = mergeContactData(
              person.data,
              copies.map((copy) => copy.data),
              selection,
            );
            const index = await this.model.loadGroups(book);
            const groups = await mapContacts(index.data, (entry) => this.model.loadGroup(entry.id));
            const labelsOf = (id: string) =>
              groups.filter((group) => group.data.members?.includes(id)).map((group) => group.url);
            const own = labelsOf(primary);
            before = await saveDocument(person);
            return newIntent("merge", book.url, person.url, {
              person: await saveDocument({ ...person, dataset: mergedDocument(person, merged) }),
              labels: [...new Set(others.flatMap(labelsOf))].filter((url) => !own.includes(url)),
              duplicates: await Promise.all(
                copies.map(async (copy) => ({
                  person: await saveDocument(copy),
                  labels: labelsOf(`${copy.url}#this`),
                })),
              ),
              destinations: [person.url, ...copies.map((copy) => copy.url)],
              selection,
            });
          },
          (intent) =>
            intent.kind === "merge" && intent.destinations.some((url) => documents.includes(url)),
          (intent) => {
            journaled = intent;
          },
        );
      },
    }).then(
      () => {
        const intent = journaled as Intent;
        return (
          before && {
            before,
            after: intent.person as SavedDocument,
            labels: intent.labels,
            duplicates: intent.duplicates as MergeDuplicate[],
          }
        );
      },
      (error: unknown) => {
        const intent = journaled;
        let outcome: MergeOutcome = "unknown";
        if (!intent) outcome = "unchanged";
        else if (
          this.journal(intent.bookUrl)
            .list()
            .some((entry) => entry.id === intent.id)
        )
          outcome = "pending";
        else if (error instanceof IntentConflictError) outcome = "conflict";
        else if (error instanceof IntentRefusedError) outcome = "unchanged";
        throw new MergeFailure(outcome, error);
      },
    );
  }
  /**
   * Undo a merge: put the merged-in contacts back at their own documents with their labels, then
   * the kept contact as it was. Refused, before anything is written, when the kept contact has
   * changed since. An interruption leaves the restored contacts and the merged one, never fewer.
   */
  async undoMerge(token: MergeToken): Promise<void> {
    const kept = await openDocument(token.before);
    const copies = token.duplicates.flatMap(({ trash }) => trash ?? []);
    const id = `${kept.url}#this`;
    const restorations = await Promise.all(
      token.duplicates.map(async ({ person, labels }) =>
        this.restoration(
          await openDocument(person),
          labels.map((label) => `${label}#this`),
        ),
      ),
    );
    await this.mutate({
      apply: (data) => {
        const next = restorations.reduce((all, item) => item.apply(all), data);
        return {
          ...next,
          trash: next.trash.filter((item) => !copies.some((copy) => copy.url === item.url)),
          people: next.people.map((p) => (p.url === kept.url ? { ...p, data: kept.data } : p)),
          groups: next.groups.map((g) =>
            token.labels.includes(g.url)
              ? { ...g, data: { ...g.data, members: withMember(g.data.members, id, false) } }
              : g,
          ),
        };
      },
      write: async (data) => {
        const book = this.book(data);
        const merged = await openDocument(token.after);
        const current = await absentOr(() => this.model.loadContact(kept.url));
        if (!current || !isomorphic([...current.dataset], [...merged.dataset]))
          throw new MergeChangedError(merged.data.name);
        for (const item of restorations) await item.write(data);
        // The contacts are back, so their copies in Trash go.
        for (const copy of copies) await discardCreated(this.model, copy);
        await ensureReplaced(this.model, { ...token.before, etag: current.etag });
        await personLink(this.model, book.url, kept, true);
        for (const label of token.labels) await membership(this.model, book.url, label, id, false);
      },
    });
  }
  /**
   * Add (or remove) a label on several contacts in one write. Resolves with the contacts it
   * changed, so the same call can be undone.
   */
  async setLabels(ids: readonly string[], label: string, add: boolean): Promise<string[]> {
    const membersOf = (group: Snapshot<ContactGroupData>) => group.data.members ?? [];
    const members = membersOf(this.group(this.current.data, label));
    const changed = [...new Set(ids)].filter((id) => members.includes(id) !== add);
    if (!changed.length) return changed;
    if (this.queues()) {
      for (const id of changed) await this.setLabel(id, label, add);
      return changed;
    }
    const change = (group: Snapshot<ContactGroupData>) => ({
      ...group,
      data: {
        ...group.data,
        members: changed.reduce((all: string[], id) => withMember(all, id, add), membersOf(group)),
      },
    });
    await this.mutate({
      apply: (data) => ({
        ...data,
        groups: data.groups.map((g) => (`${g.url}#this` === label ? change(g) : g)),
      }),
      write: async (data) => {
        const group = this.group(data, label);
        // One deleted meanwhile is left out rather than failing the others.
        const present = change(group).data.members.filter(
          (id) => !changed.includes(id) || data.people.some((p) => `${p.url}#this` === id),
        );
        await this.model.setGroupMembers(group, present);
      },
    });
    return changed;
  }
  /**
   * Star contacts, by adding them to the label for that, which is made when there is none.
   * Resolves with those the address book now has as starred: none when it can't be told yet
   * (offline without the label, or not loaded) or refuses. The caller keeps the rest for later.
   */
  async star(ids: readonly string[]): Promise<readonly string[]> {
    const { data, status } = this.current;
    const known = ids.filter((id) => data.people.some((p) => `${p.url}#this` === id));
    if (!known.length || status !== "ready" || !data.book) return [];
    const label = data.groups.find((group) => isStarredName(group.data.name));
    if (this.queues()) {
      if (!label) return [];
      await this.setLabels(known, `${label.url}#this`, true);
      return known;
    }
    if (!this.online || this.current.offline) return [];
    const made = {
      url: newGroupUrl(this.bookUrl, STARRED_LABEL),
      etag: null,
      dataset: new Store(),
      data: { name: STARRED_LABEL, members: [...known] },
    };
    const withStars = (group: Snapshot<ContactGroupData>, members: readonly string[]) => ({
      ...group,
      data: { ...group.data, members: [...new Set([...(group.data.members ?? []), ...members])] },
    });
    const starred = (data: ContactsData) =>
      data.groups.find((group) => isStarredName(group.data.name));
    return this.mutate({
      quiet: true,
      apply: (data) => {
        const current = starred(data);
        return {
          ...data,
          groups: current
            ? data.groups.map((group) => (group === current ? withStars(group, known) : group))
            : [...data.groups, made],
        };
      },
      write: async (data) => {
        const current = starred(data);
        // One deleted meanwhile is left out rather than failing the others.
        const present = known.filter((id) => data.people.some((p) => `${p.url}#this` === id));
        if (current)
          await this.model.setGroupMembers(current, withStars(current, present).data.members);
        else
          await this.model.createGroup(
            this.book(data),
            { ...made.data, members: present },
            made.url,
          );
      },
    }).then(
      () => known,
      () => [],
    );
  }
  /** Take the star from a contact, in every label that gives one. */
  async unstar(id: string): Promise<void> {
    for (const group of this.current.data.groups)
      if (isStarredName(group.data.name)) await this.setLabels([id], `${group.url}#this`, false);
  }
  setLabel(id: string, label: string, add: boolean) {
    if (this.queues())
      return this.enqueue((outbox) => {
        const { data } = this.current;
        const url = id.replace(/#this$/, "");
        if (`${url}#this` !== id || !data.people.some((p) => p.url === url))
          throw new Error("Contact no longer exists.");
        this.group(data, label);
        return outbox.queueLabel(url, label, add, this.busy());
      });
    return this.mutate(this.labelling(id, label, add, false));
  }
  /** A replayed label change whose contact or label is gone is dropped and the user told. */
  private labelling(id: string, label: string, add: boolean, replayed: boolean): Mutation {
    const change = (group: Snapshot<ContactGroupData>) => ({
      ...group,
      data: { ...group.data, members: withMember(group.data.members, id, add) },
    });
    return {
      apply: (data) => ({
        ...data,
        groups: data.groups.map((g) => (`${g.url}#this` === label ? change(g) : g)),
      }),
      write: (data) => {
        if (replayed) {
          const person = data.people.find((p) => `${p.url}#this` === id);
          const group = data.groups.find((g) => `${g.url}#this` === label);
          if (!person) throw new OfflineChangeConflict(group?.data.name ?? "a label", "deleted");
          if (!group) throw new OfflineChangeConflict(person.data.name, "label");
        }
        this.person(data, id);
        const group = this.group(data, label);
        return this.model.setGroupMembers(group, change(group).data.members);
      },
    };
  }
  /** Resolves with the new label's identifier. */
  createLabel(name: string): Promise<string> {
    if (this.needsBook()) return this.withBook(() => this.createLabel(name));
    const group = {
      url: newGroupUrl(this.bookUrl, name),
      etag: null,
      dataset: new Store(),
      data: { name, members: [] },
    };
    return this.mutate({
      apply: (data) => ({ ...data, groups: [...data.groups, group] }),
      write: async (data) => {
        await this.model.createGroup(this.book(data), group.data, group.url);
      },
    }).then(() => `${group.url}#this`);
  }
  renameLabel(id: string, name: string) {
    return this.mutate({
      apply: (data) => ({
        ...data,
        groups: data.groups.map((g) =>
          `${g.url}#this` === id ? { ...g, data: { ...g.data, name } } : g,
        ),
      }),
      write: (data) => {
        const group = this.group(data, id);
        return this.model.updateGroup(this.book(data), group, { ...group.data, name });
      },
    });
  }
  deleteLabel(id: string) {
    return this.mutate({
      apply: (data) => ({ ...data, groups: data.groups.filter((g) => `${g.url}#this` !== id) }),
      write: (data) => this.model.deleteGroup(this.book(data), this.group(data, id)),
    });
  }
  async migrate(): Promise<{ moved: number; failed: number }> {
    const offline = this.refuseOffline();
    if (offline) throw offline;
    if (this.needsBook()) await this.firstBook();
    let moved = 0;
    const unconfirmed: { id: string; copy: SavedDocument | undefined; error: unknown }[] = [];
    for (const source of this.current.data.flat) {
      let copy: SavedDocument | undefined;
      try {
        await this.mutate({
          // A lost response can be resolved by replay. Report only after checking both places.
          quiet: true,
          apply: (data) => data,
          write: async (data) => {
            const book = this.book(data);
            await this.perform(
              book.url,
              (intent) =>
                intent.kind === "migrate" &&
                intent.source?.url === this.model.transport.url(source.id),
              async () => {
                const destination = newPersonUrl(book.url);
                const { plan, source: original } = await this.model.planMigration(
                  book,
                  source.id,
                  destination,
                );
                return newIntent("migrate", book.url, destination, {
                  person: await saveDocument(plan.document),
                  destinations: plan.changes.map((change) => change.url),
                  source: await saveDocument(original),
                });
              },
              undefined,
              (intent) => {
                copy = intent.person;
              },
            );
            this.baseline = {
              ...this.baseline,
              flat: this.baseline.flat.filter((item) => item.id !== source.id),
            };
          },
        });
        moved++;
      } catch (error) {
        unconfirmed.push({ id: source.id, copy, error });
      }
    }
    await this.refresh();
    let failed = 0;
    for (const { id, copy, error } of unconfirmed) {
      // A fresh, indexed copy with the intended contents and a 404 for the original.
      const saved = copy && this.baseline.people.find((person) => person.url === copy.url);
      if (copy && saved && !this.offline && this.loadError === undefined) {
        try {
          if (
            isomorphic([...saved.dataset], [...(await openDocument(copy)).dataset]) &&
            !(await absentOr(() => this.live.loadFlatContacts(id)))
          ) {
            moved++;
            continue;
          }
        } catch (checkError) {
          if (classifyError(checkError) === "forbidden")
            this.onError("You don't have access to check the original contact.");
        }
      }
      failed++;
      const cause = rootCause(error);
      if (classifyError(cause instanceof IntentRefusedError ? cause.cause : cause) === "forbidden")
        this.onError("You don't have access to move this contact.");
      else if (classifyError(this.loadError) === "forbidden")
        this.onError("You don't have access to check this move.");
      else if (
        privacyRefusal(error) ||
        refusalReason(error) ||
        error instanceof IntentRefusedError ||
        error instanceof IntentConflictError
      )
        this.onError(writeMessage(error));
    }
    return { moved, failed };
  }
}
