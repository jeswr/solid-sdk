// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate.
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
/**
 * SolidOS `meeting:LongChat` ↔ canonical — the installed-base READ shape.
 *
 * A LongChat message is linked by `wf:message` or marked as a `sioc:Note`, carrying `sioc:content` (body),
 * `foaf:maker` (author WebID) and `dct:created` (timestamp); a reply is
 * `sioc:has_reply` / `as:inReplyTo`; an edit is `dct:isReplacedBy`; a delete is a
 * `schema:dateDeleted` tombstone. This mirrors the SolidOS chat pane and the Pod
 * Manager's longChat-reader (#95). On WRITE we stamp BOTH `sioc:Note` AND
 * `as:Note` (and `schema:Message`) — exactly as PM's `chat.ts` does — so the
 * message is recognisable to AS2.0-only readers too.
 *
 * The `wf:Task` actionable overlay carries through on the SAME subject (the shared
 * `@jeswr/solid-task-model` shape), so an actionable LongChat message federates as
 * a task with no chat-specific code.
 *
 * Typed `@rdfjs/wrapper` accessors only — never hand-built quads (house rule).
 * Every IRI-valued object is filtered http(s)-only on READ AND WRITE — a
 * non-http(s) value is DROPPED, never coerced.
 */

import type { DatasetCore } from "@rdfjs/types";
import {
  LiteralAs,
  LiteralFrom,
  NamedNodeAs,
  NamedNodeFrom,
  OptionalAs,
  OptionalFrom,
  SetFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import type { CanonicalMessage, MessageProvenance, MessageTask, TaskState } from "./canonical.js";
import { httpIriOrUndefined, readIsoDate, safeHttpIri, sanitizeText, tryRead } from "./iri.js";
import {
  AS_ATTRIBUTED_TO,
  AS_CONTENT,
  AS_IN_REPLY_TO,
  AS_NOTE,
  AS_PUBLISHED,
  DCT_CREATED,
  DCT_IS_REPLACED_BY,
  DCT_TITLE,
  DEFAULT_MEDIA_TYPE,
  FOAF_MAKER,
  PROV_WAS_ATTRIBUTED_TO,
  PROV_WAS_DERIVED_FROM,
  PROV_WAS_GENERATED_BY,
  RDF_TYPE,
  SCHEMA_DATE_DELETED,
  SCHEMA_MESSAGE,
  SIOC,
  SIOC_CONTENT,
  SIOC_HAS_REPLY,
  SIOC_NOTE,
  TASK_CLASS,
  WF,
  WF_ASSIGNEE,
  WF_CLOSED,
  WF_OPEN,
} from "./vocab.js";

/** Typed `@rdfjs/wrapper` view of a single SolidOS LongChat message subject. */
export class LongChatMessageDoc extends TermWrapper {
  get types(): Set<string> {
    return SetFrom.subjectPredicate(this, RDF_TYPE, NamedNodeAs.string, NamedNodeFrom.string);
  }
  /**
   * Stamp the subject as a LongChat message: `sioc:Note` (the SolidOS read shape)
   * PLUS `as:Note` and `schema:Message` (so AS2.0-only / schema.org readers see
   * it too) — exactly how PM's `chat.ts` marks a message.
   */
  mark(): this {
    this.types.add(SIOC_NOTE);
    this.types.add(AS_NOTE);
    this.types.add(SCHEMA_MESSAGE);
    return this;
  }
  /**
   * Body text. Read prefers `sioc:content` (the SolidOS form) and falls back to
   * `as:content` (an AS2-only message). The setter writes BOTH so the resource is a
   * COMPLETE message to a sioc reader AND to an AS2.0-only reader (the doc is
   * stamped `sioc:Note` + `as:Note`; writing only sioc would leave the `as:Note`
   * blank for an AS2 reader).
   */
  get content(): string | undefined {
    // Per-predicate guard: a malformed `sioc:content` literal must not throw past
    // the valid `as:content` fallback (untrusted input — see iri.ts `tryRead`).
    return (
      tryRead(() => OptionalFrom.subjectPredicate(this, SIOC_CONTENT, LiteralAs.string)) ??
      tryRead(() => OptionalFrom.subjectPredicate(this, AS_CONTENT, LiteralAs.string))
    );
  }
  set content(v: string | undefined) {
    OptionalAs.object(this, SIOC_CONTENT, v, LiteralFrom.string);
    OptionalAs.object(this, AS_CONTENT, v, LiteralFrom.string);
  }
  /** Author WebID — read prefers `foaf:maker` (SolidOS), falls back to `as:attributedTo`; writes BOTH. */
  get author(): string | undefined {
    // Per-predicate guard: a `foaf:maker` that is a Literal (not a NamedNode) must
    // not throw past the valid `as:attributedTo` fallback (untrusted input).
    return (
      tryRead(() => OptionalFrom.subjectPredicate(this, FOAF_MAKER, NamedNodeAs.string)) ??
      tryRead(() => OptionalFrom.subjectPredicate(this, AS_ATTRIBUTED_TO, NamedNodeAs.string))
    );
  }
  set author(v: string | undefined) {
    OptionalAs.object(this, FOAF_MAKER, v, NamedNodeFrom.string);
    OptionalAs.object(this, AS_ATTRIBUTED_TO, v, NamedNodeFrom.string);
  }
  /** Created stamp — read prefers `dct:created` (SolidOS), falls back to `as:published`; writes BOTH. */
  get created(): Date | undefined {
    // Per-predicate guard: a malformed `dct:created` literal (the preferred read)
    // must not throw past a VALID `as:published` fallback — otherwise the date is
    // wrongly dropped (untrusted input — see iri.ts `tryRead`).
    return (
      tryRead(() => OptionalFrom.subjectPredicate(this, DCT_CREATED, LiteralAs.date)) ??
      tryRead(() => OptionalFrom.subjectPredicate(this, AS_PUBLISHED, LiteralAs.date))
    );
  }
  set created(v: Date | undefined) {
    OptionalAs.object(this, DCT_CREATED, v, LiteralFrom.dateTime);
    OptionalAs.object(this, AS_PUBLISHED, v, LiteralFrom.dateTime);
  }
  /**
   * The reply target — this message replies TO `inReplyTo`. The reply→parent edge
   * is `as:inReplyTo` in the suite. SolidOS threads are resolved separately.
   * We deliberately do NOT use `sioc:has_reply` here: `sioc:has_reply` is
   * the INVERSE (parent→reply) direction, so writing it on this message pointing at
   * its parent would reverse the thread edge for sioc readers. Filtered http(s)-only
   * by the reconciler.
   */
  get inReplyTo(): string | undefined {
    return OptionalFrom.subjectPredicate(this, AS_IN_REPLY_TO, NamedNodeAs.string);
  }
  set inReplyTo(v: string | undefined) {
    OptionalAs.object(this, AS_IN_REPLY_TO, v, NamedNodeFrom.string);
  }
  get replacedBy(): string | undefined {
    return OptionalFrom.subjectPredicate(this, DCT_IS_REPLACED_BY, NamedNodeAs.string);
  }
  set replacedBy(v: string | undefined) {
    OptionalAs.object(this, DCT_IS_REPLACED_BY, v, NamedNodeFrom.string);
  }
  get deletedAt(): Date | undefined {
    return OptionalFrom.subjectPredicate(this, SCHEMA_DATE_DELETED, LiteralAs.date);
  }
  set deletedAt(v: Date | undefined) {
    OptionalAs.object(this, SCHEMA_DATE_DELETED, v, LiteralFrom.dateTime);
  }
  // --- PROV-O provenance (carried through so AI/imported LongChat is honest) ---
  get provAttributedTo(): string | undefined {
    return OptionalFrom.subjectPredicate(this, PROV_WAS_ATTRIBUTED_TO, NamedNodeAs.string);
  }
  set provAttributedTo(v: string | undefined) {
    OptionalAs.object(this, PROV_WAS_ATTRIBUTED_TO, v, NamedNodeFrom.string);
  }
  get provGeneratedBy(): string | undefined {
    return OptionalFrom.subjectPredicate(this, PROV_WAS_GENERATED_BY, NamedNodeAs.string);
  }
  set provGeneratedBy(v: string | undefined) {
    OptionalAs.object(this, PROV_WAS_GENERATED_BY, v, NamedNodeFrom.string);
  }
  get provDerivedFrom(): string | undefined {
    return OptionalFrom.subjectPredicate(this, PROV_WAS_DERIVED_FROM, NamedNodeAs.string);
  }
  set provDerivedFrom(v: string | undefined) {
    OptionalAs.object(this, PROV_WAS_DERIVED_FROM, v, NamedNodeFrom.string);
  }
  // --- wf:Task overlay (the actionable facet, identical to pod-chat) ---
  get taskTitle(): string | undefined {
    return OptionalFrom.subjectPredicate(this, DCT_TITLE, LiteralAs.string);
  }
  set taskTitle(v: string | undefined) {
    OptionalAs.object(this, DCT_TITLE, v, LiteralFrom.string);
  }
  get assignee(): string | undefined {
    return OptionalFrom.subjectPredicate(this, WF_ASSIGNEE, NamedNodeAs.string);
  }
  set assignee(v: string | undefined) {
    OptionalAs.object(this, WF_ASSIGNEE, v, NamedNodeFrom.string);
  }
}

/** The conventional LongChat message subject IRI for a resource (`<resource>#it`). */
export function longChatMessageSubject(resourceUrl: string): string {
  return `${resourceUrl}#it`;
}

/**
 * Read the subject's `rdf:type` IRIs PER OBJECT, skipping any malformed (non-IRI)
 * type term. Built directly off the dataset rather than the wrapper's `types`
 * getter because `SetFrom` + `NamedNodeAs.string` is ALL-OR-NOTHING: a single
 * literal-valued `rdf:type` would throw and drop EVERY type, so a valid
 * `sioc:Note`/`as:Note` carrying one garbage type triple would fail to parse
 * (untrusted input). Filtering per object keeps the valid type IRIs.
 */
function readTypeSet(subject: string, dataset: DatasetCore): Set<string> {
  const types = new Set<string>();
  for (const q of dataset.match(
    DataFactory.namedNode(subject),
    DataFactory.namedNode(RDF_TYPE),
    null,
  )) {
    if (q.object.termType === "NamedNode") types.add(q.object.value);
  }
  return types;
}

/** Named subjects of an incoming link. No links in a supplied day are dereferenced. */
function incoming(dataset: DatasetCore, predicate: string, object: string): string[] {
  const refs: string[] = [];
  for (const q of dataset.match(
    null,
    DataFactory.namedNode(predicate),
    DataFactory.namedNode(object),
    DataFactory.defaultGraph(),
  )) {
    if (q.subject.termType !== "NamedNode") continue;
    const iri = httpIriOrUndefined(q.subject.value);
    if (iri !== undefined) refs.push(iri);
  }
  return refs;
}

const MESSAGE = `${WF}message`;
const DAY_MESSAGE = /^\d{4}\/\d{2}\/\d{2}\/chat\.ttl#[\w-]+$/;

function dayEntry(room: string, subject: string): boolean {
  const base = room.slice(0, -"index.ttl#this".length);
  return (
    room.endsWith("/index.ttl#this") &&
    subject.startsWith(base) &&
    DAY_MESSAGE.test(subject.slice(base.length))
  );
}

// solid-ui 5.1.0 chat/chatLogic.js:98–103,127–138. The parent and its edits
// can all name the same thread. Only the original has a wf:message link.
function replyParent(dataset: DatasetCore, subject: string, room?: string): string | undefined {
  if (!room) return incoming(dataset, SIOC_HAS_REPLY, subject)[0];
  for (const thread of incoming(dataset, `${SIOC}has_member`, subject)) {
    const parents = incoming(dataset, SIOC_HAS_REPLY, thread);
    const root = parents.find((parent) => incoming(dataset, MESSAGE, parent).includes(room));
    if (root) return root;
    // A later day's copy has only the membership. SolidOS names its thread
    // after the parent. Infer the parent only within the same chat.
    if (thread.endsWith("-thread") && dayEntry(room, subject)) {
      const parent = thread.slice(0, -"-thread".length);
      if (dayEntry(room, parent)) return parent;
    }
  }
  return incoming(dataset, SIOC_HAS_REPLY, subject)[0];
}

function readTask(doc: LongChatMessageDoc, types: Set<string>): MessageTask | undefined {
  if (!types.has(TASK_CLASS)) return undefined;
  const state: TaskState = types.has(WF_CLOSED) ? "closed" : "open";
  const task: MessageTask = { state };
  const title = tryRead(() => doc.taskTitle);
  if (title !== undefined) task.title = title;
  const assignee = httpIriOrUndefined(tryRead(() => doc.assignee));
  if (assignee !== undefined) task.assignee = assignee;
  return task;
}

function readProvenance(doc: LongChatMessageDoc): MessageProvenance | undefined {
  const attributedTo = httpIriOrUndefined(tryRead(() => doc.provAttributedTo));
  const generatedBy = httpIriOrUndefined(tryRead(() => doc.provGeneratedBy));
  const derivedFrom = httpIriOrUndefined(tryRead(() => doc.provDerivedFrom));
  if (attributedTo === undefined && generatedBy === undefined && derivedFrom === undefined) {
    return undefined;
  }
  const prov: MessageProvenance = {};
  if (attributedTo !== undefined) prov.attributedTo = attributedTo;
  if (generatedBy !== undefined) prov.generatedBy = generatedBy;
  if (derivedFrom !== undefined) prov.derivedFrom = derivedFrom;
  return prov;
}

/**
 * Parse a SolidOS LongChat message subject into a {@link CanonicalMessage}, or
 * `undefined` unless it is a note or a SolidOS day entry linked by its room.
 *
 * Every IRI-valued object is filtered http(s)-only on read (untrusted input).
 *
 * @param subject - the message subject IRI (e.g. {@link longChatMessageSubject}).
 */
export function parseLongChatMessage(
  subject: string,
  dataset: DatasetCore,
): CanonicalMessage | undefined {
  const doc = new LongChatMessageDoc(subject, dataset, DataFactory);
  const types = readTypeSet(subject, dataset);
  const room = incoming(dataset, MESSAGE, subject)[0];
  if (!types.has(SIOC_NOTE) && !types.has(AS_NOTE)) {
    if (types.size || !room || doc.content === undefined) return undefined;
  }

  const msg: CanonicalMessage = {
    id: subject,
    content: doc.content ?? "",
    // LongChat does not carry a media type; the canonical default applies.
    mediaType: DEFAULT_MEDIA_TYPE,
  };
  const author = httpIriOrUndefined(doc.author);
  if (author !== undefined) msg.author = author;
  const published = readIsoDate(() => doc.created);
  if (published !== undefined) msg.published = published;
  if (room !== undefined) msg.room = room;
  const inReplyTo =
    httpIriOrUndefined(tryRead(() => doc.inReplyTo)) ?? replyParent(dataset, subject, room);
  if (inReplyTo !== undefined) msg.inReplyTo = inReplyTo;
  const replacedBy = httpIriOrUndefined(tryRead(() => doc.replacedBy));
  if (replacedBy !== undefined) msg.replacedBy = replacedBy;
  const deletedAt = readIsoDate(() => doc.deletedAt);
  if (deletedAt !== undefined) msg.deletedAt = deletedAt;
  const provenance = readProvenance(doc);
  if (provenance !== undefined) msg.provenance = provenance;
  const task = readTask(doc, types);
  if (task !== undefined) msg.task = task;
  return msg;
}

/**
 * Build a fresh n3 `Store` holding one SolidOS LongChat message rooted at
 * `subject`, stamped `sioc:Note` + `as:Note` + `schema:Message`. When `msg.task`
 * is supplied the SAME subject is ALSO typed `wf:Task` with its lifecycle-state
 * class, `dct:title` and `wf:assignee` (the shared overlay).
 *
 * A day entry in the supplied SolidOS room gets its incoming `wf:message`
 * link. Standalone resources keep their original shape. Neither carries
 * a per-message media type.
 *
 * Every IRI-valued object is filtered http(s)-only on write. `created` defaults to
 * `now` when omitted.
 */
export function buildLongChatMessage(subject: string, msg: CanonicalMessage): Store {
  // Fail closed on a non-http(s) / injection-bearing subject; the guard returns the
  // injection-safe (percent-escaped, LEXICAL) form (see `buildAs2Message` for the
  // rationale — the subject becomes the message's `<subject>` NamedNode and
  // `n3.Writer` does not escape IRIs).
  const safeSubject = safeHttpIri(subject);
  if (safeSubject === undefined) {
    throw new TypeError(
      `buildLongChatMessage: subject must be an absolute http(s) IRI, got ${JSON.stringify(subject)}`,
    );
  }
  const store = new Store();
  const doc = new LongChatMessageDoc(safeSubject, store, DataFactory).mark();
  const room = httpIriOrUndefined(msg.room);
  if (room && dayEntry(room, safeSubject)) {
    const channel = new TermWrapper(room, store, DataFactory);
    SetFrom.subjectPredicate(channel, MESSAGE, NamedNodeAs.string, NamedNodeFrom.string).add(
      safeSubject,
    );
  }

  // Bodies/titles are stored as PLAIN TEXT literals; strip smuggling-prone control
  // characters from untrusted text before persisting (see iri.ts `sanitizeText`).
  doc.content = sanitizeText(msg.content);
  doc.author = httpIriOrUndefined(msg.author);
  doc.created = msg.published ? new Date(msg.published) : new Date();
  doc.inReplyTo = httpIriOrUndefined(msg.inReplyTo);
  doc.replacedBy = httpIriOrUndefined(msg.replacedBy);
  doc.deletedAt = msg.deletedAt ? new Date(msg.deletedAt) : undefined;

  if (msg.provenance) {
    doc.provAttributedTo = httpIriOrUndefined(msg.provenance.attributedTo);
    doc.provGeneratedBy = httpIriOrUndefined(msg.provenance.generatedBy);
    doc.provDerivedFrom = httpIriOrUndefined(msg.provenance.derivedFrom);
  }

  if (msg.task) {
    doc.types.add(TASK_CLASS);
    doc.types.add(msg.task.state === "closed" ? WF_CLOSED : WF_OPEN);
    doc.taskTitle = sanitizeText(msg.task.title);
    doc.assignee = httpIriOrUndefined(msg.task.assignee);
  }

  return store;
}
