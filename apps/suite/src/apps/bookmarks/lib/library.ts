// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { type BookmarkData, httpIriOrUndefined } from "@jeswr/solid-bookmark";
import type { BookmarkPatch } from "@jeswr/solid-bookmark/pod";
import { siteName } from "./links";

export type BookmarkView = "all" | "unread" | "archived";
export type BookmarkSort = "newest" | "oldest" | "title";
export interface BookmarkItem {
  id: string;
  data: BookmarkData;
}
export function bookmarkTitle(data: BookmarkData): string {
  return data.title?.trim() || new URL(data.url).host;
}
export interface BookmarkDraft {
  url: string;
  title: string;
  description: string;
  notes: string;
  tags: readonly string[];
}
export function cleanTags(tags: readonly string[]): string[] {
  return [...new Set(tags.map((tag) => tag.trim()).filter(Boolean))].sort();
}
export function bookmarkDraft(draft: BookmarkDraft): BookmarkData {
  const url = httpIriOrUndefined(draft.url.trim());
  if (!url) throw new TypeError("Enter a full http:// or https:// URL.");
  return {
    url,
    title: draft.title.trim() || new URL(url).host,
    description: draft.description.trim(),
    notes: draft.notes.trim(),
    tags: cleanTags(draft.tags),
  };
}
export function bookmarkEditorFields(data?: BookmarkData): BookmarkDraft {
  return {
    url: data?.url ?? "",
    title: data?.title ?? "",
    description: data?.description ?? "",
    notes: data?.notes ?? "",
    tags: data?.tags ?? [],
  };
}
export function bookmarkEditPatch(draft: BookmarkDraft, opening: BookmarkData): BookmarkPatch {
  const original = bookmarkEditorFields(opening);
  const value = bookmarkDraft(draft);
  const patch: BookmarkPatch = {};
  for (const key of ["url", "title", "description", "notes", "tags"] as const)
    if (JSON.stringify(draft[key]) !== JSON.stringify(original[key]))
      Object.assign(patch, { [key]: value[key] });
  return patch;
}
const fieldsEqual = (left: unknown, right: unknown) =>
  JSON.stringify(left) === JSON.stringify(right);
/** What was typed over `opening`, moved onto a newer version: untouched fields take its values. */
export function rebaseDraft(
  draft: BookmarkDraft,
  opening: BookmarkData,
  latest: BookmarkData,
): BookmarkDraft {
  const before = bookmarkEditorFields(opening);
  const after = bookmarkEditorFields(latest);
  const rebased = { ...draft };
  for (const key of ["url", "title", "description", "notes", "tags"] as const)
    if (fieldsEqual(draft[key], before[key])) Object.assign(rebased, { [key]: after[key] });
  return rebased;
}
/** The reader's own calendar day of a moment, as `yyyy-mm-dd`. */
export function localDay(date: Date): string {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}
/** Capitals and accents don't matter in a search: "cafe" finds "Café". */
const plain = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("en-GB");
/** Kept: making one for every comparison takes most of the time of sorting thousands. */
const byTitle = new Intl.Collator("en-GB");
export function visibleBookmarks(
  items: readonly BookmarkItem[],
  filters: {
    view: BookmarkView;
    /** Every one of these must be on the bookmark. */
    tags: readonly string[];
    search: string;
    sort: BookmarkSort;
    /** Only links to this site, as `siteName` writes it. */
    site?: string | undefined;
  },
): BookmarkItem[] {
  const terms = plain(filters.search).split(/\s+/).filter(Boolean);
  return items
    .filter(({ data }) => {
      if (filters.view === "unread" && data.archived) return false;
      if (filters.view === "archived" && !data.archived) return false;
      if (!filters.tags.every((tag) => data.tags?.includes(tag))) return false;
      if (filters.site && siteName(data.url) !== filters.site) return false;
      if (!terms.length) return true;
      const haystack = plain(
        [data.title, data.url, data.description, data.notes, ...(data.tags ?? [])].join(" "),
      );
      return terms.every((term) => haystack.includes(term));
    })
    .sort((a, b) => {
      const order =
        filters.sort === "title"
          ? byTitle.compare(bookmarkTitle(a.data), bookmarkTitle(b.data))
          : ((a.data.created?.getTime() ?? 0) - (b.data.created?.getTime() ?? 0)) *
            (filters.sort === "newest" ? -1 : 1);
      return order || byTitle.compare(a.id, b.id);
    });
}
export function bookmarkTags(items: readonly BookmarkItem[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const { data } of items)
    for (const tag of new Set(data.tags ?? [])) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return [...counts].sort(([a], [b]) => byTitle.compare(a, b));
}
/** The most used tags, in order of name, with any of `chosen` that is in use. */
export function commonTags(
  tags: readonly [string, number][],
  limit: number,
  chosen: readonly string[],
): [string, number][] {
  const common = new Set(
    [...tags]
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([name]) => name),
  );
  return tags.filter(([name]) => common.has(name) || chosen.includes(name));
}
