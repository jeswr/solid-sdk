// AUTHORED-BY Claude Opus 5.6
"use client";
/**
 * Pictures for the rows and cards that are on screen. Each file is read once with the listing's
 * own guarded client, a few at a time, and only the small picture is kept.
 */
import { type RefObject, useEffect, useState } from "react";
import type { DriveClient, DriveItem } from "../lib/client/client";
import { makeThumbnail, thumbnailKind, thumbnailLimit } from "../lib/preview/thumbnail";

export type ThumbnailView =
  | { readonly kind: "image"; readonly url: string }
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "table"; readonly rows: readonly (readonly string[])[] };

const CONCURRENCY = 4;
const KEPT = 240;
interface Entry {
  readonly result: Promise<ThumbnailView | undefined>;
  view?: ThumbnailView | undefined;
  settled: boolean;
  users: number;
  readonly controller: AbortController;
}
// One cache per client: another account, or another person's scoped client, never shares it.
const caches = new WeakMap<DriveClient, Map<string, Entry>>();
const waiting: (() => void)[] = [];
let active = 0;

async function turn<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  if (active >= CONCURRENCY) await new Promise<void>((resolve) => waiting.push(resolve));
  else active += 1;
  try {
    signal.throwIfAborted();
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else active -= 1;
  }
}

const keyOf = (item: DriveItem) =>
  JSON.stringify([item.url, item.etag ?? null, item.size, item.modified?.getTime()]);

/** Forget pictures nobody is looking at, oldest first, and free their memory. */
function trim(cache: Map<string, Entry>) {
  for (const [key, entry] of cache) {
    if (cache.size <= KEPT) return;
    if (entry.users > 0) continue;
    cache.delete(key);
    entry.controller.abort();
    if (entry.view?.kind === "image") URL.revokeObjectURL(entry.view.url);
  }
}

function load(client: DriveClient, item: DriveItem, limit: number): Entry {
  const cache = caches.get(client) ?? new Map<string, Entry>();
  caches.set(client, cache);
  const key = keyOf(item);
  const known = cache.get(key);
  if (known) {
    // Back to the end of the queue: it is in use again.
    cache.delete(key);
    cache.set(key, known);
    return known;
  }
  const controller = new AbortController();
  const { signal } = controller;
  const result = turn(signal, async (): Promise<ThumbnailView | undefined> => {
    const blob = await client.readLimited(item.url, limit, { signal });
    const kind = thumbnailKind(item);
    const made = blob && kind ? await makeThumbnail(kind, blob, signal) : undefined;
    signal.throwIfAborted();
    return made?.kind === "image" ? { kind: "image", url: URL.createObjectURL(made.blob) } : made;
  }).catch(() => undefined);
  const entry: Entry = { result, settled: false, users: 0, controller };
  void result.then((view) => {
    entry.view = view;
    entry.settled = true;
    // Scrolled past before its turn: ask again if it comes back.
    if (signal.aborted && cache.get(key) === entry) cache.delete(key);
  });
  cache.set(key, entry);
  trim(cache);
  return entry;
}

/** The picture already drawn for an item, for example while its full size loads. */
export function peekThumbnail(client: DriveClient, item: DriveItem): ThumbnailView | undefined {
  return caches.get(client)?.get(keyOf(item))?.view;
}

/** Someone who asked their browser to save data gets icons. */
function savesData(): boolean {
  const { connection } = navigator as { connection?: { saveData?: boolean } };
  return connection?.saveData === true;
}

/** The item's picture once `element` has been on screen; undefined while loading or without one. */
export function useThumbnail(
  client: DriveClient,
  item: DriveItem,
  place: "row" | "card",
  element: RefObject<HTMLElement | null>,
  enabled: boolean,
): ThumbnailView | undefined {
  const limit = enabled ? thumbnailLimit(item, place) : undefined;
  const key = keyOf(item);
  const [shown, setShown] = useState<{ key: string; view: ThumbnailView | undefined }>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: key holds everything that changes an item's bytes
  useEffect(() => {
    const target = element.current;
    if (limit === undefined || !target || savesData()) return;
    if (typeof IntersectionObserver === "undefined" || typeof createImageBitmap === "undefined")
      return;
    let live = true;
    let entry: Entry | undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.at(-1)?.isIntersecting === true;
        if (visible && !entry) {
          entry = load(client, item, limit);
          entry.users += 1;
          void entry.result.then((view) => live && setShown({ key, view }));
        } else if (!visible && entry && !entry.settled) {
          release();
        }
      },
      { rootMargin: "200px" },
    );
    const release = () => {
      if (!entry) return;
      entry.users -= 1;
      if (entry.users === 0 && !entry.settled) entry.controller.abort();
      entry = undefined;
    };
    observer.observe(target);
    return () => {
      live = false;
      observer.disconnect();
      release();
    };
  }, [client, key, limit, element]);
  return limit !== undefined && shown?.key === key ? shown.view : undefined;
}
