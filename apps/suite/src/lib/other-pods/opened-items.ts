// AUTHORED-BY Claude Opus 5.6
/**
 * The items from other people's pods an app has opened for this account on this device, so they
 * can be found again. The list is only a note of addresses and names: opening one still asks its
 * pod. Each app keeps its own list, under a key registered in `lib/session/device-storage.ts`.
 */
import { safeHttpIri } from "@jeswr/rdf-serialize";

export interface OpenedItem {
  url: string;
  name: string;
  /** Who shared it, when their pod said so. */
  owner?: string;
  opened: number;
}
const LIMIT = 50;
const text = (value: unknown): value is string => typeof value === "string";

export function readOpenedItems(storage: () => Storage, key: string): OpenedItem[] {
  try {
    const parsed: unknown = JSON.parse(storage().getItem(key) ?? "[]");
    return (Array.isArray(parsed) ? parsed : []).flatMap((entry) => {
      const { url, name, owner, opened } = Object(entry);
      return text(url) && safeHttpIri(url) === url && text(name) && Number.isFinite(opened)
        ? [{ url, name, opened, ...(text(owner) ? { owner } : {}) }]
        : [];
    });
  } catch {
    // Device storage may be blocked or hold something else: the list starts empty.
    return [];
  }
}
function write(storage: () => Storage, key: string, items: OpenedItem[]) {
  try {
    if (items.length) storage().setItem(key, JSON.stringify(items));
    else storage().removeItem(key);
  } catch {
    // Without device storage the item still opens from its link.
  }
  return items;
}
/** Puts an item first in the list, keeping what is already known about it. */
export function rememberOpenedItem(
  storage: () => Storage,
  key: string,
  item: OpenedItem,
): OpenedItem[] {
  const known = readOpenedItems(storage, key);
  const before = known.find((entry) => entry.url === item.url);
  return write(
    storage,
    key,
    [
      { ...(before?.owner ? { owner: before.owner } : {}), ...item },
      ...known.filter((entry) => entry.url !== item.url),
    ].slice(0, LIMIT),
  );
}
export function forgetOpenedItem(storage: () => Storage, key: string, url: string): OpenedItem[] {
  return write(
    storage,
    key,
    readOpenedItems(storage, key).filter((entry) => entry.url !== url),
  );
}
