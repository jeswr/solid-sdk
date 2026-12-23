// AUTHORED-BY Claude Opus 5.6
// The people an account has blocked in Chat: ActivityStreams `as:Block` activities in the owner's
// own `settings/` folder, beside the read positions and as private as they are.
import { RdfFetchError } from "@jeswr/fetch-rdf";
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import { type ChatDocument, ChatIoError, ensureContainer, loadChat, saveChat } from "./io";
import { roomContainer } from "./paths";
import { ChatNode, NS, RDF_TYPE, readDate, readRefs } from "./rdf";
import { httpIri, isoDate, strongEtag } from "./validation";

export interface BlockedPerson {
  webId: string;
  /** When they were blocked, where the record says. */
  since: string | undefined;
}
export function blockedUrl(storage: string): string {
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
async function load(
  fetch: typeof globalThis.fetch,
  storage: string,
): Promise<ChatDocument | undefined> {
  try {
    return await loadChat(fetch, storage, blockedUrl(storage));
  } catch (error) {
    if (error instanceof RdfFetchError && error.status === 404) return undefined;
    throw error;
  }
}
export async function loadBlocked(
  fetch: typeof globalThis.fetch,
  storage: string,
  owner: string,
): Promise<BlockedPerson[]> {
  const document = await load(fetch, storage);
  return document ? readBlocked(document.url, document.dataset, owner) : [];
}
/** Block or unblock one person; a write that lost a race is made again on what won it. */
export async function saveBlocked(
  fetch: typeof globalThis.fetch,
  storage: string,
  owner: string,
  webId: string,
  blocked: boolean,
  at: Date,
): Promise<BlockedPerson[]> {
  const base = roomContainer(storage);
  const url = blockedUrl(storage);
  for (let attempt = 0; ; attempt++) {
    const current = await load(fetch, storage);
    const before = current?.dataset ?? new Store();
    const after = blocked
      ? addBlock(url, before, owner, webId, at)
      : removeBlock(url, before, webId);
    if (after.size !== before.size) {
      if (!current) await ensureContainer(fetch, base, `${base}settings/`);
      try {
        await saveChat(
          fetch,
          base,
          url,
          after,
          current ? { ifMatch: strongEtag(current.etag) } : { ifNoneMatch: "*" },
        );
      } catch (error) {
        if (error instanceof ChatIoError && error.status === 412 && attempt === 0) continue;
        throw error;
      }
    }
    return readBlocked(url, after, owner);
  }
}
