// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
import { mailtos } from "@jeswr/pod-connectors/mail";
import { DataFactory } from "n3";
import { mapConcurrent } from "@/lib/parallel";
import { isStrongEtag } from "@/lib/strong-etag";
import { Attachment } from "./attachment.js";
import { attachmentViews } from "./client-support.js";
import { clearFile, fileVersion, rememberUpload } from "./draft-files.js";
import { hasStoredValue } from "./helpers.js";
import { type LoadedMail, MailError, type MailStore, sameTriples } from "./io.js";
import type { Message } from "./message.js";
import { attachmentUrl, documentOf, mailDocument, systemFolderDocument } from "./paths.js";
import { Predicates, SCHEMA } from "./vocab.js";

/** Plain-text draft fields; addresses are bare email addresses. */
export interface DraftInput {
  to: readonly string[];
  cc: readonly string[];
  /** People the others are not told about. */
  bcc?: readonly string[];
  subject: string;
  text: string;
  /**
   * The message this draft answers, in the same account. Set when the draft is created; the
   * draft then joins that message's conversation. Later saves keep it.
   */
  inReplyTo?: string;
}
export interface DraftAttachment {
  url: string;
  name: string;
  contentType: string;
  size: number;
}
export interface Draft extends DraftInput {
  bcc: readonly string[];
  iri: string;
  /** Files attached to the draft, stored beside imported attachments in the pod. */
  attachments: DraftAttachment[];
  thread: string;
  updated: Date;
  /** The validator of the version read; pass it back so a save never overwrites newer edits. */
  etag: string | null;
}
export interface SavedDraft {
  iri: string;
  etag: string | null;
}
/** One form's first save. Kept by the form, so that a repeat after a failure finishes that draft. */
export interface DraftCreation {
  id: string;
  /** The version the last attempt wrote before it failed. */
  etag?: string | null;
  /** The last attempt got no clear answer, so it may have written the draft. */
  unsure?: boolean;
}
export interface SentDemoDraft {
  iri: string;
  thread: string;
}
const MAX_SUBJECT = 998;
const MAX_TEXT = 1024 * 1024;
const MAX_RECIPIENTS = 100;
const EMAIL = /^[^\s@<>()",;:\\[\]]+@[^\s@<>()",;:\\[\]]+\.[^\s@<>()",;:\\[\]]+$/;

/** Whether a draft can hold this address; one still being typed can't be stored. */
export function isDraftAddress(value: string): boolean {
  return value.length <= 254 && EMAIL.test(value);
}
/** The conversation a draft starts. A reply is in another one, which may also have begun as a draft. */
const ownThread = (root: string, iri: string) =>
  `${root}threads/${iri.slice(`${root}messages/`.length)}`;
/** Validates and normalises draft fields; a draft may be incomplete but never malformed. */
type DraftFields = DraftInput & Required<Pick<DraftInput, "bcc">>;
export function draftFields(input: DraftInput): DraftFields {
  const list = (values: readonly string[]) => {
    if (!Array.isArray(values) || values.length > MAX_RECIPIENTS)
      throw new TypeError("Too many recipients");
    return [...new Set(values.map((value) => String(value).trim()).filter(Boolean))].map(
      (value) => {
        if (!isDraftAddress(value)) throw new TypeError(`Not an email address: ${value}`);
        return value;
      },
    );
  };
  const subject = String(input.subject).replace(/[\r\n]+/g, " ");
  const text = String(input.text);
  if (subject.length > MAX_SUBJECT) throw new TypeError("Subject is too long");
  if (text.length > MAX_TEXT) throw new TypeError("Message is too long");
  const fields: DraftFields = {
    to: list(input.to),
    cc: list(input.cc),
    bcc: list(input.bcc ?? []),
    subject,
    text,
  };
  if (input.inReplyTo !== undefined) fields.inReplyTo = String(input.inReplyTo);
  return fields;
}
/**
 * Whether a document is still the version last seen. One saved on a server that didn't say its
 * version, and couldn't be read back, is known by what it holds.
 */
const unchanged = (store: MailStore, loaded: LoadedMail, etag: string | null | undefined) =>
  etag === null ? store.isLastWritten(loaded) : etag === loaded.etag;
// A lost answer can hide a successful write, but cannot authorize replacing or
// discarding a different message at the same address. Keep the exact attempt
// only for as long as this compose form can retry.
const attempted = new WeakMap<DraftCreation, LoadedMail["mailbox"]>();
function ownsCreation(store: MailStore, loaded: LoadedMail, creation: DraftCreation) {
  const last = attempted.get(creation);
  return unchanged(store, loaded, creation.etag) || (!!last && sameTriples(loaded.mailbox, last));
}
const DRAFT_ID = "draft-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** True only for drafts this app created: a UUID draft document under the account's messages. */
export function isAppDraft(root: string, iri: string, kind: "messages" | "threads" = "messages") {
  return (
    iri.startsWith(`${root}${kind}/`) &&
    new RegExp(`^${DRAFT_ID}\\.ttl#it$`).test(iri.slice(`${root}${kind}/`.length))
  );
}
function draftsFolder(root: string): string {
  return `${systemFolderDocument(root, "drafts")}#it`;
}
function address(iri: string): string {
  return decodeURIComponent(iri.replace(/^mailto:/i, ""));
}
function inThreads(root: string, iri: string): boolean {
  return iri.startsWith(`${root}threads/`) && iri.endsWith("#it");
}

/** Adds or removes a draft in a shared conversation, re-reading after a concurrent change. */
async function joinThread(store: MailStore, thread: string, iri: string, on: boolean) {
  for (let attempt = 0; ; attempt++) {
    const loaded = await store.load(documentOf(thread), true);
    const found = loaded.mailbox.findThread(thread);
    if (on === Boolean(found?.messageIris.has(iri))) return;
    if (on) (found ?? loaded.mailbox.createThread(thread)).addMessage(iri);
    else found?.removeMessage(iri);
    try {
      await store.save(loaded);
      return;
    } catch (error) {
      if (!(error instanceof MailError && error.code === "conflict") || attempt === 2) throw error;
    }
  }
}
/** The conversation a reply joins: the answered message's thread, when it is in this account. */
async function answeredThread(store: MailStore, root: string, original: string) {
  if (!original.startsWith(`${root}messages/`) || !original.endsWith("#it"))
    throw new TypeError("Replies must answer a message in the same account");
  const loaded = await store.load(documentOf(original));
  const message = loaded.mailbox.findMessage(original);
  if (!message) throw new MailError("not-found", 404);
  const thread = message.partOfThread;
  return thread !== undefined && inThreads(root, thread) ? thread : undefined;
}

/** Re-reads and retries shared folder membership when another tab changed the folder. */
async function fileUnderFolder(
  store: MailStore,
  root: string,
  kind: "drafts" | "sent",
  iri: string,
  on: boolean,
) {
  const folder = `${systemFolderDocument(root, kind)}#it`;
  for (let attempt = 0; ; attempt++) {
    const folderDoc = await store.load(documentOf(folder), true);
    let collection = folderDoc.mailbox.findFolder(folder);
    if (on === Boolean(collection?.messageIris.has(iri))) return;
    if (!collection) {
      collection = folderDoc.mailbox.createFolder(folder);
      collection.title = kind === "drafts" ? "Drafts" : "Sent";
    }
    if (on) collection.addMessage(iri);
    else collection.removeMessage(iri);
    try {
      await store.save(folderDoc);
      return;
    } catch (error) {
      if (!(error instanceof MailError && error.code === "conflict") || attempt === 2) throw error;
    }
  }
}

/**
 * Creates a draft: its own message and thread documents (If-None-Match) and a Drafts folder
 * membership. The message is written first so the folder never lists a missing document. A repeat
 * with the same `creation` rewrites and finishes the draft that a failed attempt left behind.
 */
export async function createDraft(
  store: MailStore,
  root: string,
  sender: string,
  input: DraftInput,
  creation: DraftCreation,
  at: Date,
): Promise<SavedDraft> {
  const { id } = creation;
  const fields = draftFields(input);
  const url = mailDocument(root, "messages", `draft-${id}`);
  const threadUrl = mailDocument(root, "threads", `draft-${id}`);
  const iri = `${url}#it`;
  if (!isAppDraft(root, iri)) throw new TypeError("Invalid draft identifier");
  const joined =
    fields.inReplyTo === undefined
      ? undefined
      : await answeredThread(store, root, fields.inReplyTo);
  const thread = joined ?? `${threadUrl}#it`;
  const loaded = await store.load(url, true);
  if (loaded.exists && !ownsCreation(store, loaded, creation)) throw new MailError("conflict", 412);
  const message = loaded.mailbox.createMessage(iri);
  message.identifier = `draft-${id}`;
  message.sender = sender;
  message.partOfThread = thread;
  message.dateRead = at;
  message.folderIris.add(draftsFolder(root));
  if (fields.inReplyTo !== undefined) message.inReplyTo = fields.inReplyTo;
  write(message, fields, at);
  const resuming = loaded.exists;
  try {
    await store.saveVersion(loaded);
  } catch (error) {
    // Stays set through a later conflict: the lost request may have arrived in between.
    if (!(error instanceof MailError && error.code === "conflict")) {
      creation.unsure = true;
      attempted.set(creation, loaded.mailbox);
    }
    throw error;
  }
  creation.etag = loaded.etag;
  creation.unsure = false;
  attempted.delete(creation);
  if (joined) await joinThread(store, joined, iri, true);
  else {
    const threadDoc = await store.load(threadUrl, true);
    if (threadDoc.exists && !resuming) throw new MailError("conflict", 412);
    const created = threadDoc.mailbox.createThread(thread);
    created.title = fields.subject || "(No subject)";
    created.addMessage(iri);
    await store.save(threadDoc);
  }
  await fileUnderFolder(store, root, "drafts", iri, true);
  return { iri, etag: loaded.etag };
}
function write(message: Message, fields: DraftFields, at: Date): void {
  message.subjectLine = fields.subject || undefined;
  message.body = fields.text;
  for (const field of ["to", "cc", "bcc"] as const) {
    message[field].clear();
    const people = fields[field].map((value) => ({ address: value, name: "" }));
    for (const iri of mailtos(people)) message[field].add(iri);
  }
  message.dateSent = at;
}
async function loadAppDraft(store: MailStore, root: string, iri: string) {
  if (!isAppDraft(root, iri)) throw new MailError("not-found", 404);
  const loaded = await store.load(documentOf(iri));
  const message = loaded.mailbox.findMessage(iri);
  if (!message) throw new MailError("not-found", 404);
  return { loaded, message };
}
async function loadDraft(store: MailStore, root: string, iri: string, etag?: string | null) {
  const { loaded, message } = await loadAppDraft(store, root, iri);
  // Only messages still filed under Drafts are editable; a sent or imported mail never is.
  if (!message.folderIris.has(draftsFolder(root))) throw new MailError("not-found", 404);
  // The caller's validator covers the version the person was editing, not just this read.
  if (etag !== undefined && !isStrongEtag(loaded.etag))
    throw new MailError(loaded.spare ? "http" : "no-validator", 0);
  if (etag !== undefined && !unchanged(store, loaded, etag)) throw new MailError("conflict", 412);
  return { loaded, message };
}
export async function readDraft(store: MailStore, root: string, iri: string): Promise<Draft> {
  const { loaded, message } = await loadDraft(store, root, iri);
  return {
    iri,
    thread: message.partOfThread ?? iri,
    to: [...message.to].map(address),
    cc: [...message.cc].map(address),
    bcc: [...message.bcc].map(address),
    subject: message.subjectLine ?? "",
    text: message.body ?? "",
    ...(message.inReplyTo === undefined ? {} : { inReplyTo: message.inReplyTo }),
    attachments: attachmentViews(message),
    updated: message.dateSent ?? new Date(0),
    etag: loaded.etag,
  };
}
/**
 * Rewrites the draft's fields under the caller's ETag, refiles it, then retitles its thread. The
 * new version is returned even when one of the last two fails: without it every later save would
 * look like a conflict, and the next save repeats both.
 */
export async function updateDraft(
  store: MailStore,
  root: string,
  draft: SavedDraft,
  input: DraftInput,
  at: Date,
): Promise<SavedDraft> {
  const fields = draftFields(input);
  const { loaded, message } = await loadDraft(store, root, draft.iri, draft.etag);
  write(message, fields, at);
  await store.saveVersion(loaded);
  // Repairs a Drafts entry lost to an earlier partial create.
  await fileUnderFolder(store, root, "drafts", draft.iri, true).catch(() => undefined);
  const thread = message.partOfThread;
  if (thread === ownThread(root, draft.iri))
    await store
      .mutate(documentOf(thread), (mailbox) => {
        const found = mailbox.findThread(thread);
        if (found) found.title = fields.subject || "(No subject)";
      })
      .catch(() => undefined);
  return { iri: draft.iri, etag: loaded.etag };
}
/**
 * Demo-only filing, with no delivery transport. The message's caller-supplied ETag guards
 * the transition; shared folder writes use fresh validators and bounded conflict retries.
 * A retry while still listed in Drafts finishes a partial send without rewriting the message.
 */
export async function sendDemoDraft(
  store: MailStore,
  root: string,
  draft: SavedDraft,
  now: Date,
): Promise<SentDemoDraft> {
  if (!Number.isFinite(now.getTime())) throw new TypeError("Invalid send date");
  const { loaded, message } = await loadAppDraft(store, root, draft.iri);
  const sentFolder = `${systemFolderDocument(root, "sent")}#it`;
  const resuming = !message.folderIris.has(draftsFolder(root));
  if (resuming) {
    if (!message.folderIris.has(sentFolder)) throw new MailError("not-found", 404);
    const folderDoc = await store.load(documentOf(draftsFolder(root)), true);
    if (!folderDoc.mailbox.findFolder(draftsFolder(root))?.messageIris.has(draft.iri))
      throw new MailError("not-found", 404);
  }
  // A server that gives no versions at all is refused by the save itself, and says why.
  else if (loaded.etag !== null && !unchanged(store, loaded, draft.etag))
    throw new MailError("conflict", 412);
  const fields = draftFields({
    to: [...message.to].map(address),
    cc: [...message.cc].map(address),
    bcc: [...message.bcc].map(address),
    subject: message.subjectLine ?? "",
    text: message.body ?? "",
  });
  if (fields.to.length + fields.cc.length + fields.bcc.length === 0)
    throw new TypeError("Add at least one recipient");
  const threadIri = message.partOfThread ?? ownThread(root, draft.iri);
  const own = threadIri === ownThread(root, draft.iri);
  // A reply joined the answered conversation, which keeps its own title.
  if (!own && !(message.inReplyTo !== undefined && inThreads(root, threadIri)))
    throw new TypeError("Invalid draft thread");
  const threadDoc = await store.load(documentOf(threadIri), true);
  const thread = threadDoc.mailbox.createThread(threadIri);
  const sentAt = resuming ? message.dateSent : now;
  if (own || thread.title === undefined) thread.title = fields.subject || "(No subject)";
  // A creation time the model cannot read (an `xsd:date`, say) is kept, not replaced.
  if (!hasStoredValue(thread, Predicates.created)) thread.created = sentAt;
  thread.modified = sentAt;
  thread.addMessage(draft.iri);
  if (!resuming) {
    write(message, fields, now);
    message.partOfThread = threadIri;
    message.folderIris.delete(draftsFolder(root));
    message.folderIris.add(sentFolder);
    // Claim the draft version first: a racing send/save must fail before touching folders.
    await store.save(loaded);
  }
  await store.save(threadDoc);
  await fileUnderFolder(store, root, "sent", draft.iri, true);
  await fileUnderFolder(store, root, "drafts", draft.iri, false);
  return { iri: draft.iri, thread: threadIri };
}
/**
 * Leaves Drafts before deleting the message. Restore the listing on refusal,
 * and only then clean up files and thread versions observed before the change.
 */
export async function discardDraft(
  store: MailStore,
  root: string,
  draft: SavedDraft,
  remove: (url: string, etag: string | null) => Promise<void>,
): Promise<undefined | "leftovers"> {
  const { loaded, message } = await loadDraft(store, root, draft.iri, draft.etag);
  const thread = message.partOfThread;
  const own = ownThread(root, draft.iri);
  const conversation = thread === own ? await store.load(documentOf(own), true) : undefined;
  const members = conversation?.mailbox.findThread(own)?.messageIris;
  const alone =
    members?.size === 1 &&
    members.has(draft.iri) &&
    conversation &&
    [...conversation.mailbox.threads].length === 1;
  // Capture the versions before removing anything. Only sweep names this
  // draft could have produced, regardless of what the document lists.
  const prefix = draftAttachmentPrefix(root, draft.iri);
  let highest = -1;
  for (const url of message.attachments)
    if (ownFile(prefix, url)) highest = Math.max(highest, Number(url.slice(prefix.length)));
  const files = await mapConcurrent(
    Array.from({ length: highest + LEFTOVER_PROBE + 1 }, (_, index) => `${prefix}${index}`),
    async (url) => ({ url, version: await fileVersion(store, url) }),
    4,
  );
  try {
    await fileUnderFolder(store, root, "drafts", draft.iri, false);
    await remove(documentOf(draft.iri), loaded.etag);
  } catch (error) {
    // Give a lost answer one fresh check before deciding whether to repair
    // the folder. Never refile a message another device has already sent.
    const current = await store
      .load(loaded.url, true)
      .catch(() => store.load(loaded.url, true))
      .catch(() => undefined);
    if (current?.exists !== false) {
      if (current?.mailbox.findMessage(draft.iri)?.folderIris.has(draftsFolder(root)))
        await fileUnderFolder(store, root, "drafts", draft.iri, true);
      throw error;
    }
  }
  // The message itself is gone. A cleanup failure must not strand the form
  // trying to discard an already missing draft, or erase a later reply.
  let leftover = false;
  for (const { url, version } of files) {
    if (
      !(await clearFile(store, url, version, remove)) &&
      (version || message.attachments.has(url))
    )
      leftover = true;
  }
  if (alone && conversation) {
    if (
      !isStrongEtag(conversation.etag) ||
      !(await clearFile(store, conversation.url, conversation.etag, remove))
    )
      leftover = true;
  } else if (thread && inThreads(root, thread)) {
    try {
      await joinThread(store, thread, draft.iri, false);
    } catch {
      leftover = true;
    }
  }
  return leftover ? "leftovers" : undefined;
}
/** Removes what a first save that never finished may have left, unless it changed since. */
export async function discardCreation(
  store: MailStore,
  root: string,
  creation: DraftCreation,
  remove: (url: string, etag: string | null) => Promise<void>,
): Promise<undefined | "leftovers"> {
  if (creation.etag === undefined && !creation.unsure) return;
  const url = mailDocument(root, "messages", `draft-${creation.id}`);
  const loaded = await store.load(url, true);
  if (!loaded.exists) return;
  if (!ownsCreation(store, loaded, creation)) throw new MailError("conflict", 412);
  return discardDraft(store, root, { iri: `${url}#it`, etag: loaded.etag }, remove);
}
/** Names past the highest listed file that discarding a draft also clears. */
const LEFTOVER_PROBE = 2;
function ownFile(prefix: string, url: string): boolean {
  if (!url.startsWith(prefix)) return false;
  const slot = url.slice(prefix.length);
  // At most two failed slots per attachment plus the occupied ones.
  return /^(0|[1-9]\d?)$/.test(slot) && Number(slot) <= 3 * MAX_DRAFT_ATTACHMENTS;
}

/**
 * Where a draft's files are stored: `mail/attachments/<account>/<draft id>-<n>`, beside the
 * account root `mail/<account>/` (the same layout as `attachmentUrl`).
 */
export function draftAttachmentPrefix(root: string, draftIri: string): string {
  const id = draftIri.slice(`${root}messages/`.length, -".ttl#it".length);
  return `${attachmentStore(root)}${id}-`;
}
/** The container an account's attachment files are stored in: `mail/attachments/<account>/`. */
export function attachmentStore(root: string): string {
  const account = new URL(root).pathname.split("/").at(-2) as string;
  return new URL(`../attachments/${account}/`, root).href;
}
export const MAX_DRAFT_ATTACHMENT_BYTES = 25 * 1024 * 1024;
export const MAX_DRAFT_ATTACHMENTS = 20;
export interface DraftAttachmentInput {
  name: string;
  contentType: string;
  data: Blob;
}
/**
 * Stores a file and lists it on the draft, under the caller's ETag. The binary is written first
 * (If-None-Match); if the draft changed meanwhile, the binary is removed again and the save fails
 * with `conflict`, so a draft never lists a file that isn't there.
 */
export async function attachToDraft(
  store: MailStore,
  root: string,
  storage: string,
  account: string,
  draft: SavedDraft,
  file: DraftAttachmentInput,
  remove: (url: string, etag: string | null) => Promise<void>,
): Promise<SavedDraft & { url: string }> {
  if (file.data.size > MAX_DRAFT_ATTACHMENT_BYTES)
    throw new TypeError("Attachments must be 25 MB or smaller");
  const name =
    String(file.name)
      .replace(/[\p{Cc}/\\]+/gu, " ")
      .trim() || "attachment";
  const contentType = /^[\w.+-]+\/[\w.+-]+$/.test(file.contentType)
    ? file.contentType
    : "application/octet-stream";
  const { loaded, message } = await loadDraft(store, root, draft.iri, draft.etag);
  const existing = new Set(message.attachments);
  if (existing.size >= MAX_DRAFT_ATTACHMENTS)
    throw new TypeError(`A draft can have at most ${MAX_DRAFT_ATTACHMENTS} attachments`);
  const id = draft.iri.slice(`${root}messages/`.length, -".ttl#it".length);
  let url = "";
  let version: string | null;
  for (let index = 0; ; index++) {
    url = attachmentUrl(storage, account, id, index);
    if (existing.has(url)) continue;
    try {
      version = await store.write(url, file.data, contentType, null, false);
      break;
    } catch (error) {
      // An earlier failed attach can leave a file behind; use the next free name.
      if (
        !(error instanceof MailError && error.code === "conflict") ||
        index > 2 * MAX_DRAFT_ATTACHMENTS
      )
        throw error;
    }
  }
  version = await rememberUpload(store, url, version, file.data, contentType);
  message.attachments.add(url);
  const metadata = new Attachment(url, loaded.mailbox, DataFactory);
  metadata.types.add(`${SCHEMA}MediaObject`);
  metadata.name = name;
  metadata.contentType = contentType;
  metadata.size = file.data.size;
  try {
    await store.saveVersion(loaded);
  } catch (error) {
    // The pod may have kept the new attachment even though the reply was lost.
    const fresh = await store.load(loaded.url, true).catch(() => undefined);
    if (fresh && isStrongEtag(fresh.etag) && sameTriples(loaded.mailbox, fresh.mailbox))
      loaded.etag = fresh.etag;
    else {
      if (fresh && !fresh.mailbox.findMessage(draft.iri)?.attachments.has(url))
        await clearFile(store, url, version, remove);
      throw error;
    }
  }
  return { iri: draft.iri, etag: loaded.etag, url };
}
/**
 * Takes a file off the draft (under the caller's ETag), then deletes the stored file, trying
 * twice. Once the draft is saved the file is no longer part of it: a failed delete only leaves
 * the file behind (`leftover`), and the new version is still returned. A later attach skips a
 * leftover name.
 */
export async function detachFromDraft(
  store: MailStore,
  root: string,
  draft: SavedDraft,
  url: string,
  remove: (url: string, etag: string | null) => Promise<void>,
): Promise<SavedDraft & { leftover: boolean }> {
  const { loaded, message } = await loadDraft(store, root, draft.iri, draft.etag);
  if (!message.attachments.has(url)) throw new MailError("not-found", 404);
  const version = ownFile(draftAttachmentPrefix(root, draft.iri), url)
    ? await fileVersion(store, url)
    : undefined;
  message.attachments.delete(url);
  const metadata = new Attachment(url, loaded.mailbox, DataFactory);
  metadata.types.delete(`${SCHEMA}MediaObject`);
  metadata.name = undefined;
  metadata.contentType = undefined;
  metadata.size = undefined;
  await store.saveVersion(loaded);
  const saved = { iri: draft.iri, etag: loaded.etag };
  return { ...saved, leftover: !(await clearFile(store, url, version, remove, 2)) };
}
