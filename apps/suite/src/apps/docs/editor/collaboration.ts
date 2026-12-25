// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
import {
  createNotifications,
  type NotificationsClient,
  type Subscription,
} from "@jeswr/pod-notifications";
import { createPodClient } from "@jeswr/storage-client";
import { deriveSuiteCaps } from "@jeswr/suite-sdk/react";
import { LiveError, type LogItem, type YSolidOptions } from "@jeswr/y-solid";
import { YSolidProvider } from "@jeswr/y-solid/provider";
import { applyUpdate, Doc, encodeStateAsUpdate, mergeUpdates } from "yjs";
import { sessionCapabilitiesCache } from "@/lib/session/capabilities-cache";
import type { PodSession } from "@/lib/session/pod-session";
import type { SuiteEnv } from "@/shell/lib/env";
import { DocumentReplacedError } from "../lib/model/incarnation";
import {
  assertUpdateIdentities,
  type DocumentUpdateStore,
  InactiveLogError,
} from "../lib/model/update-store";
import { fits, type LiveWords, OwnWords } from "./live-words";

/** One save tells of itself more than once, and may be told of before it is answered. */
const SETTLE_MS = 100;
/** While others say what they type as they type it, the log is only looked at now and then. */
const CALM_SETTLE_MS = 3_000;
/** For this long after their last word. */
const CALM_MS = 15_000;
/** Words of someone else's that the log should have had by now are added to it here. */
const UNSAVED_MS = 10_000;

export type CollabMode = "live" | "reconnecting" | "updates" | "poll";
export type Services = Pick<YSolidOptions, "storage" | "fetch" | "live" | "mode"> & {
  notifyAgents?: boolean;
  notifications?: Pick<NotificationsClient, "subscribe">;
};

/** The services of the storage that holds `document`, which may be another person's pod. */
export async function documentServices(
  session: PodSession,
  caps: SuiteEnv["SUITE_TEST_CAPS"],
  document = session.storageUrl,
): Promise<Services> {
  const own = document.startsWith(session.storageUrl);
  // Another pod's description chooses the addresses used below, such as where to subscribe. The
  // reader's credentials go only to the server that holds the document, never to the reader's
  // own storage or to a third site.
  const http: typeof fetch = own
    ? session.fetch
    : async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input, document).href;
        if (url.startsWith(session.storageUrl))
          throw new TypeError("Another storage's services cannot use your own storage.");
        if (new URL(url).origin !== new URL(document).origin)
          throw new TypeError(
            "Another storage's services can only use the server that holds the document.",
          );
        return session.fetch(input, init);
      };
  const { storage, features } = await createPodClient({
    storage: own ? session.storageUrl : document,
    fetch: http,
    capabilities: await sessionCapabilitiesCache(session),
  });
  const available = deriveSuiteCaps(features);
  const push = caps.liveUpdates !== false && available.liveUpdates;
  return {
    storage,
    notifyAgents: caps.notifyAgents !== false && available.notifyAgents,
    fetch: http,
    mode: caps.realtimeCollab === false ? "log" : "auto",
    ...(push && { notifications: createNotifications({ storage, fetch: http }) }),
  };
}

/** What goes along with an addition to the log, and what is known once it is there. */
interface AppendedWords {
  sending(added: Uint8Array): { bytes: Uint8Array; saved(): void };
}

/**
 * The SDK normally tolerates corrupt members and merges each pass during a
 * compaction race. Docs requires a complete, identity-checked pass before
 * applying anything. Stage the SDK's decoded items with their original ETags.
 */
