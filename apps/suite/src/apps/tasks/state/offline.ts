// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra

import { isDirectChild } from "@jeswr/solid-docs/layout";
import { StorageError } from "@jeswr/storage-client";
import type { Outbox, OutboxItem, ReplayDelegate } from "@jeswr/suite-sdk/offline";
import { isomorphic } from "rdf-isomorphic";
import { z } from "zod";
import { isStrongEtag } from "@/lib/strong-etag";
import type { EditVersions } from "@/shell/sync/edit-context";
import { formatDue } from "../lib/format/due";
import { IssuesTaskStore } from "../lib/issues/store";
import { ModelError } from "../lib/model/errors";
import { RdfIO, type Resource } from "../lib/model/io";
import { DataFactory, NS, node, parse, SCHEMA, Store, serialize } from "../lib/model/rdf";
import { humanise } from "../lib/model/recurrence";
import { type StoredTask, TaskStore } from "../lib/model/store";
import {
  createTask,
  type TaskDetails,
  TaskItem,
  taskDetails,
  validateTask,
} from "../lib/model/task";
import { createTracker, TaskTracker } from "../lib/model/tracker";
import { documentIn, readTrashCopy, trashCopy, trashFolder } from "../lib/model/trash";
import {
  changeTrashState,
  confirmedCopy,
  noCopy,
  privateTrash,
  sameDocument,
} from "../lib/model/trash-store";
import { reminderLabel } from "../lib/reminders/choices";
import { archiveJournalKey } from "./archive-journal";
import {
  CACHE_PREFIX,
  cacheKey,
  closingDeleteKey,
  purgeCacheKey,
  replayStateOnly,
} from "./offline-cache-key";
import { forgetSavedDocuments, type SavedDocuments } from "./saved-documents";

export const DELETE_ONLINE = "Reconnect to delete tasks";
export const TASKS_REPLAY = "tasks.intent.v1";
export const DEPENDENCY_MESSAGE = "An earlier Tasks change must sync first";
export const SKIPPED_MESSAGE = "An earlier Tasks change was not applied, so this one was held back";
const APPLIED_LIMIT = 1000;
const READ_SAVE_MS = 400;
/** A database that will not open must not keep the pod's answer waiting. */
const RESTORE_MS = 1500;
/** Per-document cap for the localStorage read cache; larger documents pass through uncached. */
const CACHE_DOCUMENT_LIMIT = 1024 * 1024;
type CacheStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
/** Remove one account's Tasks read cache, whether or not Tasks is mounted for it. */
export function clearTasksCache(
  webId: string,
  storageUrl: string,
  storage: Pick<Storage, "removeItem"> | undefined = safeStorage(),
) {
  void forgetSavedDocuments({ key: `${webId}\u0000${storageUrl}` });
  try {
    storage?.removeItem(cacheKey(webId, storageUrl));
    storage?.removeItem(archiveJournalKey(webId, storageUrl));
    storage?.removeItem(closingDeleteKey(webId, storageUrl));
  } catch {
    /* Unavailable storage. */
  }
}
/** Remove cached Tasks documents of every account that is no longer signed in. */
export function purgeStaleTasksCaches(
  knownWebIds: Iterable<string>,
  storage:
    | Pick<Storage, "key" | "length" | "getItem" | "setItem" | "removeItem">
    | undefined = safeStorage(),
) {
  if (!storage) return;
  const known = new Set(knownWebIds);
  try {
    const stale: string[] = [];
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (!key?.startsWith(CACHE_PREFIX)) continue;
      if (!known.has(key.slice(CACHE_PREFIX.length).split("\u0000")[0] ?? "")) stale.push(key);
    }
    for (const key of stale) purgeCacheKey(storage, key);
  } catch {
    /* Unavailable storage. */
  }
}
function safeStorage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}
/** Read a body through a byte cap; null when it is larger (the stream is cancelled). */
async function readCapped(response: Response, limit: number): Promise<string | null> {
  const length = Number(response.headers.get("Content-Length"));
  if (Number.isFinite(length) && length > limit) return null;
  const reader = response.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > limit) {
      void reader.cancel().catch(() => {});
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}
const savedSchema = z.object({
  body: z.string(),
  etag: z.string().nullable(),
  local: z.boolean(),
  deleted: z.boolean().optional(),
  /** The server's last access hint, so a cached read keeps a read-only tracker read-only. */
  wacAllow: z.string().nullable().optional(),
  /** When its folder says it last changed: while that stays the same, the copy is current. */
  modified: z.number().optional(),
});
const movedTo = z.object({ url: z.url(), body: z.string() });
type MoveScope = {
  pending: string[];
  destination?: z.infer<typeof movedTo>;
  /** Queue the private copy of a deleted task, and its deletion after it. */
  deferCopy?: boolean;
  trashUrl?: string;
};
const intentSchema = z.object({
  destination: movedTo.optional(),
  url: z.url(),
  before: z.string().nullable(),
  after: z.string().nullable(),
  etag: z.string().nullable(),
  dependsOn: z.array(z.string()).default([]),
  /** Earlier changes in the same scope (a move) that must have applied, not only settled. */
  requires: z.array(z.string()).default([]),
  /** This Inbox has only ever been seen on this device. Check it before delivering. */
  openInbox: z.boolean().optional(),
  revision: z.string(),
  /** The exact private copy the queued DELETE must re-read before it can proceed. */
  trashUrl: z.url().optional(),
});
export type Saved = z.infer<typeof savedSchema>;
/**
 * A write Tasks refuses to queue while offline. Its message is for the person: the model's
 * transport wraps it as a network ModelError, and `failureMessage` unwraps it again.
 */
export class OfflineRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OfflineRefusal";
  }
}
const refusals: Record<number, string> = {
  401: "Sign in again to save this",
  403: "You don't have access",
  413: "This is too large to save",
  404: "This was moved or deleted somewhere else",
  409: "This changed somewhere else. Try again.",
  410: "This was moved or deleted somewhere else",
  412: "This changed somewhere else. Try again.",
  507: "Your storage is full, so that wasn't saved",
};
/** The text of a failed change's toast (sst-3j3j: never the generic transport text for a refusal). */
export function failureMessage(error: unknown): string {
  if (error instanceof ModelError && error.cause instanceof OfflineRefusal)
    return error.cause.message;
  if (error instanceof ModelError)
    return error.status === 0
      ? "That wasn't saved: your storage can't be reached. Try again when you're connected."
      : (refusals[error.status] ?? "Your storage couldn't save that. Try again.");
  return error instanceof Error ? error.message : "Couldn't save your changes";
}
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const sameBytes = (a: Uint8Array, b: Uint8Array | null) =>
  b !== null && a.length === b.length && a.every((byte, index) => b[index] === byte);
const networkError = (error: unknown) => error instanceof TypeError;
const membershipOnline = "Reconnect to change who can use this project";
/** Setup and deletion change the project and its permissions as one operation. In
 * particular, a late Inbox registration must retry on open, never as a user edit. */
function checkProjectEdit(
  url: string,
  before: Resource["dataset"] | null,
  after: Resource["dataset"],
) {
  const id = `${url}#this`;
  if (!before) throw new OfflineRefusal("Reconnect to create a project");
  const from = new TaskTracker(id, before, DataFactory);
  const next = new TaskTracker(id, after, DataFactory);
  if (!from.isTracker || !equal(from.groupMembers, next.groupMembers))
    throw new OfflineRefusal(membershipOnline);
  const was = node(id, before);
  const now = node(id, after);
  for (const key of ["initializationOwner", "initializationState", "deletionState"]) {
    const property = NS.SCHEDULING + key;
    if (was.text(property) !== now.text(property))
      throw new OfflineRefusal("Reconnect to finish setting up or removing this project");
  }
}
function localDocument(storageUrl: string, url: string) {
  try {
    const root = new URL(storageUrl);
    const target = new URL(url);
    return (
      !target.username &&
      !target.password &&
      !target.search &&
      !target.hash &&
      target.origin === root.origin &&
      !/%2f|%5c/i.test(target.pathname) &&
      target.pathname.startsWith(root.pathname.endsWith("/") ? root.pathname : `${root.pathname}/`)
    );
  } catch {
    return false;
  }
}
const conflictError = (url: string, etag: string | null = null) =>
  new StorageError("precondition-failed", {
    url,
    method: "PUT",
    status: 412,
    etag,
    message: "Title, due date or completion changed elsewhere",
  });

