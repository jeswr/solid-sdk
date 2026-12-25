// AUTHORED-BY Claude Opus 5.6
// That a member is writing something just now, kept in the member's own folder of a room while they
// do: one ActivityStreams activity in `members/<key>/typing.ttl` with a start and a planned end.
// It is written again while they go on, and deleted once they stop.
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { assertWithinPodScope } from "@jeswr/guarded-fetch";
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import { deleteChat, loadChat, saveChat, WHATEVER_IS_THERE } from "./io";
import { memberContainer } from "./layout";
import { roomContainer, roomIndex } from "./paths";
import { ChatNode, NS, RDF_TYPE, readDate, readRefs } from "./rdf";
import type { MemberContainer } from "./rooms";
import { ChatModelError, httpIri } from "./validation";

/** How long one note says that somebody is writing, unless it is written again. */
export const TYPING_FOR_MS = 14_000;
/** No note is believed to reach further ahead than this. */
const MAX_AHEAD_MS = 60_000;

export function typingUrl(container: string): string {
  return assertWithinPodScope(roomContainer(container), "typing.ttl");
}
export async function buildTyping(
  room: string,
  container: string,
  actor: string,
  since: Date,
  now: Date,
): Promise<Store> {
  if (container !== (await memberContainer(room, httpIri(actor))))
    throw new ChatModelError("not-author");
  const dataset = new Store();
  const typing = new ChatNode(`${typingUrl(container)}#it`, dataset, DataFactory);
  typing.types.add(`${NS.AS}Create`);
  typing.setIri(`${NS.AS}actor`, actor);
  typing.setIri(`${NS.AS}target`, `${roomIndex(room)}#it`);
  typing.setDate(`${NS.AS}startTime`, since);
  typing.setDate(`${NS.AS}endTime`, new Date(now.getTime() + TYPING_FOR_MS));
  return dataset;
}
/** Until when the folder's owner said they would be writing in this room, in ms; else undefined. */
export function readTyping(
  room: string,
  { url, owner }: MemberContainer,
  dataset: DatasetCore,
): number | undefined {
  const id = `${typingUrl(url)}#it`;
  const actors = readRefs(dataset, id, `${NS.AS}actor`);
  const end = readDate(dataset, id, `${NS.AS}endTime`);
  if (
    !readRefs(dataset, id, RDF_TYPE).includes(`${NS.AS}Create`) ||
    actors.length !== 1 ||
    actors[0] !== owner ||
    !readRefs(dataset, id, `${NS.AS}target`).includes(`${roomIndex(room)}#it`) ||
    end === undefined
  )
    return undefined;
  return Date.parse(end);
}
/** What was read of one member, kept to tell a new note from one already known. */
export interface TypingMark {
  /** The planned end of the note as last read, by its writer's clock. */
  end: number | undefined;
  /** Until when they show as writing, by this device's clock. */
  until: number;
}
/**
 * What a member's note now says. Two clocks seldom agree, so a note that changed since the last
 * look counts from now; only the first one looked at is held against this device's clock, as it may
 * have been left there long ago.
 */
export function nextTyping(
  known: TypingMark | undefined,
  end: number | undefined,
  now: number,
): TypingMark {
  if (end === undefined) return { end, until: 0 };
  if (known) return known.end === end ? known : { end, until: now + TYPING_FOR_MS };
  return {
    end,
    until: end > now && end <= now + MAX_AHEAD_MS ? Math.min(end, now + TYPING_FOR_MS) : 0,
  };
}
/** One member's note. None, or one that can't be used, is undefined; no proper answer rejects. */
export async function loadTyping(
  fetch: typeof globalThis.fetch,
  room: string,
  member: MemberContainer,
): Promise<number | undefined> {
  try {
    const { dataset } = await loadChat(fetch, roomContainer(room), typingUrl(member.url));
    return readTyping(room, member, dataset);
  } catch (error) {
    // Below 429 it is what its writer controls; without a status, a file that is no RDF.
    if (
      error instanceof RdfFetchError &&
      (error.status === undefined ? error.contentType !== undefined : error.status < 429)
    )
      return undefined;
    throw error;
  }
}
/** Only the owner of the folder writes there, so nothing is asked first: the last word holds. */
export async function saveTyping(
  fetch: typeof globalThis.fetch,
  room: string,
  own: MemberContainer,
  since: Date,
): Promise<void> {
  const dataset = await buildTyping(room, own.url, own.owner, since, new Date());
  await saveChat(fetch, roomContainer(room), typingUrl(own.url), dataset, WHATEVER_IS_THERE);
}
export async function deleteTyping(
  fetch: typeof globalThis.fetch,
  room: string,
  own: MemberContainer,
): Promise<void> {
  await deleteChat(fetch, roomContainer(room), {
    url: typingUrl(own.url),
    etag: WHATEVER_IS_THERE,
  });
}
