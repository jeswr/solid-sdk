// AUTHORED-BY Claude Opus 5.6
import type { MediaRecord } from "@jeswr/solid-media-log";

/** An item's own page. An item still being saved is known by its temporary identifier. */
export function itemHref(record: Pick<MediaRecord, "id" | "url">): string {
  return `/media/item?${new URLSearchParams({ ref: record.url ?? record.id })}`;
}
/**
 * The item an address names, by its place in the pod or by the identifier it had when added. The
 * name is only compared with the library, never opened.
 */
export function itemFor(records: readonly MediaRecord[], ref: string | null) {
  return ref ? records.find((record) => record.url === ref || record.id === ref) : undefined;
}
const SOURCES: readonly (readonly [RegExp, string])[] = [
  [/(^|\.)(letterboxd\.com|boxd\.it)$/, "Letterboxd"],
  [/(^|\.)goodreads\.com$/, "Goodreads"],
  [/(^|\.)openlibrary\.org$/, "Open Library"],
  [/(^|\.)netflix\.com$/, "Netflix"],
  [/(^|\.)steampowered\.com$/, "Steam"],
];
/** The page an item was imported from, when that is on the web rather than in the pod. */
export function originLink(origin: string | undefined, storageUrl: string) {
  if (!origin || origin.startsWith(storageUrl) || !URL.canParse(origin)) return undefined;
  const { hostname, protocol } = new URL(origin);
  if (protocol !== "https:") return undefined;
  return { href: origin, name: SOURCES.find(([host]) => host.test(hostname))?.[1] ?? hostname };
}