/** A task in a few words: 'Pay rent', due Fri 6 Nov, completed. */
function version({ title, dueDate, allDay, state }: TaskDetails): string {
  const due = formatDue({ due: dueDate, allDay }, new Date());
  return [`'${title}'`, due && `due ${due}`, state === "closed" && "completed"]
    .filter(Boolean)
    .join(", ");
}

/** A session-owned transport adapter. The shell's durable outbox owns every queued write. */
export class TasksOffline {
  private cleared = false;
  private deviceInbox = false;
  /** What Tasks shows is only what was added here: the pod's own tasks were never read. */
  get unread(): boolean {
    return this.deviceInbox;
  }
  private readonly receipts = new Set<
    (url: string, local: string, remote: string | null) => void
  >();
  readonly subscribeReceipts = (
    listener: (url: string, local: string, remote: string | null) => void,
  ) => {
    this.receipts.add(listener);
    return () => {
      this.receipts.delete(listener);
    };
  };
  readonly confirm = (url: string, local: string, remote: string | null) => {
    if (!isStrongEtag(remote)) return;
    this.validators.set(`${url}\u0000${local}`, remote);
    this.save();
    for (const listener of this.receipts) listener(url, local, remote);
  };
  readonly baseEtag = (url: string, local: string | null) =>
    this.validators.get(`${url}\u0000${local}`) ?? local;
  /** A queue entry's own intent reached the pod; replay instances forward this to the session. */
  readonly markApplied = (id: string) => {
    this.applied.add(id);
    this.save();
  };
  readonly wasApplied = (id: string) => this.applied.has(id);
  /** Background replay has no page of its own to say this on. */
  get trashSkipped() {
    return this.options.onTrashSkipped;
  }
  /** A replay settled this resource: fence listing reads that began before it. */
  readonly settled = async (url: string, saved: Resource | null) => {
    for (const key of [url, new URL(".", url).href])
      this.changes.set(key, (this.changes.get(key) ?? 0) + 1);
    // Trash is always read from the pod.
    if (!this.options.edits || this.cleared || url.startsWith(trashFolder(this.projects))) return;
    try {
      // Retain the result including any merged fields. The outbox drops
      // the pending overlay as soon as this callback returns.
      const body = saved && (await serialize(saved.dataset));
      await this.remember(url, body, saved?.etag ?? null, false);
    } catch {
      // Losing a cached read must not retry a committed mutation.
      this.drop(url);
    }
  };
  // Writes inside one scope (a project move) replay in order across resources: a source
  // delete never replays before the destination create it depends on has succeeded.
  // The scope belongs to the requests, not to the time: an unrelated edit made while a move runs
  // neither waits for the move nor fails with it (sst-s5i9 F10).
  readonly ordered = () => {
    let scope: MoveScope = { pending: [] };
    return {
      bindTrash: (url: string) => {
        scope.trashUrl = url;
      },
      fetch: ((input, init) => this.send(input, init, scope)) as typeof globalThis.fetch,
      queued: () => scope.pending.length > 0,
      start: (deferCopy = false) => {
        scope = { pending: [], deferCopy };
      },
    };
  };
  // A later queued delete must compare the server generation of its own earlier
  // write, including when the app reloads between deliveries.
  private readonly validators = new Map<string, string | null>();
  // Queue entries whose own intent reached the pod. A follower may replay only after its
  // prerequisites applied: one resolved by "Keep both" or discarded leaves the original
  // reference unchanged, so a dependent source delete must not run.
  private readonly applied = new Set<string>();
  /**
   * Resources that never queue: their writes go straight to the pod or fail. The session's
   * store names the Issues trackers and issues it has read, whose replay Tasks cannot merge.
   */
  direct: (url: string) => boolean = () => false;
  private readonly changes = new Map<string, number>();
  // An access refusal also invalidates earlier responses still being read.
  private readonly reads = new Set<{ url: string; refused: number }>();
  private readonly relisting = new Map<string, Promise<void>>();
  private readonly versions = new Map<string, Saved>();
  private readonly documents = new Map<string, Saved>();
  /** Documents whose saved copy (in `options.archive`) is out of date. */
  private readonly unsaved = new Set<string>();
  /** Reading the saved copies; undefined when there are none to wait for. */
  private restoring: Promise<void> | undefined;
  private archive: SavedDocuments<Saved> | undefined;
  private readonly key: string;
  private readonly io: RdfIO;
  constructor(
    private readonly options: {
      webId: string;
      storageUrl: string;
      fetch: typeof fetch;
      online: () => boolean;
      outbox: () => Outbox | null;
      storage?: CacheStorage | undefined;
      /** The shell's per-pod edit queue never accepts a permanent delete or an access change. */
      edits?: boolean;
      demo?: boolean;
      /** No open page to tell background replay when the user cleared saved copies. */
      background?: boolean;
      /** Where documents that the pod has too are saved; in `storage` when absent. */
      archive?: SavedDocuments<Saved> | undefined;
      onConfirm?: (url: string, local: string, remote: string | null) => void;
      baseEtag?: (url: string, local: string | null) => string | null;
      onApplied?: (id: string) => void;
      wasApplied?: (id: string) => boolean;
      onEnqueue?: () => void;
      onSettled?: (url: string, saved: Resource | null) => Promise<void>;
      /** A waiting deletion was held back because its copy can't be kept in Trash. */
      onTrashSkipped?: ((title: string, status: number) => void) | undefined;
    },
  ) {
    this.key = cacheKey(options.webId, options.storageUrl);
    this.left = !!options.background;
    this.io = new RdfIO(options.fetch);
    try {
      const stored = z
        .object({
          webId: z.string(),
          documents: z.record(z.string(), savedSchema),
          validators: z.record(z.string(), z.string().nullable()).default({}),
          applied: z.array(z.string()).default([]),
        })
        .parse(JSON.parse(options.storage?.getItem(this.key) ?? "null"));
      if (stored.webId === options.webId) {
        for (const [url, saved] of Object.entries(stored.documents)) this.documents.set(url, saved);
        for (const [key, etag] of Object.entries(stored.validators))
          if (isStrongEtag(etag)) this.validators.set(key, etag);
        for (const id of stored.applied) this.applied.add(id);
      }
    } catch {
      /* Missing, corrupt or unavailable cache is a miss. */
    }
    this.archive = options.archive;
    if (!this.archive) return;
    // What earlier versions kept in `storage` moves to the archive with the first save.
    for (const url of this.documents.keys()) this.unsaved.add(url);
    const read = this.archive
      .read()
      .then((saved) => {
        if (this.cleared) return;
        for (const [url, value] of saved)
          if (!this.documents.has(url) && !this.unsaved.has(url)) {
            const { data } = savedSchema.safeParse(value);
            if (data) this.documents.set(url, data);
          }
      })
      .catch(() => {
        // No database here: keep everything in `storage`, as before.
        this.archive = undefined;
      })
      .finally(() => {
        this.restoring = undefined;
        if (this.unsaved.size && !this.left) this.saveRead();
      });
    this.restoring = Promise.race([
      read,
      new Promise<void>((resolve) => setTimeout(resolve, RESTORE_MS)),
    ]);
  }
  private keep(url: string, saved: Saved) {
    this.documents.set(url, saved);
    this.unsaved.add(url);
  }
  private drop(url: string) {
    this.documents.delete(url);
    this.unsaved.add(url);
  }
  /**
   * The saved copy of a document whose folder still gives it the same time of change, so opening
   * a long list does not fetch every task again.
   */
  readonly savedMember = async (url: string, modified: number): Promise<Resource | undefined> => {
    if (this.restoring) await this.restoring;
    if (this.options.edits && this.waiting(url)) return undefined;
    const saved = this.documents.get(url);
    if (this.cleared || !saved || saved.local || saved.deleted || saved.modified !== modified)
      return undefined;
    const dataset = await parse(url, saved.body);
    if (this.documents.get(url) !== saved) return undefined;
    return { url, etag: saved.etag, dataset };
  };
  /** Documents last answered from their saved copy, because the pod gave no answer. */
  private readonly unreached = new Set<string>();
  /**
   * Record the time of change the folder gave for the document just read. False when the pod did
   * not answer for it: the copy read instead may be older than that time.
   */
  readonly keepMember = (url: string, modified: number): boolean => {
    if (this.unreached.has(url)) return false;
    const saved = this.documents.get(url);
    if (saved && !saved.local && !saved.deleted && saved.modified !== modified) {
      this.keep(url, { ...saved, modified });
      this.saveRead();
    }
    return true;
  };
  /**
   * Whether this account's outbox holds Tasks changes, once it has been read. Recorded with the
   * cache so a purge keeps the replay state only while a queued change needs it.
   */
  private queued: boolean | undefined;
  /**
   * Follow this account's outbox. Only Tasks queues Tasks changes, so a record saying none are
   * queued stays true while Tasks is not running; one saying some are is kept conservatively.
   */
  readonly watchQueue = (outbox: Outbox): (() => void) => {
    let read = false;
    const check = () => {
      if (!read) return;
      const queued = outbox.pending().some((item) => item.guard?.tag === TASKS_REPLAY);
      if (queued === this.queued) return;
      this.queued = queued;
      this.save();
    };
    const stop = outbox.on("change", check);
    void outbox.ready.then(
      () => {
        read = true;
        check();
      },
      () => {},
    );
    return () => {
      read = false;
      stop();
    };
  };
  private replayRecord() {
    return {
      webId: this.options.webId,
      validators: Object.fromEntries(this.validators),
      applied: [...this.applied].slice(-APPLIED_LIMIT),
      ...(this.queued === undefined ? {} : { queued: this.queued }),
    };
  }
  // Each save writes every cached document, so opening a long list saves its reads together.
  // Writes and lost access still save at once.
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private saveRead() {
    if (this.left) this.save();
    else this.saveTimer ??= setTimeout(this.flushReads, READ_SAVE_MS);
  }
  /** Save reads that are still waiting, before the page or the account goes away. */
  readonly flushReads = () => {
    if (this.saveTimer !== undefined) this.save();
  };
  /** Tasks is open. Returns the release: a read that lands after it has no page to flush it. */
  readonly open = () => {
    this.left = false;
    return () => {
      this.flushReads();
      this.left = true;
    };
  };
  private left = false;
  /**
   * Once Tasks is closed, a sign-out can empty the record without telling this object. What it
   * leaves (`replayStateOnly`) has no `kept` mark, which every other save writes.
   */
  private emptied(): boolean {
    if (!this.left) return false;
    try {
      const raw = this.options.storage?.getItem(this.key) ?? "null";
      return !(JSON.parse(raw) as { kept?: true } | null)?.kept;
    } catch {
      return true;
    }
  }
  private save() {
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    if (this.cleared) return;
    const record = this.replayRecord();
    if (this.emptied()) {
      // Never put the account's documents back; only what its queued changes still need.
      const kept = replayStateOnly(JSON.stringify(record));
      try {
        if (kept !== undefined) this.options.storage?.setItem(this.key, kept);
      } catch {
        /* Unavailable storage. */
      }
      return;
    }
    if (this.archive) {
      this.archive.write(
        new Map(
          [...this.unsaved].map((url) => {
            const saved = this.documents.get(url);
            return [url, saved && !saved.local ? saved : null];
          }),
        ),
      );
      // Until the archive has been read, it takes nothing: these are written once it has.
      if (!this.restoring) this.unsaved.clear();
    } else this.unsaved.clear();
    const write = (documents: Iterable<[string, Saved]>) =>
      this.options.storage?.setItem(
        this.key,
        JSON.stringify({ ...record, kept: true, documents: Object.fromEntries(documents) }),
      );
    // Read caching is best effort; writes are durable in the shell outbox. Over the storage
    // quota, the replay state queued changes need still lands (int10 591-F12): first with this
    // device's own unsent documents, then alone. Other cached reads stay in memory only, and
    // the smaller record replaces the previous one on disk: after one over-quota save, a cold
    // offline start has only the unsent documents, a deliberate trade for replay safety.
    for (const documents of [
      ...(this.archive ? [] : [() => this.documents]),
      () => [...this.documents].filter(([, saved]) => saved.local),
      () => [],
    ])
      try {
        write(documents());
        return;
      } catch {
        /* Try a smaller record. */
      }
  }
  /**
   * Drop the cached documents. The replay state of queued changes stays in storage: the shell
   * keeps them across a switch or sign-out, and their replay needs it (sst-3j3j). It goes too
   * when the outbox is known to hold no Tasks change.
   */
  clear() {
    this.cleared = true;
    for (const read of this.reads) read.refused = 401;
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    this.documents.clear();
    this.unsaved.clear();
    this.archive?.clear();
    void forgetSavedDocuments({ key: this.key.slice(CACHE_PREFIX.length) });
    this.versions.clear();
    this.changes.clear();
    try {
      const kept = replayStateOnly(JSON.stringify(this.replayRecord()));
      if (kept === undefined) this.options.storage?.removeItem(this.key);
      else this.options.storage?.setItem(this.key, kept);
    } catch {
      /* Unavailable storage. */
    }
  }
  readonly online = () => this.options.online();
  /** Only this account's durable queue can accept a new task without a connection. */
  get queueReady() {
    return this.options.outbox()?.ready;
  }
  private waiting(url: string, includeFailed = true) {
    return (
      this.options
        .outbox()
        ?.pending()
        .some((item) => item.url === url && (includeFailed || item.status !== "failed")) ?? false
    );
  }
  /** Lost access to a container or tracker also loses the cached documents inside it. */
  private evict(url: string, status: number) {
    this.drop(url);
    const prefix = url.endsWith("/") ? url : url.replace(/\.ttl$/, "/");
    for (const read of this.reads)
      if (read.url === url || (prefix.endsWith("/") && read.url.startsWith(prefix)))
        read.refused = status;
    if (prefix === url && !url.endsWith("/")) return;
    for (const [child, saved] of [...this.documents])
      if (child.startsWith(prefix) && child !== url && !(saved.local && this.waiting(child, false)))
        this.drop(child);
  }
  private response(url: string, saved: Saved): Response {
    if (saved.deleted) return new Response(null, { status: 404 });
    const response = new Response(saved.body, {
      headers: {
        "Content-Type": "text/turtle",
        ...(saved.etag ? { ETag: saved.etag } : {}),
        ...(saved.wacAllow ? { "WAC-Allow": saved.wacAllow } : {}),
      },
    });
    Object.defineProperty(response, "url", { value: url });
    return response;
  }
  private keepVersion(url: string, saved: Saved | undefined) {
    if (saved?.etag) this.versions.set(`${url}\u0000${saved.etag}`, saved);
    if (this.versions.size > 256) this.versions.delete(this.versions.keys().next().value as string);
  }
  private async remember(url: string, body: string | null, etag: string | null, local: boolean) {
    if (this.cleared) return;
    const parent = new URL(".", url).href;
    for (const key of [url, parent]) this.changes.set(key, (this.changes.get(key) ?? 0) + 1);
    const wacAllow = this.documents.get(url)?.wacAllow;
    // The per-pod queue owns provisional versions. Keep the confirmed
    // document and listing underneath until the change actually lands.
    if (local && this.options.edits) {
      this.keepVersion(url, { body: body ?? "", etag, local, deleted: body === null, wacAllow });
      this.save();
      return;
    }
    this.keepVersion(url, this.documents.get(url));
    if (body === null) this.keep(url, { body: "", etag, local, deleted: true });
    else this.keep(url, { body, etag, local, ...(wacAllow ? { wacAllow } : {}) });
    await this.relist(parent, url, body !== null);
    this.save();
  }
  /**
   * Follow a landed write in the cached parent listing. Best effort: the write has already
   * succeeded, so a listing that cannot be updated is dropped (the next read refetches it)
   * rather than reported as the write's failure.
   */
  private async relist(parent: string, url: string, present: boolean) {
    // If two writes finish together, each change starts with the listing
    // left by the previous one. A refusal or a newer read takes precedence.
    const update = (this.relisting.get(parent) ?? Promise.resolve()).then(async () => {
      const listing = this.documents.get(parent);
      if (!listing) return;
      try {
        const dataset = await parse(parent, listing.body);
        const members = node(parent, dataset).iris(`${NS.LDP}contains`);
        if (present) members.add(url);
        else members.delete(url);
        const body = await serialize(dataset);
        if (listing === this.documents.get(parent)) this.keep(parent, { ...listing, body });
      } catch {
        if (listing === this.documents.get(parent)) this.drop(parent);
      }
    });
    this.relisting.set(parent, update);
    await update;
    if (this.relisting.get(parent) === update) this.relisting.delete(parent);
  }
  /**
   * A write that goes straight to the pod (Issues, other pods, non-task documents). On success
   * the cached copy is dropped and the parent listing follows, so going offline next never
   * serves the old document or a deleted one (int10 591-F6).
   */
  private async passThrough(
    input: Parameters<typeof fetch>[0],
    init: Parameters<typeof fetch>[1],
    url: string,
    method: string,
  ): Promise<Response> {
    const response = await this.options.fetch(input, init);
    if (!response.ok || !["PUT", "DELETE"].includes(method) || this.cleared) return response;
    const parent = new URL(url.endsWith("/") ? ".." : ".", url).href;
    for (const key of [url, parent]) this.changes.set(key, (this.changes.get(key) ?? 0) + 1);
    this.drop(url);
    // Auxiliary resources (ACLs, metadata) are never listed.
    if (!/\.(acl|meta)$/.test(url)) await this.relist(parent, url, method !== "DELETE");
    this.save();
    return response;
  }
  /** Copies of documents that have left this folder would never be read again. */
  private prune(folder: string, listing: Resource["dataset"]) {
    const members = node(folder, listing).iris(`${NS.LDP}contains`);
    for (const [url, saved] of [...this.documents])
      if (
        // Other folders first: this runs over every saved document for each folder read.
        url.startsWith(folder) &&
        url !== folder &&
        !saved.local &&
        !url.slice(folder.length, -1).includes("/") &&
        !members.has(url)
      )
        this.drop(url);
  }
  private async overlay(url: string, body: string, localOnly = false): Promise<string> {
    if (!url.endsWith("/")) return body;
    const waiting = (this.options.outbox()?.pending() ?? []).filter(
      (item) => item.guard?.tag === TASKS_REPLAY && new URL(".", item.url).href === url,
    );
    if (!waiting.length) return body;
    const dataset = await parse(url, body);
    const members = node(url, dataset).iris(`${NS.LDP}contains`);
    for (const item of waiting) {
      if (item.op === "create" || (localOnly && item.op === "write")) members.add(item.url);
      if (item.op === "delete") members.delete(item.url);
    }
    return serialize(dataset);
  }
  /**
   * Even a first visit offline can take a task. Give Tasks only its conventional Inbox
   * and this person's waiting tasks. No placeholder is saved as a pod read or a grant.
   */
  private async inboxOnDevice(url: string) {
    const { storageUrl, webId } = this.options;
    const projects = new URL("tasks/projects/", storageUrl).href;
    const inbox = `${projects}inbox.ttl`;
    const folder = `${projects}inbox/`;
    const local = (body: string) => this.response(url, { body, etag: null, local: true });
    if (url === inbox) {
      this.deviceInbox = true;
      const { dataset } = createTracker(inbox, "Inbox", folder, [webId], new Date());
      return local(await serialize(dataset));
    }
    if (url === folder) return local(await this.overlay(url, "", true));
    if (url === projects) {
      const listing = new Store();
      node(url, listing).iris(`${NS.LDP}contains`).add(inbox);
      return local(await serialize(listing));
    }
  }
  /**
   * The durable queue may outlive the read cache (quota, sign-out or clearing saved copies).
   * Recover the last version we accepted, including its validator for the next offline edit.
   */
  private async restoreWaiting(outbox: Outbox, url: string): Promise<Saved | undefined> {
    if (!localDocument(this.options.storageUrl, url)) return;
    await outbox.ready.catch(() => {});
    if (this.cleared || outbox !== this.options.outbox()) return;
    const cached = this.documents.get(url);
    if (url.endsWith("/")) {
      if (!cached || this.online()) return;
      const body = await this.overlay(url, cached.body);
      if (!this.cleared && cached === this.documents.get(url) && body !== cached.body)
        return { ...cached, body };
      return;
    }
    const item = outbox
      .pending()
      .findLast(
        (item) =>
          item.url === url &&
          item.guard?.tag === TASKS_REPLAY &&
          (item.status !== "failed" || !this.online()),
      );
    if (!item || !url.endsWith(".ttl")) return;
    try {
      const bytes = await outbox.localBody(item.id);
      if (
        !bytes ||
        this.cleared ||
        cached !== this.documents.get(url) ||
        outbox !== this.options.outbox() ||
        !outbox.pending().some(({ id }) => id === item.id)
      )
        return;
      const intent = intentSchema.parse(JSON.parse(new TextDecoder().decode(bytes)));
      if (intent.url !== url || (intent.after === null && !intent.requires.length)) return;
      const etag = `"tasks-offline-${intent.revision}"`;
      const saved = {
        body: intent.after ?? "",
        etag,
        local: true,
        deleted: intent.after === null,
        wacAllow: cached?.wacAllow,
      };
      this.keepVersion(url, saved);
      return saved;
    } catch {
      // Leave unreadable work in Sync status. It must not hide a readable copy.
    }
  }
  readonly fetch: typeof fetch = (input, init) => this.send(input, init);
  /** Restore, purge and project deletion require fresh answers at every step. Do not queue
   * one of their writes or use a stale read to decide that an address is empty. */
  readonly connected: typeof fetch = (input, init) => {
    const url = String(input);
    if (this.cleared || !this.online()) throw new OfflineRefusal("Reconnect to use Trash");
    // An offline creation isn't in the pod's folder listing yet. Never take the listing
    // for a complete project snapshot or delete its folder ahead of that task.
    const pendingChild =
      url.endsWith("/") &&
      url.startsWith(this.projects) &&
      url !== this.projects &&
      this.options
        .outbox()
        ?.pending()
        .some((item) => item.guard?.tag === TASKS_REPLAY && item.url.startsWith(url));
    if (pendingChild || this.waiting(url))
      throw new OfflineRefusal("Wait for your changes to finish saving");
    return this.passThrough(input, init, url, init?.method ?? "GET");
  };
  private get projects() {
    return new URL("tasks/projects/", this.options.storageUrl).href;
  }
  private async send(
    input: Parameters<typeof fetch>[0],
    init: Parameters<typeof fetch>[1],
    scope?: MoveScope,
  ): Promise<Response> {
    if (this.cleared) throw new Error("The Tasks account is no longer active");
    const url = String(input);
    const method = init?.method ?? "GET";
    if (this.restoring) {
      await this.restoring;
      if (this.cleared) throw new Error("The Tasks account is no longer active");
    }
    const outbox = this.options.outbox();
    const folder = trashFolder(this.projects);
    const copy = !!scope?.deferCopy && method === "PUT" && documentIn(url, folder);
    if (url.startsWith(folder) && !copy) return this.connected(input, init);
    if (copy && !outbox) throw new OfflineRefusal("Reconnect to put this task in Trash");
    let provisional: Saved | undefined;
    if ((method === "GET" || method === "DELETE") && this.options.edits && outbox) {
      provisional = await this.restoreWaiting(outbox, url);
      if (this.cleared) throw new Error("The Tasks account is no longer active");
    }
    const cached = provisional ?? this.documents.get(url);
    if (method === "GET") {
      const generation = this.changes.get(url);
      const read = { url, refused: 0 };
      const newer = () => {
        if (read.refused) return new Response(null, { status: read.refused });
        if (generation === this.changes.get(url)) return null;
        const saved = this.documents.get(url);
        return saved && !(this.options.edits && this.waiting(url))
          ? this.response(url, saved)
          : this.fetch(input, init);
      };
      if (cached && (!this.options.online() || (cached.local && this.waiting(url, false)))) {
        this.unreached.add(url);
        return this.response(url, cached);
      }
      if (!this.options.online()) {
        if (this.options.edits) {
          const local = await this.inboxOnDevice(url);
          if (local) return local;
        }
        // A container's parent listing is one level up, not the container itself.
        const parent = new URL(url.endsWith("/") ? ".." : ".", url).href;
        const listing = this.documents.get(parent);
        if (
          listing &&
          !node(parent, await parse(parent, listing.body))
            .iris(`${NS.LDP}contains`)
            .has(url)
        )
          return new Response(null, { status: 404 });
        throw new TypeError("Not available offline");
      }
      this.reads.add(read);
      try {
        const response = await this.options.fetch(input, init);
        this.unreached.delete(url);
        // An intervening edit doesn't restore authority to read this file.
        if (response.status === 401 || response.status === 403) {
          this.evict(url, response.status);
          this.save();
          return response;
        }
        const latest = newer();
        if (latest) return latest;
        if (
          response.ok &&
          (!response.url || response.url === url) &&
          response.headers.get("Content-Type")?.includes("turtle")
        ) {
          const text = await readCapped(response.clone(), CACHE_DOCUMENT_LIMIT);
          if (text === null) {
            const latest = newer();
            if (latest) return latest;
            // Too large for the localStorage cache: pass it through and drop any older copy.
            this.drop(url);
            this.save();
            return response;
          }
          const saved = {
            body: await this.overlay(url, text),
            etag: response.headers.get("ETag"),
            local: false,
            wacAllow: response.headers.get("WAC-Allow"),
          };
          const listing = url.endsWith("/") ? await parse(url, text) : undefined;
          const latest = newer();
          if (latest) return latest;
          this.keepVersion(url, cached);
          this.keep(url, this.options.edits ? { ...saved, body: text } : saved);
          if (
            this.deviceInbox &&
            url === new URL("tasks/projects/inbox.ttl", this.options.storageUrl).href
          )
            this.deviceInbox = false;
          if (listing) this.prune(url, listing);
          this.saveRead();
          return this.response(url, saved);
        } else if ([404, 410].includes(response.status)) {
          this.evict(url, response.status);
          this.save();
        }
        return response;
      } catch (error) {
        const latest = newer();
        if (latest) return latest;
        // RdfIO retries a conditional read without the header first. Only
        // that ordinary read can fall back to an older copy on this device.
        if (!cached || !networkError(error) || new Headers(init?.headers).has("If-None-Match"))
          throw error;
        this.unreached.add(url);
        if (this.options.edits && url.endsWith("/")) {
          const body = await this.overlay(url, cached.body);
          return newer() ?? this.response(url, { ...cached, body });
        }
        return this.response(url, cached);
      } finally {
        this.reads.delete(read);
      }
    }
    // A queued move, or copy for Trash, must not send a later step directly, even if we came
    // back online between requests or the source was too large to cache.
    const heldBack = () =>
      new OfflineRefusal(
        scope?.deferCopy ? "Wait for your changes to finish saving" : DEPENDENCY_MESSAGE,
      );
    if (this.options.edits && !this.online() && method !== "HEAD" && method !== "OPTIONS") {
      if (!outbox)
        throw scope?.pending.length
          ? heldBack()
          : new OfflineRefusal("This device can't keep this edit. Reconnect to save it.");
      if (method !== "PUT" && !(method === "DELETE" && scope?.pending.length))
        throw new OfflineRefusal(
          method === "DELETE" ? DELETE_ONLINE : "Reconnect to make this change",
        );
      if (this.direct(url) || /\.(?:acl|acr|meta)$/.test(url))
        throw new OfflineRefusal("Reconnect to make this change");
    }
    if (scope?.pending.length && (!outbox || this.direct(url))) throw heldBack();
    if (!outbox || !["PUT", "DELETE"].includes(method) || this.direct(url))
      return this.passThrough(input, init, url, method);
    // The outbox confines every delivery to this account's storage, so a shared project in another
    // pod can never replay: write it directly online, and refuse offline instead of queueing an
    // entry that would fail permanently (sst-l9od, int10 591-F8).
    if (!localDocument(this.options.storageUrl, url)) {
      // A move whose earlier step queued must not run this step ahead of it.
      if (this.options.online() && !scope?.pending.length)
        return this.passThrough(input, init, url, method);
      throw new OfflineRefusal("Reconnect to edit a project shared from another pod");
    }
    const after = method === "PUT" ? String(init?.body ?? "") : null;
    const dataset =
      after === null ? (cached ? await parse(url, cached.body) : null) : await parse(url, after);
    const task = dataset ? new TaskItem(`${url}#it`, dataset, DataFactory) : null;
    const tracker = dataset ? new TaskTracker(`${url}#this`, dataset, DataFactory) : null;
    if (!copy && !task?.isTask && !tracker?.isTracker) {
      if (scope?.pending.length) throw heldBack();
      if (this.options.edits && !this.online())
        throw new OfflineRefusal("Reconnect to make this change");
      return this.passThrough(input, init, url, method);
    }
    const headers = new Headers(init?.headers);
    const creating = headers.get("If-None-Match") === "*";
    if (scope && creating && task?.isTask && after) scope.destination ??= { url, body: after };
    const openInbox =
      this.deviceInbox &&
      creating &&
      isDirectChild(url, new URL("tasks/projects/inbox/", this.options.storageUrl).href);
    const local = headers.get("If-Match");
    const remote = local === null ? null : this.baseEtag(url, local);
    // Replay may have merged somebody else's changes into the pod document. In
    // that case this device's older document has no matching pod validator. Pass
    // its next edit through field-by-field replay too, even on a live connection.
    const needsMerge =
      this.options.edits && local?.startsWith('"tasks-offline-') && remote === local;
    // Once a write in this scope is queued, later writes in it queue behind it.
    if (
      !copy &&
      !openInbox &&
      !needsMerge &&
      this.options.online() &&
      !this.waiting(url) &&
      !scope?.pending.length
    ) {
      try {
        // A view may still hold the synthetic validator of a change that has since replayed;
        // send the pod's ETag it was confirmed as, not a guaranteed 412 (int10 591-F13).
        const sent = new Headers(headers);
        if (remote !== null && remote !== local) sent.set("If-Match", remote);
        const response = await this.options.fetch(input, { ...init, headers: sent });
        if (response.ok) await this.remember(url, after, response.headers.get("ETag"), false);
        return response;
      } catch (error) {
        if (!networkError(error) || init?.signal?.aborted) throw error;
      }
    }
    // A delete that loses the network during its Undo window must fail back to the list.
    if (this.options.edits && method === "DELETE" && !scope?.pending.length)
      throw new OfflineRefusal(DELETE_ONLINE);
    if (this.options.edits && !url.endsWith(".ttl"))
      throw new OfflineRefusal("Reconnect to make this change");
    let base = cached?.etag === local ? cached : this.versions.get(`${url}\u0000${local}`);
    if (!base && this.options.edits && local?.startsWith('"tasks-offline-')) {
      const queued = await this.restoreWaiting(outbox, url);
      if (queued?.etag === local) base = queued;
    }
    if (!creating && !base) throw new Error("Not available offline");
    if (tracker?.isTracker && dataset && after !== null) {
      // Replay merges only the fields it knows; never queue a change it would silently drop.
      const previous = !creating && base ? await parse(url, base.body) : null;
      if (this.options.edits) checkProjectEdit(url, previous, dataset);
      const from = previous && new TaskTracker(`${url}#this`, previous, DataFactory);
      if (from?.isTracker && from.stateStore !== tracker.stateStore)
        throw new OfflineRefusal("Reconnect to repair this project");
      if (
        from?.isTracker &&
        (!equal(from.parent, tracker.parent) || !equal(from.savedViews, tracker.savedViews))
      )
        throw new OfflineRefusal("Reconnect to change this project's nesting or saved views");
    }
    // A preceding edit can merge changes made on another device. Wait for it
    // before taking a copy, even when the copy itself has a different URL.
    const source = copy && dataset ? node(url, dataset).iri(`${NS.PROV}wasDerivedFrom`) : url;
    const intent = {
      url,
      ...(after === null && scope?.trashUrl ? { trashUrl: scope.trashUrl } : {}),
      ...(openInbox ? { openInbox } : {}),
      ...(after === null && scope?.destination ? { destination: scope.destination } : {}),
      revision: crypto.randomUUID(),
      before: creating ? null : (base?.body ?? null),
      after,
      etag: local,
      dependsOn: outbox
        .pending()
        .filter((item) => item.guard?.tag === TASKS_REPLAY && item.url === source)
        .slice(-1)
        .map((item) => item.id)
        .concat(scope?.pending ?? []),
      requires: [...(scope?.pending ?? [])],
    };
    if (this.cleared || outbox !== this.options.outbox())
      throw new Error("The Tasks account is no longer active");
    const queued = await outbox.enqueue({
      op: creating ? "create" : method === "DELETE" ? "delete" : "write",
      url,
      ...(creating
        ? {
            container: new URL(".", url).href,
            name: url.split("/").pop() as string,
            createOptions: {
              name: url.split("/").pop() as string,
              contentType: "application/json",
            },
          }
        : {}),
      body: JSON.stringify(intent),
      contentType: "application/json",
      ...(intent.etag ? { ifMatch: intent.etag } : {}),
      label: copy
        ? "Move to Trash"
        : task?.isTask
          ? (!this.options.edits && task.title) || "Task"
          : (!this.options.edits && tracker?.title) || "Project",
      guard: {
        tag: TASKS_REPLAY,
        assertions: { url, webId: this.options.webId, storageUrl: this.options.storageUrl },
      },
    });
    const etag = `"tasks-offline-${intent.revision}"`;
    if (!copy) await this.remember(url, after, etag, true);
    scope?.pending.push(queued.id);
    this.options.onEnqueue?.();
    return new Response(null, { status: 204, headers: { ETag: etag } });
  }

