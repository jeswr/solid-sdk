// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
import { mailtos as addresses, SYSTEM_FOLDERS } from "@jeswr/pod-connectors/mail";
import { DataFactory, Store } from "n3";
import PostalMime, { decodeWords } from "postal-mime";
import { Attachment } from "./attachment.js";
import { changeDocument } from "./changes.js";
import { MailContact } from "./client-support.js";
import { hasStoredValue } from "./helpers.js";
import { mailBodyText } from "./htmlText.js";
import { filing, folderNamed, type MailHints, sentDate } from "./import-hints.js";
import { MailError, type MailStore } from "./io.js";
import { MailboxDataset } from "./mailbox.js";
import type { Message } from "./message.js";
import {
  attachmentUrl,
  documentOf,
  mailDocument,
  mailRoot,
  systemFolderDocument,
} from "./paths.js";
import { Predicates, SCHEMA } from "./vocab.js";

/** The file is not what its name says. */
export class MailFormatError extends TypeError {}
const MAX_MESSAGE_BYTES = 25 * 1024 * 1024;
const tooLarge = () => new RangeError("Mail message exceeds import limit");
const noSeparator = () => new MailFormatError("Expected mbox From separator");
/** A separator says who and when; no real one is longer. */
const MAX_SEPARATOR_BYTES = 512;
/** Told of a message that can't be read, with what is known of its start. */
type OnError = (error: unknown, start: Uint8Array) => void;

/** One message at a time; the enclosing mailbox is never buffered. Input is RFC 4155 mboxrd. */
export async function* splitMbox(
  source: AsyncIterable<Uint8Array>,
  maxMessageBytes = MAX_MESSAGE_BYTES,
  onOversized?: (error: RangeError, start: Uint8Array) => void,
): AsyncGenerator<Uint8Array> {
  for await (const { raw } of splitMessages(source, maxMessageBytes, onOversized)) yield raw;
}
/** The messages of a mailbox, each with the line that starts it. */
async function* splitMessages(
  source: AsyncIterable<Uint8Array>,
  maxMessageBytes: number,
  onOversized?: (error: RangeError, start: Uint8Array) => void,
): AsyncGenerator<{ raw: Uint8Array; separator: string }> {
  if (!Number.isSafeInteger(maxMessageBytes) || maxMessageBytes < 1)
    throw new TypeError("Invalid message limit");
  // At most one block per 64 KiB, rather than one allocation per source line.
  let blocks: Uint8Array[] = [];
  let block = new Uint8Array(0);
  let used = 0;
  let size = 0;
  let started = false;
  let oversized = false;
  let separator: number[] = [];
  function exceed(): void {
    if (oversized) return;
    const error = tooLarge();
    if (!onOversized) throw error;
    oversized = true;
    const start = blocks[0]?.subarray(0, Math.min(size, blocks[0].length)) ?? new Uint8Array(0);
    blocks = [];
    block = new Uint8Array(0);
    used = size = 0;
    onOversized(error, start);
  }
  let mode: "prefix" | "content" | "separator" = "prefix";
  const marker = [70, 114, 111, 109, 32]; // From (including its trailing space)
  let matched = 0;
  let quotes = 0;
  function append(byte: number, count = 1): void {
    if (oversized) return;
    if (size + count > maxMessageBytes) {
      exceed();
      return;
    }
    while (count > 0) {
      if (used === block.length) {
        block = new Uint8Array(Math.min(64 * 1024, maxMessageBytes - size));
        blocks.push(block);
        used = 0;
      }
      const length = Math.min(count, block.length - used);
      block.fill(byte, used, used + length);
      used += length;
      size += length;
      count -= length;
    }
  }
  function flushPrefix(unquote: boolean): void {
    append(62, quotes - (unquote ? 1 : 0));
    for (const byte of marker.slice(0, matched)) append(byte);
    quotes = 0;
    matched = 0;
  }
  function message(): { raw: Uint8Array; separator: string } {
    const out = new Uint8Array(size);
    let offset = 0;
    for (const block of blocks) {
      out.set(block.subarray(0, Math.min(block.length, size - offset)), offset);
      offset += block.length;
    }
    return { raw: out, separator: String.fromCharCode(...separator) };
  }
  for await (const chunk of source) {
    for (const byte of chunk) {
      if (mode === "separator") {
        if (byte === 10) mode = "prefix";
        else if (separator.length < MAX_SEPARATOR_BYTES) separator.push(byte);
      } else if (mode === "content") {
        append(byte);
        if (byte === 10) mode = "prefix";
      } else if (matched === 0 && byte === 62) {
        if (!started) throw noSeparator();
        quotes++;
        // One quote may be removed once the complete From marker is known.
        if (size + quotes - 1 > maxMessageBytes) exceed();
      } else if (byte === marker[matched]) {
        matched++;
        if (quotes && size + quotes - 1 + matched > maxMessageBytes) exceed();
        if (matched === marker.length) {
          if (quotes) {
            flushPrefix(true);
            mode = "content";
          } else {
            if (started && size && !oversized) yield message();
            separator = [];
            oversized = false;
            started = true;
            blocks = [];
            block = new Uint8Array(0);
            used = 0;
            size = 0;
            matched = 0;
            mode = "separator";
          }
        }
      } else {
        if (!started) throw noSeparator();
        flushPrefix(false);
        append(byte);
        mode = byte === 10 ? "prefix" : "content";
      }
    }
  }
  if (quotes || matched) {
    if (!started) throw noSeparator();
    flushPrefix(false);
  }
  if (size && !oversized) yield message();
}

