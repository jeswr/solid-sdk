// AUTHORED-BY Claude Opus 5.6
// The messages an account has starred: a schema.org BookmarkAction for each, in a folder of their
// own that is checked to be its owner's alone before one is added. What is said of a message is
// its address, its room, who wrote it and when, and a line of its text, so that the list can be
// shown, and somebody blocked left out of it, before (or without) reading the room.
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { sanitizeText } from "@jeswr/solid-chat-interop";
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import { type ChatDocument, ChatIoError, ensureContainer, loadChat, saveChat } from "./io";
import { roomContainer } from "./paths";
import { ChatNode, NS, RDF_TYPE, readDate, readRefs, readText } from "./rdf";
import { httpIri, isoDate, strongEtag } from "./validation";

export interface StarredMessage {
  /** The message's address. */
  id: string;
  room: string;
  author: string | undefined;
  published: string | undefined;
  inReplyTo: string | undefined;
  /** The start of its text when it was starred. */
  preview: string;
  /** When it was starred, where the record says. */
  starred: string | undefined;
}
export type NewStar = Omit<StarredMessage, "starred">;

const ACTION = `${NS.SCHEMA}BookmarkAction`;
const OBJECT = `${NS.SCHEMA}object`;
const AGENT = `${NS.SCHEMA}agent`;
const ITEMS = `${NS.AS}items`;

export function starredFolder(storage: string): string {
  return `${roomContainer(storage)}settings/chat-starred/`;
}
export function starredUrl(storage: string): string {
  return `${starredFolder(storage)}messages.ttl`;
}
const byTime = (a: StarredMessage, b: StarredMessage) =>
  (b.published ?? "").localeCompare(a.published ?? "") || a.id.localeCompare(b.id);
/** The owner's own stars, the newest message first and each one once. Anything else is ignored. */
export function readStarred(url: string, dataset: DatasetCore, owner: string): StarredMessage[] {
  const found = new Map<string, StarredMessage>();
  for (const star of readRefs(dataset, `${httpIri(url)}#it`, ITEMS)) {
    if (
      !readRefs(dataset, star, RDF_TYPE).includes(ACTION) ||
      !readRefs(dataset, star, AGENT).includes(owner)
    )
      continue;
    const [id] = readRefs(dataset, star, OBJECT);
    const [room] = id === undefined ? [] : readRefs(dataset, id, `${NS.AS}context`);
    if (id === undefined || room === undefined || found.has(id)) continue;
    found.set(id, {
      id,
      room,
      author: readRefs(dataset, id, `${NS.AS}attributedTo`)[0],
      published: readDate(dataset, id, `${NS.AS}published`),
      inReplyTo: readRefs(dataset, id, `${NS.AS}inReplyTo`)[0],
      preview: sanitizeText(readText(dataset, id, `${NS.AS}summary`) ?? ""),
      starred: readDate(dataset, star, `${NS.AS}published`),
    });
  }
  return [...found.values()].sort(byTime);
}
/** Copy-on-write; starring a message twice keeps the first record. */
export function addStar(
  url: string,
  dataset: DatasetCore,
  owner: string,
  { id, room, author, published, inReplyTo, preview }: NewStar,
  at: Date,
): Store {
  const result = new Store([...dataset]);
  for (const iri of [owner, id, room, author, inReplyTo]) if (iri !== undefined) httpIri(iri);
  isoDate(at);
  if (readStarred(url, result, owner).some((star) => star.id === id)) return result;
  const list = new ChatNode(`${httpIri(url)}#it`, result, DataFactory);
  const subject = `${url}#star-${crypto.randomUUID()}`;
  list.types.add(`${NS.AS}Collection`);
  list.refs(ITEMS).add(subject);
  const star = new ChatNode(subject, result, DataFactory);
  star.types.add(ACTION);
  star.setIri(AGENT, owner);
  star.setIri(OBJECT, id);
  star.setDate(`${NS.AS}published`, at);
  const message = new ChatNode(id, result, DataFactory);
  message.setIri(`${NS.AS}context`, room);
  message.setText(`${NS.AS}summary`, sanitizeText(preview));
  if (author !== undefined) message.setIri(`${NS.AS}attributedTo`, author);
  if (inReplyTo !== undefined) message.setIri(`${NS.AS}inReplyTo`, inReplyTo);
  if (published !== undefined) message.setDate(`${NS.AS}published`, new Date(published));
  return result;
}
/** Removes every record of the message, whichever device wrote it, and what was said of it. */
export function removeStar(url: string, dataset: DatasetCore, id: string): Store {
  const result = new Store([...dataset]);
  const items = new ChatNode(`${httpIri(url)}#it`, result, DataFactory).refs(ITEMS);
  for (const star of readRefs(result, `${url}#it`, ITEMS))
    if (readRefs(result, star, OBJECT).includes(id)) {
      items.delete(star);
      result.deleteMatches(DataFactory.namedNode(star));
      result.deleteMatches(DataFactory.namedNode(id));
    }
  return result;
}

async function load(
  fetch: typeof globalThis.fetch,
  storage: string,
): Promise<ChatDocument | undefined> {
  try {
    return await loadChat(fetch, storage, starredUrl(storage));
  } catch (error) {
    if (error instanceof RdfFetchError && (error.status === 404 || error.status === 410))
      return undefined;
    throw error;
  }
}
export async function loadStarred(
  fetch: typeof globalThis.fetch,
  storage: string,
  owner: string,
): Promise<StarredMessage[]> {
  const document = await load(fetch, roomContainer(storage));
  return document ? readStarred(document.url, document.dataset, owner) : [];
}
export interface StarChange {
  star?: NewStar;
  unstar?: string;
  at: Date;
  /** Seals the folder when this call `created` it, else checks it; throws when others can read it. */
  secure(folder: string, created: boolean): Promise<void>;
}
/**
 * Star or unstar one message. The folder is shown to be the owner's alone before a star is added:
 * where it can't be, nothing is written. Taking one away reveals nothing, so it needs no check. A
 * write that lost a race is made again on what won it, once.
 */
export async function saveStarred(
  fetch: typeof globalThis.fetch,
  storage: string,
  owner: string,
  change: StarChange,
): Promise<StarredMessage[]> {
  for (let attempt = 0; ; attempt++)
    try {
      return await write(fetch, roomContainer(storage), owner, change);
    } catch (error) {
      if (!(error instanceof ChatIoError && error.status === 412) || attempt) throw error;
    }
}
async function write(
  fetch: typeof globalThis.fetch,
  base: string,
  owner: string,
  { star, unstar, at, secure }: StarChange,
): Promise<StarredMessage[]> {
  const url = starredUrl(base);
  const current = await load(fetch, base);
  const before = current?.dataset ?? new Store();
  let after = new Store([...before]);
  if (star) after = addStar(url, after, owner, star, at);
  if (unstar !== undefined) after = removeStar(url, after, unstar);
  const list = readStarred(url, after, owner);
  if (after.size === before.size) return list;
  if (star) {
    await ensureContainer(fetch, base, `${base}settings/`);
    const folder = starredFolder(base);
    await secure(folder, await ensureContainer(fetch, base, folder));
  }
  await saveChat(
    fetch,
    base,
    url,
    after,
    current ? { ifMatch: strongEtag(current.etag) } : { ifNoneMatch: "*" },
  );
  return list;
}
