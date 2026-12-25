// AUTHORED-BY Claude Opus 5.6
import type { DatasetCore } from "@jeswr/fetch-rdf";
import { sanitizeText } from "@jeswr/model-runtime";
import { DataFactory, Store } from "n3";
import { entities } from "./generated/model.js";
import { mediaUrl } from "./model.js";

export const LIST = "https://jeswr.org/ns/media-log#List";
/** `up-next` is the person's own order for what they want to try; an app keeps one. */
export type ListPurpose = "collection" | "up-next";
export interface MediaListItem {
  /** The item's own identifier. It stays the same when the item is moved. */
  id: string;
  /** The work it stands for: the `#work` of an entry, or an imported original. */
  item: string;
  /** What it was called when it was added, for when the entry is gone. */
  name?: string | undefined;
  /** Why it is on the list. */
  note?: string | undefined;
}
export interface MediaListData {
  title: string;
  description?: string | undefined;
  purpose: ListPurpose;
  /** In order. */
  items: MediaListItem[];
}
export interface MediaList {
  url: string;
  etag: string | null;
  data: MediaListData;
}
/**
 * One change to a list. Where it names an item, that is by its identifier, or by its work in a list
 * that holds each work once. It is told as what was done and not as the outcome, so that it can be done again
 * to a list that another device changed meanwhile and both changes stay.
 */
export type MediaListEdit =
  | {
      kind: "details";
      title?: string;
      description?: string | undefined;
      /** What these were when the person began to change them, where that is to be compared. */
      before?: Pick<MediaListData, "title" | "description">;
    }
  /** Works that are on the list already are left where they are. */
  | { kind: "add"; items: readonly MediaListItem[]; at?: number }
  | { kind: "remove"; ids: readonly string[] }
  /** Puts it after another item, or first. `to` is its place if that item is gone. */
  | { kind: "move"; id: string; after: string | null; to: number }
  | {
      kind: "note";
      id: string;
      note: string | undefined;
      before?: { note: string | undefined };
    }
  /** Undoes a removal: each item goes back to the place it had. */
  | { kind: "restore"; items: readonly { at: number; item: MediaListItem }[] };

/** Another device changed the same text since the person began to. `current` is how it is now. */
export class MediaListChangedError extends TypeError {
  constructor(readonly current: MediaListData) {
    super("This was changed somewhere else. Your changes are still here. Save again to keep them.");
  }
}
const MAX_NAME = 500;
const MAX_TEXT = 20_000;
export const LIST_TEXT_LIMITS = { name: MAX_NAME, long: MAX_TEXT } as const;
/** Far more than anyone reads, and still quick to save as one file. */
export const MAX_LIST_ITEMS = 2000;

/** The work of an entry in this pod, or an imported original as its connector names it. */
export const mediaWorkIri = (record: { id: string; url: string | null }) =>
  record.url ? `${record.url}#work` : record.id;

