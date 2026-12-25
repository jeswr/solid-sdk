// AUTHORED-BY Claude Opus 5.6
"use client";
/**
 * Items on their way out of a listing. Deleting or moving a file takes many checked requests, which
 * is seconds on a slow server, so its row goes at once and comes back only if the change fails.
 */
import { toast } from "@jeswr/suite-ui";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { type UndoActions, useOptionalUndo } from "@/shell/undo/provider";
import type { DriveClient, DriveItem } from "../lib/client/client";

type Version = Pick<DriveItem, "url"> & Partial<Pick<DriveItem, "etag" | "modified">>;
/** Once an item is gone, how long an older listing that still has it is not believed. */
const SETTLE_MS = 10_000;

const versionOf = (item: Version) =>
  JSON.stringify([item.etag ?? null, item.modified?.getTime() ?? null]);

/** Everything a person did in Drive that can be told apart in time, counted. */
let actions = 0;
/** When the changes were filed that Ctrl+Z would still take back. */
const filings = new Set<number>();
/** Note that an Undo was filed. The answer tells later whether it can still be used. */
export function noteFiled(): (live: boolean) => void {
  actions += 1;
  const at = actions;
  filings.add(at);
  return (live) => void (live ? filings.add(at) : filings.delete(at));
}
const newestFiling = () => Math.max(0, ...filings);

const BUSY_MS = 250;
const BUSY_TRIES = 240;
let undoing = Promise.resolve();
/** Use the Undo that was filed as number `at`. The history takes back one change at a time. */
function takeBack(undo: UndoActions, at: number, done: () => void): void {
  undoing = undoing.then(async () => {
    for (let tries = 0; filings.has(at); tries += 1) {
      // The history can only take back its newest change, which is another one by now.
      if (newestFiling() !== at || tries === BUSY_TRIES) {
        toast("Something else came first. Press Undo once more to take back the earlier change.");
        break;
      }
      const { status } = await undo.undo().catch(() => ({ status: "failed" }));
      if (status !== "busy") break;
      await new Promise((resolve) => setTimeout(resolve, BUSY_MS));
    }
    done();
  });
}

/** A change that is still being made and will file an Undo of its own. */
interface Work {
  readonly started: number;
  /** The number of the Undo it filed: not every server lets a change be taken back. */
  filed?: number;
  /** What to do with it once it is done, because the person has asked for it back. */
  wanted?: (outcome: "nothing" | "impossible" | number) => void;
}

const stay = (event: BeforeUnloadEvent) => {
  event.preventDefault();
  event.returnValue = "";
};
let running = 0;
/** The list looks finished while a change runs, so closing the page part way asks first. */
export function hold(by: 1 | -1) {
  running += by;
  if (typeof window === "undefined") return;
  if (running > 0) window.addEventListener("beforeunload", stay);
  else window.removeEventListener("beforeunload", stay);
}

class Leaving {
  /** The rows that show a document in folders, by the document's address. */
  readonly standIns = new Map<string, Set<string>>();
  /** Settles once what belongs to deleted presentations is closed, which restoring waits for. */
  closing: Promise<void> = Promise.resolve();
  /** By address: the version that was sent away, and whether the change is still being made. */
  #items: ReadonlyMap<string, { version: string; busy: boolean }> = new Map();
  readonly #listeners = new Set<() => void>();
  readonly #work = new Set<Work>();

  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  readonly snapshot = () => this.#items;
  /** The change that Ctrl+Z means now, if that is one still being made: the newest not yet asked for. */
  get latest(): Work | undefined {
    const filed = newestFiling();
    const works = [...this.#work]
      .filter(({ started }) => started > filed)
      .sort((a, b) => b.started - a.started);
    return works.find(({ wanted }) => !wanted) ?? works[0];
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
   * Hide `items` while `change` runs. Afterwards those that `goneOf` names stay away. A change that
   * is `undoable` calls `filed` when it has filed its own Undo, just before it ends.
   */
  async run<T>(
    items: readonly Version[],
    change: (filed: () => void) => Promise<T>,
    goneOf: (result: T) => readonly string[],
    { undoable = true } = {},
  ): Promise<T> {
    this.#set((all) => {
      for (const item of items) all.set(item.url, { version: versionOf(item), busy: true });
    });
    let gone: readonly string[] = [];
    actions += 1;
    const work: Work = { started: actions };
    if (undoable) this.#work.add(work);
    hold(1);
    try {
      const result = await change(() => {
        work.filed = newestFiling();
      });
      gone = goneOf(result);
      return result;
    } finally {
      const left = items.filter((item) => gone.includes(item.url));
      this.#set((all) => {
        for (const item of items) all.delete(item.url);
        for (const item of left) all.set(item.url, { version: versionOf(item), busy: false });
      });
      this.#work.delete(work);
      hold(-1);
      work.wanted?.(gone.length === 0 ? "nothing" : (work.filed ?? "impossible"));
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
 * take back whatever was done before it. Something done since then goes first, as always.
 */
export function useUndoOfLeaving(client: DriveClient): void {
  const undo = useOptionalUndo();
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const work = leavingOf(client).latest;
      const plain = event.key.toLowerCase() === "z" && !event.shiftKey && !event.altKey;
      if (!undo || !work || !plain || !(event.ctrlKey || event.metaKey)) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest?.("input, textarea, select, [contenteditable]")) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat || work.wanted) return;
      const id = toast.loading("Undoing as soon as it's done…");
      work.wanted = (outcome) => {
        const done = () => toast.dismiss(id);
        if (typeof outcome === "number") return takeBack(undo, outcome, done);
        done();
        if (outcome === "impossible") toast("This change can't be undone.");
      };
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [client, undo]);
}
