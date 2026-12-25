// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import type { Outbox, OutboxItem } from "@jeswr/suite-sdk/offline";
import type { ChatClient, Message } from "../lib/client";
import { classifyChatError } from "../lib/client/errors";
import { ChatModelError, messageSubject, roomContainer } from "../lib/model";
import { DAY_DOCUMENT, landedAs } from "../lib/timeline";
import { ChatLocalState } from "./local-state";

const TAG = "chat.message.v1";
/** The guard tag on every queued Chat message. */
export const CHAT_MESSAGE_TAG = TAG;
/**
 * Chat's own solid-offline queue for one account: the shell's queue and sync sheet never see its
 * records, and each (WebID, storage) pair gets its own database, channel and replay lock (the
 * SDK adds the WebID), so a session on another storage never sees or fails this one's rows. The
 * storage is hashed (53-bit cyrb53) to fit the SDK's namespace alphabet; a collision could only
 * share a database, and every intent also carries its exact storage URL, which `decode` checks.
 */
export function chatOutboxNamespace(storageUrl: string): string {
  return hashNamespace(canonicalStorage(storageUrl));
}
/**
 * One spelling per storage root (host case, a default port, an empty path), so a profile that
 * presents the same root differently between sessions still finds its queue (D8).
 */
export function canonicalStorage(storageUrl: string): string {
  try {
    return new URL(storageUrl).href;
  } catch {
    return storageUrl;
  }
}
/**
 * The namespace this storage's queue had before roots were canonicalised (the hash of the exact
 * string), when it differs from today's: rows queued there are moved over once.
 */
export function formerChatOutboxNamespace(storageUrl: string): string | undefined {
  const former = hashNamespace(storageUrl);
  return former === chatOutboxNamespace(storageUrl) ? undefined : former;
}
/**
 * The per-WebID lock the one-time moves into the queue (legacy localStorage copies, the former
 * namespace) run under. Discarding unsent Chat takes it too, so a move in another tab cannot
 * write a row back after the discard read past it (review r8 L3).
 */
export const chatMigrateLock = (webId: string) => `solid-suite:chat-migrate:${webId}`;
/** This tab's mark on the localStorage copies of rows it sends directly (sst-5c53). */
const TAB = crypto.randomUUID();
const DIRECT_LOCK = "solid-suite:chat-direct:";
/** Whether this tab holds (or has asked for) its direct-send lock. */
let holdingDirectLock = false;
const webLocks = () =>
  typeof navigator !== "undefined" && typeof navigator.locks?.query === "function"
    ? navigator.locks
    : undefined;
/**
 * Hold a Web Lock named after this tab for as long as the tab lives, so another tab can tell that
 * the tab which wrote a copy may still be sending it. False without Web Locks: copies then carry
 * no mark and any tab may import them, as before.
 */
function holdDirectLock(): boolean {
  const locks = webLocks();
  if (!locks) return false;
  if (!holdingDirectLock) {
    holdingDirectLock = true;
    locks
      .request(`${DIRECT_LOCK}${TAB}`, () => new Promise<never>(() => {}))
      .catch(() => {
        holdingDirectLock = false;
      });
  }
  return true;
}
/** A stored copy's local id; undefined for a corrupt value. */
const localIdOf = (value: unknown) => (value as { localId?: unknown } | null | undefined)?.localId;
/**
 * Other tabs that are open and may be sending rows directly; empty when that is unknown. A lock
 * still pending counts too: holdDirectLock marks copies as soon as it requests the lock.
 */
async function liveDirectTabs(): Promise<Set<string>> {
  const tabs = new Set<string>();
  try {
    const { held = [], pending = [] } = (await webLocks()?.query()) ?? {};
    for (const { name } of [...held, ...pending])
      if (name?.startsWith(DIRECT_LOCK) && name !== `${DIRECT_LOCK}${TAB}`)
        tabs.add(name.slice(DIRECT_LOCK.length));
  } catch {
    /* Unknown: every copy is treated as abandoned, as without Web Locks. */
  }
  return tabs;
}
function hashNamespace(storageUrl: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < storageUrl.length; i++) {
    const code = storageUrl.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  const hash = (4294967296 * (2097151 & b) + (a >>> 0)).toString(16).padStart(14, "0");
  return `chat-${hash}`;
}
export interface Outgoing extends Message {
  status?: "sending" | "failed" | undefined;
  localId: string;
  at: Date;
  room: string;
  draft: string;
  queueId?: string | undefined;
  /**
   * For a room outside the user's storage, so never queued: a failure fails the row, and after a
   * reload only the person's Retry sends it.
   */
  unsaved?: true | undefined;
  /** An `unsaved` row whose text this device keeps until it is sent or discarded. */
  kept?: true | undefined;
  /** Failed because it was written over a day ago and waits for the user's Retry (#601 F7). */
  stale?: true | undefined;
}
export interface SendDetails {
  /** When it was written: now, unless two messages sent together have to keep their order. */
  at?: Date;
  /** Passed on from another conversation (see `ChatMessage.forwarded`). */
  forwarded?: boolean;
}
export interface ChatOutboxConnection {
  outbox: Outbox;
  storage(): Promise<StorageClient>;
  /** The queue under this storage's former namespace, if it has one (D8). */
  former?(): Outbox | undefined;
}
const isDuplicate = (error: unknown): error is ChatModelError =>
  error instanceof ChatModelError && error.code === "duplicate";
