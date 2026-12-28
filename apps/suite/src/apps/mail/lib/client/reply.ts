// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import PostalMime from "postal-mime";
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
import { type DraftInput, documentOf, MailError, type Message } from "../model";
import { mailAddressName } from "../model/client-support";
import type { MailClient } from "./client";
import { bareAddress } from "./owner";

export type ReplyMode = "reply" | "all" | "forward";
export const REPLY_MODES: readonly ReplyMode[] = ["reply", "all", "forward"];
export function isReplyMode(value: unknown): value is ReplyMode {
  return REPLY_MODES.includes(value as ReplyMode);
}
export interface ReplyPrefill extends DraftInput {
  account: string;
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
/** The headers of a stored message: everything before its first empty line. */
async function headersOf(response: Response): Promise<string> {
  if (!response.ok || !response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    text += decoder.decode(part.value, { stream: true });
    const end = /\r?\n\r?\n/.exec(text);
    if (end || text.length > MAX_HEADER_BYTES) {
      await reader.cancel();
      return end ? text.slice(0, end.index) : "";
    }
  }
  return text;
}
/** Older imports keep Reply-To only in the original message. */
async function askedFor(client: MailClient, message: Message): Promise<MailAddress[]> {
  const stored = list(message, message.replyTo);
  if (stored.length) return stored;
  // The message could name any address as its original; only its own file is read.
  const original = documentOf(message.value).replace(/\.ttl$/, ".eml");
  if (message.encoding !== original) return [];
  try {
    const headers = await headersOf(await client.binaryFetch(original));
    const { replyTo = [] } = await PostalMime.parse(`${headers}\r\n\r\n`);
    return replyTo
      .flatMap((entry) => entry.group ?? [entry])
      .flatMap(({ address, name }) => usable(address as string, name) ?? []);
  } catch {
    return [];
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
): MessageDraft {
  if (mode === "forward") return forward(original);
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
    return build(original, own);
  } catch (error) {
    if (!(error instanceof ComposeError) || error.field !== "recipients") throw error;
    // Everyone was the writer (or unknown): the person picks the recipients.
    const draft = build({ ...original, replyTo: [{ email: "recipient@invalid" }] }, own);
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
  // An answer to the person's own message goes to the people it was for.
  const own = new Set(identities.map((email) => email.toLowerCase()));
  const answered = mode !== "forward" && !own.has(bareAddress(message.sender ?? "").toLowerCase());
  const replyTo = answered ? await askedFor(client, message) : [];
  const draft = replyDraft(originalOf(message, replyTo), mode, identities);
  // Without a date the quote says only who wrote.
  const text = message.dateSent
    ? draft.text
    : draft.text.replace(`On ${quotedDate(new Date(0))}, `, "");
  return {
    account,
    to: bare(draft.to),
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
