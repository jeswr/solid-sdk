// AUTHORED-BY Claude Opus 5.6
/**
 * What a list says to the people it is shared with: its name and description, and of each title
 * what anyone could look up, with the note that the list gives it. It is a list like any other, in
 * a document that also describes the works, so nothing in it leads back to somebody's own log.
 */
import type { DatasetCore } from "@jeswr/fetch-rdf";
import { sanitizeText } from "@jeswr/model-runtime";
import { DataFactory, Store } from "n3";
import { nodes } from "./generated/model.js";
import {
  LIST_TEXT_LIMITS,
  MAX_LIST_ITEMS,
  parseMediaList,
  serializeMediaList,
  validateList,
} from "./lists.js";
import { type MediaKind, mediaUrl, WORK_TYPES } from "./model.js";

export interface SharedMediaTitle {
  title: string;
  /** Unknown for something that has left the shelf. */
  kind?: MediaKind | undefined;
  creator?: string | undefined;
  year?: number | undefined;
  /** A picture on the web. */
  cover?: string | undefined;
  /** Why it is on the list. */
  note?: string | undefined;
}
export interface SharedMediaList {
  title: string;
  description?: string | undefined;
  /** In order. */
  items: SharedMediaTitle[];
}
const text = (value: string | undefined, limit: number) =>
  sanitizeText(
    sanitizeText(value ?? "")
      .trim()
      .slice(0, limit),
  ).trim();
const yearOf = (year: number | undefined) =>
  year !== undefined && Number.isInteger(year) && year >= 1000 && year <= 9999 ? year : undefined;
/** The list as it is stored and as it is read, with a limit to everything in it. */
function bounded({ title, description, items }: SharedMediaList): SharedMediaList {
  const { name, long } = LIST_TEXT_LIMITS;
  return {
    title: text(title, name) || "Untitled",
    description: text(description, long) || undefined,
    items: items.slice(0, MAX_LIST_ITEMS).map((item) => ({
      title: text(item.title, name) || "Untitled",
      kind: item.kind,
      creator: text(item.creator, name) || undefined,
      year: yearOf(item.year),
      cover: item.cover === undefined ? undefined : mediaUrl(item.cover),
      note: text(item.note, long) || undefined,
    })),
  };
}
/** The same for two lists that say the same, whether they were made here or read. */
export const sharedListText = (list: SharedMediaList): string => {
  const { title, description, items } = bounded(list);
  return JSON.stringify([
    title,
    description ?? null,
    items.map((item) =>
      [item.title, item.kind, item.creator, item.year, item.cover, item.note].map(
        (value) => value ?? null,
      ),
    ),
  ]);
};
export async function serializeSharedMediaList(
  url: string,
  list: SharedMediaList,
): Promise<string> {
  const { title, description, items } = bounded(list);
  const works = new Store();
  items.forEach(({ title: name, kind, creator, year, cover }, index) => {
    const iri = `${url}#title-${index + 1}`;
    const work = new nodes.MediaLog.work.Wrapper(iri, works, DataFactory).mark();
    work.title = name;
    work.creator = creator;
    work.year = year;
    work.cover = cover;
    if (!kind) return;
    work.workType = WORK_TYPES[kind];
    work.types.add(WORK_TYPES[kind]);
  });
  return serializeMediaList(
    url,
    validateList({
      title,
      description,
      purpose: "collection",
      items: items.map(({ title: name, note }, index) => ({
        id: `${url}#item-${index + 1}`,
        item: `${url}#title-${index + 1}`,
        name,
        note,
      })),
    }),
    works,
  );
}
/** Reads a list that someone else may have written; only what is in its own document counts. */
export function parseSharedMediaList(
  url: string,
  dataset: DatasetCore,
): SharedMediaList | undefined {
  const list = parseMediaList(url, dataset);
  if (!list) return undefined;
  return bounded({
    title: list.title,
    description: list.description,
    items: list.items.slice(0, MAX_LIST_ITEMS).map(({ item, name, note }) => {
      const work = new nodes.MediaLog.work.Wrapper(item, dataset, DataFactory);
      const type = work.workType?.replace("https://schema.org/", "http://schema.org/");
      return {
        title: work.title ?? name ?? "",
        kind: (Object.keys(WORK_TYPES) as MediaKind[]).find((kind) => WORK_TYPES[kind] === type),
        creator: work.creator,
        year: work.year,
        cover: work.cover,
        note,
      };
    }),
  });
}
