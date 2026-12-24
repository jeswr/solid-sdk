// AUTHORED-BY Codex GPT-6.1-Sol
import type { ChangeResult, Place } from "../model";
import type { QuotedText } from "../quotes";
export interface FolderView {
  iri: string;
  key: string;
  title: string;
  system: boolean;
  /** Whether the pod has the folder yet; the system folders are listed either way. */
  stored: boolean;
  total: number;
  unread: number;
}
export interface ThreadRow {
  iri: string;
  subject: string;
  /** Who wrote, the latest first; "me" for the reader. */
  participants: string[];
  /** Who it went to, when only the reader wrote in it. */
  recipients?: string[];
  snippet: string;
  latest: Date;
  count: number;
  unread: boolean;
  starred: boolean;
  hasAttachment: boolean;
  /** The keys of the folders it shows in. */
  folders?: readonly string[];
}
/** A message of a conversation, as far as filing it goes. */
export interface FiledMessage {
  iri: string;
  labels: string[];
  /** An unsent draft, which stays in Drafts whatever happens to its conversation. */
  draft: boolean;
}
export interface ThreadPage {
  items: ThreadRow[];
  total: number;
  next: number | null;
}
export interface AttachmentView {
  name: string;
  contentType: string;
  size: number;
  url: string;
}
export interface MessageView {
  iri: string;
  from: string;
  /** Sent from one of the reader's own addresses, whatever name the message gives its sender. */
  fromMe: boolean;
  to: string[];
  cc: string[];
  date: Date;
  subject: string;
  text: string;
  html?: string;
  quoted: QuotedText;
  truncated?: boolean;
  originalUrl?: string;
  read: boolean;
  starred: boolean;
  /** Filed under Drafts: editable and discardable, never sent from here. */
  draft: boolean;
  /** Written here and filed in Sent; imported Sent mail is excluded. */
  demoSent: boolean;
  labels: string[];
  attachments: AttachmentView[];
}
/** Where each message is kept: its new places for a move, its old ones for Undo. */
export type Placement = { iri: string; places: Place[] }[];
export interface ThreadView {
  iri: string;
  subject: string;
  messages: MessageView[];
}
export type BatchResult = ChangeResult;
export interface ImportProgress {
  messages: number;
  attachments: number;
  bytes: number;
  failed: number;
}
export interface ImportResult extends ImportProgress {
  failures: { iri: string; error: unknown }[];
  aborted: boolean;
  typeIndex: "registered" | "missing" | "failed";
  typeIndexError?: unknown;
}
export interface ImportOptions {
  signal?: AbortSignal;
  onProgress?: (progress: ImportProgress) => void;
  mintId?: () => string;
}
