// AUTHORED-BY Claude Opus 5.6
import type { BookmarkItem } from "./library";
import { parseQuickAdd } from "./links";

/**
 * Links that Save was pressed for and the pod doesn't have yet. The list shows them at once, so a
 * page that reloads first (a phone's browser does not ask) would lose what looked saved. They are
 * in this tab's session storage only, and each key names its account and storage.
 */
const PREFIX = "suite.bookmarks.unsent.v1:";
export const unsentKey = ({ webId, storageUrl }: { webId: string; storageUrl: string }) =>
  `${PREFIX}${webId}\u0000${storageUrl}`;

/** Being saved by this page, though Bookmarks itself may have closed and opened again. */
const sending = new Set<string>();

function stored(key: string): BookmarkItem[] {
  try {
    const list: unknown = JSON.parse(sessionStorage.getItem(key) ?? "[]");
    if (!Array.isArray(list)) return [];
    return (list as BookmarkItem[])
      .filter((item) => typeof item?.id === "string" && parseQuickAdd(String(item.data?.url)))
      .map(({ id, data }) => ({
        id,
        data: { ...data, ...(data.created ? { created: new Date(data.created) } : {}) },
      }));
  } catch {
    return [];
  }
}
function store(key: string, items: readonly BookmarkItem[]): void {
  try {
    if (items.length) sessionStorage.setItem(key, JSON.stringify(items));
    else sessionStorage.removeItem(key);
  } catch {
    // Storage can be full or blocked; the link is still being saved.
  }
}

export function holdUnsent(key: string, item: BookmarkItem): void {
  sending.add(item.id);
  store(key, [...stored(key).filter(({ id }) => id !== item.id), item]);
}
/** Returns the one that was held, if there was one. */
export function dropUnsent(key: string, id: string): BookmarkItem | undefined {
  sending.delete(id);
  const held = stored(key);
  store(
    key,
    held.filter((item) => item.id !== id),
  );
  return held.find((item) => item.id === id);
}
/** This page has given up on it: it is tried again when Bookmarks next opens. */
export function releaseUnsent(id: string): void {
  sending.delete(id);
}
/** What an earlier page left behind, oldest first. */
export const unsentLinks = (key: string): BookmarkItem[] =>
  stored(key).filter(({ id }) => !sending.has(id));
