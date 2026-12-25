// AUTHORED-BY Claude Opus 5.6
import type { BookmarkSort, BookmarkView } from "./library";

/** "deleted" is the bin: a page of its own, which no filter applies to. */
export interface LibraryFilters {
  view: BookmarkView | "deleted";
  tags: string[];
}
/** The address names the view and tags, so a reload, Back or a saved link returns to them. It
 * never holds searched words: addresses stay in the browser's history after signing out. */
export function readFilters(query: string): LibraryFilters {
  const params = new URLSearchParams(query);
  const view = params.get("view");
  if (view === "deleted") return { view, tags: [] };
  return {
    view: view === "unread" ? "unread" : view === "read" ? "archived" : "all",
    tags: [...new Set(params.getAll("tag").filter(Boolean))],
  };
}
export function writeFilters({ view, tags }: LibraryFilters): string {
  const params = new URLSearchParams();
  if (view !== "all") params.set("view", view === "archived" ? "read" : view);
  for (const tag of view === "deleted" ? [] : tags) params.append("tag", tag);
  return params.toString();
}

export type BookmarkLayout = "list" | "cards";
export interface LibraryPreferences {
  sort: BookmarkSort;
  layout: BookmarkLayout;
}
const KEY = "bookmarks:view:1";
/** How the list is shown, kept in this browser. It names no bookmark, tag or account. */
export function readPreferences(storage: () => Pick<Storage, "getItem">): LibraryPreferences {
  let saved: Partial<Record<string, unknown>> = {};
  try {
    saved = JSON.parse(storage().getItem(KEY) ?? "{}") ?? {};
  } catch {
    // Blocked or damaged storage falls back to the defaults.
  }
  return {
    sort: saved.sort === "oldest" || saved.sort === "title" ? saved.sort : "newest",
    layout: saved.layout === "cards" ? "cards" : "list",
  };
}
export function writePreferences(
  storage: () => Pick<Storage, "setItem">,
  preferences: LibraryPreferences,
): void {
  try {
    storage().setItem(KEY, JSON.stringify(preferences));
  } catch {
    // The choice still holds for this visit.
  }
}