export interface ImportedMail {
  mailbox: MailboxDataset;
  id: string;
  message: string;
  thread: string;
  references: string[];
  /** Provisional thread documents to reconcile when this item is persisted. */
  mergedThreads?: string[];
  folders: { iri: string; title: string }[];
  raw: Uint8Array;
  /** The stored HTML-derived body is capped; full HTML and raw source remain available. */
  bodyTruncated?: true;
  attachments: { url: string; name: string; contentType: string; content: ArrayBuffer }[];
  /** The same message under a name made from its content, when another one has the name it gives. */
  renamed: () => Promise<ImportedMail>;
  /** A name that every export of this message gives, and no other message. */
  contentName: () => Promise<string>;
  /** Another file under the same name, read in the same way. */
  reread: (raw: Uint8Array) => Promise<ImportedMail>;
  /** One message saved by itself, which says nothing sure about whose mailbox this is. */
  opened?: true;
  /** The date the message itself gives; a mailbox file may add another, and not always the same. */
  sent: Date | undefined;
  /** Bare addresses from the Delivered-To headers the person's own server wrote. */
  deliveredTo: string[];
}
/** MIME decoding is delegated to the browser-safe postal-mime parser. HTML remains inert data. */
export async function parseEmail(
  raw: Uint8Array,
  storage: string,
  account: string,
  /** The name of a message without a Message-ID. Without one it is made from the content. */
  fallbackId: string | undefined,
  hints: MailHints = {},
): Promise<ImportedMail> {
  const root = mailRoot(storage, account);
  const email = await PostalMime.parse(raw, { attachmentEncoding: "arraybuffer" });
  const id = (!hints.renamed && email.messageId) || fallbackId;
  if (id === undefined)
    return (await parseEmail(raw, storage, account, "unnamed", hints)).renamed();
  const references =
    email.headers.find((h) => h.key === "references")?.value.match(/<[^>]+>/g) ?? [];
  const threadId = references[0] || email.inReplyTo || id;
  const url = mailDocument(root, "messages", id);
  const mailbox = new MailboxDataset(new Store(), DataFactory);
  const message = mailbox.createMessage(`${url}#it`);
  message.identifier = id;
  message.subjectLine = email.subject;
  message.bodyHtml = email.html;
  const body = mailBodyText(email.text, email.html);
  message.body = body.body;
  message.sender = addresses(email.from ? [email.from] : [])[0];
  // Keep this out of contentName and identity. A second export can have different headers.
  for (const iri of addresses(email.replyTo)) message.replyTo.add(iri);
  for (const iri of addresses(email.to ?? [])) message.to.add(iri);
  for (const iri of addresses(email.cc ?? [])) message.cc.add(iri);
  for (const iri of addresses(email.bcc ?? [])) message.bcc.add(iri);
  const sent = sentDate(email);
  message.dateSent = sent ?? sentDate(email, hints.separator);
  for (const entry of [
    ...(email.replyTo ?? []),
    email.from,
    ...(email.to ?? []),
    ...(email.cc ?? []),
  ]) {
    if (!entry) continue;
    for (const contact of entry.group ?? [entry]) {
      const iri = addresses([contact])[0];
      if (iri && contact.name) new MailContact(iri, mailbox, DataFactory).name = contact.name;
    }
  }
  message.encoding = url.replace(/\.ttl$/, ".eml");
  message.partOfThread = `${mailDocument(root, "threads", threadId)}#it`;
  if (email.inReplyTo) message.inReplyTo = `${mailDocument(root, "messages", email.inReplyTo)}#it`;
  // The person's own server and their export write above the first Received line; what is below it
  // came with the message, from whoever sent it.
  const received = email.headers.findIndex((h) => h.key === "received");
  const ownHeaders = received < 0 ? email.headers : email.headers.slice(0, received);
  const gmailHeaders = ownHeaders.filter((h) => h.key === "x-gmail-labels");
  const labels = new Set(
    gmailHeaders
      .map((h) => h.value)
      .join(",")
      .split(",")
      .map((s) => decodeWords(s.trim()))
      .filter(Boolean),
  );
  // A message with no Received line was never delivered, and one saved by itself may come from anyone.
  const deliveredTo = (received < 0 || hints.opened ? [] : ownHeaders)
    .filter((h) => h.key === "delivered-to")
    .map((h) => h.value.trim().replace(/^<(.*)>$/, "$1"))
    .filter((value) => /^[^\s@<>]+@[^\s@<>]+$/.test(value));
  const unread = labels.delete("Unread");
  labels.delete("Opened");
  labels.delete("Read");
  let read = !unread;
  if (gmailHeaders.length === 0) {
    const filed = filing(email, {
      ...hints,
      // The last server to deliver it names the mailbox it came from.
      own: new Set([...(hints.own ?? []), ...deliveredTo.slice(0, 1).map((a) => a.toLowerCase())]),
    });
    for (const label of filed.labels) labels.add(label);
    read = filed.read;
  }
  message.setRead(read, message.dateSent ?? new Date(0));
  if (labels.delete("Archived")) labels.add("Archive");
  const folders = [...labels].map((title) => ({
    title,
    iri: `${
      (SYSTEM_FOLDERS as readonly string[]).includes(title)
        ? systemFolderDocument(root, title.toLowerCase())
        : mailDocument(root, "folders", title)
    }#it`,
  }));
  for (const folder of folders) message.folderIris.add(folder.iri);
  const attachments = email.attachments.map((a, index) => ({
    url: attachmentUrl(storage, account, id, index),
    name: a.filename || "attachment",
    contentType: a.mimeType,
    content: a.content as ArrayBuffer,
  }));
  for (const a of attachments) {
    message.attachments.add(a.url);
    const metadata = new Attachment(a.url, mailbox, DataFactory);
    metadata.types.add(`${SCHEMA}MediaObject`);
    metadata.name = a.name;
    metadata.contentType = a.contentType;
    metadata.size = a.content.byteLength;
  }
  const contentName = async () => {
    const files = await Promise.all(attachments.map((a) => sha256(new Uint8Array(a.content))));
    const said = [
      id,
      email.headers.find(({ key }) => key === "date")?.value.trim() || sent?.toISOString(),
      [...message.to].sort(),
      [...message.cc].sort(),
      identity(message, mailbox),
      email.html?.replace(/\s+/g, " ").trim(),
      files,
    ];
    return sha256(new TextEncoder().encode(JSON.stringify(said)));
  };
  return {
    mailbox,
    id,
    message: message.value,
    thread: message.partOfThread,
    references: references.map((id) => `${mailDocument(root, "messages", id)}#it`),
    folders,
    raw,
    ...(body.truncated ? { bodyTruncated: true as const } : {}),
    attachments,
    sent,
    deliveredTo,
    ...(hints.opened ? { opened: true as const } : {}),
    reread: (other) => parseEmail(other, storage, account, id, hints),
    contentName,
    renamed: async () =>
      parseEmail(raw, storage, account, await contentName(), {
        ...hints,
        renamed: true,
      }),
  };
}
/** A file to import: a mailbox, or one message saved by itself (`.eml`). */
export interface MailSource {
  name: string;
  kind: "mailbox" | "message";
  chunks: AsyncIterable<Uint8Array>;
}
interface RawMessage extends MailHints {
  raw: Uint8Array;
}
const LINE_FEED = 10;
/** A message saved by itself, without the separator or byte order mark some apps put before it. */
async function singleMessage(source: MailSource): Promise<RawMessage> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of source.chunks) {
    size += chunk.byteLength;
    if (size > MAX_MESSAGE_BYTES) throw tooLarge();
    parts.push(chunk);
  }
  let raw = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    raw.set(part, offset);
    offset += part.byteLength;
  }
  if (raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf) raw = raw.subarray(3);
  const text = (end: number) => new TextDecoder().decode(raw.subarray(0, end));
  let separator: string | undefined;
  if (text(5) === "From ") {
    const end = raw.indexOf(LINE_FEED) + 1 || raw.length;
    separator = text(Math.min(end, MAX_SEPARATOR_BYTES));
    raw = raw.subarray(end);
  }
  // Any bytes parse as a message; one that says nothing about itself is some other file.
  if (!/^(?:from|to|subject|date|message-id|received|return-path):/im.test(text(64 * 1024)))
    throw new MailFormatError("Expected message headers");
  return { raw, separator, opened: true };
}
async function* rawMessages(
  sources: AsyncIterable<Uint8Array> | readonly MailSource[],
  onError?: OnError,
): AsyncGenerator<RawMessage> {
  if (!Array.isArray(sources)) {
    yield* splitMessages(sources as AsyncIterable<Uint8Array>, MAX_MESSAGE_BYTES, onError);
    return;
  }
  for (const source of sources as readonly MailSource[]) {
    try {
      if (source.kind === "message") yield await singleMessage(source);
      else
        for await (const message of splitMessages(source.chunks, MAX_MESSAGE_BYTES, onError))
          yield { ...message, folder: folderNamed(source.name) };
    } catch (error) {
      // One file that can't be read doesn't stop the others.
      if (!onError || sources.length === 1) throw error;
      onError(error, new TextEncoder().encode(`Subject: ${source.name}\n\n`));
    }
  }
}
/**
 * The messages of a mailbox or of several files, in order. Takeout's extracted .mbox uses the same
 * streaming path, including X-Gmail-Labels. `own` are the addresses known to be the person's; the
 * ones a message was delivered to join them as they are met.
 */
