// AUTHORED-BY Claude Opus 5.6
import {
  type MediaList,
  type MediaListData,
  type MediaListEdit,
  type MediaListItem,
  type MediaRecord,
  mediaImportKey,
  mediaUrl,
  mediaWorkIri,
  newListItem,
} from "@jeswr/solid-media-log";
import { addedAt } from "./added";
import { folded } from "./view";

export const LISTS_HREF = "/media/lists";
/** A list's own page. The address is only compared with the lists that were read, never opened. */
export const listHref = (list: Pick<MediaList, "url">) =>
  `/media/list?${new URLSearchParams({ ref: list.url })}`;
/** The lists that people make; the one for what is next has a place of its own. */
export const collections = (lists: readonly MediaList[]): MediaList[] =>
  lists
    .filter(({ data }) => data.purpose === "collection")
    .sort((a, b) =>
      a.data.title.localeCompare(b.data.title, undefined, { sensitivity: "base", numeric: true }),
    );
export const upNextList = (lists: readonly MediaList[]) =>
  lists.find(({ data }) => data.purpose === "up-next");

/** The entry that an item of a list stands for, by every name that it may have had. */
export function workIndex(records: readonly MediaRecord[]): Map<string, MediaRecord> {
  const works = new Map<string, MediaRecord>();
  for (const record of records) {
    works.set(mediaWorkIri(record), record);
    if (!works.has(record.id)) works.set(record.id, record);
  }
  // An imported original that was changed here became an entry, which names where it came from.
  for (const record of records) {
    const { origin } = record.data;
    if (origin && !works.has(origin)) works.set(origin, record);
  }
  return works;
}
export interface ListedItem extends MediaListItem {
  /** Missing when it was deleted from the shelf. */
  record?: MediaRecord | undefined;
  title: string;
  finished: boolean;
}
export interface ListView {
  items: ListedItem[];
  finished: number;
}
/** A list with what the shelf says of each item. A work counts as finished in any of its logs. */
export function viewList(data: MediaListData, records: readonly MediaRecord[]): ListView {
  const works = workIndex(records);
  const seen = new Set(
    records.flatMap((record) =>
      record.data.status === "finished" ? [mediaImportKey(record.data)] : [],
    ),
  );
  const items = data.items.map((item) => {
    const record = works.get(item.item);
    return {
      ...item,
      record,
      title: record?.data.title ?? item.name ?? "Untitled",
      finished: !!record && seen.has(mediaImportKey(record.data)),
    };
  });
  return { items, finished: items.filter(({ finished }) => finished).length };
}
/** "12 titles, 4 finished". */
export function listCount({ items, finished }: ListView): string {
  if (!items.length) return "Nothing on it yet";
  const titles = `${items.length} ${items.length === 1 ? "title" : "titles"}`;
  return finished ? `${titles} · ${finished} finished` : titles;
}
/** The lists that a work is on, through any of its logs. */
export function listsWith(
  lists: readonly MediaList[],
  record: MediaRecord,
  records: readonly MediaRecord[],
): { list: MediaList; item: MediaListItem }[] {
  const works = workIndex(records);
  const key = mediaImportKey(record.data);
  return collections(lists).flatMap((list) => {
    const item = list.data.items.find((listed) => {
      const other = works.get(listed.item);
      return other ? other.id === record.id || mediaImportKey(other.data) === key : false;
    });
    return item ? [{ list, item }] : [];
  });
}
/** The ones that a list doesn't have yet, each work once. */
export function missingFrom(
  data: MediaListData,
  chosen: readonly MediaRecord[],
  records: readonly MediaRecord[],
): MediaRecord[] {
  const works = workIndex(records);
  const known = new Set(
    data.items.flatMap(({ item }) => {
      const record = works.get(item);
      return record ? [mediaImportKey(record.data)] : [];
    }),
  );
  return chosen.filter((record) => {
    const key = mediaImportKey(record.data);
    if (known.has(key)) return false;
    known.add(key);
    return true;
  });
}
export const listItemOf = (url: string, record: MediaRecord): MediaListItem =>
  newListItem(url, mediaWorkIri(record), record.data.title);

