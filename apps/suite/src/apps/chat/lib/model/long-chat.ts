// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { sanitizeText } from "@jeswr/solid-chat-interop";
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import { MAX_SOLIDOS_VERSIONS, solidOsVersions } from "./messages";
import { roomContainer, roomIndex } from "./paths";
import { ChatNode, consistentAuthor, NS, propertyCount, readRefs, singleRef } from "./rdf";
import { ChatModelError, httpIri, text } from "./validation";

const MESSAGE = `${NS.WF}message`;
const REPLACED = `${NS.DCT}isReplacedBy`;
const MAKER = `${NS.FOAF}maker`;
const REPLY = `${NS.SIOC}has_reply`;

/** No query, path aliases or other files. Room and document scope are also checked by loadChat. */
export function solidOsResource(room: string, subject: string): string {
  const base = roomContainer(room);
  if (
    !httpIri(subject).startsWith(base) ||
    !/^\d{4}\/\d{2}\/\d{2}\/chat\.ttl#[A-Za-z0-9][\w-]{0,127}$/.test(subject.slice(base.length))
  )
    throw new ChatModelError("invalid-input");
  return subject.slice(0, subject.indexOf("#"));
}

/** Refuse to extend a chain that forks, loops, changes author or runs out of the day. */
export function solidOsTarget(dataset: DatasetCore, room: string, subject: string) {
  if (!readRefs(dataset, `${roomIndex(room)}#this`, MESSAGE).includes(subject))
    throw new ChatModelError("missing-message");
  const linked = new Set<string>();
  for (const q of dataset.match(
    null,
    DataFactory.namedNode(MESSAGE),
    null,
    DataFactory.defaultGraph(),
  ))
    if (q.object.termType === "NamedNode") linked.add(q.object.value);
  const versions = [subject, ...solidOsVersions(dataset, subject, linked)];
  const maker = singleRef(dataset, subject, MAKER);
  if (!maker || versions.some((id) => !consistentAuthor(dataset, id, maker)))
    throw new ChatModelError("not-author");
  const latest = versions.at(-1) as string;
  if (versions.some((id) => propertyCount(dataset, id, REPLACED) !== (id === latest ? 0 : 1)))
    throw new ChatModelError("invalid-input");
  if (propertyCount(dataset, latest, `${NS.SCHEMA}dateDeleted`))
    throw new ChatModelError("deleted");
  return { maker, latest, versions };
}

/** solid-ui 5.1.0 chat/chatLogic.js:45–96. A replacement is never a second wf:message. */
export function solidOsRevision(
  dataset: DatasetCore,
  room: string,
  subject: string,
  actor: string,
  content: string | null,
): Store {
  const url = solidOsResource(room, subject);
  const { maker, latest, versions } = solidOsTarget(dataset, room, subject);
  if (maker !== actor) throw new ChatModelError("not-author");
  if (versions.length > MAX_SOLIDOS_VERSIONS) throw new ChatModelError("too-many");
  const id = `${url}#Msg${crypto.randomUUID()}`;
  const at = new Date();
  const delta = new Store();
  new ChatNode(latest, delta, DataFactory).setIri(REPLACED, id);
  const next = new ChatNode(id, delta, DataFactory);
  next.setIri(MAKER, actor);
  next.setDate(`${NS.DCT}created`, at);
  if (content !== null) text(content);
  next.setText(`${NS.SIOC}content`, content === null ? "(message deleted)" : sanitizeText(content));
  // SolidOS reads only the HTTP spelling of schema.org.
  if (content === null) next.setDate("http://schema.org/dateDeleted", at);
  for (const thread of readRefs(dataset, latest, REPLY)) next.refs(REPLY).add(thread);
  return delta;
}

/** A thread belongs to the parent's day. Older days keep a copy of the membership too. */
export function solidOsThread(
  dataset: DatasetCore,
  room: string,
  subject: string,
  id: string,
  message: Store,
): Store {
  const { latest, versions } = solidOsTarget(dataset, room, subject);
  const threadType = `${NS.SIOC}Thread`;
  const candidates = new Set(
    versions
      .flatMap((version) => readRefs(dataset, version, REPLY))
      .filter((iri) => readRefs(dataset, iri, `${NS.RDF}type`).includes(threadType)),
  );
  const thread = [...candidates][0] ?? `${subject}-thread`;
  if (
    candidates.size > 1 ||
    !thread.startsWith(`${solidOsResource(room, subject)}#`) ||
    (!candidates.size && dataset.match(DataFactory.namedNode(thread)).size)
  )
    throw new ChatModelError("invalid-input");
  const root = new Store();
  for (const target of [subject, latest])
    new ChatNode(target, root, DataFactory).refs(REPLY).add(thread);
  new ChatNode(thread, root, DataFactory).types.add(threadType);
  for (const store of [root, message])
    new ChatNode(thread, store, DataFactory).refs(`${NS.SIOC}has_member`).add(id);
  return new Store([...root].filter((quad) => !dataset.has(quad)));
}
