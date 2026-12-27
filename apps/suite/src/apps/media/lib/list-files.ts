// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
/** Lists going out as a file, and coming back from one. */
import {
  type MediaList,
  type MediaListData,
  type MediaListFile,
  type MediaListItem,
  type MediaRecord,
  mediaImportKey,
  mediaListNameKey,
  newListItem,
} from "@jeswr/solid-media-log";
import { canBeListed, collections, listItemOf, workIndex } from "./lists";

/** The person's lists with what the shelf says of each title, which is what finds it again. */
export function listFiles(
  lists: readonly MediaList[],
  records: readonly MediaRecord[],
): MediaListFile[] {
  const works = workIndex(records);
  return collections(lists).map(({ data }) => ({
    title: data.title,
    description: data.description,
    items: data.items.map(({ item, name, note }) => {
      const entry = works.get(item)?.data;
      return {
        title: entry?.title ?? name ?? "Untitled",
        note,
        kind: entry?.kind,
        year: entry?.year,
        creator: entry?.creator,
        origin: entry?.origin,
      };
    }),
  }));
}

/** The lists of a file that there is no list of the same name for yet: those are left alone. */
export function newLists(
  files: readonly MediaListFile[],
  lists: readonly MediaList[],
): MediaListFile[] {
  const known = new Set(collections(lists).map(({ data }) => mediaListNameKey(data.title)));
  return files.filter(({ title }) => {
    const name = mediaListNameKey(title);
    if (known.has(name)) return false;
    known.add(name);
    return true;
  });
}
/** Build this index just once even when an export holds hundreds of lists. */
export function worksForLists(records: readonly MediaRecord[]): ReadonlyMap<string, MediaRecord> {
  const works = new Map<string, MediaRecord>();
  for (const record of records) {
    if (!canBeListed(record)) continue;
    const key = mediaImportKey(record.data);
    if (!works.has(key)) works.set(key, record);
  }
  return works;
}

/** Match saved works. A title on a list alone does not mean the person wants it on the shelf. */
export function listFrom(
  file: MediaListFile,
  records: readonly MediaRecord[] | ReadonlyMap<string, MediaRecord>,
): (url: string) => MediaListData {
  const works = "get" in records ? records : worksForLists(records);
  return (url) => {
    // A list can hold a work just once. A repeated row may carry a different note.
    // Keep the first position and every distinct note in the order it appeared.
    const listed = new Map<string, { item: MediaListItem; notes: Set<string> }>();
    for (const [at, { note, title, year, ...known }] of file.items.entries()) {
      const record =
        known.kind &&
        works.get(mediaImportKey({ ...known, kind: known.kind, title, year, status: "want" }));
      const item = record
        ? listItemOf(url, record)
        : newListItem(
            url,
            known.origin ?? `${url}#title-${at + 1}`,
            year ? `${title} (${year})` : title,
          );
      const entry = listed.get(item.item) ?? { item, notes: new Set<string>() };
      if (note) entry.notes.add(note);
      listed.set(item.item, entry);
    }
    return {
      title: file.title,
      description: file.description,
      purpose: "collection",
      items: Array.from(listed.values(), ({ item, notes }) => ({
        ...item,
        note: [...notes].join("\n\n") || undefined,
      })),
    };
  };
}
