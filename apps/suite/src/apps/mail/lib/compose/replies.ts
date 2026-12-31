// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { formatDateTime } from "../../../../lib/dates";
import { crlf } from "./encoding";
import type { MailAddress, MessageDraft, OriginalMessage } from "./types";
import {
  address,
  addresses,
  date,
  headerText,
  key,
  mailbox,
  messageId,
  record,
  requireInput,
  text,
  threading,
} from "./validation";

function validate(original: OriginalMessage) {
  record(original, "original");
  address(original.from);
  for (const list of [original.to, original.cc, original.replyTo]) {
    if (list !== undefined) addresses(list);
  }
  requireInput(original.replyTo === undefined || original.replyTo.length > 0, "replyTo");
  headerText(original.subject, "subject");
  text(original.text, "text");
  date(original.date);
  if (original.messageId !== undefined) messageId(original.messageId);
  threading(original);
}
function textAddress(value: MailAddress): string {
  return value.name === undefined ? value.email : `${value.name} <${value.email}>`;
}
/** The writer's own clock and date format, as in other mail apps. */
export function quotedDate(value: Date): string {
  return formatDateTime(value);
}
function quote(original: OriginalMessage): string {
  return `On ${quotedDate(original.date)}, ${textAddress(original.from)} wrote:\r\n${crlf(
    original.text,
  )
    .trimEnd()
    .split("\r\n")
    .map((line) => `> ${line}`)
    .join("\r\n")}`;
}
function prefixed(subject: string, prefix: "Re" | "Fwd"): string {
  return new RegExp(`^${prefix}:`, "i").test(subject) ? subject : `${prefix}: ${subject}`;
}
function replyDraft(
  original: OriginalMessage,
  identities: readonly string[],
  all: boolean,
): MessageDraft {
  validate(original);
  requireInput(Array.isArray(identities) && identities.length > 0, "identities");
  const seen = new Set<string>();
  for (const email of identities) {
    mailbox(email);
    seen.add(key(email));
  }
  const unique = (values: readonly MailAddress[]) =>
    values
      .filter(({ email }) => {
        const canonical = key(email);
        if (seen.has(canonical)) return false;
        seen.add(canonical);
        return true;
      })
      .map((value) => ({ ...value }));
  const fromMe = seen.has(key(original.from.email));
  let to = unique(original.replyTo ?? [original.from]);
  if (to.length === 0) to = unique(fromMe ? (original.to ?? []) : [original.from]);
  if (all) to.push(...unique(original.to ?? []));
  const cc = all ? unique(original.cc ?? []) : [];
  requireInput(to.length + cc.length > 0, "recipients");
  const draft: MessageDraft = {
    to,
    cc,
    subject: prefixed(original.subject, "Re"),
    text: `\r\n\r\n${quote(original)}`,
  };
  const parents =
    original.references ?? (original.inReplyTo === undefined ? [] : [original.inReplyTo]);
  const references = [...new Set(parents.filter((id) => id !== original.messageId))];
  if (original.messageId !== undefined) {
    draft.inReplyTo = original.messageId;
    references.push(original.messageId);
  }
  if (references.length > 0) draft.references = references;
  return draft;
}
export function reply(original: OriginalMessage, identities: readonly string[]): MessageDraft {
  return replyDraft(original, identities, false);
}
export function replyAll(original: OriginalMessage, identities: readonly string[]): MessageDraft {
  return replyDraft(original, identities, true);
}
export function forward(original: OriginalMessage): MessageDraft {
  validate(original);
  return {
    to: [],
    cc: [],
    subject: prefixed(original.subject, "Fwd"),
    text: `\r\n\r\n---------- Forwarded message ----------\r\nFrom: ${textAddress(original.from)}\r\nSubject: ${original.subject}\r\n\r\n${quote(original)}`,
  };
}
