// AUTHORED-BY Claude Opus 5.6
/** Lists going out as a file, and coming back from one. */
import {
  type MediaEntry,
  type MediaList,
  type MediaListData,
  type MediaListFile,
  type MediaRecord,
  mediaImportKey,
  newListItem,
} from "@jeswr/solid-media-log";
import { canBeListed, collections, listItemOf, viewList } from "./lists";
import { folded } from "./view";

/** The person's lists with what the shelf says of each title, which is what finds it again. */
export const listFiles = (
  lists: readonly MediaList[],
  records: readonly MediaRecord[],
): MediaListFile[] =>
  collections(lists).map(({ data }) => ({
    title: data.title,
    description: data.description,
    items: viewList(data, records).items.map(({ title, note, record }) => ({
      title,
      note,
      kind: record?.data.kind,
      year: record?.data.year,
      creator: record?.data.creator,
      origin: record?.data.origin,
    })),
  }));

/** The lists of a file that there is no list of the same name for yet: those are left alone. */
export function newLists(
  files: readonly MediaListFile[],
  lists: readonly MediaList[],
): MediaListFile[] {
  const known = new Set(collections(lists).map(({ data }) => folded(data.title)));
  return files.filter(({ title }) => {
    const name = folded(title);
    if (known.has(name)) return false;
    known.add(name);
    return true;
  });
}
/**
 * A new list as a file has it. A title that is on the shelf is that one there; any other is on the
 * list by its name alone, as being on a list doesn't say whether somebody wants to try it.
 */
export function listFrom(
  file: MediaListFile,
  records: readonly MediaRecord[],
): (url: string) => MediaListData {
  const works = new Map<string, MediaRecord>();
  for (const record of records) {
    if (!canBeListed(record)) continue;
    const key = mediaImportKey(record.data);
    if (!works.has(key)) works.set(key, record);
  }
  return (url) => {
    const listed = new Set<string>();
    return {
      title: file.title,
      description: file.description,
      purpose: "collection",
      items: file.items.flatMap(({ note, title, year, ...known }, at) => {
        const record =
          known.kind && works.get(mediaImportKey({ ...known, title, year } as MediaEntry));
        const item = record
          ? listItemOf(url, record)
          : newListItem(
              url,
              known.origin ?? `${url}#title-${at + 1}`,
              year ? `${title} (${year})` : title,
            );
        if (listed.has(item.item)) return [];
        listed.add(item.item);
        return [{ ...item, note }];
      }),
    };
  };
}
