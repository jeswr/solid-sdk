// AUTHORED-BY Claude Opus 5.6
// A report of one message, for the person who runs the conversation. It goes to nobody else.
import { createNotify, type NotifyResult } from "@jeswr/pod-access/notify";
import { MAX_REMOTE_NAME, plainLine } from "./remote";

export const REPORT_REASONS = {
  abuse: "Abuse or harassment",
  threat: "Threats or violence",
  sexual: "Sexual content",
  spam: "Spam or a scam",
  other: "Something else",
} as const;
export type ReportReason = keyof typeof REPORT_REASONS;
/** Longest note, and longest quote of the message, a report carries. */
export const MAX_REPORT_NOTE = 1000;
export const MAX_REPORT_QUOTE = 2000;

export interface Report {
  /** The conversation by name, as the reader knows it. */
  roomName: string;
  /** The message's address, its author and its words. */
  message: {
    id: string;
    author?: string | undefined;
    content: string;
    published?: string | undefined;
  };
  /** The page that opens the message in Chat. */
  link: string;
  reason: ReportReason;
  note: string;
}
/** The report in words: what is sent, and what "Copy report" copies. */
export function reportText({ roomName, message, link, reason, note }: Report): string {
  const said = note.trim().slice(0, MAX_REPORT_NOTE).toWellFormed();
  const cut = message.content.length > MAX_REPORT_QUOTE;
  const quote = message.content.slice(0, MAX_REPORT_QUOTE).toWellFormed();
  return [
    `Reason: ${REPORT_REASONS[reason]}`,
    ...(said ? [`Note: ${said}`] : []),
    `Conversation: ${plainLine(roomName, MAX_REMOTE_NAME)}`,
    `Written by: ${message.author ?? "unknown"}`,
    ...(message.published ? [`Date: ${message.published}`] : []),
    `Open it in Chat: ${link}`,
    `Message address: ${message.id}`,
    "Message:",
    `${quote}${cut ? "…" : ""}`,
  ].join("\n");
}
/** Send a report to one person's inbox; a failure is an answer, not an exception. */
export function deliverReport(
  fetch: typeof globalThis.fetch,
  actor: string,
  displayName: string,
  recipient: string,
  report: Report,
  /** The sender's own storage: the recipient's profile cannot name an inbox inside it. */
  storage: string,
): Promise<NotifyResult> {
  return createNotify({ webId: actor, fetch, ownStorageRoots: [storage] })(recipient, {
    type: "Announce",
    actor,
    object: report.message.id,
    summary: `${displayName} reported a message in ${plainLine(report.roomName, MAX_REMOTE_NAME)}`,
    content: reportText(report),
  });
}