  async conflictSummary(id: string): Promise<string> {
    const body = await this.options.outbox()?.localBody(id);
    const intent = intentSchema.parse(
      JSON.parse(new TextDecoder().decode(body ?? new Uint8Array())),
    );
    const current = await this.io.read(intent.url);
    const before =
      intent.before === null
        ? null
        : taskDetails(intent.url, await parse(intent.url, intent.before));
    const after = taskDetails(intent.url, current.dataset);
    if (!before || !after) return "Title changed elsewhere";
    const mine =
      intent.after === null ? null : taskDetails(intent.url, await parse(intent.url, intent.after));
    const changed = [
      !equal(before.title, after.title) ? "Title" : "",
      !equal(before.dueDate, after.dueDate) || !equal(before.allDay, after.allDay)
        ? "Due date"
        : "",
      before.state !== after.state ? "Completion" : "",
    ].filter(Boolean);
    // What each choice keeps, so nobody has to pick between two versions they cannot see.
    return `${changed.join(", ") || "This task"} changed elsewhere. Mine: ${mine ? version(mine) : "deleted"}. Theirs: ${version(after)}.`;
  }

  /** Changes that failed only because an earlier one had not synced get another try. */
  private resumeFollowers() {
    const outbox = this.options.outbox();
    for (const item of outbox?.pending() ?? [])
      if (
        item.guard?.tag === TASKS_REPLAY &&
        item.status === "failed" &&
        item.error?.includes(DEPENDENCY_MESSAGE)
      )
        // Not awaited: the outbox serialises this retry after the active replay.
        void outbox?.retry(item.id).catch(() => {});
  }
  /** Every update is re-applied through typed accessors to a newly read document. */
  private async entryId(delivery: Parameters<ReplayDelegate>[0]): Promise<string | undefined> {
    const outbox = this.options.outbox();
    for (const item of outbox?.pending() ?? []) {
      if (item.url !== delivery.url || item.guard?.tag !== TASKS_REPLAY) continue;
      const body = await outbox?.localBody(item.id);
      if (body && sameBytes(body, delivery.body)) return item.id;
    }
    return undefined;
  }
  readonly replay: ReplayDelegate = async (delivery) => {
    try {
      // "Keep both" copies the change elsewhere, so the queued intent itself never applies.
      const id = delivery.purpose === "resolve-both" ? undefined : await this.entryId(delivery);
      const result = await this.deliver(delivery);
      if (id) {
        (this.options.onApplied ?? this.markApplied)(id);
      }
      await (this.options.onSettled ?? this.settled)(result?.url ?? delivery.url, result);
      this.resumeFollowers();
    } catch (error) {
      if (error instanceof ModelError && error.status === 0)
        throw new StorageError("network", { url: delivery.url, method: "PUT", cause: error });
      if (error instanceof ModelError && error.status === 412)
        throw conflictError(delivery.url, error.etag);
      throw error;
    }
  };
  private async deliver(delivery: Parameters<ReplayDelegate>[0]): Promise<Resource | null> {
    const intent = intentSchema.parse(
      JSON.parse(new TextDecoder().decode(delivery.body ?? new Uint8Array())),
    );
    const pending = this.options.outbox()?.pending() ?? [];
    if (intent.dependsOn.some((id) => pending.some((item) => item.id === id)))
      throw new Error(DEPENDENCY_MESSAGE);
    // A same-resource follower rebases on whatever its predecessor's resolution left. A
    // scoped prerequisite (e.g. a child remap before a move deletes its source) must apply.
    if (intent.requires.some((id) => !(this.options.wasApplied ?? this.wasApplied)(id)))
      throw new Error(SKIPPED_MESSAGE);
    const assertions = z
      .object({
        url: z.string(),
        webId: z.string().optional(),
        storageUrl: z.string().optional(),
      })
      .parse(delivery.assertions);
    if (
      this.options.edits &&
      (assertions.webId !== this.options.webId ||
        assertions.storageUrl !== this.options.storageUrl ||
        !localDocument(this.options.storageUrl, intent.url) ||
        !intent.url.endsWith(".ttl") ||
        (intent.after === null && !intent.requires.length))
    )
      throw new Error("This change cannot be sent to this storage");
    if (
      intent.url !== assertions.url ||
      (delivery.purpose !== "resolve-both" && delivery.url !== intent.url) ||
      (delivery.purpose === "resolve-both" && delivery.container !== new URL(".", intent.url).href)
    )
      throw new Error("Invalid Tasks replay destination");
    let before = intent.before === null ? null : await parse(intent.url, intent.before);
    const after = intent.after === null ? null : await parse(intent.url, intent.after);
    const folder = trashFolder(this.projects);
    if (intent.url.startsWith(folder)) {
      if (
        before ||
        !after ||
        !documentIn(intent.url, folder) ||
        delivery.purpose === "resolve-both"
      )
        throw new Error("Invalid Trash change");
      const copy = await readTrashCopy(intent.url, after, this.projects);
      if (copy?.item.kind !== "task") throw new Error("Missing task in Trash");
      const phase = { committed: false };
      try {
        await privateTrash(this.io, folder, intent.url, async (target) => {
          if (!(await this.ownerOnly(target))) throw new ModelError(403, target);
        });
        const current = await this.io.read(copy.main.url);
        const task = new TaskItem(`${current.url}#it`, current.dataset, DataFactory);
        if (!task.isTask) throw new Error("The task has changed");
        const snapshot = await trashCopy(intent.url, [current, ...copy.rest], {
          title: task.title || "Untitled",
          project: copy.item.projectUrl,
          projectTitle: copy.item.projectTitle,
          deletedAt: copy.item.deletedAt,
          deletedBy: this.options.webId,
        });
        return confirmedCopy(await this.createOnce(intent.url, snapshot, phase));
      } catch (error) {
        if (phase.committed || (error instanceof ModelError && [409, 412].includes(error.status)))
          throw error;
        // Even a definite refusal leaves the source and its dependent DELETE in place.
        const status = noCopy(error);
        this.options.onTrashSkipped?.(copy.item.title, status);
        throw error;
      }
    }
    if (this.options.edits && after) {
      const project = new TaskTracker(`${intent.url}#this`, after, DataFactory);
      if (project.isTracker) {
        checkProjectEdit(intent.url, before, after);
      } else if (!taskDetails(intent.url, after)) throw new Error("Invalid task");
    }
    if (intent.openInbox) {
      const { storageUrl, webId, fetch, demo } = this.options;
      const session = { storageUrl, webId, fetch, mode: demo ? "demo" : "solid" };
      const projects = new URL("tasks/projects/", storageUrl).href;
      if (
        !this.options.edits ||
        before ||
        !after ||
        !isDirectChild(intent.url, `${projects}inbox/`) ||
        taskDetails(intent.url, after)?.project !== `${projects}inbox.ttl#this`
      )
        throw new Error("This is not an Inbox task.");
      // Only after sign-in, use the same checks as opening Tasks. This never grants
      // access or changes an existing policy. Register on the next regular visit.
      const { ensurePrivateTasksAccess } = await import("./access");
      const store = new TaskStore({
        storage: storageUrl,
        webId,
        fetch,
        typeIndex: false,
        ensurePrivateTasksAccess: (...args) => ensurePrivateTasksAccess(session, ...args),
      });
      await store.bootstrapInbox();
    }
    if (delivery.purpose === "resolve-both") {
      if (!after) throw new Error("A deleted task cannot be copied");
      const data = taskDetails(intent.url, after);
      if (!data) throw new Error("Only tasks can be copied");
      const outbox = this.options.outbox();
      let entry: OutboxItem | undefined;
      for (const item of outbox?.pending() ?? []) {
        if (
          item.url !== intent.url ||
          item.guard?.tag !== TASKS_REPLAY ||
          item.status !== "conflict"
        )
          continue;
        const body = await outbox?.localBody(item.id);
        if (body && sameBytes(body, delivery.body)) {
          entry = item;
          break;
        }
      }
      if (!entry) throw new Error("Missing Tasks queue entry");
      // Both the destination and model defaults must survive a lost response.
      const url = new URL(`tasks-copy-${encodeURIComponent(entry.id)}.ttl`, intent.url).href;
      const dataset = createTask(url, {
        ...data,
        title: `${data.title} (copy)`,
        created: data.created ?? new Date(entry.createdAt),
      });
      return this.createOnce(url, dataset);
    }
    if (!before && delivery.purpose !== "resolve-mine") {
      if (!after) throw new Error("Missing task contents");
      const result = await this.createOnce(intent.url, after);
      const local = `"tasks-offline-${intent.revision}"`;
      this.confirm(intent.url, local, result.etag);
      this.options.onConfirm?.(intent.url, local, result.etag);
      return result;
    }
    if (intent.trashUrl) {
      if (after || !documentIn(intent.trashUrl, folder)) throw new Error("Invalid Trash deletion");
      let resource = confirmedCopy(await this.io.read(intent.trashUrl));
      const saved = await readTrashCopy(resource.url, resource.dataset, this.projects);
      if (saved?.item.kind !== "task" || saved.main.url !== intent.url)
        throw new Error("Missing task in Trash");
      const current = await this.io.optional(intent.url);
      // A lost response to the last conditional update is safe to acknowledge only
      // while the original is still absent. Never delete a restored task.
      if (!current && !saved.item.phase) return null;
      if (delivery.purpose === "resolve-mine" && current && current.etag !== delivery.ifMatch)
        throw conflictError(intent.url, current.etag);
      if (
        saved.item.phase === "interrupted" &&
        delivery.purpose === "resolve-mine" &&
        current &&
        sameDocument(saved.main, current)
      )
        resource = await changeTrashState(this.io, resource, {
          phase: "deleting",
          target: current,
        });
      else if (saved.item.phase !== "deleting") throw conflictError(intent.url);
      if (current) {
        const seen = (this.options.baseEtag ?? this.baseEtag)(intent.url, intent.etag);
        // Our own edit may have been merged with someone else's before this. Trash has that
        // merged version, so it can go, but only if our edit was applied.
        const merged =
          seen?.startsWith('"tasks-offline-') &&
          intent.dependsOn.every(this.options.wasApplied ?? this.wasApplied);
        const base = merged ? saved.main.etag : seen;
        try {
          if (
            (delivery.purpose === "replay" && (!base || current.etag !== base)) ||
            !sameDocument(saved.main, current)
          )
            throw new ModelError(412, intent.url, current.etag);
          await this.io.remove(intent.url, current.etag);
        } catch (error) {
          if (error instanceof ModelError && error.status === 412) {
            // The original survived a conflict. If the person keeps it, do
            // not leave the backup permanently locked as a deletion in progress.
            // A newer revision copied on replay was never a target of this
            // queued DELETE. Choosing our deletion later arms it separately.
            await changeTrashState(this.io, resource, {
              phase: "interrupted",
              settled: delivery.purpose === "replay" && saved.main.etag !== base,
            }).catch(() => {});
          }
          throw error;
        }
      }
      await changeTrashState(this.io, resource, { phase: undefined, deletedAt: new Date() });
      return null;
    }
    let current: Resource;
    try {
      current = await this.io.read(intent.url);
    } catch (error) {
      if (!after && error instanceof ModelError && [404, 410].includes(error.status)) return null;
      if (this.options.edits && error instanceof ModelError && [404, 410].includes(error.status))
        throw conflictError(intent.url);
      throw error;
    }
    if (delivery.purpose === "resolve-mine" && current.etag !== delivery.ifMatch)
      throw conflictError(intent.url, current.etag);
    // A collision on create has no earlier document. Work on a separate copy.
    before ??= new Store([...current.dataset]);
    if (!after) {
      const base = (this.options.baseEtag ?? this.baseEtag)(intent.url, intent.etag);
      if (delivery.purpose === "replay" && (!base || current.etag !== base))
        throw conflictError(intent.url, current.etag);
      if (this.options.edits) {
        // A receipt proves the copy once arrived. After a crash it may have
        // changed or disappeared. Never remove the original on that basis.
        const { destination } = intent;
        if (
          delivery.purpose !== "replay" ||
          !destination ||
          !localDocument(this.options.storageUrl, destination.url) ||
          !destination.url.endsWith(".ttl") ||
          destination.url === intent.url
        )
          throw conflictError(intent.url, current.etag);
        const copy = await this.io.optional(destination.url);
        if (
          !copy ||
          !isomorphic([...copy.dataset], [...(await parse(destination.url, destination.body))])
        )
          throw conflictError(intent.url, current.etag);
      }
      try {
        await this.io.remove(intent.url, current.etag);
      } catch (error) {
        if (!(error instanceof ModelError && [404, 410].includes(error.status))) throw error;
      }
      return null;
    }
    const snapshot = [...current.dataset];
    const original = taskDetails(intent.url, before);
    const theirs = taskDetails(intent.url, current.dataset);
    const ours = taskDetails(intent.url, after);
    // The first edit asks about remote title/due/completion changes. Later field
    // patches rebase after the earlier queued revision's conflict decision.
    const keys = ["title", "dueDate", "allDay", "state"] as const;
    const changed =
      original && theirs
        ? keys.filter(
            (key) =>
              !equal(original[key], theirs[key]) && (!ours || !equal(ours[key], theirs[key])),
          )
        : [];
    if (
      delivery.purpose === "replay" &&
      !intent.etag?.startsWith('"tasks-offline-') &&
      changed.length
    )
      throw conflictError(intent.url, current.etag);
    let changedDocument: boolean;
    if (original && ours && theirs) {
      const target = new TaskItem(`${intent.url}#it`, current.dataset, DataFactory);
      for (const key of Object.keys({ ...original, ...ours }) as (keyof typeof ours)[]) {
        if (key === "modified" || equal(original[key], ours[key])) continue;
        if (
          delivery.purpose === "replay" &&
          !equal(original[key], theirs[key]) &&
          !equal(ours[key], theirs[key])
        )
          throw conflictError(intent.url, current.etag);
        if (
          key === "categoryTypes" ||
          key === "completionOperations" ||
          key === "blockedBy" ||
          key === "relatesTo"
        ) {
          const values = key === "categoryTypes" ? target.types : target[key];
          for (const value of (original[key] ?? []) as string[])
            if (!(ours[key] as string[] | undefined)?.includes(value)) values.delete(value);
          for (const value of (ours[key] ?? []) as string[]) values.add(value);
        } else Reflect.set(target, key, ours[key]);
      }
      changedDocument = !isomorphic(snapshot, [...current.dataset]);
      if (changedDocument) target.modified = ours.modified;
      validateTask(
        taskDetails(intent.url, current.dataset) as NonNullable<ReturnType<typeof taskDetails>>,
      );
    } else {
      const from = new TaskTracker(`${intent.url}#this`, before, DataFactory);
      const to = new TaskTracker(`${intent.url}#this`, after, DataFactory);
      const target = new TaskTracker(`${intent.url}#this`, current.dataset, DataFactory);
      if (!from.isTracker || !to.isTracker || !target.isTracker)
        throw new Error("Invalid Tasks document");
      for (const key of ["title", "description", "position", "color", "archivedAt"] as const) {
        if (equal(from[key], to[key])) continue;
        if (
          delivery.purpose === "replay" &&
          !equal(target[key], from[key]) &&
          !equal(target[key], to[key])
        )
          throw conflictError(intent.url, current.etag);
        Reflect.set(target, key, to[key]);
      }
      for (const kind of ["Section", "Label"] as const) {
        const key = kind === "Section" ? "sections" : "labels";
        for (const category of to[key]) {
          const previous = from[key].find((value) => value.id === category.id);
          if (equal(previous, category)) continue;
          const remote = target[key].find((value) => value.id === category.id);
          if (delivery.purpose === "replay" && !equal(remote, previous) && !equal(remote, category))
            throw conflictError(intent.url, current.etag);
          if (equal(remote, category)) continue;
          if (!previous || !remote) {
            const added = target.defineCategory(
              kind,
              category.name,
              category.position,
              category.color,
            );
            if (added.id !== category.id) throw conflictError(intent.url, current.etag);
          } else {
            const value = node(category.id, current.dataset);
            if (previous.name !== category.name) value.setText(`${NS.RDFS}label`, category.name);
            if (previous.position !== category.position)
              value.setNumber(`${SCHEMA}position`, category.position);
            if (previous.color !== category.color) value.setText(`${SCHEMA}color`, category.color);
          }
          if (kind === "Section" && remote?.wipLimit !== category.wipLimit)
            target.setSectionWipLimit(category.id, category.wipLimit);
        }
        for (const category of from[key]) {
          if (to[key].some((value) => value.id === category.id)) continue;
          const remote = target[key].find((value) => value.id === category.id);
          if (!remote) continue;
          if (delivery.purpose === "replay" && !equal(category, remote))
            throw conflictError(intent.url, current.etag);
          for (const quad of current.dataset.match(DataFactory.namedNode(category.id)))
            current.dataset.delete(quad);
        }
      }
      if (!equal(from.groupMembers, to.groupMembers)) {
        if (this.options.edits) throw new OfflineRefusal(membershipOnline);
        const members = new Set(target.groupMembers);
        for (const member of from.groupMembers)
          if (!to.groupMembers.includes(member)) members.delete(member);
        for (const member of to.groupMembers) members.add(member);
        target.setGroupMembers([...members]);
      }
      changedDocument = !isomorphic(snapshot, [...current.dataset]);
      if (changedDocument) target.modified = to.modified;
    }
    try {
      // An interrupted send may already have committed. Don't write a fresh
      // generation for it. A merged generation cannot authorize replacing or
      // deleting the whole document from the unmerged device copy.
      if (changedDocument) {
        if (!isStrongEtag(current.etag)) throw conflictError(intent.url, current.etag);
        await this.checkInboxWrite(intent.url);
      }
      const result = changedDocument
        ? await this.io.write(intent.url, current.dataset, { etag: current.etag })
        : current;
      if (isomorphic([...after], [...result.dataset])) {
        const local = `"tasks-offline-${intent.revision}"`;
        this.confirm(intent.url, local, result.etag);
        this.options.onConfirm?.(intent.url, local, result.etag);
      }
      return result;
    } catch (error) {
      if (error instanceof Error && "status" in error && error.status === 412)
        throw conflictError(intent.url, null);
      throw error;
    }
  }

