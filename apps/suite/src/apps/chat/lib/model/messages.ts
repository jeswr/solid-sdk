// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// Reuses pod-chat's AS2/wf:Task model through solid-chat-interop.
import {
  as2ToCanonical,
  buildAs2Message,
  type CanonicalMessage,
  LongChatMessageDoc,
  longChatToCanonical,
  type MessageTask,
  sanitizeText,
} from "@jeswr/solid-chat-interop";
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import { messageResource, messageSubject, roomIndex } from "./paths";
import { addPoll, markPollClosed, type Poll, type PollInput, readPoll, removePoll } from "./poll";
import { ChatNode, NS, RDF_TYPE, readDate, readRefs } from "./rdf";
import { ChatModelError, httpIri, isoDate, text } from "./validation";

export interface ChatMessage extends CanonicalMessage {
  id: string;
  updated: string | undefined;
  tombstone: boolean;
  /** Its sender passed it on from another conversation; never which. */
  forwarded?: true;
  /** It asks a question to vote on; its `content` says the same in words. */
  poll?: Poll;
}
/**
 * Marks a message its sender passed on: ActivityStreams' word for sharing something again. The
 * activity's object, where it came from, is left out on purpose, because the address of a private
 * conversation says who has it and what it is called.
 */
const FORWARDED = `${NS.AS}Announce`;
export interface SendInput {
  id: string;
  author: string;
  content: string;
  at: Date;
  inReplyTo?: string;
  forwarded?: boolean | undefined;
  /** Makes it a poll, whose `pollText` belongs in `content`. */
  poll?: PollInput | undefined;
}

const NOTE_TYPES = [`${NS.AS}Note`, `${NS.SIOC}Note`, `${NS.AS}Tombstone`];
/**
 * A Like/Undo event is never a message. Only this app's event subjects, or an event that is not
 * also typed as a message, are skipped, so a member appending `<message> a as:Like` cannot hide
 * someone else's message.
 */
