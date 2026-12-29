// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import { readMessages } from "./messages";
import { roomContainer, roomIndex } from "./paths";
import { ChatNode, NS, RDF_TYPE, readRefs } from "./rdf";
import { buildRoom, type ChatRoom, type MemberContainer, type RoomInput, readRoom } from "./rooms";
import { ChatModelError, httpIri } from "./validation";

const memberKeys = new Map<string, string>();
export async function memberContainer(room: string, webId: string): Promise<string> {
  httpIri(webId);
  let key = memberKeys.get(webId);
  if (key === undefined) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(webId));
    key = [...new Uint8Array(digest)]
      .slice(0, 16)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    if (memberKeys.size >= 256) memberKeys.delete(memberKeys.keys().next().value as string);
    memberKeys.set(webId, key);
  }
  return `${roomContainer(room)}members/${key}/`;
}
export async function buildRoomV2(room: string, input: RoomInput): Promise<Store> {
  const dataset = buildRoom(room, input);
  await listMembers(dataset, room, [input.creator, ...input.members]);
  return dataset;
}
/** Lists each person as a member of the room's descriptor, with their own member container. */
export async function listMembers(
  dataset: Store,
  room: string,
  people: readonly string[],
): Promise<void> {
  const space = `${roomIndex(room)}#it`;
  for (const owner of new Set(people)) {
    const url = await memberContainer(room, owner);
    const node = new ChatNode(url, dataset, DataFactory);
    node.types.add(`${NS.SIOC}Container`);
    node.setIri(`${NS.SIOC}has_owner`, owner);
    node.setIri(`${NS.SIOC}has_space`, space);
    const descriptor = new ChatNode(space, dataset, DataFactory);
    descriptor.refs(`${NS.VCARD}hasMember`).add(httpIri(owner));
    descriptor.refs(`${NS.SIOC}space_of`).add(url);
  }
}
/**
 * Takes people off the room's member list (every predicate `readRoom` reads members from). Their
 * member container stays described, so the messages they posted while a member remain part of
 * the room's history; `readRoomLayout` reports it under `formerContainers`, never as writable.
 */
export function unlistMembers(dataset: Store, room: string, people: readonly string[]): void {
  const descriptor = new ChatNode(`${roomIndex(room)}#it`, dataset, DataFactory);
  for (const person of new Set(people.map(httpIri)))
    for (const predicate of [
      `${NS.VCARD}hasMember`,
      `${NS.AS}attributedTo`,
      `${NS.POD_CHAT}participant`,
    ])
      descriptor.refs(predicate).delete(person);
}
/** Hash validation is asynchronous; the legacy synchronous readRoom remains available. */
export async function readRoomLayout(
  room: string,
  dataset: DatasetCore,
): Promise<ChatRoom | undefined> {
  const result = readRoom(room, dataset);
  if (!result) {
    if (
      dataset.match(
        DataFactory.namedNode(`${roomIndex(room)}#it`),
        DataFactory.namedNode(`${NS.SIOC}space_of`),
      ).size
    )
      throw new ChatModelError("invalid-input");
    return undefined;
  }
  const listed = readRefs(dataset, result.id, `${NS.SIOC}space_of`);
  // Detect even malformed listings, never downgrade a v2 descriptor to shared v1 writes.
  if (
    !dataset.match(DataFactory.namedNode(result.id), DataFactory.namedNode(`${NS.SIOC}space_of`))
      .size
  )
    return result;
  result.memberContainers = [];
  const former: MemberContainer[] = [];
  const members = new Set(readRefs(dataset, result.id, `${NS.VCARD}hasMember`));
  if (result.creator) members.add(result.creator);
  for (const url of listed) {
    const owners = readRefs(dataset, url, `${NS.SIOC}has_owner`);
    if (
      owners.length !== 1 ||
      dataset.match(DataFactory.namedNode(url), DataFactory.namedNode(`${NS.SIOC}has_owner`))
        .size !== 1
    )
      continue;
    const owner = owners[0] as string;
    if (
      url !== (await memberContainer(room, owner)) ||
      !readRefs(dataset, url, RDF_TYPE).includes(`${NS.SIOC}Container`) ||
      !readRefs(dataset, url, `${NS.SIOC}has_space`).includes(result.id)
    )
      continue;
    // A container whose owner is no longer listed holds history only: read, never written.
    (members.has(owner) ? result.memberContainers : former).push({ url, owner });
  }
  if (former.length) result.formerContainers = former;
  return result;
}
/** Every container whose messages belong to the room's history: members' and former members'. */
export function readableContainers(
  layout: ChatRoom,
  reader?: string,
): MemberContainer[] | undefined {
  // Reading the descriptor alone grants no access to day files, previews or attachments.
  if (
    reader !== undefined &&
    layout.memberContainers &&
    !layout.memberContainers.some(({ owner }) => owner === reader)
  )
    return [];
  return (
    layout.memberContainers && [...layout.memberContainers, ...(layout.formerContainers ?? [])]
  );
}
export function ownContainer(room: string, layout: ChatRoom | undefined, actor: string): string {
  if (layout?.solidOs) throw new ChatModelError("read-only");
  if (layout?.memberContainers === undefined) return roomContainer(room);
  const own = layout.memberContainers.find((member) => member.owner === actor);
  if (!own) throw new ChatModelError("not-author");
  return own.url;
}
export function documentMember(
  containers: readonly MemberContainer[],
  document: string,
): MemberContainer | undefined {
  return containers.find(
    ({ url }) =>
      document.startsWith(url) && /^\d{4}\/\d{2}\/\d{2}\.ttl$/.test(document.slice(url.length)),
  );
}
/** Bind subjects and every claimed author to the document's WAC boundary before interop reads. */
export function memberDocument(
  dataset: DatasetCore,
  document: string,
  owner: string,
): { dataset: Store; dropped: number } {
  const graph = new Store([...dataset.match(null, null, null, DataFactory.defaultGraph())]);
  const messages = new Set(readMessages(graph).map((message) => message.id));
  const subjects = new Set(messages);
  for (const q of graph.match(null, DataFactory.namedNode(RDF_TYPE)))
    if (
      q.subject.termType === "NamedNode" &&
      (q.object.value === `${NS.AS}Like` || q.object.value === `${NS.AS}Undo`)
    )
      subjects.add(q.subject.value);
  let dropped = 0;
  for (const id of subjects) {
    const claims = [`${NS.AS}attributedTo`, `${NS.FOAF}maker`].flatMap((predicate) => [
      ...graph.match(DataFactory.namedNode(id), DataFactory.namedNode(predicate)),
    ]);
    if (
      id.split("#")[0] !== document ||
      claims.some((q) => q.object.termType !== "NamedNode" || q.object.value !== owner) ||
      (!claims.length && !messages.has(id))
    ) {
      graph.deleteMatches(DataFactory.namedNode(id));
      dropped++;
    } else if (!claims.length)
      new ChatNode(id, graph, DataFactory).setIri(`${NS.AS}attributedTo`, owner);
  }
  return { dataset: graph, dropped };
}