  private async ownerOnly(target: string): Promise<boolean> {
    const { storageUrl, webId, fetch, demo } = this.options;
    const { ensurePrivateTasksAccess } = await import("./access");
    const session = { storageUrl, webId, fetch, mode: demo ? "demo" : "solid" };
    return ensurePrivateTasksAccess(session, target, webId);
  }
  /** A cached Inbox may no longer be private by the time a change is delivered.
   * Check the actual write target too, including a new copy with its own policy. */
  private async checkInboxWrite(url: string) {
    if (!this.options.edits) return;
    const inbox = new URL("inbox", this.projects).href;
    const folder = `${inbox}/`;
    if (url !== `${inbox}.ttl` && !isDirectChild(url, folder)) return;
    const targets = url === `${inbox}.ttl` ? [url] : [folder, url];
    for (const target of targets)
      if (!(await this.ownerOnly(target)))
        throw new Error("Couldn’t confirm that your Inbox is private. Check access and try again.");
  }
  private async createOnce(
    url: string,
    dataset: Parameters<RdfIO["write"]>[1],
    phase?: { committed: boolean },
  ) {
    await this.checkInboxWrite(url);
    try {
      return await this.io.write(url, dataset, { create: true }, phase);
    } catch (error) {
      if (!(error instanceof ModelError && error.status === 412)) throw error;
      const current = await this.io.read(url);
      if (!isomorphic([...dataset], [...current.dataset])) throw error;
      return current;
    }
  }
}