function isReactionEvent(graph: DatasetCore, id: string, types: string[]): boolean {
  if (!types.includes(`${NS.AS}Like`) && !types.includes(`${NS.AS}Undo`)) return false;
  if (/#(?:reaction|undo)-[^#]*$/.test(id)) return true;
  return (
    readRefs(graph, id, `${NS.AS}object`).length > 0 &&
    !types.some((type) => NOTE_TYPES.includes(type))
  );
}

/** The most versions after a SolidOS message that are followed to find its newest one. */
export const MAX_SOLIDOS_VERSIONS = 50;

/**
 * The versions that replace a SolidOS message, oldest first. solid-ui's
 * `ChatChannel.updateMessage` writes an edit as a new, unlinked message R in the original's
 * document, with `mostRecentVersion(old) dct:isReplacedBy R`; a delete is the same with
 * `R schema:dateDeleted`. No `dct:replaces` is written. Anyone who can append to the document can
 * write `dct:isReplacedBy`, and SolidOS authorship cannot be verified, so a step is followed only
 * to a version in the same document with the same `foaf:maker` that the chat does not link with
 * `wf:message` (solid-ui never links an edit, so two real messages are never merged). The chain
 * is bounded and stops at a loop.
 */
function solidOsVersions(graph: DatasetCore, id: string, linked: Set<string>): string[] {
  const versions: string[] = [];
  const maker = readRefs(graph, id, `${NS.FOAF}maker`)[0];
  if (maker === undefined) return versions;
  const doc = id.split("#")[0];
  const seen = new Set([id]);
  let current = id;
  while (versions.length < MAX_SOLIDOS_VERSIONS) {
    const next = readRefs(graph, current, `${NS.DCT}isReplacedBy`).find(
      (version) =>
        !seen.has(version) &&
        !linked.has(version) &&
        version.split("#")[0] === doc &&
        readRefs(graph, version, `${NS.FOAF}maker`)[0] === maker,
    );
    if (next === undefined) break;
    versions.push(next);
    seen.add(next);
    current = next;
  }
  return versions;
}

/**
 * Each SolidOS message that starts an edit chain, with the versions that replace it. A message
 * that is a later version of another one is shown only through that chain. A message reached
 * only through a loop is shown as written.
 */
function solidOsChains(
  graph: DatasetCore,
  subjects: Set<string>,
  linked: Set<string>,
): Map<string, string[]> {
  const chains = new Map<string, string[]>();
  for (const id of subjects) chains.set(id, solidOsVersions(graph, id, linked));
  const later = new Set([...chains.values()].flat());
  const replaced = new Set<string>();
  for (const [id, versions] of chains)
    if (!later.has(id)) for (const version of versions) replaced.add(version);
  for (const [id, versions] of chains) {
    if (replaced.has(id)) chains.delete(id);
    else if (later.has(id)) versions.length = 0;
  }
  return chains;
}

export interface ReadMessagesOptions {
  /** The document belongs to a SolidOS chat, so the author's own edits replace their messages. */
  solidOs?: boolean;
}

/** Multi-subject day resources and SolidOS LongChat are read through the interop hub. */
export function readMessages(
  dataset: DatasetCore,
  { solidOs = false }: ReadMessagesOptions = {},
): ChatMessage[] {
  const result: ChatMessage[] = [];
  const subjects = new Set<string>();
  for (const q of dataset.match(
    null,
    DataFactory.namedNode(RDF_TYPE),
    null,
    DataFactory.defaultGraph(),
  )) {
    if (q.subject.termType === "NamedNode") subjects.add(q.subject.value);
  }
  // Named graphs must not override a default-graph message's fields.
  const graph = new Store([...dataset.match(null, null, null, DataFactory.defaultGraph())]);
  // SolidOS links each message from its chat (`<#this> wf:message <#Msg…>`) without a type.
  // The interop reader needs a note type, so the in-memory copy gets one where it lacks any.
  const linked = new Set<string>();
  for (const q of graph.match(null, DataFactory.namedNode(`${NS.WF}message`)))
    if (q.object.termType === "NamedNode") {
      linked.add(q.object.value);
      const note = new ChatNode(q.object.value, graph, DataFactory);
      if (!note.types.size) note.types.add(`${NS.SIOC}Note`);
      subjects.add(q.object.value);
    }
  // A SolidOS edit is a new message that replaces the old one: the newest version is shown in
  // place of the original. Other rooms never honour `dct:isReplacedBy`.
  const chains = solidOs ? solidOsChains(graph, subjects, linked) : undefined;
  for (const id of chains?.keys() ?? subjects) {
    const types = readRefs(graph, id, RDF_TYPE);
    if (isReactionEvent(graph, id, types)) continue;
    const tombstone = types.includes(`${NS.AS}Tombstone`);
    let message: CanonicalMessage | undefined;
    if (tombstone) {
      message = { id, content: "", mediaType: "text/plain" };
      const author =
        readRefs(graph, id, `${NS.AS}attributedTo`)[0] ?? readRefs(graph, id, `${NS.FOAF}maker`)[0];
      const published =
        readDate(graph, id, `${NS.AS}published`) ?? readDate(graph, id, `${NS.DCT}created`);
      const deletedAt = readDate(graph, id, `${NS.AS}deleted`);
      // A deleted reply keeps its place in its thread.
      const inReplyTo = readRefs(graph, id, `${NS.AS}inReplyTo`)[0];
      if (inReplyTo !== undefined) message.inReplyTo = inReplyTo;
      if (author !== undefined) message.author = author;
      if (published !== undefined) message.published = published;
      if (deletedAt !== undefined) message.deletedAt = deletedAt;
    } else {
      // PM stamps as:Note as well as sioc:Note but stores the body in sioc:content.
      message = types.includes(`${NS.SIOC}Note`)
        ? longChatToCanonical(graph, id)
        : (as2ToCanonical(graph, id) ?? longChatToCanonical(graph, id));
    }
    if (!message) continue;
    const newest = chains?.get(id)?.at(-1);
    if (newest !== undefined) {
      // Only the newest version says whether the message is deleted: a later version that is
      // not deleted revokes a delete, as in solid-ui.
      delete message.deletedAt;
      message.content = new LongChatMessageDoc(newest, graph, DataFactory).content ?? "";
    }
    const deletedAt = readDate(graph, newest ?? id, `${NS.SCHEMA}dateDeleted`);
    if (deletedAt !== undefined) message.deletedAt = deletedAt;
    const updated =
      newest === undefined
        ? readDate(graph, id, `${NS.AS}updated`)
        : readDate(graph, newest, `${NS.DCT}created`);
    const forwarded = types.includes(FORWARDED) && !tombstone && message.deletedAt === undefined;
    const poll = tombstone || message.deletedAt !== undefined ? undefined : readPoll(graph, id);
    result.push({
      ...message,
      id,
      tombstone,
      updated,
      ...(forwarded ? { forwarded: true as const } : {}),
      ...(poll ? { poll } : {}),
    });
  }
  return result.sort(
    (a, b) => (a.published ?? "").localeCompare(b.published ?? "") || a.id.localeCompare(b.id),
  );
}

export function appendMessage(
  dataset: DatasetCore,
  room: string,
  input: SendInput,
  container = room,
): Store {
  const id = messageSubject(container, input.at, input.id);
  httpIri(input.author);
  text(input.content);
  isoDate(input.at);
  if (input.inReplyTo !== undefined) httpIri(input.inReplyTo);
  if (dataset.match(DataFactory.namedNode(id), null, null).size)
    throw new ChatModelError("duplicate", id);
  const message = buildAs2Message(id, {
    content: sanitizeText(input.content),
    author: input.author,
    published: isoDate(input.at),
    room: `${roomIndex(room)}#it`,
    mediaType: "text/plain",
    ...(input.inReplyTo !== undefined ? { inReplyTo: input.inReplyTo } : {}),
  });
  if (input.forwarded) new ChatNode(id, message, DataFactory).types.add(FORWARDED);
  if (input.poll) addPoll(message, id, input.poll);
  return new Store([...dataset, ...message]);
}
function ownMessage(dataset: DatasetCore, subject: string, actor: string, at: Date): Store {
  httpIri(subject);
  httpIri(actor);
  isoDate(at);
  const message = readMessages(dataset).find((message) => message.id === subject);
  if (!message) throw new ChatModelError("missing-message");
  if (message.author !== actor) throw new ChatModelError("not-author");
  if (message.tombstone || message.deletedAt !== undefined) throw new ChatModelError("deleted");
  return new Store([...dataset]);
}
export function editMessage(
  dataset: DatasetCore,
  subject: string,
  actor: string,
  content: string,
  at: Date,
): Store {
  const clean = sanitizeText(content);
  text(clean);
  const result = ownMessage(dataset, subject, actor, at);
  // People have voted on what it says.
  if (readPoll(result, subject)) throw new ChatModelError("invalid-input");
  // Updating both aliases prevents a LongChat reader showing a stale body.
  new LongChatMessageDoc(subject, result, DataFactory).content = clean;
  new ChatNode(subject, result, DataFactory).setDate(`${NS.AS}updated`, at);
  return result;
}
export function tombstoneMessage(
  dataset: DatasetCore,
  subject: string,
  actor: string,
  at: Date,
): Store {
  const result = ownMessage(dataset, subject, actor, at);
  const doc = new ChatNode(subject, result, DataFactory);
  for (const type of [
    `${NS.AS}Note`,
    `${NS.SIOC}Note`,
    `${NS.SCHEMA}Message`,
    "http://schema.org/Message",
    FORWARDED,
    `${NS.WF}Task`,
    `${NS.WF}Open`,
    `${NS.WF}Closed`,
  ])
    doc.types.delete(type);
  removePoll(result, subject);
  doc.types.add(`${NS.AS}Tombstone`);
  for (const predicate of [
    `${NS.AS}content`,
    `${NS.SIOC}content`,
    `${NS.DCT}title`,
    `${NS.WF}assignee`,
    `${NS.WF}dateDue`,
  ]) {
    result.deleteMatches(DataFactory.namedNode(subject), DataFactory.namedNode(predicate));
  }
  doc.setDate(`${NS.AS}updated`, at);
  doc.setDate(`${NS.AS}deleted`, at);
  // Preserve the canonical interop deletion stamp too.
  doc.setDate(`${NS.SCHEMA}dateDeleted`, at);
  return result;
}
/** Ends the voting. A poll closed already keeps the time it was closed. */
export function closePoll(dataset: DatasetCore, subject: string, actor: string, at: Date): Store {
  const result = ownMessage(dataset, subject, actor, at);
  const poll = readPoll(result, subject);
  if (!poll) throw new ChatModelError("missing-message");
  if (poll.closed === undefined) markPollClosed(result, subject, at);
  return result;
}
export function turnIntoTask(
  dataset: DatasetCore,
  subject: string,
  actor: string,
  task: MessageTask,
  at: Date,
): Store {
  if (task.state !== "open" && task.state !== "closed") throw new ChatModelError("invalid-input");
  if (task.assignee !== undefined) httpIri(task.assignee);
  const result = ownMessage(dataset, subject, actor, at);
  const doc = new ChatNode(subject, result, DataFactory);
  doc.types.add(`${NS.WF}Task`);
  doc.types.delete(`${NS.WF}Open`);
  doc.types.delete(`${NS.WF}Closed`);
  doc.types.add(`${NS.WF}${task.state === "closed" ? "Closed" : "Open"}`);
  const overlay = new LongChatMessageDoc(subject, result, DataFactory);
  overlay.taskTitle = task.title === undefined ? undefined : text(task.title);
  overlay.assignee = task.assignee;
  doc.setDate(`${NS.AS}updated`, at);
  return result;
}
/** Ensure edit targets stay within a day file of the explicitly selected room. */
export { messageResource };
