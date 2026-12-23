// AUTHORED-BY Claude Opus 5.6
import type { BookmarkSort, BookmarkView } from "./library";

export interface LibraryFilters {
  view: BookmarkView;
  tags: string[];
  search: string;
}
/** The address names the filters, so a reload, Back or a saved link returns to them. */
export function readFilters(query: string): LibraryFilters {
  const params = new URLSearchParams(query);
  const view = params.get("view");
  return {
    view: view === "unread" ? "unread" : view === "read" ? "archived" : "all",
    tags: [...new Set(params.getAll("tag").filter(Boolean))],
    search: params.get("q") ?? "",
  };
}
export function writeFilters({ view, tags, search }: LibraryFilters): string {
  const params = new URLSearchParams();
  if (view !== "all") params.set("view", view === "archived" ? "read" : view);
  for (const tag of tags) params.append("tag", tag);
  if (search) params.set("q", search);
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