export function newListItem(url: string, item: string, name: string): MediaListItem {
  return { id: `${url}#item-${crypto.randomUUID()}`, item, name: name.slice(0, MAX_NAME) };
}
export function validateList(data: MediaListData): MediaListData {
  const title = sanitizeText(data.title).trim();
  if (!title || title.length > MAX_NAME)
    throw new TypeError("Enter a name of up to 500 characters");
  const text = [data.description, ...data.items.map(({ note }) => note)];
  if (text.some((value) => (value?.length ?? 0) > MAX_TEXT))
    throw new TypeError("The description or note is too long");
  if (data.items.length > MAX_LIST_ITEMS)
    throw new TypeError(`A list holds up to ${MAX_LIST_ITEMS} titles`);
  if (data.items.some(({ item }) => !mediaUrl(item)))
    throw new TypeError("This title can't be put on a list yet");
  return { ...data, title, description: data.description?.trim() || undefined };
}
/** Do some changes in turn. What no longer applies, such as a move of an item that is gone, is left out. */
export function editMediaList(data: MediaListData, edits: readonly MediaListEdit[]): MediaListData {
  const next = { ...data, items: [...data.items] };
  const { items } = next;
  /** Items that another device had added first, under identifiers of its own. */
  const known = new Map<string, string>();
  const at = (id: string) => {
    const actual = known.get(id) ?? id;
    return items.findIndex((item) => item.id === actual || item.item === actual);
  };
  const insert = (item: MediaListItem, position: number) => {
    const same = items.find((other) => other.item === item.item || other.id === item.id);
    if (same) known.set(item.id, same.id);
    else items.splice(position, 0, item);
    return !same;
  };
  /** Whether a text is neither what the person began with nor what they made of it. */
  const other = (now?: string, before?: string, after?: string) =>
    ![before?.trim(), after?.trim()].some((known) => (known || undefined) === (now || undefined));
  for (const edit of edits) {
    if (edit.kind === "details") {
      const { before } = edit;
      if (
        before &&
        ((edit.title !== undefined && other(next.title, before.title, edit.title)) ||
          ("description" in edit && other(next.description, before.description, edit.description)))
      )
        throw new MediaListChangedError(data);
      if (edit.title !== undefined) next.title = edit.title;
      if ("description" in edit) next.description = edit.description;
    } else if (edit.kind === "add") {
      let position = edit.at ?? items.length;
      for (const item of edit.items) if (insert(item, position)) position++;
    } else if (edit.kind === "remove") {
      for (const id of edit.ids) {
        const position = at(id);
        if (position >= 0) items.splice(position, 1);
      }
    } else if (edit.kind === "restore") {
      for (const { at: position, item } of [...edit.items].sort((a, b) => a.at - b.at))
        insert(item, position);
    } else {
      const position = at(edit.id);
      const item = items[position];
      if (!item) continue;
      if (edit.kind === "note") {
        if (edit.before && other(item.note, edit.before.note, edit.note))
          throw new MediaListChangedError(data);
        items[position] = { ...item, note: edit.note?.trim() || undefined };
        continue;
      }
      items.splice(position, 1);
      const after = edit.after === null ? 0 : at(edit.after) + 1;
      items.splice(edit.after !== null && !after ? edit.to : after, 0, item);
    }
  }
  return validateList(next);
}

const listSubject = (url: string) => `${url}#it`;
/** Puts a list into a document, and leaves everything else that the document says as it is. */
function write(url: string, dataset: Store, data: MediaListData) {
  const list = new entities.MediaList.Wrapper(listSubject(url), dataset, DataFactory).mark();
  list.title = data.title;
  list.description = data.description;
  list.listPurpose = data.purpose;
  const before = parseMediaList(url, dataset);
  const kept = new Set(data.items.map(({ id }) => id));
  for (const { id } of before?.items ?? []) {
    if (kept.has(id)) continue;
    list.items.delete(id);
    dataset.removeQuads(dataset.getQuads(DataFactory.namedNode(id), null, null, null));
  }
  data.items.forEach(({ id, item, name, note }, index) => {
    list.items.add(id);
    const entry = new entities.MediaListItem.Wrapper(id, dataset, DataFactory).mark();
    entry.item = item;
    entry.position = index + 1;
    entry.name = name;
    entry.description = note;
  });
  const saved = parseMediaList(url, dataset);
  if (saved?.items.length !== data.items.length) throw new TypeError("This list cannot be saved");
}
export async function serializeMediaList(
  url: string,
  data: MediaListData,
  document: DatasetCore = new Store(),
): Promise<string> {
  const dataset = new Store([...document]);
  write(url, dataset, validateList(data));
  return entities.MediaList.storeToTurtle(dataset);
}
/** Items come back in order; where two say the same position, their identifiers decide. */
export function parseMediaList(url: string, dataset: DatasetCore): MediaListData | undefined {
  const list = entities.MediaList.parse(listSubject(url), dataset);
  if (!list) return undefined;
  const items = (list.items ?? []).flatMap((id) => {
    const item = entities.MediaListItem.parse(id, dataset);
    return item && mediaUrl(item.item) ? [{ id, ...item }] : [];
  });
  items.sort((a, b) => a.position - b.position || (a.id < b.id ? -1 : 1));
  return {
    title: list.title,
    description: list.description,
    purpose: list.listPurpose,
    items: items.map(({ id, item, name, description }) => ({ id, item, name, note: description })),
  };
}
