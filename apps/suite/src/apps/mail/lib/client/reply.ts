// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import PostalMime from "postal-mime";
import { createConcurrentMapper } from "@/lib/parallel";
import {
  ComposeError,
  forward,
  type MailAddress,
  type MessageDraft,
  type OriginalMessage,
  reply,
  replyAll,
} from "../compose";
import { quotedDate } from "../compose/replies";
import {
  address as validAddress,
  mailbox as validMailbox,
  messageId as validMessageId,
} from "../compose/validation";
import { type DraftInput, documentOf, MailError, type Message, mailHttpError } from "../model";
import { mailAddressName } from "../model/client-support";
import type { MailClient } from "./client";
import { isForbidden } from "./errors";
import { address, bareAddress, isOwn } from "./owner";

export type ReplyMode = "reply" | "all" | "forward";
export const REPLY_MODES: readonly ReplyMode[] = ["reply", "all", "forward"];
export function isReplyMode(value: unknown): value is ReplyMode {
  return REPLY_MODES.includes(value as ReplyMode);
}
export interface ReplyPrefill extends DraftInput {
  account: string;
  replyTo?: string[];
  /** A tentative sender fallback is unsafe to use until the header can be checked. */
  replyError?: string;
  /** Forward only: how many files the message carries, which the saved draft takes over. */
  carries?: number;
}

/** Stands in for an unusable sender so the composition library can still build the draft. */
const PLACEHOLDER = "unknown-sender@invalid";

function mailAddress(message: Message, iri: string | undefined): MailAddress | undefined {
  if (!iri?.toLowerCase().startsWith("mailto:")) return undefined;
  try {
    return usable(bareAddress(iri), mailAddressName(message, iri));
  } catch {
    // A mailto IRI can contain invalid UTF-8 escapes. Keep the other addresses.
    return undefined;
  }
}
function usable(email: string, given?: string): MailAddress | undefined {
  const name = given?.replace(/\p{Cc}+/gu, " ").trim();
  const value: MailAddress = { email, ...(name ? { name } : {}) };
  try {
    validAddress(value);
    return value;
  } catch {
    // Unusual imported addresses (non-ASCII, malformed) can't be answered from here.
    return undefined;
  }
}
function list(message: Message, iris: Iterable<string>): MailAddress[] {
  return [...iris]
    .map((iri) => mailAddress(message, iri))
    .filter((value): value is MailAddress => value !== undefined);
}
/** Headers are read up to here; the rest of a message is of no use for answering it. */
const MAX_HEADER_BYTES = 256 * 1024;
// Expanding a long conversation can open many messages at once.
const headerReads = createConcurrentMapper(4);
/** The headers of a stored message: everything before its first empty line. */
async function headersOf(response: Response): Promise<string> {
  if (!response.ok && response.status !== 404 && response.status !== 410)
    throw mailHttpError(response.status);
  if (!response.ok || !response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const blocks: string[] = [];
  // Only a delimiter split over two chunks needs another look. A byte-at-a-time
  // stream must not make us search the first quarter MiB over and over.
  let tail = "";
  let remaining = MAX_HEADER_BYTES;
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    const text = tail + decoder.decode(part.value.subarray(0, remaining), { stream: true });
    remaining -= part.value.byteLength;
    const end = /\r?\n\r?\n/.exec(text);
    if (end || remaining < 0) {
      await reader.cancel();
      return end ? blocks.join("") + text.slice(0, end.index) : "";
    }
    blocks.push(text.slice(0, -3));
    tail = text.slice(-3);
  }
  return blocks.join("") + tail + decoder.decode();
}
/** Usable addresses only. Display names cannot hide the destination. */
export function storedReplyTo(message: Message) {
  return [...new Set(list(message, message.replyTo).map((address) => address.email))];
}
export const senderEmail = (message: Message) =>
  mailAddress(message, message.sender)?.email ?? null;

async function readReplyHeader(client: MailClient, original: string) {
  const [headers] = await headerReads([original], async (url) =>
    headersOf(await client.binaryFetch(url)),
  );
  const { replyTo = [] } = await PostalMime.parse(`${headers}\r\n\r\n`);
  const recipients = new Map<string, MailAddress>();
  for (const entry of replyTo) {
    for (const { address, name } of entry.group === undefined ? [entry] : entry.group) {
      const target = usable(address.toLowerCase(), name);
      if (target) recipients.set(target.email, target);
    }
  }
  return [...recipients.values()];
}

export function replyAddressProblem(error: unknown) {
  return isForbidden(error)
    ? "You don't have access to the original message."
    : "Couldn't check the reply address. Try again.";
}

// Share the reader's result (including an in-flight read) only with this session
// and version. A reply opened directly has no displayed destination to preserve.
type HeaderLookup = { version: string | null; reading: Promise<MailAddress[]> };
const displayed = new WeakMap<MailClient, Map<string, HeaderLookup>>();

