// AUTHORED-BY Codex GPT-6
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

function stored(key: string): BookmarkItem[] | undefined {
  try {
    const list: unknown = JSON.parse(sessionStorage.getItem(key) ?? "[]");
    if (!Array.isArray(list)) return undefined;
    return (list as BookmarkItem[])
      .filter((item) => typeof item?.id === "string" && parseQuickAdd(String(item.data?.url)))
      .map(({ id, data }) => ({
        id,
        data: { ...data, ...(data.created ? { created: new Date(data.created) } : {}) },
      }));
  } catch {
    // Reading failed. A write based on an empty list would erase older links.
    return undefined;
  }
}
function store(key: string, items: readonly BookmarkItem[]): boolean {
  try {
    const text = items.length ? JSON.stringify(items) : null;
    if (text !== null) sessionStorage.setItem(key, text);
    else sessionStorage.removeItem(key);
    return sessionStorage.getItem(key) === text;
  } catch {
    return false;
  }
}

/** False means the quick box must keep the link until the pod accepts it. */
export function holdUnsent(key: string, item: BookmarkItem): boolean {
  sending.add(item.id);
  const held = stored(key);
  return !!held && store(key, [...held.filter(({ id }) => id !== item.id), item]);
}

export const stillSending = (id: string): boolean => sending.has(id);

/** Cancel every affected quick save in one write, before deleting the rows. */
export function cancelUnsent(key: string, ids: readonly string[]): BookmarkItem[] | undefined {
  const held = stored(key);
  if (!held) return ids.some(stillSending) ? undefined : [];
  const wanted = new Set(ids);
  const removed = held.filter(({ id }) => wanted.has(id));
  // A full tab may have kept the only copy in the quick box. It can't
  // supply a working Undo for a deletion until the save has settled.
  const pending = new Set(ids.filter(stillSending));
  for (const item of removed) pending.delete(item.id);
  if (pending.size) return undefined;
  if (
    removed.length &&
    !store(
      key,
      held.filter(({ id }) => !wanted.has(id)),
    )
  )
    return undefined;
  for (const id of ids) sending.delete(id);
  return removed;
}

/** Returns the one that was held, if there was one. */
export function dropUnsent(key: string, id: string): BookmarkItem | undefined {
  const dropped = cancelUnsent(key, [id]);
  sending.delete(id);
  return dropped?.[0];
}
/** This page has given up on it: it is tried again when Bookmarks next opens. */
export function releaseUnsent(id: string): void {
  sending.delete(id);
}
/** What an earlier page left behind, oldest first. */
export const unsentLinks = (key: string): BookmarkItem[] =>
  (stored(key) ?? []).filter(({ id }) => !sending.has(id));
