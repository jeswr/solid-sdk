// AUTHORED-BY Claude Opus 5.6
import type { DocumentEntry } from "./model";

export const SORTS = [
  { value: "newest", label: "Last changed" },
  { value: "oldest", label: "Oldest first" },
  { value: "name", label: "Name, A to Z" },
] as const;
export type DocumentSort = (typeof SORTS)[number]["value"];

export const isDocumentSort = (value: unknown): value is DocumentSort =>
  SORTS.some((sort) => sort.value === value);

const RECENT = 30 * 24 * 60 * 60 * 1000;

export interface ListQuery {
  filter: string;
  sort: DocumentSort;
  starred: readonly string[];
  now: number;
}

/** The documents a view shows, in the order chosen. */
export function listDocuments(entries: readonly DocumentEntry[], options: ListQuery) {
  const { filter, sort, starred, now } = options;
  const names = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  return entries
    .filter((entry) => {
      if (filter === "starred") return starred.includes(entry.url);
      return filter !== "recent" || now - Date.parse(entry.modified ?? "") < RECENT;
    })
    .sort((a, b) => {
      if (sort === "name") return names.compare(a.title, b.title);
      const order = (b.modified ?? "").localeCompare(a.modified ?? "");
      return sort === "oldest" ? -order : order;
    });
}
