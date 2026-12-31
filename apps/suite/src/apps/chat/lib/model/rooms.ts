// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
// Ported from apps/pod-chat/src/room.ts; suite layout and membership follow 07 §Chat.
import type { DatasetCore } from "@rdfjs/types";
import { Authorization } from "@solid/object";
import { DataFactory, Store } from "n3";
import { addParticipation, type Participation, participants } from "./participation";
import { roomContainer, roomIndex } from "./paths";
import { ChatNode, NS, RDF_TYPE, readDate, readRefs, readText } from "./rdf";
import { SHARED, type SharedSettings, sharedSettings } from "./solid-os-settings";
import { ChatModelError, httpIri, isoDate, text } from "./validation";

export interface RoomInput {
  name: string;
  creator: string;
  created: Date;
  members: readonly string[];
}
export interface MemberContainer {
  url: string;
  owner: string;
}
export interface ChatRoom {
  /** Undefined is v1; even an empty validated list denotes v2 (fail closed). */
  memberContainers?: MemberContainer[];
  /**
   * v2 only: containers of people taken off the member list. Their past messages stay readable;
   * nobody is given Write on them, and they never count as a member's own container.
   */
  formerContainers?: MemberContainer[];
  /**
   * A SolidOS chat (`index.ttl#this a meeting:LongChat`, days in `yyyy/mm/dd/chat.ttl`).
   * Its access lives in its ACL. Participation alone grants nothing.
   */
  solidOs?: true;
  participants?: Participation[];
  sharedSettings?: SharedSettings;
  id: string;
  name: string;
  /** What the room is about, in its creator's words. */
  description?: string;
  creator: string | undefined;
  created: string | undefined;
  members: string[];
}
export function buildRoom(room: string, input: RoomInput): Store {
  const subject = `${roomIndex(room)}#it`;
  // Unnamed two-person rooms are the wire format for direct messages.
  const name =
    input.name === "" && new Set([input.creator, ...input.members]).size === 2
      ? ""
      : text(input.name);
  httpIri(input.creator);
  isoDate(input.created);
  const members = new Set([input.creator, ...input.members.map(httpIri)]);
  const dataset = new Store();
  const doc = new ChatNode(subject, dataset, DataFactory);
  doc.types.add(`${NS.POD_CHAT}ChatRoom`);
  doc.types.add(`${NS.AS}Collection`);
  doc.setText(`${NS.AS}name`, name);
  doc.setIri(`${NS.DCT}creator`, input.creator);
  doc.setDate(`${NS.DCT}created`, input.created);
  for (const member of members) doc.refs(`${NS.VCARD}hasMember`).add(member);
  return dataset;
}
/** chat-pane 4.1.0 longChatPane.ts:86–96. Invitations belong in the ACL, not the index. */
export function buildSolidOsRoom(room: string, input: RoomInput): Store {
  for (const member of input.members) {
    if (
      httpIri(member).startsWith(NS.ACP) ||
      member === `${NS.FOAF}Agent` ||
      member === `${NS.ACL}AuthenticatedAgent`
    )
      throw new ChatModelError("invalid-input");
  }
  isoDate(input.created);
  const index = roomIndex(room);
  const dataset = new Store();
  const channel = new ChatNode(`${index}#this`, dataset, DataFactory);
  channel.types.add(`${NS.MEETING}LongChat`);
  channel.setText(`${NS.DC}title`, text(input.name));
  channel.setIri(`${NS.DC}author`, httpIri(input.creator));
  channel.setDate(`${NS.DC}created`, input.created);
  channel.setIri(SHARED, `${index}#SharedPreferences`);
  addParticipation(index, dataset, input.creator, input.created);
  return dataset;
}
export function readRoom(room: string, dataset: DatasetCore): ChatRoom | undefined {
  const id = `${roomIndex(room)}#it`;
  const types = readRefs(dataset, id, RDF_TYPE);
  if (!types.includes(`${NS.POD_CHAT}ChatRoom`) && !types.includes(`${NS.MEETING}LongChat`))
    return readSolidOsChat(room, dataset);
  const description = readText(dataset, id, `${NS.AS}summary`)?.trim();
  return {
    id,
    name: readText(dataset, id, `${NS.AS}name`) ?? "",
    ...(description ? { description } : {}),
    creator: readRefs(dataset, id, `${NS.DCT}creator`)[0],
    created: readDate(dataset, id, `${NS.DCT}created`),
    members: [
      ...new Set(
        [`${NS.VCARD}hasMember`, `${NS.AS}attributedTo`, `${NS.POD_CHAT}participant`].flatMap((p) =>
          readRefs(dataset, id, p),
        ),
      ),
    ].sort(),
  };
}
/** A chat SolidOS made: `#this`, Dublin Core title and author (07 §Chat, LongChat interop). */
function readSolidOsChat(room: string, dataset: DatasetCore): ChatRoom | undefined {
  const id = `${roomIndex(room)}#this`;
  if (!readRefs(dataset, id, RDF_TYPE).includes(`${NS.MEETING}LongChat`)) return undefined;
  const creator =
    readRefs(dataset, id, `${NS.DC}author`)[0] ?? readRefs(dataset, id, `${NS.DCT}creator`)[0];
  const visits = participants(roomIndex(room), dataset);
  const settings = sharedSettings(dataset, id);
  return {
    id,
    name: readText(dataset, id, `${NS.DC}title`) ?? readText(dataset, id, `${NS.DCT}title`) ?? "",
    creator,
    created: readDate(dataset, id, `${NS.DCT}created`) ?? readDate(dataset, id, `${NS.DC}created`),
    members: creator ? [creator] : [],
    ...(visits.length && { participants: visits }),
    ...(settings && { sharedSettings: settings }),
    solidOs: true,
  };
}
export function readJoinedRooms(url: string, dataset: DatasetCore): string[] {
  return readRefs(dataset, `${httpIri(url)}#it`, `${NS.AS}items`).map(roomContainer);
}
/** Copy-on-write; joining changes only the account's list, never remote membership or grants. */
export function joinRoom(url: string, dataset: DatasetCore, room: string): Store {
  const result = new Store([...dataset]);
  const doc = new ChatNode(`${httpIri(url)}#it`, result, DataFactory);
  doc.types.add(`${NS.AS}Collection`);
  doc.refs(`${NS.AS}items`).add(roomContainer(room));
  return result;
}
/** Removes only this reference from the caller's joined collection. */
export function leaveRoom(url: string, dataset: DatasetCore, room: string): Store {
  const result = new Store([...dataset]);
  new ChatNode(`${httpIri(url)}#it`, result, DataFactory)
    .refs(`${NS.AS}items`)
    .delete(roomContainer(room));
  return result;
}
/** The advertised ACL URL is supplied by I/O; owner control is always retained. */
export function buildRoomAcl(
  room: string,
  aclUrl: string,
  owner: string,
  members: readonly string[],
  layout: "v1" | "v2" = "v1",
  writer?: string,
): Store {
  const container = roomContainer(room);
  httpIri(aclUrl);
  httpIri(owner);
  if (new URL(aclUrl).hash) throw new ChatModelError("invalid-input");
  const people = [...new Set(members.map(httpIri))].filter((member) => member !== owner);
  const dataset = new Store();
  const rule = new Authorization(`${aclUrl}#owner`, dataset, DataFactory);
  rule.type.add(`${NS.ACL}Authorization`);
  rule.agent.add(owner);
  rule.accessTo = container;
  rule.default = container;
  rule.canRead = true;
  rule.canWrite = true;
  rule.canReadWriteAcl = true;
  if (people.length) {
    const memberRule = new Authorization(`${aclUrl}#members`, dataset, DataFactory);
    memberRule.type.add(`${NS.ACL}Authorization`);
    for (const person of people) memberRule.agent.add(person);
    memberRule.accessTo = container;
    memberRule.default = container;
    memberRule.canRead = true;
    memberRule.canAppend = layout === "v1";
  }
  if (writer !== undefined) {
    httpIri(writer);
    const writeRule = new Authorization(`${aclUrl}#writer`, dataset, DataFactory);
    writeRule.type.add(`${NS.ACL}Authorization`);
    writeRule.agent.add(writer);
    writeRule.accessTo = container;
    writeRule.default = container;
    writeRule.canRead = true;
    writeRule.canWrite = true;
  }
  return dataset;
}
