// AUTHORED-BY Claude Opus 5.6
"use client";
/**
 * Items on their way out of a listing. Deleting or moving a file takes many checked requests, which
 * is seconds on a slow server, so its row goes at once and comes back only if the change fails.
 */
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useOptionalUndo } from "@/shell/undo/provider";
import type { DriveClient, DriveItem } from "../lib/client/client";

type Version = Pick<DriveItem, "url"> & Partial<Pick<DriveItem, "etag" | "modified">>;
/** Once an item is gone, how long an older listing that still has it is not believed. */
const SETTLE_MS = 10_000;

const versionOf = (item: Version) =>
  JSON.stringify([item.etag ?? null, item.modified?.getTime() ?? null]);

class Leaving {
  /** By address: the version that was sent away, and whether the change is still being made. */
  #items: ReadonlyMap<string, { version: string; busy: boolean }> = new Map();
  readonly #listeners = new Set<() => void>();
  /** Settles when the last change does, with whether it did anything. */
  #work: Promise<boolean> | undefined;

  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  readonly snapshot = () => this.#items;
  /** Settles with whether the latest change did anything; undefined while none is being made. */
  get work(): Promise<boolean> | undefined {
    return this.#work;
  }

  #set(change: (items: Map<string, { version: string; busy: boolean }>) => void) {
    const next = new Map(this.#items);
    change(next);
    this.#items = next;
    for (const listener of this.#listeners) listener();
  }

  /** Something is at these addresses again. */
  back(urls: readonly string[]) {
    if (urls.some((url) => this.#items.has(url)))
      this.#set((items) => {
        for (const url of urls) items.delete(url);
      });
  }

  /**
   * Hide `items` while `change` runs. Afterwards those that `goneOf` names stay away. `undoable`
   * says that the change files its own Undo before it ends.
   */
  async run<T>(
    items: readonly Version[],
    change: () => Promise<T>,
    goneOf: (result: T) => readonly string[],
    { undoable = true } = {},
  ): Promise<T> {
    this.#set((all) => {
      for (const item of items) all.set(item.url, { version: versionOf(item), busy: true });
    });
    let gone: readonly string[] = [];
    let settle = (_done: boolean) => {};
    const work = new Promise<boolean>((resolve) => {
      settle = resolve;
    });
    if (undoable) this.#work = work;
    try {
      const result = await change();
      gone = goneOf(result);
      return result;
    } finally {
      const left = items.filter((item) => gone.includes(item.url));
      this.#set((all) => {
        for (const item of items) all.delete(item.url);
        for (const item of left) all.set(item.url, { version: versionOf(item), busy: false });
      });
      if (this.#work === work) this.#work = undefined;
      settle(gone.length > 0);
      if (left.length > 0) setTimeout(() => this.#forget(left), SETTLE_MS);
    }
  }

  #forget(items: readonly Version[]) {
    this.back(
      items
        .filter((item) => {
          const known = this.#items.get(item.url);
          return known && !known.busy && known.version === versionOf(item);
        })
        .map(({ url }) => url),
    );
  }
}

// Another account, or another person's scoped client, has listings of its own.
const stores = new WeakMap<DriveClient, Leaving>();
export function leavingOf(client: DriveClient): Leaving {
  const known = stores.get(client) ?? new Leaving();
  stores.set(client, known);
  return known;
}

/** The items of a listing that are not on their way out. */
export function useStaying<T extends Version>(
  client: DriveClient,
  items: readonly T[] | undefined,
): readonly T[] | undefined {
  const store = leavingOf(client);
  const leaving = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  return useMemo(() => {
    if (!items || leaving.size === 0) return items;
    const staying = items.filter((item) => {
      const known = leaving.get(item.url);
      // A new item with an old one's name is shown.
      return !known || (!known.busy && known.version !== versionOf(item));
    });
    return staying.length === items.length ? items : staying;
  }, [items, leaving]);
}

/**
 * Ctrl+Z just after Delete means that deletion, though it isn't finished yet: without this it would
 * take back whatever was done before it.
 */
export function useUndoOfLeaving(client: DriveClient): void {
  const undo = useOptionalUndo();
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const { work } = leavingOf(client);
      const plain = event.key.toLowerCase() === "z" && !event.shiftKey && !event.altKey;
      if (!undo || !work || !plain || !(event.ctrlKey || event.metaKey)) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest?.("input, textarea, select, [contenteditable]")) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) void work.then((done) => done && undo.undo());
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [client, undo]);
}