/**
 * Offline startup uses the already protected Inbox; it must not provision ACLs without a connection.
 * It is also the Issues-aware store: Issues trackers are read through the same cache, but their
 * writes are never queued (see `TasksOffline.direct`).
 */
export class OfflineTaskStore extends IssuesTaskStore {
  private readonly connected: TaskStore;
  constructor(
    options: ConstructorParameters<typeof IssuesTaskStore>[0],
    readonly online: () => boolean,
    private readonly inOrder?: TasksOffline["ordered"],
    private readonly saved?: Pick<
      TasksOffline,
      "savedMember" | "keepMember" | "connected" | "unread"
    >,
  ) {
    super(options);
    this.connected = new TaskStore({ ...options, fetch: saved?.connected ?? options.fetch });
  }
  override get unread() {
    return this.saved?.unread ?? false;
  }
  protected override async savedMember(url: string, modified: number) {
    return this.saved?.savedMember(url, modified);
  }
  protected override keepMember(url: string, modified: number) {
    return this.saved?.keepMember(url, modified) ?? true;
  }
  /** A move's writes stay ordered across resources if any of them has to queue. */
  protected override ordered() {
    return this.inOrder?.() ?? super.ordered();
  }
  protected override queueTrash(item: StoredTask) {
    return !this.online() || !!item.etag?.startsWith('"tasks-offline-');
  }
  override invalidateTrash() {
    this.connected.invalidateTrash();
  }
  override loadTrash() {
    return this.connected.loadTrash();
  }
  override restoreFromTrash(...args: Parameters<TaskStore["restoreFromTrash"]>) {
    return this.connected.restoreFromTrash(...args);
  }
  override deleteForever(...args: Parameters<TaskStore["deleteForever"]>) {
    return this.connected.deleteForever(...args);
  }
  /** A half-queued delete replays task DELETEs after the UI rolled back; refuse before any write. */
  override async deleteProject(...args: Parameters<TaskStore["deleteProject"]>) {
    if (!this.online()) throw new OfflineRefusal("Reconnect to delete this project");
    return this.connected.deleteProject(...args);
  }
  override async bootstrapInbox(...later: Parameters<TaskStore["bootstrapInbox"]>) {
    if (this.online()) {
      try {
        return await super.bootstrapInbox(...later);
      } catch (error) {
        if (!(error instanceof ModelError && error.status === 0) && !networkError(error))
          throw error;
      }
    }
    return this.readProject(`${this.projects}inbox.ttl`);
  }
}