function guardLog(
  provider: YSolidProvider,
  stop: AbortSignal,
  verify: () => Promise<void>,
  allowEmpty: boolean,
  instanceId?: string,
  written?: Set<string>,
  words?: AppendedWords,
) {
  const check = async () => {
    stop.throwIfAborted();
    await verify();
    stop.throwIfAborted();
  };
  const { store } = provider;
  const list = store.list.bind(store);
  const read = store.read.bind(store);
  let staged = new Map<string, LogItem>();
  store.list = async (signal = stop) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      await check();
      const urls = await list(signal);
      if (!urls.length && !allowEmpty) continue;
      const items = new Map<string, LogItem>();
      let bytes = 0;
      let changed = staged.size !== urls.length;
      for (const url of urls) {
        stop.throwIfAborted();
        const cached = staged.get(url);
        if (!cached) changed = true;
        // Immutable members can be reused with their original validator.
        const outcome = cached ? { status: "ok" as const, item: cached } : await read(url, signal);
        if (outcome.status === "gone") break;
        if (outcome.status === "invalid") throw outcome.error;
        bytes += outcome.item.bytes;
        if (bytes > 256 * 1024 * 1024) throw Error("Document history is too large");
        items.set(url, outcome.item);
      }
      if (items.size !== urls.length) continue;
      if (changed)
        assertUpdateIdentities(
          Array.from(items.values(), (item) => item.update),
          instanceId,
        );
      await check();
      staged = items;
      if (urls.length) allowEmpty = false;
      return urls;
    }
    throw Error("The document's update log is incomplete");
  };
  store.read = async (url) => {
    const item = staged.get(url);
    if (!item) throw Error("The document history changed during the read");
    return { status: "ok", item };
  };
  for (const op of ["append", "writeSnapshot"] as const) {
    const write = store[op].bind(store);
    store[op] = async (added, signal) => {
      // A snapshot is what the log held already.
      const sent = op === "append" ? words?.sending(added) : undefined;
      const bytes = sent?.bytes ?? added;
      await check();
      const url = await write(bytes, signal);
      written?.add(url);
      try {
        await check();
      } catch (error) {
        if (error instanceof InactiveLogError || error instanceof DocumentReplacedError) {
          // Remove a late append only after verifying its contents and validator.
          const current = await read(url).catch(() => null);
          if (
            current?.status === "ok" &&
            current.item.etag &&
            current.item.recognised &&
            current.item.update.length === bytes.length &&
            current.item.update.every((byte, index) => bytes[index] === byte)
          )
            await remove(url, current.item.etag).catch(() => {});
        }
        throw error;
      }
      allowEmpty = false;
      sent?.saved();
      return url;
    };
  }
  const remove = store.remove.bind(store);
  store.remove = async (url, etag, signal) => {
    await check();
    return remove(url, etag, signal);
  };
}

/** A single SDK writer. Keep incoming relay updates off the editor until their
 * identity has been checked, including identities assembled from several deltas. */
