// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import type { DatasetCore } from "@rdfjs/types";
import { isDirectChild } from "../../../docs/lib/model/layout";
import { isProjectComment } from "./comments";
import { DataFactory, Node, NS, node, parse, Store, serialize } from "./rdf";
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
  /** A conditional DELETE for this version may still reach the pod. */
  etag?: string | null | undefined;
}
/** What is in Trash. */
export interface DeletedItem {
  /** The copy's own address. */
  url: string;
  /** Never restore or purge a replacement for the copy the person saw. */
  etag?: string | null;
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
  /** Absent for a confirmed deletion, including copies made by earlier versions. */
  phase?: TrashPhase;
  /** The pod answered every removal, so none of this deletion's own can still arrive. */
  settled?: boolean;
  /** A restore retry must return to the same project, even after a reload. */
  destination?: string;
}
export type TrashPhase = "deleting" | "interrupted" | "restoring" | "purging";
export const phaseKey = `${NS.SCHEDULING}deletionState`;
/** Kept in place of a phase once a deletion has finished with every answer in. */
export const settledPhase = "deleted";
export const destinationKey = `${NS.SCHEDULING}initializationOwner`;
export const cleanupEtag = `${NS.SCHEDULING}cleanupEtag`;

export class TooLargeForTrash extends Error {
  constructor() {
    super("Too large to keep in Trash");
    this.name = "TooLargeForTrash";
  }
}
const partOf = (record: Node) => record.nodes(`${NS.DCT}hasPart`);
export const trashFolder = (projects: string) => new URL("../.trash/", projects).href;
/** Direct, canonical Turtle documents only. A project called 'comments' is valid too. */
export const documentIn = (url: string, folder: string) =>
  url.startsWith(folder) &&
  url.endsWith(".ttl") &&
  !/%25/i.test(url.slice(folder.length)) &&
  isDirectChild(url, folder) &&
  new URL(url).href === url;

/** Derive the owning tracker from the path, never from a link supplied in the document. */
export function originalProject(original: string, projects: string): string | undefined {
  if (!original.startsWith(projects)) return;
  const folder = new URL(".", original).href;
  const project = folder === projects ? original : `${folder.slice(0, -1)}.ttl`;
  if (
    !documentIn(original, folder) ||
    !documentIn(project, projects) ||
    !isDirectChild(project.slice(0, -4), projects)
  )
    return;
  return project;
}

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
  record.setText(phaseKey, "deleting");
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
    size += new TextEncoder().encode(text).length;
    if (text.length > MAX_PART || size > MAX_COPY) throw new TooLargeForTrash();
    const part = record.child();
    part.setIri(`${NS.DCT}source`, document.url);
    part.setText(`${NS.RDF}value`, text);
    // Record this before the first DELETE. The tab may close before any response.
    part.setText(cleanupEtag, document.etag ?? undefined);
    partOf(record).add(part);
  }
  // Escaping the embedded Turtle can grow it again. Leave room for the reader's byte limit.
  if (size > MAX_COPY / 2 && new TextEncoder().encode(await serialize(dataset)).length > MAX_COPY)
    throw new TooLargeForTrash();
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
  const projectUrl = original && originalProject(original, projects);
  if (!original || !projectUrl || !record.types.has(`${NS.PROV}Entity`)) return undefined;
  if (!deletedAt || Number.isNaN(+deletedAt)) return undefined;
  const state = record.text(phaseKey);
  const settled = state === settledPhase;
  const phase = settled ? undefined : state;
  if (
    phase !== undefined &&
    phase !== "deleting" &&
    phase !== "interrupted" &&
    phase !== "restoring" &&
    phase !== "purging"
  )
    return undefined;
  const destination = record.text(destinationKey);
  if (phase === "restoring" && (!destination || !documentIn(destination, projects)))
    return undefined;
  const parts = new Map<string, { text: string; etag: string | undefined }>();
  for (const part of partOf(record)) {
    const source = part.iri(`${NS.DCT}source`);
    const text = part.text(`${NS.RDF}value`);
    if (!source || text === undefined || parts.has(source)) return undefined;
    parts.set(source, { text, etag: part.text(cleanupEtag) });
  }
  const first = parts.get(original);
  if (!first) return undefined;
  const main = { url: original, dataset: await parse(original, first.text), etag: first.etag };
  const project = projectUrl === original;
  const folder = `${projectUrl.slice(0, -4)}/`;
  const rest: DeletedDocument[] = [];
  let comments = 0;
  // RDF sets are unordered. A stable order also gives replies stable names on a retry.
  for (const [source, { text, etag }] of [...parts].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (source === original) continue;
    const comment = documentIn(source, `${folder}comments/`);
    if (!comment && (!project || !documentIn(source, folder))) return undefined;
    const doc = { url: source, dataset: await parse(source, text), etag };
    if (comment) {
      if (!isProjectComment(doc, folder, project ? undefined : original)) return undefined;
      comments++;
    } else if (!new TaskItem(`${source}#it`, doc.dataset, DataFactory).isTask) return undefined;
    rest.push(doc);
  }
  const title = project
    ? new TaskTracker(`${original}#this`, main.dataset, DataFactory)
    : new TaskItem(`${original}#it`, main.dataset, DataFactory);
  if (title instanceof TaskTracker ? !title.isTracker : !title.isTask) return undefined;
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
      ...(phase && { phase }),
      ...(settled && { settled }),
      ...(phase === "restoring" && destination && { destination }),
    },
  };
}
export const isExpired = (deletedAt: Date, now = Date.now()) => now - +deletedAt > TRASH_DAYS * DAY;

/** Move this document's subjects and links together, including named reminders and metadata. */
export function restoredTask(main: DeletedDocument, url: string, project: string) {
  const dataset = new Store();
  const relocate = (value: Node) =>
    value.termType === "NamedNode" && value.value.startsWith(`${main.url}#`)
      ? node(url + value.value.slice(main.url.length), dataset)
      : value;
  for (const { subject, predicate, object } of main.dataset) {
    const from = relocate(new Node(subject, dataset, DataFactory));
    from.nodes(predicate.value).add(relocate(new Node(object, dataset, DataFactory)));
  }
  new TaskItem(`${url}#it`, dataset, DataFactory).project = project;
  return { url, dataset };
}

/** A project's name is part of its copy's: a new project then never takes the same address. */
export function trashName(original: string, projects: string, uuid: string): string {
  const name = new URL(".", original).href === projects ? original.slice(projects.length, -4) : "";
  return name ? `${name}.${uuid}.ttl` : `${uuid}.ttl`;
}
/** The names of deleted projects, from the addresses of their copies. */
export const trashedProjectNames = (urls: readonly string[]): string[] =>
  urls.flatMap((url) => /([^/]+)\.[^/.]+\.ttl$/.exec(url)?.[1] ?? []);