export async function* importMbox(
  source: AsyncIterable<Uint8Array> | readonly MailSource[],
  storage: string,
  account: string,
  mintId?: ((raw: Uint8Array) => string | Promise<string>) | undefined,
  options: { onError?: OnError; own?: Iterable<string> } = {},
): AsyncGenerator<ImportedMail> {
  const threads = new Map<string, string>();
  const own = new Set([...(options.own ?? [])].map((address) => address.toLowerCase()));
  for await (const { raw, ...hints } of rawMessages(source, options.onError)) {
    let item: ImportedMail;
    try {
      item = await parseEmail(raw, storage, account, await mintId?.(raw), { ...hints, own });
      for (const address of item.deliveredTo.slice(0, 1)) own.add(address.toLowerCase());
    } catch (error) {
      if (!options.onError) throw error;
      options.onError(error, raw.subarray(0, 64 * 1024));
      continue;
    }
    const message = item.mailbox.message(item.message);
    const parent = message.inReplyTo;
    if (item.references.length > 0) {
      // References supplies the root even when an earlier reply had incomplete ancestry.
      const ancestors = parent === undefined ? item.references : [...item.references, parent];
      const merged = new Set<string>();
      // Earlier replies may have used this arriving message as their provisional root.
      for (const candidate of [item.message, ...ancestors]) {
        const previous = threads.get(candidate);
        if (previous !== undefined && previous !== item.thread) merged.add(previous);
      }
      if (merged.size > 0)
        for (const [iri, thread] of threads) if (merged.has(thread)) threads.set(iri, item.thread);
      item.mergedThreads = [...merged];
      for (const ancestor of ancestors) threads.set(ancestor, item.thread);
    } else {
      const previous = threads.get(item.message);
      const parentThread = parent === undefined ? undefined : threads.get(parent);
      item.thread = parentThread ?? previous ?? item.thread;
      if (previous !== undefined && previous !== item.thread) {
        // The arriving parent joins its known ancestry; move its earlier replies with it.
        for (const [iri, thread] of threads) if (thread === previous) threads.set(iri, item.thread);
        item.mergedThreads = [previous];
      }
    }
    message.partOfThread = item.thread;
    if (parent !== undefined || item.references.length > 0) {
      const { renamed } = item;
      item.renamed = async () => {
        const { thread, mergedThreads } = item;
        const other = Object.assign(await renamed(), { thread, mergedThreads });
        other.mailbox.message(other.message).partOfThread = thread;
        return other;
      };
    }
    if (parent !== undefined) threads.set(parent, item.thread);
    threads.set(item.message, item.thread);
    yield item;
  }
}
/** Whose message, and what about, as far as its start says so. */
export async function introduction(
  start: Uint8Array,
): Promise<{ subject?: string; from?: string }> {
  const text = new TextDecoder().decode(start);
  const headers = text.slice(0, /\r?\n\r?\n/.exec(text)?.index ?? text.length);
  try {
    const { subject, from } = await PostalMime.parse(`${headers}\r\n\r\n`);
    const name = from?.name || from?.address;
    return { ...(subject ? { subject } : {}), ...(name ? { from: name } : {}) };
  } catch {
    return {};
  }
}
/** The message is in the account already, from an earlier import or twice in the same file. */
export class AlreadyImportedError extends MailError {
  constructor() {
    super("conflict", 412);
  }
}
/** Another message with this name is in the account already. */
export class OtherMessageError extends MailError {
  constructor() {
    super("conflict", 409);
  }
}
/**
 * What makes a message the one it is: who wrote what, under which subject, with which files.
 * Exports add lines and change labels, so those don't count.
 */