export class CollaborativeProvider {
  readonly provider: YSolidProvider;
  readonly whenSynced: Promise<void>;
  private readonly replica = new Doc();
  private subscribed = false;
  private reconnecting = false;
  private released = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly listeners = new Set<(error: Error) => void>();
  private readonly subscription = new AbortController();
  private readonly stop = new AbortController();
  private compacting: Promise<{ url: string } | undefined> | undefined;
  /** What was typed here, for the others who have the document open. */
  private readonly own = new OwnWords();
  /** What others are typing and hasn't been seen in the log: words here may build on it. */
  private readonly unsaved = new Map<string, { to: number; update: Uint8Array; since: number }>();
  /** How far each of the others has been heard. */
  private readonly heardTo = new Map<string, number>();
  private heardAt = Number.NEGATIVE_INFINITY;
  /** Called when there is something new to tell the others: soon, or when it suits. */
  onWords: ((when: "soon" | "later") => void) | undefined;
  private readonly local = (update: Uint8Array, origin: unknown) => {
    if (origin === this) return;
    applyUpdate(this.replica, update, this);
    this.own.add(update);
    this.onWords?.("soon");
  };
  constructor(
    readonly doc: Doc,
    readonly store: DocumentUpdateStore,
    private readonly services: Services,
    private readonly check: () => Promise<void>,
    allowEmpty: boolean,
    private readonly instanceId: string | undefined,
    private readonly changed: () => void,
  ) {
    applyUpdate(this.replica, encodeStateAsUpdate(doc));
    const notifications = services.notifications;
    const provider = new YSolidProvider({
      ...services,
      doc: this.replica,
      container: store.container,
      connect: false,
      compaction: false,
      ...(notifications && {
        notifications: {
          subscribe: async (topics, options) => {
            const { signal } = this.subscription;
            signal.throwIfAborted();
            const sub = await notifications.subscribe(topics, {
              ...options,
              pollIntervalMs: 0,
              signal,
            });
            if (signal.aborted) {
              await sub.close();
              signal.throwIfAborted();
            }
            const state = (value: string) => {
              if (this.destroyed) return;
              this.subscribed = value === "live";
              if (this.subscribed) void provider.sync().catch((error) => this.fail(error));
              this.changed();
            };
            const off = sub.on("state", state);
            state(sub.state);
            signal.addEventListener("abort", off, { once: true });
            return this.settling(sub, signal);
          },
        },
      }),
    });
    this.provider = provider;
    guardLog(provider, this.stop.signal, check, allowEmpty, instanceId, store.written, {
      sending: (added) => {
        const upTo = this.own.last;
        // Words written on top of someone else's can't be read without them.
        const others = [...this.unsaved.entries()];
        const updates = others.map(([, { update }]) => update);
        return {
          bytes: updates.length ? mergeUpdates([added, ...updates]) : added,
          saved: () => {
            for (const [id, words] of others)
              if (this.unsaved.get(id) === words) this.unsaved.delete(id);
            if (this.own.keep(upTo)) this.onWords?.("later");
          },
        };
      },
    });
    this.replica.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin === this || this.destroyed) return;
      try {
        const recorded = this.replica.getMap("document").get("instanceId");
        if (recorded !== undefined && instanceId !== undefined && recorded !== instanceId)
          throw Error("The update log belongs to a different document");
        assertUpdateIdentities([update], instanceId);
        applyUpdate(doc, update, this);
      } catch (error) {
        this.fail(error);
        this.destroy();
      }
    });
    doc.on("update", this.local);
    provider.on("status", () => {
      if (this.released) return;
      if (provider.status === "connected" || provider.mode === "log") {
        clearTimeout(this.timer);
        this.timer = undefined;
        this.reconnecting = false;
      } else if (!this.timer) {
        this.timer = setTimeout(() => {
          this.reconnecting = true;
          this.changed();
        }, 10000);
      }
      this.changed();
    });
    provider.on("error", (error) => {
      if (!(error instanceof LiveError) && !(this.released && error.name === "AbortError"))
        this.fail(error);
    });
    this.whenSynced = provider
      .connect()
      .then(() => this.stop.signal.throwIfAborted())
      .catch((error) => {
        this.destroy();
        throw error;
      });
  }
  get mode(): CollabMode {
    if (this.destroyed || this.released) return "poll";
    if (this.provider.status === "connected") return "live";
    if (this.reconnecting) return "reconnecting";
    return this.subscribed ? "updates" : "poll";
  }
  get shouldPoll() {
    return this.destroyed || (!this.subscribed && this.provider.status !== "connected");
  }
  get synced() {
    return !this.destroyed && this.provider.synced;
  }
  get destroyed() {
    return this.provider.destroyed;
  }
  on(_event: "error", listener: (error: Error) => void) {
    this.listeners.add(listener);
  }
  private fail(error: unknown) {
    if (!this.destroyed)
      for (const listener of this.listeners)
        listener(error instanceof Error ? error : new Error("Sync failed"));
  }
  sync() {
    return this.provider.sync();
  }
  async flush() {
    await this.provider.flush();
    // A document counts as saved with everything it shows, whoever wrote it.
    const [other] = this.unsaved.values();
    if (other && !this.destroyed) await this.provider.store.append(other.update, this.stop.signal);
  }
  /** What was typed here lately, for `LiveWords` of another page. */
  words(): { said: LiveWords; update: Uint8Array | undefined } {
    return this.own.lately();
  }
  /**
   * Take in what somebody else is typing, before it is in the log. Gives false when something
   * that went before may be missing here: it is in the log by then. Throws for what is no part of
   * this document.
   */
  hear(from: string, said: LiveWords, update: Uint8Array | undefined): boolean {
    if (this.destroyed || !this.synced) return false;
    this.heardAt = Date.now();
    const known = this.heardTo.get(from) ?? 0;
    const late = this.unsaved.get(from);
    if (late && said.kept >= late.to) this.unsaved.delete(from);
    if (said.to <= known) {
      if (late && this.unsaved.has(from) && Date.now() - late.since > UNSAVED_MS)
        void this.flush().catch((error) => this.fail(error));
      return true;
    }
    if (!update) {
      // All of it is saved already, so one look at the log is enough.
      if (said.from > said.to) this.heardTo.set(from, said.to);
      return false;
    }
    if (!fits(this.replica, update)) return false;
    assertUpdateIdentities([update], this.instanceId);
    this.heardTo.set(from, said.to);
    if (said.to > said.kept)
      this.unsaved.set(from, { to: said.to, update, since: late?.since ?? Date.now() });
    // As if read from the log, so that it isn't written there again by everyone who hears it.
    applyUpdate(this.replica, update, this.provider);
    // Something taken out meanwhile leaves no trace of being missing.
    return said.from <= known + 1;
  }
  /** Somebody has left. Whatever they didn't get to save is saved here. */
  async parted(from: string) {
    this.heardTo.delete(from);
    if (this.unsaved.has(from)) await this.flush();
  }
  /** Tells the SDK once of what was saved together, and not at all of what this page saved. */
  private settling(sub: Subscription, signal: AbortSignal): Subscription {
    const told = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
    const on = (event: string, handler: (change: never) => void) => {
      if (event !== "change") return sub.on(event as "change", handler);
      return sub.on("change", (change: { object: string; type: string }) => {
        // What is taken away was put together with the rest first, which is told of too.
        if (change.type !== "Remove" && change.type !== "Delete") told.add(change.object);
        timer ??= setTimeout(
          () => {
            timer = undefined;
            const { container, written } = this.store;
            const others = [...told].filter(
              (url) =>
                !written.has(url) &&
                (url === container || (url.startsWith(container) && !url.endsWith("/"))),
            );
            told.clear();
            if (others.length) handler(change as never);
          },
          Date.now() - this.heardAt < CALM_MS ? CALM_SETTLE_MS : SETTLE_MS,
        );
      });
    };
    return new Proxy(sub, {
      get: (target, key) => {
        if (key === "on") return on;
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  }
  compact() {
    this.compacting ??= this.compactLog().finally(() => {
      this.compacting = undefined;
    });
    return this.compacting;
  }
  private async compactLog() {
    await this.flush();
    if (this.destroyed) return;
    // The SDK's compact() marks unseen members known without relaying them.
    // Fold on an isolated log reader so the normal live sync below forwards
    // any log-only edits to peers, including appends racing this pass.
    const url =
      this.provider.mode === "live" ? await this.compactLiveLog() : await this.provider.compact();
    await this.sync();
    return url ? { url } : undefined;
  }
  private async compactLiveLog() {
    const doc = new Doc();
    const reader = new YSolidProvider({
      storage: this.services.storage,
      container: this.store.container,
      doc,
      mode: "log",
      connect: false,
      compaction: false,
    });
    const close = () => void reader.destroy({ flush: false });
    this.stop.signal.addEventListener("abort", close, { once: true });
    try {
      guardLog(reader, this.stop.signal, this.check, false, this.instanceId, this.store.written);
      return await reader.compact();
    } finally {
      this.stop.signal.removeEventListener("abort", close);
      await reader.destroy({ flush: false });
      doc.destroy();
    }
  }
  async persistFullState() {
    return {
      url: await this.provider.store.append(encodeStateAsUpdate(this.doc), this.stop.signal),
    };
  }
  leave() {
    if (this.destroyed || this.released) return;
    this.released = true;
    this.subscription.abort();
    this.provider.awareness.setLocalState(null);
    clearTimeout(this.timer);
    void this.provider.disconnect().catch(() => {});
  }
  destroy() {
    if (this.destroyed) return;
    this.provider.awareness.setLocalState(null);
    this.subscription.abort();
    this.stop.abort();
    clearTimeout(this.timer);
    this.doc.off("update", this.local);
    this.listeners.clear();
    void this.provider.destroy({ flush: false });
    this.replica.destroy();
  }
}
