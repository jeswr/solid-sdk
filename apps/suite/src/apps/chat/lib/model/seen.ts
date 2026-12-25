// AUTHORED-BY Claude Opus 5.6
// How far a member has read a room, kept in the member's own folder of it: one ActivityStreams
// `as:Read` in `members/<key>/seen.ttl`, which the other members can read and only they can write.
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { assertWithinPodScope } from "@jeswr/guarded-fetch";
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import { ChatIoError, deleteChat, loadChat, saveChat } from "./io";
import { memberContainer } from "./layout";
import { roomContainer, roomIndex } from "./paths";
import { ChatNode, NS, RDF_TYPE, readDate, readRefs } from "./rdf";
import type { MemberContainer } from "./rooms";
import { ChatModelError, httpIri, isoDate, strongEtag } from "./validation";

/** How far ahead of this device's clock the newest message may be dated and still be read. */
export const SEEN_SKEW_MS = 5 * 60_000;

export interface SeenReceipt {
  /** The time of the newest message read: everything up to it has been seen. */
  upTo: Date;
  /** When that was, where the record says. */
  at: Date | undefined;
}
/** A receipt with the validator of the document it was read from. */
export interface StoredReceipt {
  receipt: SeenReceipt | undefined;
  etag: string | null;
}
export function seenUrl(container: string): string {
  return assertWithinPodScope(roomContainer(container), "seen.ttl");
}
/** Only `actor`'s own folder takes their receipt, and never one for a time still to come. */
export async function buildSeen(
  room: string,
  container: string,
  actor: string,
  { upTo, at }: { upTo: Date; at: Date },
): Promise<Store> {
  if (container !== (await memberContainer(room, httpIri(actor))))
    throw new ChatModelError("not-author");
  isoDate(upTo);
  isoDate(at);
  const dataset = new Store();
  const read = new ChatNode(`${seenUrl(container)}#it`, dataset, DataFactory);
  read.types.add(`${NS.AS}Read`);
  read.setIri(`${NS.AS}actor`, actor);
  read.setIri(`${NS.AS}object`, `${roomIndex(room)}#it`);
  read.setDate(`${NS.AS}updated`, upTo.getTime() > at.getTime() + SEEN_SKEW_MS ? at : upTo);
  read.setDate(`${NS.AS}published`, at);
  return dataset;
}
/** The receipt of a folder's owner for this room; anything else in the document counts for nothing. */
export function readSeen(
  room: string,
  { url, owner }: MemberContainer,
  dataset: DatasetCore,
  now: Date,
): SeenReceipt | undefined {
  const id = `${seenUrl(url)}#it`;
  const actors = readRefs(dataset, id, `${NS.AS}actor`);
  const updated = readDate(dataset, id, `${NS.AS}updated`);
  if (
    !readRefs(dataset, id, RDF_TYPE).includes(`${NS.AS}Read`) ||
    actors.length !== 1 ||
    actors[0] !== owner ||
    !readRefs(dataset, id, `${NS.AS}object`).includes(`${roomIndex(room)}#it`) ||
    updated === undefined
  )
    return undefined;
  const published = readDate(dataset, id, `${NS.AS}published`);
  const past = (value: string) => new Date(Math.min(Date.parse(value), now.getTime()));
  return { upTo: past(updated), at: published === undefined ? undefined : past(published) };
}
/**
 * One member's receipt, or `known` when the pod says it has not changed. No document, or one that
 * can't be used, is no receipt; only a pod that does not answer properly rejects.
 */
export async function loadSeen(
  fetch: typeof globalThis.fetch,
  room: string,
  member: MemberContainer,
  known?: StoredReceipt,
): Promise<StoredReceipt> {
  const etag = known?.etag;
  const ask: typeof globalThis.fetch = etag
    ? (input, init) => {
        const headers = new Headers(init?.headers);
        headers.set("if-none-match", etag);
        return fetch(input, { ...init, headers });
      }
    : fetch;
  try {
    const document = await loadChat(ask, roomContainer(room), seenUrl(member.url));
    return {
      receipt: readSeen(room, member, document.dataset, new Date()),
      etag: document.etag,
    };
  } catch (error) {
    if (!(error instanceof RdfFetchError)) throw error;
    if (error.status === 304 && known) return known;
    // What its writer controls: the file, its rules and what is in it.
    if (
      error.status === undefined
        ? error.contentType !== undefined
        : [403, 404, 406, 410, 415, 501].includes(error.status)
    )
      return { receipt: undefined, etag: null };
    throw error;
  }
}
/**
 * Moves one's own receipt forward and resolves to where it now stands. One already as far is left
 * as it is, and one that another device moved meanwhile is read again, once.
 */
export async function saveSeen(
  fetch: typeof globalThis.fetch,
  room: string,
  own: MemberContainer,
  upTo: Date,
  at = new Date(),
): Promise<Date> {
  const url = seenUrl(own.url);
  for (let attempt = 0; ; attempt++) {
    const dataset = await buildSeen(room, own.url, own.owner, { upTo, at });
    const target = new Date(readDate(dataset, `${url}#it`, `${NS.AS}updated`) as string);
    let etag: string | null | undefined;
    try {
      const current = await loadChat(fetch, roomContainer(room), url);
      const before = readSeen(room, own, current.dataset, at)?.upTo;
      if (before && before >= target) return before;
      etag = current.etag;
    } catch (error) {
      if (!(error instanceof RdfFetchError && (error.status === 404 || error.status === 410)))
        throw error;
    }
    try {
      await saveChat(
        fetch,
        roomContainer(room),
        url,
        dataset,
        etag === undefined ? { ifNoneMatch: "*" } : { ifMatch: strongEtag(etag) },
      );
      return target;
    } catch (error) {
      if (!(error instanceof ChatIoError && error.status === 412) || attempt) throw error;
    }
  }
}
/** Takes one's own receipt back; none there is no failure. */
export async function deleteSeen(
  fetch: typeof globalThis.fetch,
  room: string,
  own: MemberContainer,
): Promise<void> {
  for (let attempt = 0; ; attempt++)
    try {
      await deleteChat(
        fetch,
        roomContainer(room),
        await loadChat(fetch, roomContainer(room), seenUrl(own.url)),
      );
      return;
    } catch (error) {
      if (error instanceof RdfFetchError && (error.status === 404 || error.status === 410)) return;
      if (!(error instanceof ChatIoError && error.status === 412) || attempt) throw error;
    }
}
