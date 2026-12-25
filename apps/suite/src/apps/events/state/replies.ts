// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { type Reply, type ReplyList, readReplies } from "@jeswr/solid-events";
import { useEffect, useMemo, useSyncExternalStore } from "react";

export interface RepliesState
  extends Pick<ReplyList, "total" | "nextOffset" | "listingLimited" | "members" | "missed"> {
  status: "loading" | "ready" | "error";
  replies: Reply[];
  invalid: number;
  more: "idle" | "loading" | "error";
  /** Replies the host deleted, which a page read before that may still hold. */
  deleted?: ReadonlySet<string>;
}
const EMPTY: RepliesState = {
  status: "loading",
  replies: [],
  invalid: 0,
  missed: 0,
  total: 0,
  nextOffset: null,
  listingLimited: false,
  members: [],
  more: "idle",
};
/** How many events' replies are listed at once: a list of cards asks for all of theirs. */
const AT_ONCE = 3;

/** A page may already include a reply added after the read started. Prefer its server metadata. */
const withPage = (known: Reply[], page: Reply[]) => [
  ...new Map([...known, ...page].map((reply) => [reply.url, reply])).values(),
];

/** Whether every reply was read, so that a missing one means the person has not answered. */
export function allRead(state: RepliesState): boolean {
  return (
    state.status === "ready" &&
    state.nextOffset === null &&
    !state.listingLimited &&
    state.invalid === 0 &&
    state.missed === 0
  );
}

/** Replies by event for one session's fetch, so a card and the event it opens share one reading. */
class ReplyStore {
  private entries = new Map<string, RepliesState>();
  private generations = new Map<string, number>();
  private listeners = new Set<() => void>();
  private waiting: (() => void)[] = [];
  private running = 0;
  /** Replies the host deleted. A reading that began before that may still hold them. */
  private deleted = new Set<string>();
  constructor(private readonly fetch: typeof globalThis.fetch) {}
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  get(url: string): RepliesState {
    return this.entries.get(url) ?? EMPTY;
  }
  private set(url: string, patch: Partial<RepliesState>) {
    const next = { ...this.get(url), ...patch, deleted: this.deleted };
    if (next.replies.some((reply) => this.deleted.has(reply.url)))
      next.replies = next.replies.filter((reply) => !this.deleted.has(reply.url));
    this.entries.set(url, next);
    for (const listener of this.listeners) listener();
  }
  private async slot<T>(work: () => Promise<T>): Promise<T> {
    if (this.running >= AT_ONCE) await new Promise<void>((go) => this.waiting.push(go));
    this.running++;
    try {
      return await work();
    } finally {
      this.running--;
      this.waiting.shift()?.();
    }
  }
  private begin(url: string): () => boolean {
    const generation = (this.generations.get(url) ?? 0) + 1;
    this.generations.set(url, generation);
    return () => this.generations.get(url) === generation;
  }
  /** Read from the start. Replies already shown stay until the new reading replaces them. */
  async load(url: string): Promise<void> {
    const current = this.begin(url);
    const before = new Set(this.get(url).replies);
    if (this.get(url).status === "error") this.set(url, { status: "loading" });
    try {
      const result = await this.slot(() => readReplies(this.fetch, url));
      if (!current()) return;
      // A sent reply can land while the earlier list is in flight. Only carry over those
      // additions. The next read can still see a deletion made on another device.
      const sent = this.get(url).replies.filter((reply) => !before.has(reply));
      this.set(url, {
        ...result,
        replies: withPage(sent, result.replies),
        status: "ready",
        more: "idle",
      });
    } catch {
      if (current()) this.set(url, { ...EMPTY, status: "error" });
    }
  }
  /** Read the next page of the listing that the first page took. */
  async loadMore(url: string): Promise<void> {
    const { nextOffset, members, more } = this.get(url);
    if (nextOffset === null || more === "loading") return;
    const current = this.begin(url);
    this.set(url, { more: "loading" });
    try {
      const result = await readReplies(this.fetch, url, { offset: nextOffset, members });
      if (!current()) return;
      const { replies, invalid, missed } = this.get(url);
      this.set(url, {
        ...result,
        replies: withPage(replies, result.replies),
        invalid: invalid + result.invalid,
        missed: missed + result.missed,
        more: "idle",
      });
    } catch {
      if (current()) this.set(url, { more: "error" });
    }
  }
  /** Show a reply that was just sent without reading the list again. */
  add(url: string, reply: Reply) {
    const { replies } = this.get(url);
    this.set(url, { replies: [...replies.filter((row) => row.url !== reply.url), reply] });
  }
  /** Take one that was deleted off the list. */
  remove(url: string, reply: string) {
    this.deleted.add(reply);
    // Always a new list, so that what guests see is checked again, also when it wasn't loaded.
    this.set(url, { replies: [...this.get(url).replies] });
  }
}
const stores = new WeakMap<typeof globalThis.fetch, ReplyStore>();
function storeFor(fetch: typeof globalThis.fetch): ReplyStore {
  let store = stores.get(fetch);
  if (!store) {
    store = new ReplyStore(fetch);
    stores.set(fetch, store);
  }
  return store;
}

/** The replies to one event. `enabled` is false for a guest who may not read them. */
export function useReplies(fetch: typeof globalThis.fetch, url: string, enabled = true) {
  const store = storeFor(fetch);
  const snapshot = () => store.get(url);
  const state = useSyncExternalStore(store.subscribe, snapshot, snapshot);
  useEffect(() => {
    if (enabled) void store.load(url);
  }, [store, url, enabled]);
  const actions = useMemo(
    () => ({
      reload: () => void store.load(url),
      loadMore: () => void store.loadMore(url),
      add: (reply: Reply) => store.add(url, reply),
      remove: (reply: Reply) => store.remove(url, reply.url),
    }),
    [store, url],
  );
  return { state, ...actions };
}
