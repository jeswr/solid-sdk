// AUTHORED-BY Claude Opus 5.6
"use client";
/**
 * Pictures for the rows and cards that are on screen. Each file is read once with the listing's
 * own guarded client, a few at a time, and only the small picture is kept.
 */
import { rasterBlobUrl } from "@jeswr/suite-ui/blob-url";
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
  /** The picture; undefined when the file has none or its reading failed (see `failed`). */
  readonly result: Promise<ThumbnailView | undefined>;
  view?: ThumbnailView | undefined;
  settled: boolean;
  /** The file could not be read just now, which says nothing about its picture. */
  failed: boolean;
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

const free = (view: ThumbnailView | undefined) => {
  if (view?.kind === "image") URL.revokeObjectURL(view.url);
};

/** Forget pictures nobody is looking at, oldest first, and free their memory. */
function trim(cache: Map<string, Entry>, latest: Entry) {
  for (const [key, entry] of cache) {
    if (cache.size <= KEPT) return;
    if (entry.users > 0 || entry === latest) continue;
    cache.delete(key);
    entry.controller.abort();
    free(entry.view);
  }
}

/** Drop every picture drawn for a client, for example when its account signs out. */
export function forgetThumbnails(client: DriveClient): void {
  const cache = caches.get(client);
  caches.delete(client);
  for (const entry of cache?.values() ?? []) {
    entry.controller.abort();
    free(entry.view);
  }
}

/** Nobody is looking any more. A picture still on its way is dropped, and asked for again later. */
function release(client: DriveClient, item: DriveItem, entry: Entry): void {
  entry.users -= 1;
  if (entry.users > 0 || entry.settled) return;
  entry.controller.abort();
  const cache = caches.get(client);
  if (cache?.get(keyOf(item)) === entry) cache.delete(keyOf(item));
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
    const blob = await client.readLimited(item.url, limit, { signal }).catch((error: unknown) => {
      entry.failed = true;
      throw error;
    });
    const kind = thumbnailKind(item);
    const made = blob && kind ? await makeThumbnail(kind, blob, signal) : undefined;
    signal.throwIfAborted();
    return made?.kind === "image" ? { kind: "image", url: rasterBlobUrl(made.blob) } : made;
  }).catch(() => undefined);
  const entry: Entry = { result, settled: false, failed: false, users: 0, controller };
  void result.then((view) => {
    // Given up on while the picture was being handed over: nobody will show or free it.
    if (signal.aborted) return free(view);
    entry.view = view;
    entry.settled = true;
    if (entry.failed && cache.get(key) === entry) cache.delete(key);
  });
  cache.set(key, entry);
  trim(cache, entry);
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
  const [shown, setShown] = useState<{
    client: DriveClient;
    key: string;
    view: ThumbnailView | undefined;
  }>();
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
          const asked = load(client, item, limit);
          entry = asked;
          asked.users += 1;
          void asked.result.then((view) => {
            if (!live || entry !== asked) return;
            // A failed read is tried again the next time this comes on screen.
            if (asked.failed) letGo();
            else setShown({ client, key, view });
          });
        } else if (!visible && entry && !entry.settled) {
          letGo();
        }
      },
      { rootMargin: "200px" },
    );
    const letGo = () => {
      if (entry) release(client, item, entry);
      entry = undefined;
    };
    observer.observe(target);
    return () => {
      live = false;
      observer.disconnect();
      letGo();
    };
  }, [client, key, limit, element]);
  return limit !== undefined && shown?.key === key && shown.client === client
    ? shown.view
    : undefined;
}