/**
 * The message a resend that reported a duplicate refers to. A v2 room stores it in the sender's
 * member container, so the stored ID (not the room-level intent ID) is the one the timeline holds.
 */
const duplicateOf = (item: Outgoing, error: ChatModelError): Message => ({
  ...item,
  id: error.subject ?? item.id,
});
/** The SDK's rejection of a destination it can never replay (enqueue's `describeRequest`). */
const invalidDestination = (error: unknown) =>
  error instanceof TypeError ||
  (error instanceof StorageError && (error.code === "scope" || error.code === "bad-request"));
/**
 * A message written longer ago than this is not delivered by itself (#601 F7): the room's members
 * or access may have changed since, so it fails with Retry, and Retry is the confirmation.
 */
export const STALE_INTENT_MS = 24 * 60 * 60 * 1000;
const stale = (item: Outgoing, now = Date.now()) => now - item.at.getTime() > STALE_INTENT_MS;
/** How often rows waiting on an unusable session check whether it is usable again. */
const SESSION_POLL_MS = 2000;
/**
 * A failure that may pass on its own (a fetch error, 429 or 5xx) still shows Retry at once, and
 * is also retried automatically after 2, 4, 8 and 16 seconds (#601 F9). Other failures (a 4xx,
 * a refused write) wait for the person.
 */
export const AUTO_RETRY_DELAYS_MS = [2000, 4000, 8000, 16000] as const;
/** The longest wait a server's Retry-After may ask of an automatic retry. */
export const MAX_RETRY_AFTER_MS = 60_000;
/**
 * A failure that may pass on its own: a lost connection, 429 or 5xx, including a storage
 * discovery that could not reach the pod (a retryable storage error, review L5).
 */
const transient = (error: unknown) =>
  (error instanceof StorageError && error.retryable) || classifyChatError(error) === "unreachable";
/** How long a 429 or 503 asked the client to wait (Retry-After), capped; 0 when it did not. */
const retryAfter = (error: unknown) =>
  error instanceof StorageError && error.retryAfterMs !== null
    ? Math.min(Math.max(error.retryAfterMs, 0), MAX_RETRY_AFTER_MS)
    : 0;
const documentOf = (item: Outgoing) => item.id.split("#", 1)[0] ?? item.id;
/** The client options that deliver an entry under its own ID and time, in its thread. */
const sendOptions = (item: Outgoing) => ({
  id: item.localId,
  at: item.at,
  ...(item.inReplyTo !== undefined ? { inReplyTo: item.inReplyTo } : {}),
  ...(item.forwarded ? { forwarded: item.forwarded } : {}),
});
/**
 * Chat presentation and delivery policy over the SDK's durable, cross-tab queue. Without a
 * working IndexedDB (no factory, or one that cannot open) rows are held in memory and sent
 * directly, as before the queue moved to the SDK.
 */