/** Older imports and some connectors keep Reply-To only in the original message. */
export async function legacyReplyTo(
  client: MailClient,
  iri: string,
  encoding: string | undefined,
  version?: string | null,
  source: "reader" | "reply" = "reader",
): Promise<MailAddress[]> {
  // The message could name any address as its original; only its own file is read.
  const original = documentOf(iri).replace(/\.ttl$/, ".eml");
  if (encoding !== original) return [];
  const tag = version === undefined ? (await client.store.load(documentOf(iri))).etag : version;
  const headers = displayed.get(client) ?? new Map<string, HeaderLookup>();
  const known = headers.get(iri);
  if (known?.version === tag) return known.reading;
  const reading = readReplyHeader(client, original);
  if (source === "reply") return reading;
  displayed.set(client, headers);
  headers.set(iri, { version: tag, reading });
  try {
    return await reading;
  } catch (error) {
    if (headers.get(iri)?.reading === reading) headers.delete(iri);
    throw error;
  }
}
/** A plain-text source the composition library accepts, whatever the imported data held. */
export function originalOf(
  message: Message,
  replyTo: readonly MailAddress[] = [],
): OriginalMessage {
  const date = message.dateSent;
  const id = message.identifier;
  let messageId: string | undefined;
  try {
    validMessageId(id);
    messageId = id;
  } catch {
    messageId = undefined;
  }
  return {
    from: mailAddress(message, message.sender) ?? { email: PLACEHOLDER },
    to: list(message, message.to),
    cc: list(message, message.cc),
    subject: (message.subjectLine ?? "").replace(/\p{Cc}+/gu, " ").trim(),
    text: (message.body ?? "").toWellFormed(),
    date:
      date && date.getUTCFullYear() >= 1900 && date.getUTCFullYear() <= 9999 ? date : new Date(0),
    ...(messageId ? { messageId } : {}),
    ...(replyTo.length ? { replyTo } : {}),
  };
}
function bare(values: readonly MailAddress[]): string[] {
  return values.map((value) => value.email).filter((email) => email !== PLACEHOLDER);
}

/** Builds the reply, reply-all or forward draft for a message, from the library's rules. */
export function replyDraft(
  original: OriginalMessage,
  mode: ReplyMode,
  identities: readonly string[],
  fromMe = false,
): MessageDraft {
  if (mode === "forward") return forward(original);
  // The placeholder must never be a recipient. Its presence among the excluded
  // addresses does not mean this was sent by the reader.
  const source =
    mode === "reply" && original.from.email === PLACEHOLDER && !fromMe
      ? { ...original, to: [] }
      : original;
  const own = [
    ...identities.filter((email) => {
      try {
        validMailbox(email);
        return true;
      } catch {
        return false;
      }
    }),
    PLACEHOLDER,
  ];
  const build = mode === "all" ? replyAll : reply;
  try {
    return build(source, own);
  } catch (error) {
    if (!(error instanceof ComposeError) || error.field !== "recipients") throw error;
    // Everyone was the writer (or unknown): the person picks the recipients.
    const draft = build({ ...source, replyTo: [{ email: "recipient@invalid" }] }, own);
    return { ...draft, to: draft.to.filter((value) => value.email !== "recipient@invalid") };
  }
}

/** Compose fields for answering or forwarding a message, in the message's own account. */
export async function replyPrefill(
  client: MailClient,
  messageIri: string,
  mode: ReplyMode,
): Promise<ReplyPrefill> {
  const account = client.accountOf(messageIri);
  const loaded = await client.store.load(documentOf(messageIri));
  const message = loaded.mailbox.findMessage(messageIri);
  if (!message) throw new MailError("not-found", 404);
  const identities = mode === "forward" ? [] : await client.ownerAddresses(account);
  const ownerAddress = mailAddress(message, client.webId);
  if (ownerAddress) identities.push(ownerAddress.email);
  // An answer to the person's own message goes to the people it was for.
  const own = new Set(identities.map((email) => email.toLowerCase()));
  own.add(address(client.webId).toLowerCase());
  const fromMe = isOwn(message.sender, own);
  const sender = senderEmail(message);
  const answered = mode !== "forward" && !fromMe;
  let replyTo = answered ? list(message, message.replyTo) : [];
  let replyError: string | undefined;
  if (answered && !replyTo.length) {
    try {
      replyTo = await legacyReplyTo(client, message.value, message.encoding, loaded.etag, "reply");
    } catch (error) {
      replyError = replyAddressProblem(error);
    }
  }
  // If every requested destination is the reader's own address, use the
  // writer. Reply must never pick a bystander from To just to fill the field.
  const others = replyTo.filter(({ email }) => !own.has(email));
  const draft = replyDraft(originalOf(message, others), mode, identities, fromMe);
  const to = bare(draft.to);
  const requested = new Set(others.map((value) => value.email));
  const destinations = to.filter((email) => requested.has(email));
  // Without a date the quote says only who wrote.
  const text = message.dateSent
    ? draft.text
    : draft.text.replace(`On ${quotedDate(new Date(0))}, `, "");
  return {
    account,
    ...(replyError ? { replyError } : {}),
    ...(destinations.some((email) => email !== sender) ? { replyTo: destinations } : {}),
    to,
    cc: bare(draft.cc),
    subject: draft.subject,
    text: text.replace(/\r\n/g, "\n").replaceAll(PLACEHOLDER, "an unknown sender"),
    ...(mode === "forward" ? { carries: message.attachments.size } : { inReplyTo: messageIri }),
  };
}

/**
 * In-Reply-To and References for sending a reply draft with `composeMessage`: the answered
 * message's Message-ID, after the IDs of the earlier messages of its conversation.
 */
export function draftThreading(
  answered: Message,
  earlier: readonly Message[],
): { inReplyTo?: string; references?: string[] } {
  const ids = (messages: readonly Message[]) =>
    messages.map((m) => originalOf(m).messageId).filter((id): id is string => id !== undefined);
  const parent = ids([answered])[0];
  if (parent === undefined) return {};
  return { inReplyTo: parent, references: [...new Set([...ids(earlier), parent])] };
}