/** What on the shelf fits what is typed, titles that begin with it first. */
export function suggestTitles(
  records: readonly MediaRecord[],
  query: string,
  most = 8,
): MediaRecord[] {
  const words = folded(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const rank = ({ data }: MediaRecord) => {
    const title = folded(data.title);
    if (title.startsWith(words.join(" "))) return 0;
    if (words.every((word) => title.includes(word))) return 1;
    const text = `${title} ${folded(data.creator ?? "")}`;
    return words.every((word) => text.includes(word)) ? 2 : 3;
  };
  return records
    .map((record) => ({ record, at: rank(record) }))
    .filter(({ at }) => at < 3)
    .sort((a, b) => a.at - b.at)
    .slice(0, most)
    .map(({ record }) => record);
}

/** What someone wants to try: in the order they gave it, then the latest addition first. */
export function upNext(
  records: readonly MediaRecord[],
  list: MediaListData | undefined,
): MediaRecord[] {
  const wanted = records.filter(({ data }) => data.status === "want");
  const works = workIndex(wanted);
  const placed = new Set(list?.items.flatMap(({ item }) => works.get(item) ?? []));
  const later = wanted
    .filter((record) => !placed.has(record))
    .sort((a, b) => {
      const [x, y] = [addedAt(a), addedAt(b)];
      return x === y ? a.data.title.localeCompare(b.data.title) : x > y ? -1 : 1;
    });
  return [...placed, ...later];
}
/** Whether it has an address yet: what is still being saved for the first time can't be on a list. */
export const canBeListed = (record: MediaRecord) => !!mediaUrl(mediaWorkIri(record));
/**
 * Moves something in the order for what is next. `shown` is the part of the order that the person
 * sees, such as only books; it is put after the one that comes before it there. What stands above
 * it must be in the list too, or the list could not say that it does.
 */
export function moveUpNext(
  order: readonly MediaRecord[],
  shown: readonly MediaRecord[],
  from: number,
  to: number,
  list: MediaListData | undefined,
): ((url: string) => MediaListEdit[]) | undefined {
  const moved = shown[from];
  const rest = shown.filter((record) => record !== moved);
  if (!moved || from === to || !canBeListed(moved)) return undefined;
  const next = order.filter((record) => record !== moved);
  const before = rest[to - 1];
  const place = before
    ? next.indexOf(before) + 1
    : Math.max(0, next.indexOf(rest[to] as MediaRecord));
  next.splice(place, 0, moved);
  const works = workIndex(order);
  const listed = new Set(list?.items.flatMap(({ item }) => works.get(item) ?? []));
  const last = Math.max(place, listed.size - 1);
  const added = next
    .slice(0, last + 1)
    .filter((record) => !listed.has(record) && canBeListed(record));
  const previous = next.slice(0, place).findLast(canBeListed);
  const name = (record: MediaRecord) => {
    const names = workIndex([record]);
    return list?.items.find(({ item }) => names.has(item))?.item ?? mediaWorkIri(record);
  };
  return (url) => [
    { kind: "add", items: added.map((record) => listItemOf(url, record)) },
    { kind: "move", id: name(moved), after: previous ? name(previous) : null, to: place },
  ];
}
/** Works in the order for what is next that are no longer wanted, so that it doesn't fill up. */
export function settledWorks(
  list: MediaListData | undefined,
  records: readonly MediaRecord[],
): string[] {
  const works = workIndex(records);
  return (list?.items ?? []).flatMap(({ item }) => {
    const status = works.get(item)?.data.status;
    return status && status !== "want" ? [item] : [];
  });
}
/**
 * Takes a work out of the order for what is next, and puts it back where it was. By its work, as
 * the list may still be being saved for the first time, when its items have no lasting names.
 */
export function leaveUpNext(
  data: MediaListData | undefined,
  record: MediaRecord,
): { edits: (url: string) => MediaListEdit[]; undo: (url: string) => MediaListEdit[] } | undefined {
  const names = workIndex([record]);
  const at = data?.items.findIndex(({ item }) => names.has(item)) ?? -1;
  const item = data?.items[at];
  if (!item) return undefined;
  return {
    edits: () => [{ kind: "remove", ids: [item.item] }],
    undo: (url) => {
      const { id } = item.id.startsWith(url) ? item : listItemOf(url, record);
      return [{ kind: "restore", items: [{ at, item: { ...item, id } }] }];
    },
  };
}
/** What takes something out of a list, and what puts it back where it was. */
export function takeOut(
  data: MediaListData,
  ids: readonly string[],
): { edits: MediaListEdit[]; undo: MediaListEdit[] } {
  const taken = data.items.flatMap((item, at) => (ids.includes(item.id) ? [{ at, item }] : []));
  return {
    edits: [{ kind: "remove", ids: taken.map(({ item }) => item.id) }],
    undo: [{ kind: "restore", items: taken }],
  };
}
/** Moves an item of a list to a place, told by the item that comes before it there. */
export function moveListed(data: MediaListData, from: number, to: number): MediaListEdit[] {
  const moved = data.items[from];
  if (!moved || from === to) return [];
  const rest = data.items.filter((item) => item !== moved);
  return [{ kind: "move", id: moved.id, after: rest[to - 1]?.id ?? null, to }];
}
/** The list as text, to send to someone. Notes to oneself are not part of a list. */
export function listText(data: MediaListData, { items }: ListView): string {
  return [
    data.title,
    ...(data.description ? [data.description] : []),
    "",
    ...items.map(({ title, record, note }, index) => {
      const facts = [record?.data.creator, record?.data.year].filter(Boolean).join(", ");
      return `${index + 1}. ${title}${facts ? ` (${facts})` : ""}${note ? `: ${note}` : ""}`;
    }),
  ].join("\n");
}