function identity(message: Message, mailbox: MailboxDataset): string {
  const words = (value: string | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
  const files = [...message.attachments].map((iri) => {
    const { name, size } = new Attachment(iri, mailbox, DataFactory);
    return `${size} ${name}`;
  });
  return JSON.stringify([
    words(message.sender).toLowerCase(),
    words(message.subjectLine),
    words(message.body),
    files.sort(),
  ]);
}
function sameMessage(stored: Message, mailbox: MailboxDataset, item: ImportedMail): boolean {
  if (item.sent && item.sent.getTime() !== stored.dateSent?.getTime()) return false;
  const message = item.mailbox.message(item.message);
  return identity(stored, mailbox) === identity(message, item.mailbox);
}
async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
/** Lists a message in its conversation and folders, where it isn't yet. */
async function listImported(
  store: MailStore,
  item: ImportedMail,
  thread: string | undefined,
  folders: ImportedMail["folders"],
): Promise<void> {
  const { subjectLine } = item.mailbox.message(item.message);
  if (thread !== undefined)
    await changeDocument(
      store,
      documentOf(thread),
      ({ mailbox }) => {
        if (mailbox.findThread(thread)?.messageIris.has(item.message)) return false;
        const found = mailbox.createThread(thread);
        if (!hasStoredValue(found, Predicates.title)) found.title = subjectLine;
        found.addMessage(item.message);
        return true;
      },
      true,
    );
  for (const { iri, title } of folders)
    await changeDocument(
      store,
      documentOf(iri),
      ({ mailbox }) => {
        if (mailbox.findFolder(iri)?.has(item.message)) return false;
        const found = mailbox.createFolder(iri);
        // The person may have renamed the label since.
        if (!hasStoredValue(found, Predicates.title)) found.title = title;
        found.addMessage(item.message);
        return true;
      },
      true,
    );
}
/** Creates a file, or leaves the one an interrupted import already stored. */
async function createOnce(
  store: MailStore,
  url: string,
  body: BodyInit,
  type: string,
): Promise<boolean> {
  try {
    await store.write(url, body, type, null, false);
    return true;
  } catch (error) {
    if (!(error instanceof MailError && error.code === "conflict")) throw error;
    return false;
  }
}
/**
 * Sequential conditional writes; no multi-document atomicity is implied. Nothing stored is ever
 * overwritten: a message that is there already fails with {@link AlreadyImportedError}, after the
 * conversation and folders an interrupted import left out have been given it. Importing again
 * therefore finishes what an earlier import didn't. A different message with the same name fails
 * with {@link OtherMessageError}; it can be stored as {@link ImportedMail.renamed}.
 */
export async function persistImportedMail(store: MailStore, item: ImportedMail): Promise<void> {
  const url = documentOf(item.message);
  const message = item.mailbox.message(item.message);
  // A legacy record may still point at a missing original. Installing this export's
  // file there would change where replies go, even if the metadata write failed.
  const existing = await store.load(url, true);
  if (existing.exists) {
    const stored = existing.mailbox.findMessage(item.message);
    if (!stored || !sameMessage(stored, existing.mailbox, item)) throw new OtherMessageError();
    const folders = item.folders.filter(({ iri }) => stored.folderIris.has(iri));
    await listImported(store, item, stored.partOfThread, folders);
    throw new AlreadyImportedError();
  }
  const raw = new Blob([item.raw as Uint8Array<ArrayBuffer>]);
  if (!(await createOnce(store, String(message.encoding), raw, "message/rfc822"))) {
    // A file alone is what an interrupted import left, of this message or of another one.
    const response = await store.fetch(String(message.encoding));
    if (!response.ok) throw new MailError("http", response.status);
    const left = await item.reread(new Uint8Array(await response.arrayBuffer()));
    if ((await left.contentName()) !== (await item.contentName())) throw new OtherMessageError();
    // Reply-To is deliberately outside the import identity. Keep the addresses
    // and names from the file we actually retained, even when it had none.
    const original = left.mailbox.message(left.message);
    const contacts = new Set([...message.replyTo, ...original.replyTo]);
    message.replyTo.clear();
    for (const iri of original.replyTo) message.replyTo.add(iri);
    for (const iri of contacts)
      new MailContact(iri, item.mailbox, DataFactory).name = new MailContact(
        iri,
        left.mailbox,
        DataFactory,
      ).name;
  }
  for (const a of item.attachments) await createOnce(store, a.url, a.content, a.contentType);
  await store.save({ mailbox: item.mailbox, url, etag: null, exists: false });
  const threadDoc = await store.load(item.thread.split("#")[0] as string, true);
  const thread = threadDoc.mailbox.createThread(item.thread);
  // A title the model cannot read (tagged, duplicated) is still a title: leave it alone.
  if (!hasStoredValue(thread, Predicates.title)) thread.title = message.subjectLine;
  thread.addMessage(item.message);
  const mergedDocuments = [];
  for (const previous of item.mergedThreads ?? []) {
    const loaded = await store.load(previous.split("#")[0] as string, true);
    if (!loaded.exists) continue;
    const oldThread = loaded.mailbox.thread(previous);
    for (const iri of [...oldThread.messageIris]) {
      const member = await store.load(iri.split("#")[0] as string);
      member.mailbox.message(iri).partOfThread = item.thread;
      await store.save(member);
      thread.addMessage(iri);
      oldThread.removeMessage(iri);
    }
    mergedDocuments.push(loaded);
  }
  await store.save(threadDoc);
  for (const loaded of mergedDocuments) await store.save(loaded);
  await listImported(store, item, undefined, item.folders);
}
