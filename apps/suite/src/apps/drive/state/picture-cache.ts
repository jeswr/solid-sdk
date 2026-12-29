// AUTHORED-BY Claude Opus 5.6
/**
 * The pictures beside the one on show, read ahead so that the next one is there at once. Only a
 * few are held, and one is used only when its version is still the current one.
 */
import type { DriveClient, DriveItem } from "../lib/client/client";
import { isOwnStorage } from "../lib/client/ownership";
import { previewKind } from "../lib/view/view";

const KEPT = 5;
/** A bigger neighbour waits until someone goes to it. */
const AHEAD_LIMIT = 10 * 1024 * 1024;
interface Kept {
  readonly read: Promise<{ body: Blob; etag?: string } | undefined>;
}
const caches = new WeakMap<DriveClient, Map<string, Kept>>();

export function readAhead(
  client: DriveClient,
  item: (DriveItem & { readonly announced?: boolean }) | undefined,
): void {
  if (
    !item?.size ||
    item.size > AHEAD_LIMIT ||
    item.announced ||
    previewKind(item.contentType, item.name) !== "image" ||
    !isOwnStorage(item.url, client.storageUrl) ||
    (navigator as { connection?: { saveData?: boolean } }).connection?.saveData
  )
    return;
  const cache = caches.get(client) ?? new Map<string, Kept>();
  caches.set(client, cache);
  if (cache.has(item.url)) return;
  cache.set(item.url, { read: client.readVersion(item.url).catch(() => undefined) });
  for (const url of cache.keys()) {
    if (cache.size <= KEPT) break;
    cache.delete(url);
  }
}

/** The picture read ahead, if it is the version `etag` names. */
export async function takePicture(
  client: DriveClient,
  url: string,
  etag: string | undefined,
): Promise<Blob | undefined> {
  const kept = caches.get(client)?.get(url);
  const read = await kept?.read;
  if (read?.etag && read.etag === etag) return read.body;
  caches.get(client)?.delete(url);
  return undefined;
}

export function forgetPictures(client: DriveClient): void {
  caches.delete(client);
}
