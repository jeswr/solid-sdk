// AUTHORED-BY Claude Opus 5.6
// The people an account has blocked in Chat: ActivityStreams `as:Block` activities in a folder of
// their own, which is checked to be its owner's alone before each write.
import { RdfFetchError } from "@jeswr/fetch-rdf";
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import { PrivateContainerError } from "@/lib/private-container";
import {
  type ChatDocument,
  ChatIoError,
  deleteChat,
  ensureContainer,
  loadChat,
  saveChat,
} from "./io";
import { roomContainer } from "./paths";
import { ChatNode, NS, RDF_TYPE, readDate, readRefs } from "./rdf";
import { httpIri, isoDate, strongEtag } from "./validation";

export interface BlockedPerson {
  webId: string;
  /** When they were blocked, where the record says. */
  since: string | undefined;
}
export function blockedFolder(storage: string): string {
  return `${roomContainer(storage)}settings/chat-blocked/`;
}
export function blockedUrl(storage: string): string {
  return `${blockedFolder(storage)}people.ttl`;
}
/** Where the list was before it had a folder of its own: still read, and moved on the next write. */
export function formerBlockedUrl(storage: string): string {
  return `${roomContainer(storage)}settings/chat-blocked.ttl`;
}
/** The owner's own Blocks, one per person, in address order. Anything else is ignored. */
export function readBlocked(url: string, dataset: DatasetCore, owner: string): BlockedPerson[] {
  const found = new Map<string, BlockedPerson>();
  for (const id of readRefs(dataset, `${httpIri(url)}#it`, `${NS.AS}items`)) {
    const people = readRefs(dataset, id, `${NS.AS}object`);
    if (
      !readRefs(dataset, id, RDF_TYPE).includes(`${NS.AS}Block`) ||
      !readRefs(dataset, id, `${NS.AS}actor`).includes(owner)
    )
      continue;
    for (const webId of people)
      if (webId !== owner)
        found.set(webId, { webId, since: readDate(dataset, id, `${NS.AS}published`) });
  }
  return [...found.values()].sort((a, b) => a.webId.localeCompare(b.webId));
}
/** Copy-on-write; blocking someone twice keeps the first record. */
export function addBlock(
  url: string,
  dataset: DatasetCore,
  owner: string,
  webId: string,
  at: Date,
): Store {
  const result = new Store([...dataset]);
  httpIri(owner);
  httpIri(webId);
  isoDate(at);
  if (readBlocked(url, result, owner).some((person) => person.webId === webId)) return result;
  const list = new ChatNode(`${httpIri(url)}#it`, result, DataFactory);
  const id = `${url}#block-${crypto.randomUUID()}`;
  const block = new ChatNode(id, result, DataFactory);
  list.types.add(`${NS.AS}Collection`);
  list.refs(`${NS.AS}items`).add(id);
  block.types.add(`${NS.AS}Block`);
  block.setIri(`${NS.AS}actor`, owner);
  block.setIri(`${NS.AS}object`, webId);
  block.setDate(`${NS.AS}published`, at);
  return result;
}
/** Removes every record of this person, whichever device wrote it. */
export function removeBlock(url: string, dataset: DatasetCore, webId: string): Store {
  const result = new Store([...dataset]);
  const items = new ChatNode(`${httpIri(url)}#it`, result, DataFactory).refs(`${NS.AS}items`);
  for (const id of readRefs(result, `${url}#it`, `${NS.AS}items`))
    if (readRefs(result, id, `${NS.AS}object`).includes(webId)) {
      items.delete(id);
      result.deleteMatches(DataFactory.namedNode(id));
    }
  return result;
}
/** The list as stored, wherever parts of it are. */
export interface BlockedList {
  people: BlockedPerson[];
  /** Part of it is still at the old address, in a folder shared with other settings. */
  former: boolean;
}
async function load(
  fetch: typeof globalThis.fetch,
  storage: string,
  url: string,
): Promise<ChatDocument | undefined> {
  try {
    return await loadChat(fetch, storage, url);
  } catch (error) {
    if (error instanceof RdfFetchError && (error.status === 404 || error.status === 410))
      return undefined;
    throw error;
  }
}
const loadBoth = (fetch: typeof globalThis.fetch, storage: string) =>
  Promise.all([
    load(fetch, storage, blockedUrl(storage)),
    load(fetch, storage, formerBlockedUrl(storage)),
  ]);
function listOf(
  owner: string,
  ...documents: ({ url: string; dataset: DatasetCore } | undefined)[]
): BlockedPerson[] {
  const found = new Map<string, BlockedPerson>();
  for (const document of documents)
    if (document)
      for (const person of readBlocked(document.url, document.dataset, owner))
        if (!found.has(person.webId)) found.set(person.webId, person);
  return [...found.values()].sort((a, b) => a.webId.localeCompare(b.webId));
}
export async function loadBlocked(
  fetch: typeof globalThis.fetch,
  storage: string,
  owner: string,
): Promise<BlockedList> {
  const [current, former] = await loadBoth(fetch, storage);
  return { people: listOf(owner, current, former), former: former !== undefined };
}
export interface BlockChange {
  block: readonly string[];
  unblock?: string;
  at: Date;
  /** Seals the folder when this call `created` it, else checks it; throws when others can read it. */
  secure(folder: string, created: boolean): Promise<void>;
}
/**
 * Block or unblock people, moving a list at the old address into the folder of its own. That
 * folder is shown to be the owner's alone before each write. Where it can't be, blocking fails with
 * nothing written, and unblocking, which reveals nothing new, is done where the list is. A write
 * that lost a race is made again on what won it, once.
 */
export async function saveBlocked(
  fetch: typeof globalThis.fetch,
  storage: string,
  owner: string,
  change: BlockChange,
): Promise<BlockedList> {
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
  { block, unblock, at, secure }: BlockChange,
): Promise<BlockedList> {
  const url = blockedUrl(base);
  const [current, former] = await loadBoth(fetch, base);
  const before = current?.dataset ?? new Store();
  let after = new Store([...before]);
  for (const { webId, since } of listOf(owner, former))
    after = addBlock(url, after, owner, webId, since ? new Date(since) : at);
  for (const webId of block) after = addBlock(url, after, owner, webId, at);
  if (unblock !== undefined) after = removeBlock(url, after, unblock);
  const people = readBlocked(url, after, owner);
  if (after.size === before.size && !former) return { people, former: false };
  try {
    await ensureContainer(fetch, base, `${base}settings/`);
    const folder = blockedFolder(base);
    await secure(folder, await ensureContainer(fetch, base, folder));
  } catch (error) {
    if (!(error instanceof PrivateContainerError) || unblock === undefined || block.length)
      throw error;
    for (const document of [current, former]) {
      if (!document) continue;
      const left = removeBlock(document.url, document.dataset, unblock);
      if (left.size !== document.dataset.size)
        await saveChat(fetch, base, document.url, left, { ifMatch: strongEtag(document.etag) });
    }
    return { people, former: former !== undefined };
  }
  if (after.size !== before.size)
    await saveChat(
      fetch,
      base,
      url,
      after,
      current ? { ifMatch: strongEtag(current.etag) } : { ifNoneMatch: "*" },
    );
  if (!former) return { people, former: false };
  try {
    await deleteChat(fetch, base, former);
  } catch (error) {
    // Everyone in it stays blocked while it is there; somebody unblocked would come back.
    if (unblock !== undefined) throw error;
    return { people, former: true };
  }
  return { people, former: false };
}