export class ChatOutbox {
  private entries: Outgoing[] = [];
  private listeners = new Set<() => void>();
  /** The durable queue, only while it is open and usable. */
  private connection: ChatOutboxConnection | undefined;
  private revision = 0;
  private removing = new Set<string>();
  private enqueuing = new Map<string, Promise<unknown>>();
  /** Decoded intents by queue item ID; an intent's bytes never change. */
  private intents = new Map<string, Outgoing>();
  /** Queue item IDs whose stored bytes are not a chat intent: never read again. */
  private undecodable = new Set<string>();
  private storages = new WeakMap<ChatOutboxConnection, Promise<StorageClient>>();
  /** Storage discovery failed while online: waiting rows show Retry until it succeeds. */
  private unreachable = false;
  private flushing: Promise<void> | undefined;
  /** In-flight direct sends, and the entries that are delivered directly (not queued). */
  private direct = new Set<string>();
  private local = new Set<string>();
  /** The tail of the direct sends to each day document: one read-modify-write at a time. */
  private lanes = new Map<string, Promise<void>>();
  /** In-memory rows whose legacy localStorage copy is kept until they are sent or discarded. */
  private legacy = new Set<string>();
  /** Intent IDs delivered under another stored ID (v2 rooms) whose record is not yet pruned. */
  private settled = new Set<string>();
  /** Replay failed while online (say, IndexedDB writes keep failing): rows show Retry. */
  private stalled = false;
  /** A flush was requested during a pass: run another once it ends. */
  private again = false;
  /** A send was cut short by a session rebuild: it stays pending and a later pass resumes it. */
  private interrupted = false;
  /** Direct sends interrupted by a session rebuild, to resume once their turn has ended. */
  private resend = new Set<string>();
  /** Checks for a usable session while rows wait; no replay runs until it is. */
  private waker: ReturnType<typeof setTimeout> | undefined;
  /** Intent IDs the user chose to send although they were written over a day ago. */
  private confirmed = new Set<string>();
  /** True once the queue was disconnected (or before it first connects): no timer may be armed. */
  private closed = true;
  /** Rows that failed transiently, for the automatic retry; and that retry's timer and count. */
  private transientFailures = new Set<string>();
  private retrier: ReturnType<typeof setTimeout> | undefined;
  private autoRetries = 0;
  ready: Promise<void> = Promise.resolve();
  constructor(
    private client: Pick<ChatClient, "send" | "webId" | "storageUrl">,
    private online: () => boolean,
    private open: () => ChatOutboxConnection,
    private onSaved?: (message: Message) => void,
    /**
     * False once the account was switched or signed out, possibly before React retires this
     * queue (the session's fetch then throws). Fences delivery as the shell's `outboxTransport`
     * does: a send that fails then is not the message's fault, so it stays pending.
     */
    private active: () => boolean = () => true,
    /**
     * The identity of the current session. A send that fails after it changed (a same-account
     * rebuild) was cut short by the rebuild, not refused: it stays pending.
     */
    private session: () => unknown = () => undefined,
    /**
     * A waiting or failed row left the queue without this tab delivering or discarding it:
     * another tab did. The timeline should be read again, since this tab has no copy of the
     * message that was sent (#601 F8).
     */
    private onPeerSettled?: () => void,
  ) {}
  snapshot = (): Outgoing[] => this.entries;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  private update(entries: Outgoing[]) {
    this.entries = entries;
    for (const listener of this.listeners) listener();
  }
  private patch(id: string, change: (entry: Outgoing) => Outgoing) {
    if (this.entries.some((entry) => entry.id === id))
      this.update(this.entries.map((entry) => (entry.id === id ? change(entry) : entry)));
  }
  private outgoing(
    room: string,
    draft: string,
    localId: string,
    at: Date,
    inReplyTo?: string,
  ): Outgoing {
    return {
      ...(inReplyTo !== undefined ? { inReplyTo } : {}),
      id: messageSubject(room, at, localId),
      localId,
      at,
      room,
      draft,
      content: draft,
      author: this.client.webId,
      published: at.toISOString(),
      mediaType: "text/plain",
      updated: undefined,
      tombstone: false,
      deleted: false,
      edited: false,
      reactions: [],
      status: "sending",
    };
  }
  private decode(body: Uint8Array | null, url: string): Outgoing {
    const value = JSON.parse(new TextDecoder().decode(body ?? new Uint8Array()));
    if (
      value?.webId !== this.client.webId ||
      typeof value.storageUrl !== "string" ||
      canonicalStorage(value.storageUrl) !== canonicalStorage(this.client.storageUrl) ||
      typeof value.room !== "string" ||
      typeof value.draft !== "string" ||
      typeof value.localId !== "string" ||
      typeof value.at !== "string" ||
      (value.inReplyTo !== undefined && typeof value.inReplyTo !== "string")
    )
      throw new TypeError("Invalid chat intent");
    const item = this.outgoing(
      value.room,
      value.draft,
      value.localId,
      new Date(value.at),
      value.inReplyTo,
    );
    if (value.forwarded === true) item.forwarded = true;
    if (item.id.split("#")[0] !== url) throw new TypeError("Chat intent destination mismatch");
    return item;
  }
  private queued(connection: ChatOutboxConnection): OutboxItem[] {
    return connection.outbox.pending().filter((item) => item.guard?.tag === TAG);
  }
  /** Read each intent's body once; a read failure is retried on the next refresh. */
  private async intent(
    connection: ChatOutboxConnection,
    item: OutboxItem,
  ): Promise<Outgoing | undefined> {
    const known = this.intents.get(item.id);
    if (known || this.undecodable.has(item.id)) return known;
    let body: Uint8Array | null;
    try {
      body = await connection.outbox.localBody(item.id);
    } catch {
      return undefined;
    }
    try {
      const decoded = this.decode(body, item.url);
      this.intents.set(item.id, decoded);
      return decoded;
    } catch {
      // The bytes never change, so the answer never does: remember it instead of opening a
      // transaction for this record on every refresh.
      this.undecodable.add(item.id);
      return undefined;
    }
  }
  /** Entries this tab could replay now: waiting or left mid-send, and not blocked. */
  private deliverable(connection: ChatOutboxConnection): boolean {
    return this.queued(connection).some(
      (item) => (item.status === "waiting" || item.status === "replaying") && !item.blocked,
    );
  }
  /** Replay progress marker: a pass that changes nothing (say, held behind a conflict) stops. */
  private progress(connection: ChatOutboxConnection): string {
    return JSON.stringify(this.queued(connection).map((item) => [item.id, item.status]));
  }
  private async refresh(connection: ChatOutboxConnection) {
    if (this.connection !== connection) return;
    const revision = ++this.revision;
    const pending = this.queued(connection);
    const entries = await Promise.all(
      pending.map(async (item) => {
        const entry = await this.intent(connection, item);
        if (!entry) return undefined;
        const failed =
          item.status === "failed" ||
          item.status === "conflict" ||
          this.unreachable ||
          this.stalled;
        return {
          ...entry,
          queueId: item.id,
          status: failed ? "failed" : "sending",
          ...(failed && this.unconfirmed(entry) ? { stale: true } : {}),
        } as Outgoing;
      }),
    );
    if (this.connection !== connection || revision !== this.revision) return;
    const live = new Set(pending.map((item) => item.id));
    for (const id of this.intents.keys()) if (!live.has(id)) this.intents.delete(id);
    for (const id of this.undecodable) if (!live.has(id)) this.undecodable.delete(id);
    const decoded = new Set(entries.map((entry) => entry?.id));
    for (const id of this.settled) if (!decoded.has(id)) this.settled.delete(id);
    const settledElsewhere = this.entries.some(
      (entry) =>
        entry.queueId !== undefined &&
        entry.status !== undefined &&
        !live.has(entry.queueId) &&
        !this.removing.has(entry.id),
    );
    const kept = this.entries.filter((entry) => !entry.queueId || !entry.status);
    const byId = new Map(kept.map((entry) => [entry.id, entry]));
    for (const entry of entries)
      if (
        entry &&
        !this.removing.has(entry.id) &&
        !this.settled.has(entry.id) &&
        (!byId.has(entry.id) || byId.get(entry.id)?.status !== undefined)
      )
        byId.set(entry.id, entry);
    this.update([...byId.values()]);
    if (settledElsewhere) this.onPeerSettled?.();
  }
  /** Written over a day ago and not yet confirmed with Retry: never delivered by itself. */
  private unconfirmed(item: Outgoing): boolean {
    return stale(item) && !this.confirmed.has(item.id);
  }
  /** Refuse an unconfirmed old message; the row fails and shows Retry, which confirms it. */
  private assertFresh(item: Outgoing): void {
    if (this.unconfirmed(item))
      throw new Error("Written over a day ago: the room may have changed. Retry to send it.");
  }
  /**
   * Whether solid-offline can replay this entry: it replays only within the user's storage, the
   * canonical scope check storage-client's `isWithinStorage` applies. Anything else (a room on
   * another pod, joined from an invite link) would be stored but never deliverable.
   */
  private queueable(item: Outgoing): boolean {
    const url = documentOf(item);
    // Fails closed: an unusable storage URL sends directly rather than queuing.
    return isWithinPodScope(this.client.storageUrl, url) && new URL(url).href === url;
  }
  private enqueue(connection: ChatOutboxConnection, item: Outgoing): Promise<OutboxItem> {
    return connection.outbox.enqueue({
      op: "write",
      url: documentOf(item),
      body: JSON.stringify({
        webId: this.client.webId,
        storageUrl: this.client.storageUrl,
        room: item.room,
        draft: item.draft,
        localId: item.localId,
        at: item.at.toISOString(),
        ...(item.inReplyTo !== undefined ? { inReplyTo: item.inReplyTo } : {}),
        ...(item.forwarded ? { forwarded: item.forwarded } : {}),
      }),
      contentType: "application/vnd.solid-suite.chat-intent+json",
      label: "Send chat message",
      guard: { tag: TAG },
      initialStatus: item.status === "failed" ? "failed" : "waiting",
    });
  }
  /**
   * The valid legacy entries of one room's localStorage envelope; corrupt ones are skipped.
   * `others` are open tabs that send rows directly: a copy one of them wrote is theirs to send
   * and to drop, so it is returned under `theirs` and never imported or sent here (sst-5c53).
   */
  private legacyEntries(local: ChatLocalState, room: string, others = new Set<string>()) {
    const stored = local.read("outbox", room);
    const entries: { value: { localId: string; status: string }; item: Outgoing }[] = [];
    const theirs: unknown[] = [];
    for (const value of Array.isArray(stored) ? stored : []) {
      if (typeof value?.tab === "string" && others.has(value.tab)) {
        theirs.push(value);
        continue;
      }
      try {
        const item = this.decode(
          new TextEncoder().encode(
            JSON.stringify({
              ...value,
              webId: this.client.webId,
              storageUrl: this.client.storageUrl,
              room,
            }),
          ),
          documentOf(this.outgoing(room, "", String(value.localId), new Date(value.at))),
        );
        if (["sending", "failed"].includes(value.status)) {
          item.status = value.status;
          entries.push({ value, item });
        }
      } catch {
        // Corrupt: dropped, and must not block the rest or hydration.
      }
    }
    return { entries, theirs };
  }
  /**
   * Keep a copy of a row that is sent directly (no usable queue, or a failed enqueue) in the
   * legacy localStorage envelope, so it survives Chat unmounting or a
   * reload (int12 delta D7): the next mount imports or holds it like any legacy row. The copy goes
   * once the row is sent or discarded; without storage the row still lives in memory.
   */
  private keepLocally(item: Outgoing): boolean {
    const local = new ChatLocalState(this.client.webId);
    const stored = local.read("outbox", item.room);
    const rest = (Array.isArray(stored) ? stored : []).filter(
      (value) => value?.localId !== item.localId,
    );
    const value = {
      localId: item.localId,
      at: item.at.toISOString(),
      draft: item.draft,
      status: "sending",
      ...(item.inReplyTo !== undefined ? { inReplyTo: item.inReplyTo } : {}),
      ...(item.forwarded ? { forwarded: item.forwarded } : {}),
      // Another tab leaves the copy alone while this tab is open (sst-5c53).
      ...(holdDirectLock() ? { tab: TAB } : {}),
    };
    if (!local.write("outbox", item.room, [...rest, value])) return false;
    this.legacy.add(item.id);
    return true;
  }
  /**
   * Show a legacy entry that only lives in memory; its localStorage copy goes once it is sent. One
   * for a room outside the storage is shown as not sent: only the person's Retry sends it.
   */
  private hold(item: Outgoing) {
    if (!this.queueable(item))
      Object.assign(item, {
        status: "failed",
        unsaved: true,
        kept: true,
        ...(this.unconfirmed(item) && { stale: true }),
      });
    this.legacy.add(item.id);
    this.local.add(item.id);
    if (!this.entries.some((entry) => entry.id === item.id)) this.update([...this.entries, item]);
  }
  /**
   * Without a durable queue (no IndexedDB), legacy localStorage entries are still shown and sent
   * from memory; each leaves localStorage only once delivered or discarded.
   */
  private holdLegacy(): Promise<void> | undefined {
    const local = new ChatLocalState(this.client.webId);
    const hold = (others?: Set<string>) => {
      for (const room of local.pendingRooms())
        for (const { item } of this.legacyEntries(local, room, others).entries) this.hold(item);
    };
    // Without Web Locks no copy carries a live mark: hold everything at once, as before.
    if (!webLocks()) return void hold();
    return liveDirectTabs().then(hold);
  }
  /** One-time import only: localStorage no longer participates in live queue state. */
  private async migrate(connection: ChatOutboxConnection) {
    const local = new ChatLocalState(this.client.webId);
    const run = async () => {
      const others = await liveDirectTabs();
      for (const room of local.pendingRooms()) {
        const snapshot = local.read("outbox", room);
        const before = new Set((Array.isArray(snapshot) ? snapshot : []).map(localIdOf));
        const { entries, theirs } = this.legacyEntries(local, room, others);
        // Copies another open tab may still be sending directly stay for that tab (sst-5c53).
        const kept: unknown[] = [...theirs];
        for (const { value, item } of entries) {
          // This tab already sends the row directly (it was sent before the queue connected):
          // importing its copy would send it twice. The copy stays until that send settles.
          if (this.local.has(item.id)) {
            kept.push(value);
            continue;
          }
          try {
            if (!this.queueable(item)) throw new Error("Not replayable from the queue");
            await this.enqueue(connection, item);
          } catch (error) {
            if (invalidDestination(error)) continue;
            // A room outside the storage, or a storage failure (quota, a write error): keep
            // the legacy copy and show the entry so it can still be sent.
            kept.push(value);
            this.hold(item);
          }
        }
        // Processed, including invalid envelopes and non-array values: never re-read. Written
        // from a fresh read, not the snapshot: during the awaits above another tab (or this one)
        // may have removed a copy it sent, which must not come back, or added one, which must
        // not be lost. Copies that were already stored stay only if this pass kept them.
        const keep = new Set(kept.map(localIdOf));
        const now = local.read("outbox", room);
        const result = (Array.isArray(now) ? now : []).filter(
          (value) => keep.has(localIdOf(value)) || !before.has(localIdOf(value)),
        );
        if (result.length) local.write("outbox", room, result);
        else local.removeOutbox(room);
      }
      await this.adopt(connection);
    };
    if (typeof navigator !== "undefined" && navigator.locks)
      await navigator.locks.request(chatMigrateLock(this.client.webId), run);
    else await run();
  }
  /**
   * Move rows queued under this storage's former namespace into the queue (D8). A row that
   * cannot be queued here stays there for the next mount; an undecodable one is dropped.
   */
  private async adopt(connection: ChatOutboxConnection) {
    let former: Outbox | undefined;
    try {
      former = connection.former?.();
      if (!former) return;
      await former.ready;
      for (const item of former.pending()) {
        if (item.guard?.tag !== TAG) continue;
        // A read that fails may pass: the row stays for the next mount (review L4). A read
        // that succeeds and finds no body, or a body that is not a chat intent, never changes
        // (nothing writes to the former queue any more): that row is dropped (#872 F4).
        let body: Uint8Array | null;
        try {
          body = await former.localBody(item.id);
        } catch {
          continue;
        }
        let intent: Outgoing;
        try {
          if (body === null) throw new TypeError("No chat intent body");
          intent = this.decode(body, item.url);
        } catch {
          await former.discard(item.id);
          continue;
        }
        if (item.status !== "waiting" && item.status !== "replaying") intent.status = "failed";
        try {
          await this.enqueue(connection, intent);
        } catch {
          continue;
        }
        await former.discard(item.id);
      }
    } catch {
      /* A former queue that cannot open or be read is tried again on the next mount. */
    } finally {
      former?.close();
    }
  }
  /** One pod client per connection; a failed discovery is retried by the next delivery. */
  private async storage(connection: ChatOutboxConnection): Promise<StorageClient> {
    let pending = this.storages.get(connection);
    if (!pending) {
      pending = Promise.resolve().then(() => connection.storage());
      this.storages.set(connection, pending);
    }
    try {
      const storage = await pending;
      this.setUnreachable(connection, false);
      return storage;
    } catch (error) {
      this.storages.delete(connection);
      if (this.online() && this.active()) {
        this.setUnreachable(connection, true);
        if (transient(error)) this.retryLater(error);
      }
      throw error;
    }
  }
  private setUnreachable(connection: ChatOutboxConnection, value: boolean) {
    if (this.unreachable === value) return;
    this.unreachable = value;
    void this.refresh(connection);
  }
  /** Drop the legacy localStorage copy of a row that was sent or discarded. */
  private forget(item: Outgoing) {
    if (!this.legacy.delete(item.id)) return;
    const local = new ChatLocalState(this.client.webId);
    const stored = local.read("outbox", item.room);
    const rest = (Array.isArray(stored) ? stored : []).filter(
      (value) => value?.localId !== item.localId,
    );
    if (rest.length) local.write("outbox", item.room, rest);
    else local.removeOutbox(item.room);
  }
  private delivered(item: Outgoing, message: Message) {
    this.forget(item);
    this.transientFailures.delete(item.id);
    this.autoRetries = 0;
    // A record the SDK could not drop is replayed again and reports the same duplicate: the
    // message was already announced once.
    const announced = this.settled.has(item.id);
    if (message.id !== item.id) this.settled.add(item.id);
    if (!announced) this.onSaved?.(message);
    this.patch(item.id, (entry) => ({
      ...entry,
      ...message,
      room: item.room,
      status: undefined,
    }));
  }
  /**
   * In-memory delivery when the durable queue is unavailable for this entry. Sends to one day
   * document run one at a time, as replay does, so quick sends never race on one ETag.
   */
  private async deliver(item: Outgoing): Promise<void> {
    this.local.add(item.id);
    if (this.direct.has(item.id)) return;
    this.direct.add(item.id);
    this.patch(item.id, (entry) => ({ ...entry, status: "sending", stale: undefined }));
    const document = documentOf(item);
    const turn = (this.lanes.get(document) ?? Promise.resolve()).then(() => this.attempt(item));
    this.lanes.set(document, turn);
    try {
      await turn;
    } finally {
      this.direct.delete(item.id);
      if (this.lanes.get(document) === turn) this.lanes.delete(document);
    }
    if (this.resend.delete(item.id)) void this.flush();
  }
  /** A direct send or retry: a row left waiting on an unusable session gets the resume timer. */
  private async deliverDirect(item: Outgoing): Promise<void> {
    await this.deliver(item);
    this.waitForSession();
  }
  private async attempt(item: Outgoing): Promise<void> {
    // Discarded while waiting for its turn: never post it.
    if (!this.entries.some((entry) => entry.id === item.id)) return;
    const started = this.session();
    try {
      // The same fence as the queued path: never call a client while the account is unusable.
      // (The provider is keyed by account, so `client` cannot be another account's; this does
      // not rely on that.)
      if (!this.active()) throw new Error("The session is not active");
      this.assertFresh(item);
      let message: Message = item;
      try {
        message = await this.client.send(item.room, item.draft, sendOptions(item));
      } catch (error) {
        if (!isDuplicate(error)) {
          if (this.session() !== started) {
            // Cut short by a session rebuild: stays pending, resumed once this turn has ended.
            this.resend.add(item.id);
            this.patch(item.id, (entry) => ({ ...entry, status: "sending" }));
            return;
          }
          throw error;
        }
        message = duplicateOf(item, error);
      }
      this.delivered(item, message);
    } catch (error) {
      // Offline rows wait for reconnection, unless nothing would keep them over a reload; any
      // failure while online offers Retry and Discard.
      const online = this.online() && this.active();
      this.patch(item.id, (entry) => {
        const failed = online || entry.unsaved;
        return {
          ...entry,
          status: failed ? "failed" : "sending",
          stale: failed && this.unconfirmed(entry) ? true : undefined,
        };
      });
      if (online && transient(error)) this.failedTransiently(item.id, error);
    }
  }
  /** Open storage and register the delegate only after React commits. */
  connect = (): (() => void) => {
    const close = (): void => {
      this.closed = true;
      this.stopWaiting();
    };
    this.intents.clear();
    this.unreachable = false;
    this.stalled = false;
    let connection: ChatOutboxConnection;
    try {
      connection = this.open();
    } catch {
      // No IndexedDB (blocked site data, some embedded webviews): deliver directly.
      this.connection = undefined;
      this.closed = false;
      this.ready = Promise.resolve(this.holdLegacy());
      return close;
    }
    if (connection.outbox.webId !== this.client.webId) {
      connection.outbox.close();
      throw new Error("Chat outbox identity mismatch");
    }
    // Only a queue that connected is open: a refused one returns no cleanup to clear a timer.
    this.closed = false;
    this.connection = connection;
    const chatRoot = `${roomContainer(this.client.storageUrl)}chat/`;
    const stops = [
      connection.outbox.registerGuardPolicy(
        TAG,
        ({ url }) => url.startsWith(chatRoot) && DAY_DOCUMENT.test(url),
      ),
      connection.outbox.on("change", () => {
        // Also picks up entries another tab returned to waiting or left mid-send on close.
        void this.refresh(connection).then(() => this.kick());
      }),
      connection.outbox.registerDelegate(TAG, async (delivery, { signal }) => {
        signal.throwIfAborted();
        if (delivery.op !== "write" || delivery.purpose !== "replay")
          throw new TypeError("Invalid chat delivery");
        const item = this.decode(delivery.body, delivery.url);
        const network = () => new StorageError("network", { url: delivery.url, method: "PATCH" });
        const fenced = () => !this.online() || !this.active() || this.connection !== connection;
        if (fenced()) throw network();
        this.assertFresh(item);
        const started = this.session();
        let message: Message = item;
        try {
          // The queue moves on at the deadline: a send that outlived it could post a message the
          // person has since discarded.
          message = await this.client.send(item.room, item.draft, { ...sendOptions(item), signal });
        } catch (error) {
          if (!isDuplicate(error)) {
            // Offline, or the account left (or this queue was retired) mid-replay: the SDK keeps
            // the entry waiting. Otherwise every failure (5xx, 429 and fetch errors included)
            // fails the row so Retry and Discard show; transient ones are also retried later.
            if (signal.aborted || fenced()) throw network();
            if (this.session() !== started) {
              this.interrupted = true;
              throw network();
            }
            if (transient(error)) this.failedTransiently(item.id, error);
            throw new Error(error instanceof Error ? error.message : "Couldn't send the message");
          }
          message = duplicateOf(item, error);
        }
        if (this.connection === connection) this.delivered(item, message);
      }),
    ];
    let open = true;
    const disconnect = () => {
      if (!open) return;
      open = false;
      for (const stop of stops) stop();
      this.stopWaiting();
      if (this.connection === connection) this.connection = undefined;
      connection.outbox.close();
    };
    this.ready = connection.outbox.ready.then(
      async () => {
        if (this.connection !== connection) return;
        await this.migrate(connection).catch(() => undefined);
        await this.refresh(connection);
      },
      () => {
        // IndexedDB exists but cannot open: keep Chat usable by sending directly.
        if (this.connection !== connection) return;
        disconnect();
        const held = this.holdLegacy();
        for (const entry of this.entries) this.local.add(entry.id);
        this.update(this.entries.map((entry) => ({ ...entry, queueId: undefined })));
        return held;
      },
    );
    void this.ready.then(() => this.flush());
    // Unmount closes the queue even when the open-failure path already disconnected it.
    return () => {
      close();
      disconnect();
    };
  };
  /** Flush again after a completed pass, or on change, while this tab has work it could send. */
  private kick() {
    const connection = this.connection;
    if (!connection || this.flushing) return;
    // A row that arrived (or was retried) while the session is unusable resumes once it is.
    if (!this.active()) return this.waitForSession();
    if (!this.unreachable && this.online() && this.deliverable(connection)) void this.flush();
  }
  /** Queue a message; `inReplyTo` makes it a reply in that message's thread. */
  send = async (
    room: string,
    draft: string,
    inReplyTo?: string,
    { at = new Date(), forwarded = false }: SendDetails = {},
  ): Promise<void> => {
    const item = this.outgoing(room, draft, crypto.randomUUID(), at, inReplyTo);
    if (forwarded) item.forwarded = true;
    // Never enqueued: solid-offline could store it but never replay it (the SDK scope check).
    if (!this.queueable(item)) {
      item.unsaved = true;
      // Before anything else: the composer has let go of the text already.
      if (this.keepLocally(item)) item.kept = true;
      this.update([...this.entries, item]);
      return this.deliverDirect(item);
    }
    this.update([...this.entries, item]);
    await this.ready;
    const connection = this.connection;
    if (!connection) {
      this.keepLocally(item);
      return this.deliverDirect(item);
    }
    let queued: OutboxItem;
    try {
      const enqueue = this.enqueue(connection, item);
      this.enqueuing.set(
        item.id,
        enqueue.catch(() => undefined),
      );
      queued = await enqueue.finally(() => this.enqueuing.delete(item.id));
    } catch {
      // A quota or storage error after opening: this entry is sent directly instead.
      this.keepLocally(item);
      return this.deliverDirect(item);
    }
    this.patch(item.id, (entry) => ({ ...entry, queueId: queued.id }));
    await this.refresh(connection);
    await this.flush();
  };
  /**
   * One pass at a time. A request that arrives during a pass (a rebuilt session's flush, say)
   * is not lost: another pass runs once this one ends, and after a pass a rebuild cut short.
   */
  flush = (): Promise<void> => {
    if (this.flushing) {
      this.again = true;
      return this.flushing;
    }
    this.flushing = (async () => {
      let progressed = false;
      try {
        do {
          this.again = false;
          this.interrupted = false;
          progressed = await this.flushOnce();
          if (this.interrupted && this.active()) this.again = true;
        } while (this.again);
      } finally {
        this.flushing = undefined;
      }
      if (progressed) this.kick();
      this.waitForSession();
    })();
    return this.flushing;
  };
  /**
   * While the session is unusable nothing replays: rows wait, and a timer checks (without any
   * request) whether it is usable again, so the rows are retried exactly then.
   */
  private waitForSession() {
    if (
      this.closed ||
      this.waker ||
      this.active() ||
      !this.entries.some((entry) => entry.status === "sending")
    )
      return;
    this.waker = setTimeout(() => {
      this.waker = undefined;
      if (this.closed) return;
      if (this.active()) void this.flush();
      else this.waitForSession();
    }, SESSION_POLL_MS);
  }
  private stopWaiting() {
    clearTimeout(this.waker);
    this.waker = undefined;
    clearTimeout(this.retrier);
    this.retrier = undefined;
  }
  private failedTransiently(id: string, error: unknown) {
    this.transientFailures.add(id);
    this.retryLater(error);
  }
  /**
   * Arm the next automatic retry, unless one is armed or every delay was spent (#601 F9). It
   * waits at least as long as the server's Retry-After asked, up to a minute (review L5).
   */
  private retryLater(error: unknown) {
    if (this.closed || this.retrier || this.autoRetries >= AUTO_RETRY_DELAYS_MS.length) return;
    this.retrier = setTimeout(
      () => {
        this.retrier = undefined;
        if (!this.closed) void this.autoRetry();
      },
      Math.max(AUTO_RETRY_DELAYS_MS[this.autoRetries++] as number, retryAfter(error)),
    );
  }
  /** Resume a failed discovery and waiting rows, then retry each row that failed transiently. */
  private async autoRetry() {
    await this.flush();
    for (const id of [...this.transientFailures]) {
      this.transientFailures.delete(id);
      if (this.entries.some((entry) => entry.id === id && entry.status === "failed"))
        await this.retryRow(id);
    }
  }
  /** True only after a replay pass that changed the queue, so failures and holds never spin. */
  private async flushOnce(): Promise<boolean> {
    await this.ready;
    if (!this.online() || !this.active()) return false;
    const direct = this.entries.filter(
      (entry) => entry.status === "sending" && this.local.has(entry.id),
    );
    await Promise.all(direct.map((entry) => this.deliver(entry)));
    const connection = this.connection;
    if (!connection || !this.deliverable(connection)) return false;
    const before = this.progress(connection);
    const storage = await this.storage(connection).catch(() => undefined);
    // Durable entries stay for the next trigger.
    if (!storage || !(await this.replay(connection, storage))) return false;
    await this.refresh(connection);
    return this.progress(connection) !== before;
  }
  /** Replay, showing queued rows as failed while it keeps failing online. */
  private async replay(connection: ChatOutboxConnection, storage: StorageClient): Promise<boolean> {
    let replayed = true;
    try {
      await connection.outbox.replay(storage);
    } catch {
      replayed = false;
    }
    // Offline, the rows keep waiting for reconnection as before.
    const stalled = !replayed && this.online() && this.active();
    if (this.stalled !== stalled) {
      this.stalled = stalled;
      await this.refresh(connection);
    }
    return replayed;
  }
  /** The person's Retry: automatic retries start over for later transient failures. */
  retry = (id: string): Promise<void> => {
    this.autoRetries = 0;
    return this.retryRow(id);
  };
  private retryRow = async (id: string): Promise<void> => {
    await this.ready;
    const item = this.entries.find((entry) => entry.id === id);
    if (!item) return;
    // Retry is the user's choice to send it to the room as it is now, however old it is.
    this.confirmed.add(id);
    const connection = this.connection;
    if (!connection || !item.queueId) return this.deliverDirect(item);
    const queueId = item.queueId;
    try {
      // Replay first so retry has a client; it also delivers rows left waiting.
      if (
        (await this.replay(connection, await this.storage(connection))) &&
        connection.outbox.pending().some((p) => p.id === queueId && p.status === "failed")
      )
        await connection.outbox.retry(queueId);
    } catch {
      /* The row stays failed (or waiting) with Retry and Discard. */
    }
    await this.refresh(connection);
    // Retried while the session is unusable: the row waits for it, with a timer to resume it.
    this.waitForSession();
  };
  private remove = async (ids: ReadonlySet<string>): Promise<void> => {
    if (!ids.size) return;
    for (const id of ids) {
      this.removing.add(id);
      this.confirmed.delete(id);
    }
    for (const entry of this.entries) if (ids.has(entry.id)) this.forget(entry);
    this.update(this.entries.filter((entry) => !ids.has(entry.id)));
    try {
      await this.ready;
      const connection = this.connection;
      if (!connection) return;
      await Promise.all([...ids].map((id) => this.enqueuing.get(id)));
      // One read from IndexedDB: acknowledgement can precede a channel update.
      await connection.outbox.localBody([...ids][0] as string);
      for (const item of this.queued(connection)) {
        const entry = await this.intent(connection, item);
        if (entry && ids.has(entry.id)) await connection.outbox.discard(item.id);
      }
      await this.refresh(connection);
    } catch {
      /* The row is already hidden; a later acknowledgement or Discard prunes the intent. */
    } finally {
      for (const id of ids) this.removing.delete(id);
    }
  };
  discard = (id: string): Promise<void> => this.remove(new Set([id]));
  /**
   * Prune the rows the timeline holds. `stored` are the timeline's messages: a still-pending row
   * whose write landed under another ID (a v2 room) before its record was dropped, say because
   * the tab closed, is matched by its local ID. Only a message this account wrote counts, so
   * another member's message with the same fragment never discards a queued intent.
   */
  acknowledge = async (
    ids: ReadonlySet<string>,
    stored: readonly Pick<Message, "id" | "author">[] = [],
  ): Promise<void> => {
    const own = stored.filter((message) => message.author === this.client.webId);
    await this.remove(ids);
    if (!own.length) return;
    await this.ready;
    const landed = this.entries
      .filter((entry) => entry.status !== undefined && own.some((m) => landedAs(entry, m)))
      .map((entry) => entry.id);
    await this.remove(new Set(landed));
  };
}