/** The only reads here are the two versions of the selected conflict. */
export async function reviewTask(
  storageUrl: string,
  url: string,
  body: Uint8Array | null,
  fetch: typeof globalThis.fetch | undefined,
): Promise<EditVersions> {
  const intent = intentSchema.parse(JSON.parse(new TextDecoder().decode(body ?? new Uint8Array())));
  if (!localDocument(storageUrl, url) || url !== intent.url || !url.endsWith(".ttl"))
    throw new Error("Invalid task address");
  const describe = (dataset: Resource["dataset"]) => {
    if (node(url, dataset).iri(`${NS.PROV}wasDerivedFrom`))
      return "A copy of the deleted task for Trash.";
    const task = taskDetails(url, dataset);
    if (task) {
      const due = { due: task.dueDate, allDay: task.allDay };
      return [
        version(task),
        task.description,
        task.priority ? `Priority is ${task.priority}` : "No priority",
        task.assignee && `Assigned to ${task.assignee}`,
        task.recurrence && task.dueDate && humanise(task.recurrence, task.dueDate),
        ...(task.reminders ?? []).map((alarm) => reminderLabel(alarm, due)),
        ...(task.attachments ?? []),
      ]
        .filter(Boolean)
        .join("\n");
    }
    const project = new TaskTracker(`${url}#this`, dataset, DataFactory);
    if (!project.isTracker) throw new Error("Invalid project");
    return [
      project.title,
      project.description,
      project.archivedAt ? "Archived" : "Active",
      project.color,
      ...project.sections.map((row) =>
        row.wipLimit ? `${row.name} (limit ${row.wipLimit})` : row.name,
      ),
      ...project.labels.map((row) => row.name),
    ]
      .filter(Boolean)
      .join("\n");
  };
  const local = intent.after && (await parse(url, intent.after));
  const current = fetch ? await new RdfIO(fetch).read(url).catch(() => undefined) : undefined;
  return {
    ...(local || intent.trashUrl ? {} : { move: true }),
    mine: local
      ? describe(local)
      : intent.trashUrl
        ? "You deleted this task. A copy is in Trash."
        : "The task was moved, but the original could not be removed safely. Keep the original and check both projects.",
    theirs: current && describe(current.dataset),
    etag: current?.etag,
    canCopy: !!local && !!taskDetails(url, local),
  };
}

/** A delivery stays tied to the shell session even after the Tasks page closes. */
export function tasksReplay({
  webId,
  storageUrl,
  fetch,
  outbox,
  mounted,
  edits = true,
  demo = false,
}: {
  webId: string;
  storageUrl: string;
  fetch: typeof globalThis.fetch;
  outbox: Outbox;
  mounted: TasksOffline | undefined;
  edits?: boolean;
  demo?: boolean;
}): ReplayDelegate {
  return (delivery, ctx) => {
    const replay = new TasksOffline({
      webId,
      storageUrl,
      fetch: (input, init) => fetch(input, { ...init, signal: ctx.signal }),
      online: () => true,
      outbox: () => outbox,
      edits,
      demo,
      ...(mounted
        ? {
            onConfirm: mounted.confirm,
            onSettled: mounted.settled,
            baseEtag: mounted.baseEtag,
            onApplied: mounted.markApplied,
            wasApplied: mounted.wasApplied,
            onTrashSkipped: mounted.trashSkipped,
          }
        : { storage: safeStorage(), background: true }),
    });
    return replay.replay(delivery, ctx);
  };
}
