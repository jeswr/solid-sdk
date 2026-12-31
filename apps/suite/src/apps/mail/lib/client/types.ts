// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY GPT-6.3 Astra
import type { ChangeResult, Place, SavedDraft } from "../model";
import type { QuotedText } from "../quotes";
export interface FolderView {
  /** The Inbox also supplies the virtual Snoozed view. */
  nextReturn?: Date;
  sleeping?: { total: number; unread: number };
  iri: string;
  key: string;
  title: string;
  system: boolean;
  /** Whether the pod has the folder yet; the system folders are listed either way. */
  stored: boolean;
  total: number;
  unread: number;
}
export interface Conversation {
  snoozedUntil?: Date | undefined;
  /** Inbox members when the person chose this conversation. New replies stay awake. */
  inboxMessages?: readonly string[];
  iri: string;
  subject: string;
}
export interface ThreadRow extends Conversation {
  /** Who wrote, the latest first; "me" for the reader. */
  participants: string[];
  /** Who it went to, when only the reader wrote in it. */
  recipients?: string[];
  snippet: string;
  latest: Date;
  /** No message says when it was sent; `latest` is then 1970 and only keeps the row last. */
  undated?: true;
  count: number;
  unread: boolean;
  starred: boolean;
  hasAttachment: boolean;
  /** The keys of the folders it shows in. */
  folders?: readonly string[];
}
/** A message of a conversation, as far as filing it goes. */
export interface FiledMessage {
  snoozedUntil?: Date | undefined;
  iri: string;
  labels: string[];
  read: boolean;
  /** An unsent draft, which stays in Drafts whatever happens to its conversation. */
  draft: boolean;
}
export interface ThreadPage {
  items: ThreadRow[];
  total: number;
  next: number | null;
}
export interface AttachmentView {
  /** Drafts can reuse the same file address for different bytes. */
  draft?: SavedDraft;
  name: string;
  contentType: string;
  size: number;
  url: string;
}
export interface MessageView {
  iri: string;
  /** The message version used to check an original file's reply header. */
  etag?: string | null;
  from: string;
  /** Null when the sender has no usable email address. */
  senderEmail?: string | null;
  /** Sent from one of the reader's own addresses, whatever name the message gives its sender. */
  fromMe: boolean;
  replyTo?: string[];
  to: string[];
  cc: string[];
  /** Only a copy of one's own message says so. */
  bcc?: string[];
  date: Date;
  /** The message doesn't say when it was sent; `date` then means nothing. */
  undated?: true;
  subject: string;
  text: string;
  html?: string;
  quoted: QuotedText;
  truncated?: boolean;
  /** Where the images on the web are that `html` names by number. */
  webImages?: string[];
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
export interface ThreadView extends Conversation {
  /** Used to distinguish the header as sent from where Reply will go. */
  ownAddresses?: ReadonlySet<string>;
  messages: MessageView[];
}
export type BatchResult = ChangeResult;
export interface ImportProgress {
  messages: number;
  attachments: number;
  bytes: number;
  failed: number;
  /** Messages that were in the account before, or came twice; they were left as they are. */
  already: number;
}
export interface ImportFailure {
  /** The message, or its place in the file when it could not be read far enough to have one. */
  iri: string;
  error: unknown;
  /** Its place among the messages read, from 1. */
  position: number;
  subject?: string;
  from?: string;
}
export interface ImportResult extends ImportProgress {
  failures: ImportFailure[];
  aborted: boolean;
  typeIndex: "registered" | "missing" | "failed";
  typeIndexError?: unknown;
}
export interface ImportOptions {
  signal?: AbortSignal;
  onProgress?: (progress: ImportProgress) => void;
  /** Names a message that has no Message-ID of its own. */
  mintId?: () => string;
  /** The person's own addresses besides those known already: what they wrote goes to Sent. */
  own?: readonly string[];
}
