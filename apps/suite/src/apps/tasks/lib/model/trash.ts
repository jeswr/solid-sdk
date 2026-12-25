// AUTHORED-BY Claude Opus 5.6
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory, type Node, NS, node, parse, Store, serialize } from "./rdf";
import { TaskItem } from "./task";
import { TaskTracker } from "./tracker";

/** How long what is deleted stays in Trash at least. */
export const TRASH_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;
/** A copy larger than this could not be read again: the pod's documents are read up to 16 MB. */
const MAX_COPY = 8 * 1024 * 1024;
/** One value in it can be as long as this. */
const MAX_PART = 1000 * 1000;

/** A document that was deleted, exactly as it was. */
export interface DeletedDocument {
  url: string;
  dataset: DatasetCore;
}
/** What is in Trash. */
export interface DeletedItem {
  /** The copy's own address. */
  url: string;
  kind: "task" | "project";
  title: string;
  /** Where it was. */
  original: string;
  /** The project a task was in; a project's own address. */
  projectUrl: string;
  projectTitle: string | undefined;
  deletedAt: Date;
  /** The tasks in a deleted project. */
  tasks: number;
  comments: number;
}
export class TooLargeForTrash extends Error {
  constructor() {
    super("Too large to keep in Trash");
    this.name = "TooLargeForTrash";
  }
}
const partOf = (record: Node) => record.nodes(`${NS.DCT}hasPart`);
const isComment = (url: string) => new URL(".", url).pathname.endsWith("/comments/");

/**
 * One document for everything a deletion takes away: the task or project first, then what
 * belonged to it. Each is kept as text, so it comes back exactly as it was, and no other app
 * takes a deleted task for one that is still there.
 */
export async function trashCopy(
  url: string,
  [main, ...rest]: readonly [DeletedDocument, ...DeletedDocument[]],
  details: {
    deletedAt: Date;
    deletedBy: string;
    title: string;
    project?: string;
    projectTitle?: string | undefined;
  },
): Promise<Store> {
  const dataset = new Store();
  const record = node(url, dataset);
  record.types.add(`${NS.PROV}Entity`);
  record.setIri(`${NS.PROV}wasDerivedFrom`, main.url);
  record.setDate(`${NS.PROV}invalidatedAtTime`, details.deletedAt);
  record.setIri(`${NS.PROV}wasAttributedTo`, details.deletedBy);
  record.setText(`${NS.DCT}title`, details.title);
  record.setIri(`${NS.DCT}isPartOf`, details.project);
  if (details.project)
    node(details.project, dataset).setText(`${NS.DCT}title`, details.projectTitle);
  let size = 0;
  for (const document of [main, ...rest]) {
    const text = await serialize(document.dataset);
    size += text.length;
    if (text.length > MAX_PART || size > MAX_COPY) throw new TooLargeForTrash();
    const part = record.child();
    part.setIri(`${NS.DCT}source`, document.url);
    part.setText(`${NS.RDF}value`, text);
    partOf(record).add(part);
  }
  return dataset;
}

/**
 * Reads a copy. Its documents are only ever those the deletion could have taken: a task and its
 * comments, or a project and what was in its own folder. Undefined for anything else.
 */
export async function readTrashCopy(
  url: string,
  dataset: DatasetCore,
  projects: string,
): Promise<{ item: DeletedItem; main: DeletedDocument; rest: DeletedDocument[] } | undefined> {
  const record = node(url, dataset);
  const original = record.iri(`${NS.PROV}wasDerivedFrom`);
  const deletedAt = record.date(`${NS.PROV}invalidatedAtTime`);
  if (!original?.startsWith(projects) || !original.endsWith(".ttl")) return undefined;
  if (new URL(original).href !== original) return undefined;
  if (!deletedAt || Number.isNaN(+deletedAt)) return undefined;
  const parts = new Map<string, string>();
  for (const part of partOf(record)) {
    const source = part.iri(`${NS.DCT}source`);
    const text = part.text(`${NS.RDF}value`);
    if (source && text !== undefined) parts.set(source, text);
  }
  const text = parts.get(original);
  if (text === undefined) return undefined;
  const main = { url: original, dataset: await parse(original, text) };
  const project = new URL(".", original).href === projects;
  const folder = project ? original.replace(/\.ttl$/, "/") : new URL(".", original).href;
  const inFolder = new RegExp(project ? "^(comments/)?[^/?#]+\\.ttl$" : "^comments/[^/?#]+\\.ttl$");
  const rest: DeletedDocument[] = [];
  for (const [source, body] of parts)
    if (
      source !== original &&
      source.startsWith(folder) &&
      new URL(source).href === source &&
      inFolder.test(source.slice(folder.length))
    )
      rest.push({ url: source, dataset: await parse(source, body) });
  const comments = rest.filter((document) => isComment(document.url)).length;
  const title = project
    ? new TaskTracker(`${original}#this`, main.dataset, DataFactory)
    : new TaskItem(`${original}#it`, main.dataset, DataFactory);
  if (title instanceof TaskTracker ? !title.isTracker : !title.isTask) return undefined;
  const projectUrl = project ? original : folder.replace(/\/$/, ".ttl");
  return {
    main,
    rest,
    item: {
      url,
      kind: project ? "project" : "task",
      title: title.title || "Untitled",
      original,
      projectUrl,
      projectTitle: project ? undefined : node(projectUrl, dataset).text(`${NS.DCT}title`),
      deletedAt,
      tasks: rest.length - comments,
      comments,
    },
  };
}
export const isExpired = (deletedAt: Date, now = Date.now()) => now - +deletedAt > TRASH_DAYS * DAY;

/** A project's name is part of its copy's: a new project then never takes the same address. */
export function trashName(original: string, projects: string, uuid: string): string {
  const name = new URL(".", original).href === projects ? original.slice(projects.length, -4) : "";
  return name ? `${name}.${uuid}.ttl` : `${uuid}.ttl`;
}
/** The names of deleted projects, from the addresses of their copies. */
export const trashedProjectNames = (urls: readonly string[]): string[] =>
  urls.flatMap((url) => /([^/.]+)\.[^/.]+\.ttl$/.exec(url)?.[1] ?? []);
