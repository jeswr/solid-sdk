// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra

import { RdfFetchError } from "@jeswr/fetch-rdf";
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { PrivateContainerError } from "@/lib/private-container-error";
import { normaliseAddress } from "../address";
import { readMessageHtml } from "../mime";
import {
  AlreadyImportedError,
  attachmentStore,
  attachToDraft,
  type ChangeResult,
  changeDocument,
  changeMessage,
  changeMessages,
  createDraft,
  type Draft,
  type DraftCreation,
  type DraftInput,
  deleteMessages,
  detachFromDraft,
  discardCreation,
  discardDraft,
  documentOf,
  editOwnerAddresses,
  importMbox,
  introduction,
  isAppDraft,
  isUnsentDraft,
  loadConversations,
  loadFiled,
  loadFolders,
  loadThread,
  loadThreads,
  MAX_DRAFT_ATTACHMENT_BYTES,
  MailError,
  type MailSource,
  MailStore,
  type Message,
  type MessageChange,
  mailDocument,
  mailRoot,
  OtherMessageError,
  persistImportedMail,
  type RecentMail,
  readDraft,
  readOwnerAddresses,
  recentMail,
  recordOwnerAddresses,
  reportingLostConnection,
  returnTime,
  type SavedDraft,
  type SentDemoDraft,
  sendDemoDraft,
  sleepingMessages,
  snapshotPresent,
  snoozed,
  systemFolder,
  updateDraft,
} from "../model";
import {
  attachmentViews,
  mailAddressName,
  mailAttachments,
  privateMailIndex,
} from "../model/client-support";
import { cappedBlob } from "../model/draft-files";
import { type QuotedText, QuoteError, splitQuotedText } from "../quotes";
import { asksForPutAway, evaluateQuery, excerpt, parseQuery, wantedWords } from "../search";
import { isMissing } from "./errors";
import { folderIriFromKey, folderKey, SYSTEM_KEYS } from "./keys";
import { OwnerTally } from "./owner";
import { storedReplyTo } from "./reply";
import type {
  BatchResult,
  FiledMessage,
  FolderView,
  ImportFailure,
  ImportOptions,
  ImportResult,
  MessageView,
  Placement,
  ThreadPage,
  ThreadRow,
  ThreadView,
} from "./types";

function address(iri: string): string {
  const value = iri.replace(/^mailto:/i, "");
  try {
    return decodeURIComponent(value);
  } catch {
    // Keep a malformed address visible. Reply validation still rejects it.
    return value;
  }
}
/** The reader's own addresses, lower case: the WebID and the account's recorded addresses. */
type Own = ReadonlySet<string>;
const isOwn = (iri: string | undefined, owner: Own) =>
  iri !== undefined && owner.has(address(iri).toLowerCase());
function displayAddress(message: Message, iri: string, owner: Own): string {
  if (isOwn(iri, owner)) return "me";
  const name = mailAddressName(message, iri)?.trim();
  // "me" is the reader's own word: someone else who goes by it is shown by their address.
  return name && name.toLowerCase() !== "me" ? name : address(iri);
}
function headerAddress(message: Message, iri: string, owner: Own): string {
  const label = displayAddress(message, iri, owner);
  const email = address(iri);
  return label === email ? email : `${label} <${email}>`;
}
function searchAddress(message: Message, iri: string): string {
  const name = mailAddressName(message, iri);
  const email = address(iri);
  return name ? `${name} <${email}>` : email;
}
function quotedBody(text: string): { quoted: QuotedText; truncated: boolean } {
  try {
    return { quoted: splitQuotedText(text), truncated: false };
  } catch (error) {
    if (!(error instanceof QuoteError)) throw error;
    // Invalid text stays local to this message; keep the raw text and .eml for fidelity.
    const preview = text
      .slice(0, 64 * 1024)
      .toWellFormed()
      .replace(/\0/g, "\uFFFD");
    return {
      quoted: {
        segments: [{ kind: "body", text: preview, depth: 0 }],
        visibleText: preview,
        hasQuotedHistory: false,
      },
      truncated: true,
    };
  }
}
/** What the message itself says at its start, or the history when it says nothing else. */
function snippet(body: string): string {
  const start = body.slice(0, 2000);
  const line = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 140);
  return line(quotedBody(start).quoted.visibleText) || line(start);
}
/** The people of a conversation: who wrote, or who it went to when only the reader wrote. */
function people(newest: readonly Message[], owner: Own) {
  const names = (iris: (message: Message) => Iterable<string>) => [
    ...new Set(newest.flatMap((m) => [...iris(m)].map((iri) => displayAddress(m, iri, owner)))),
  ];
  const participants = names((m) => (m.sender ? [m.sender] : []));
  return participants.length && newest.every((m) => !m.sender || isOwn(m.sender, owner))
    ? { participants, recipients: names((m) => [...m.to, ...m.cc, ...m.bcc]) }
    : { participants };
}
/** The keys of the folders a message is filed under. */
function keysOf(message: Message): string[] {
  return [...message.folderIris].flatMap((iri) => {
    try {
      return [folderKey(iri)];
    } catch {
      // Another app may have written an address that is no folder of ours.
      return [];
    }
  });
}
const away = (key: string) => key === "trash" || key === "spam";
/** Mail in Trash and Spam is left out of search and suggestions, as it is out of every other folder. */
const putAway = (message: Message) => keysOf(message).some(away);
/** The folders a conversation shows in: mail in Trash or Spam shows only there. */
function shownKeys(messages: readonly Message[]): string[] {
  return [
    ...new Set(
      messages.flatMap((message) => {
        const keys = keysOf(message);
        return keys.some(away) ? keys.filter(away) : keys;
      }),
    ),
  ];
}
function row(iri: string, messages: Message[], owner: Own): ThreadRow {
  const until = returnTime(messages);
  const newest = [...messages].sort(newestFirst);
  const latest = newest[0];
  return {
    iri,
    subject: latest?.subjectLine ?? "(No subject)",
    ...people(newest, owner),
    snippet: snippet(latest?.body ?? ""),
    latest: latest?.dateSent ?? new Date(0),
    ...(latest?.dateSent ? {} : { undated: true as const }),
    count: messages.length,
    unread: messages.some((m) => !m.isRead),
    starred: messages.some((m) => keysOf(m).includes("starred")),
    hasAttachment: messages.some((m) => m.attachments.size > 0),
    ...(until ? { snoozedUntil: until } : {}),
    folders: shownKeys(messages).map((key) =>
      key === "inbox" && snoozed(until) ? "snoozed" : key,
    ),
  };
}
function newestFirst(a: Message, b: Message): number {
  return (b.dateSent?.getTime() ?? 0) - (a.dateSent?.getTime() ?? 0);
}
/** How many of an account's newest messages a search looks through. */
export const SEARCHED_MESSAGES = 5000;
export class MailClient {
  readonly store: MailStore;
  readonly binaryFetch: typeof globalThis.fetch;
  readonly storageUrl: string;
  readonly webId: string;
  constructor(
    fetch: typeof globalThis.fetch,
    storageUrl: string,
    webId?: string,
    private readonly mode: "demo" | "solid" | "extension" = "solid",
  ) {
    this.storageUrl = new URL(".", storageUrl.endsWith("/") ? storageUrl : `${storageUrl}/`).href;
    this.store = new MailStore(fetch, this.storageUrl);
    this.binaryFetch = reportingLostConnection(createPodScopedFetch(this.storageUrl, { fetch }));
    this.webId = webId ?? new URL("profile/card#me", this.storageUrl).href;
  }
  root(account: string): string {
    if (account === "attachments")
      throw new TypeError("The account name attachments is reserved. Choose another name.");
    return mailRoot(this.storageUrl, account);
  }
  /** The account a mail resource belongs to, for example the account of a message to answer. */
  accountOf(iri: string): string {
    const root = this.rootOf(iri);
    return decodeURIComponent(
      (new URL(root).pathname.split("/").at(-2) as string).replace(/~([0-9A-F]{2})/g, "%$1"),
    );
  }
  /** The account owner's own addresses, as learned at import; empty when none are known. */
  ownerAddresses(account: string): Promise<string[]> {
    return readOwnerAddresses(this.store, this.root(account));
  }
  /**
   * The owner's own edit of the addresses shown as "me". Each added address must be a bare
   * address (`name@example.org`); anything else is rejected before the pod is written.
   */
  async editOwnerAddresses(
    account: string,
    change: { add?: readonly string[]; remove?: readonly string[] },
  ): Promise<string[]> {
    const add = (change.add ?? []).map((value) => {
      try {
        return normaliseAddress(value.trim());
      } catch {
        throw new TypeError(`"${value.trim()}" isn't an email address.`);
      }
    });
    const root = this.root(account);
    await editOwnerAddresses(this.store, root, { add, remove: change.remove ?? [] });
    return readOwnerAddresses(this.store, root);
  }
  /**
   * The addresses shown as "me" in an account: the WebID and the account's own addresses, learnt
   * at import. Display only, so a failed read of the account falls back to the WebID alone.
   */
  private async own(root: string): Promise<Own> {
    const own = new Set([address(this.webId).toLowerCase()]);
    try {
      for (const email of await readOwnerAddresses(this.store, root)) own.add(email.toLowerCase());
    } catch {
      // The list and the conversation still open.
    }
    return own;
  }
  private rootOf(iri: string): string {
    const url = new URL(iri);
    const base = new URL("mail/", this.storageUrl);
    const relative = url.pathname.slice(base.pathname.length);
    const parts = relative.split("/");
    if (
      url.origin !== base.origin ||
      !url.pathname.startsWith(base.pathname) ||
      parts.length !== 3 ||
      !parts[0] ||
      !["messages", "threads", "folders"].includes(String(parts[1]))
    )
      throw new TypeError("Invalid mail resource");
    return new URL(`${parts[0]}/`, base).href;
  }
  private async absent<T>(operation: () => Promise<T>, empty: T): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (isMissing(error)) return empty;
      if (error instanceof RdfFetchError && (error.status === 401 || error.status === 403))
        throw new MailError("forbidden", error.status);
      throw error;
    }
  }
  async accounts(): Promise<string[]> {
    const base = new URL("mail/", this.storageUrl);
    const children = await this.absent(() => this.store.list(base.href), []);
    return children
      .filter((child) => {
        const url = new URL(child);
        return (
          url.origin === base.origin &&
          url.pathname.startsWith(base.pathname) &&
          url.pathname.slice(base.pathname.length).split("/").length === 2 &&
          url.pathname.endsWith("/") &&
          child !== base.href &&
          !url.search &&
          !url.hash
        );
      })
      .map((child) =>
        decodeURIComponent(
          (new URL(child).pathname.split("/").at(-2) as string).replace(/~([0-9A-F]{2})/g, "%$1"),
        ),
      )
      .filter((slug) => slug !== "attachments")
      .sort();
  }
  async folders(account: string): Promise<FolderView[]> {
    const root = this.root(account);
    const counts = await loadFolders(this.store, root);
    const folders = counts.map(({ folder, total, unreadThreads, nextReturn, sleeping }) => {
      const key = folderKey(folder.value);
      return {
        iri: folder.value,
        key,
        title: folder.title ?? key,
        system: !key.startsWith("label:"),
        stored: true,
        total,
        unread: unreadThreads,
        ...(nextReturn && sleeping ? { nextReturn, sleeping } : {}),
      };
    });
    // Always the same list, so a folder can be opened, or mail moved to it, before it is stored.
    for (const key of SYSTEM_KEYS)
      if (!folders.some((f) => f.key === key))
        folders.push({
          iri: folderIriFromKey(root, key),
          key,
          title: `${key[0]?.toUpperCase()}${key.slice(1)}`,
          system: true,
          stored: false,
          total: 0,
          unread: 0,
        });
    return folders.sort((a, b) => {
      const rank = (f: FolderView) =>
        f.system ? (SYSTEM_KEYS as readonly string[]).indexOf(f.key) : SYSTEM_KEYS.length;
      return rank(a) - rank(b) || a.title.localeCompare(b.title);
    });
  }
  async threads(account: string, folderIri: string, offset = 0, limit = 50): Promise<ThreadPage> {
    if (this.rootOf(folderIri) !== this.root(account))
      throw new TypeError("Invalid account folder");
    const sleeping = folderIri.endsWith("#snoozed");
    if (sleeping) folderIri = folderIriFromKey(this.root(account), "inbox");
    // Only the folder's 404 means an empty page; dangling members must surface errors.
    const folder = await this.store.recall(documentOf(folderIri), true);
    if (!folder.exists) return { items: [], total: 0, next: null };
    const [page, own] = await Promise.all([
      loadThreads(this.store, folderIri, offset, limit, sleeping),
      this.own(this.root(account)),
    ]);
    return {
      ...page,
      items: page.items.map(({ id, messages }) => row(id, messages, own)),
    };
  }
  /** The account's newest messages with what is around them, to be read without the pod. */
  recent(account: string, since: Date, limit: number): Promise<RecentMail> {
    return recentMail(this.store, this.root(account), since, limit);
  }
  async thread(threadIri: string): Promise<ThreadView> {
    const versions = new Map<string, string | null>();
    const [own, messages] = await Promise.all([
      this.own(this.rootOf(threadIri)),
      loadThread(this.store, threadIri, versions),
    ]);
    const views: MessageView[] = [];
    for (const message of messages) {
      const text = message.body ?? "";
      const body = quotedBody(text);
      const draft =
        isAppDraft(this.rootOf(message.value), message.value) &&
        [...message.folderIris].some((f) => folderKey(f) === "drafts");
      const attachments: MessageView["attachments"] = attachmentViews(message);
      if (draft) {
        const version = {
          iri: message.value,
          etag: versions.get(documentOf(message.value)) ?? null,
        };
        for (const file of attachments) file.draft = version;
      }
      views.push({
        iri: message.value,
        from: message.sender ? headerAddress(message, message.sender, own) : "Unknown sender",
        fromMe: isOwn(message.sender, own),
        replyTo: storedReplyTo(message),
        to: [...message.to].map((iri) => headerAddress(message, iri, own)),
        cc: [...message.cc].map((iri) => headerAddress(message, iri, own)),
        ...(message.bcc.size
          ? { bcc: [...message.bcc].map((iri) => headerAddress(message, iri, own)) }
          : {}),
        date: message.dateSent ?? new Date(0),
        ...(message.dateSent ? {} : { undated: true as const }),
        subject: message.subjectLine ?? "(No subject)",
        text,
        ...(message.bodyHtml === undefined ? {} : readMessageHtml(message.bodyHtml)),
        quoted: body.quoted,
        truncated: body.truncated,
        ...(message.encoding === undefined ? {} : { originalUrl: message.encoding }),
        read: message.isRead,
        starred: [...message.folderIris].some((f) => folderKey(f) === "starred"),
        draft,
        demoSent:
          isAppDraft(this.rootOf(message.value), message.value) &&
          message.folderIris.has(folderIriFromKey(this.rootOf(message.value), "sent")),
        labels: [...message.folderIris],
        attachments,
      });
    }
    return {
      ownAddresses: own,
      snoozedUntil: returnTime(messages),
      iri: threadIri,
      subject: views[0]?.subject ?? "(No subject)",
      messages: views,
    };
  }
  /** Changes messages of any accounts, each account in as few saves as possible. */
  async change(
    changes: ReadonlyMap<string, MessageChange>,
    at: Date = new Date(),
  ): Promise<ChangeResult> {
    const result: ChangeResult = { done: [], failed: [] };
    for (const [root, iris] of this.byAccount(changes.keys(), result)) {
      const own = new Map(iris.map((iri) => [iri, changes.get(iri) as MessageChange]));
      const { done, failed } = await changeMessages(this.store, root, own, at);
      result.done.push(...done);
      result.failed.push(...failed);
    }
    return result;
  }
  /** An address that is no mail of this storage fails by itself. */
  private byAccount(iris: Iterable<string>, result: ChangeResult): Map<string, string[]> {
    const accounts = new Map<string, string[]>();
    for (const iri of new Set(iris)) {
      try {
        const root = this.rootOf(iri);
        const group = accounts.get(root);
        if (group) group.push(iri);
        else accounts.set(root, [iri]);
      } catch (error) {
        result.failed.push({ iri, error });
      }
    }
    return accounts;
  }
  markRead(iris: string[], read: boolean): Promise<BatchResult> {
    return this.change(new Map(iris.map((iri) => [iri, { read }])));
  }
  async star(iri: string, on: boolean): Promise<void> {
    const root = this.rootOf(iri);
    const folders = { [systemFolder(root, "starred")]: on };
    await changeMessage(this.store, root, iri, { folders });
  }
  /** Files each message in exactly the given places; one that fails doesn't stop the rest. */
  file(placement: Placement): Promise<BatchResult> {
    return this.change(new Map(placement.map(({ iri, places }) => [iri, { places }])));
  }
  /**
   * Deletes the messages kept in this place from the pod; the others only leave its list.
   * `gone` names what went, and `deleted` counts it. This can't be undone.
   */
  async deleteForever(
    iris: string[],
    place: "trash" | "spam",
  ): Promise<BatchResult & { deleted: number; gone: string[] }> {
    const result: ChangeResult = { done: [], failed: [] };
    const all: string[] = [];
    for (const [root, own] of this.byAccount(iris, result)) {
      const { done, failed, gone } = await deleteMessages(
        this.store,
        root,
        own,
        place,
        this.remove,
      );
      result.done.push(...done);
      result.failed.push(...failed);
      all.push(...gone);
    }
    return { ...result, deleted: all.length, gone: all };
  }
  /** What a change to whole conversations needs to know of their messages, and nothing more. */
  async filed(threadIri: string): Promise<FiledMessage[]> {
    const root = this.rootOf(threadIri);
    return (await loadThread(this.store, threadIri)).map((message) => ({
      iri: message.value,
      labels: [...message.folderIris],
      snoozedUntil: message.snoozedUntil,
      read: message.isRead,
      draft: isAppDraft(root, message.value) && isUnsentDraft(root, message),
    }));
  }
  /** Every message listed in Trash or Spam, for emptying it. */
  async messagesIn(account: string, place: "trash" | "spam"): Promise<string[]> {
    const iri = folderIriFromKey(this.root(account), place);
    const folder = await this.store.load(documentOf(iri), true);
    return [...(folder.mailbox.findFolder(iri)?.messageIris ?? [])];
  }
  async label(iri: string, folderIri: string, on: boolean): Promise<void> {
    const root = this.rootOf(iri);
    if (root !== this.rootOf(folderIri))
      throw new TypeError("Labels must belong to the same account");
    await changeMessage(this.store, root, iri, { folders: { [folderIri]: on } });
  }
  /**
   * Saves a new draft (no `draft`) or rewrites the version the caller read (its ETag); returns
   * the draft and its new validator. A newer version saved elsewhere fails with `conflict`.
   * Repeating a failed first save with the same `creation` finishes it instead of adding a copy.
   */
  async saveDraft(
    account: string,
    input: DraftInput,
    draft?: SavedDraft,
    creation: DraftCreation = { id: crypto.randomUUID() },
  ): Promise<SavedDraft> {
    const root = this.root(account);
    if (draft === undefined)
      return createDraft(this.store, root, this.webId, input, creation, new Date());
    if (this.rootOf(draft.iri) !== root)
      throw new TypeError("Drafts must belong to the same account");
    return updateDraft(this.store, root, draft, input, new Date());
  }
  /** Re-read from storage. With an expected version, refuse a draft that changed elsewhere. */
  async draft(iri: string, expected?: string | null): Promise<Draft> {
    return readDraft(this.store, this.rootOf(iri), iri, expected);
  }
  /** Files in Sent inside the demo pod; never delivers mail to a recipient. */
  async sendDemo(draftIri: string, etag: string | null): Promise<SentDemoDraft> {
    if (this.mode !== "demo") throw new MailError("forbidden", 403);
    return this.fileInSent(draftIri, etag);
  }
  /** Files a draft in Sent once the person says their email app sent it. Delivers nothing. */
  async fileInSent(draftIri: string, etag: string | null): Promise<SentDemoDraft> {
    return sendDemoDraft(this.store, this.rootOf(draftIri), { iri: draftIri, etag }, new Date());
  }
  /** Deletes a pod resource; already gone is the goal state. */
  private readonly remove = async (url: string, etag: string | null): Promise<void> => {
    const response = await this.binaryFetch(url, {
      method: "DELETE",
      ...(etag ? { headers: { "if-match": etag } } : {}),
    }).finally(() => this.store.changed(url));
    if (!response.ok && response.status !== 404)
      throw new MailError(
        response.status === 401 || response.status === 403
          ? "forbidden"
          : response.status === 412
            ? "conflict"
            : "http",
        response.status,
      );
  };
  async discardDraft(draft: SavedDraft) {
    return discardDraft(this.store, this.rootOf(draft.iri), draft, this.remove);
  }
  /** Discards a draft whose first save failed part of the way. */
  async discardCreation(account: string, creation: DraftCreation) {
    return discardCreation(this.store, this.root(account), creation, this.remove);
  }
  /** Attaches a file to a saved draft; returns the draft's new validator. */
  async attachToDraft(draft: SavedDraft, file: File): Promise<SavedDraft> {
    const { url: _url, ...saved } = await attachToDraft(
      this.store,
      this.rootOf(draft.iri),
      this.storageUrl,
      this.accountOf(draft.iri),
      draft,
      { name: file.name, contentType: file.type, data: file },
      this.remove,
    );
    return saved;
  }
  /**
   * Copies the files attached to a message of the same account onto a saved draft, for a
   * forward. Only a file in the account's own attachment store is copied (a message document
   * could list any address), and none larger than a draft may hold, checked before its body is
   * read. A file that cannot be copied is counted in `skipped` and the rest still carry.
   *
   * A draft that changed elsewhere fails with `conflict` when nothing was copied yet. Once files
   * were copied the copy stops instead and the result says so (`conflict`), with the version
   * those files were saved under and the files left out counted in `skipped`.
   */
  async carryAttachments(
    draft: SavedDraft,
    messageIri: string,
  ): Promise<{ draft: SavedDraft; carried: number; skipped: number; conflict?: true }> {
    const root = this.rootOf(messageIri);
    if (root !== this.rootOf(draft.iri))
      throw new TypeError("Attachments must belong to the same account");
    const store = attachmentStore(root);
    let next = draft;
    let carried = 0;
    let skipped = 0;
    const attachments = await mailAttachments(this.store, messageIri);
    for (const attachment of attachments) {
      try {
        const source = new URL(attachment.url);
        if (source.search || source.hash || !source.href.startsWith(store))
          throw new MailError("forbidden", 403);
        const response = await this.binaryFetch(source.href);
        if (!response.ok) throw new MailError("http", response.status);
        const data = await cappedBlob(response, MAX_DRAFT_ATTACHMENT_BYTES);
        if (!data) throw new MailError("http", 413);
        next = await this.attachToDraft(
          next,
          new File([data], attachment.name, { type: attachment.contentType }),
        );
        carried++;
      } catch (error) {
        if (error instanceof MailError && error.code === "conflict") {
          if (!carried) throw error;
          return { draft: next, carried, skipped: attachments.length - carried, conflict: true };
        }
        skipped++;
      }
    }
    return { draft: next, carried, skipped };
  }
  detachFromDraft(draft: SavedDraft, url: string) {
    return detachFromDraft(this.store, this.rootOf(draft.iri), draft, url, this.remove);
  }
  /** A name for a label that no other folder of the account has. */
  private async labelName(account: string, title: string, renamed?: string): Promise<string> {
    const name = title.trim();
    if (
      !name ||
      name.length > 100 ||
      /^system:/i.test(name) ||
      Array.from(name).some((char) => char.charCodeAt(0) < 32)
    )
      throw new TypeError("Choose a label of 1–100 characters without a reserved system: prefix");
    const folders = await this.folders(account);
    const same = (f: FolderView) => f.title.toLocaleLowerCase() === name.toLocaleLowerCase();
    if (folders.some((f) => f.iri !== renamed && same(f)))
      throw new TypeError("A label with this name already exists");
    return name;
  }
  async createLabel(account: string, title: string): Promise<string> {
    const name = await this.labelName(account, title);
    // A label keeps its address when it is renamed, so its first name can be in use under another.
    for (let copy = 1; ; copy++) {
      const url = mailDocument(
        this.root(account),
        "folders",
        copy === 1 ? name : `${name} ${copy}`,
      );
      const iri = `${url}#it`;
      const loaded = await this.store.load(url, true);
      if (loaded.exists) {
        const other = loaded.mailbox.findFolder(iri)?.title;
        if (other === undefined || other === name) throw new MailError("conflict", 412);
        continue;
      }
      loaded.mailbox.createFolder(iri).title = name;
      await this.store.save(loaded);
      return iri;
    }
  }
  private labelOf(iri: string): string {
    if (!folderKey(iri).startsWith("label:")) throw new TypeError("Only labels can be changed");
    return this.rootOf(iri);
  }
  /** Gives a label another name. The messages with it stay as they are. */
  async renameLabel(iri: string, title: string): Promise<void> {
    this.labelOf(iri);
    const name = await this.labelName(this.accountOf(iri), title, iri);
    await changeDocument(this.store, documentOf(iri), ({ mailbox }) => {
      const folder = mailbox.findFolder(iri);
      if (!folder) throw new MailError("not-found", 404);
      if (folder.title === name) return false;
      folder.title = name;
      return true;
    });
  }
  /**
   * Takes a label off every message with it, then deletes it. The messages stay; one that is in no
   * other folder is archived, so that it can still be found. While some can't be changed the label
   * stays too, and deleting it again finishes the work.
   */
  async deleteLabel(iri: string): Promise<ChangeResult> {
    const root = this.labelOf(iri);
    const loaded = await this.store.load(documentOf(iri), true);
    const messages = [...(loaded.mailbox.findFolder(iri)?.messageIris ?? [])];
    const present = await snapshotPresent(this.store, messages.map(documentOf));
    const changes = new Map<string, MessageChange>();
    for (const message of present.messages) {
      const only = [...message.folderIris].every((folder) => folder === iri);
      changes.set(message.value, {
        folders: { [iri]: false },
        ...(only ? { places: ["archive"] } : {}),
      });
    }
    const result = await changeMessages(this.store, root, changes);
    if (result.failed.length) return result;
    const emptied = await this.store.load(documentOf(iri), true);
    if (emptied.exists) await this.remove(documentOf(iri), emptied.etag);
    return result;
  }
  /**
   * At most `cap` messages from the given folders, in folder order, newest first. Only those
   * documents are read; members that no longer exist are skipped. Folder membership has no
   * date order, so this is a bounded sample rather than the newest mail.
   */
  async folderSample(account: string, keys: readonly string[], cap: number): Promise<Message[]> {
    const root = this.root(account);
    const documents = new Set<string>();
    for (const key of keys) {
      const iri = folderIriFromKey(root, key);
      const folder = await this.store.load(documentOf(iri), true);
      for (const member of folder.mailbox.findFolder(iri)?.messageIris ?? []) {
        if (documents.size >= cap) break;
        documents.add(documentOf(member));
      }
    }
    const messages: Message[] = [];
    const urls = [...documents];
    // A few reads at a time, as the browser would allow per host.
    for (let start = 0; start < urls.length; start += 6) {
      const loaded = await Promise.all(
        urls.slice(start, start + 6).map((url) => this.store.load(url, true)),
      );
      for (const document of loaded)
        messages.push(...[...document.mailbox.messages].filter((message) => !putAway(message)));
    }
    const hidden = sleepingMessages(messages);
    return messages.filter((message) => !hidden.has(message.value)).sort(newestFirst);
  }
  /**
   * Conversations with a message that fits the query, the latest first. Whole messages are
   * searched, at most the account's newest {@link SEARCHED_MESSAGES}.
   */
  async search(account: string, query: string, limit = 200): Promise<ThreadRow[]> {
    const ast = parseQuery(query);
    if (!Number.isSafeInteger(limit) || limit < 1) throw new TypeError("Invalid search limit");
    const root = this.root(account);
    const [{ folders, messages }, own] = await Promise.all([
      loadFiled(this.store, root),
      this.own(root),
    ]);
    const titles = new Map([...folders.folders].map((f) => [f.value, f.title]));
    const everywhere = asksForPutAway(ast);
    const sleeping = sleepingMessages(messages.messages);
    const matches = [...messages.messages]
      .sort(newestFirst)
      .slice(0, SEARCHED_MESSAGES)
      .filter(
        (m) =>
          (everywhere || !putAway(m)) &&
          evaluateQuery(ast, {
            from: m.sender ? searchAddress(m, m.sender) : "",
            to: [...m.to, ...m.cc, ...m.bcc].map((iri) => searchAddress(m, iri)),
            subject: m.subjectLine ?? "",
            body: m.body ?? "",
            folders: [
              ...keysOf(m),
              ...[...m.folderIris].flatMap((iri) => titles.get(iri) ?? []),
            ].map((name) =>
              sleeping.has(m.value) && name.toLowerCase() === "inbox" ? "snoozed" : name,
            ),
            hasAttachment: m.attachments.size > 0,
            unread: !m.isRead,
            starred: keysOf(m).includes("starred"),
            dateSent: m.dateSent?.getTime() ?? 0,
          }),
      );
    const conversations = await loadConversations(this.store, messages, matches);
    const words = wantedWords(ast);
    const rows = new Map<string, ThreadRow>();
    for (const message of matches) {
      const thread = message.partOfThread;
      const members = thread === undefined ? undefined : conversations.get(thread);
      const key = members && thread ? thread : message.value;
      const found = rows.get(key) ?? row(key, members ?? [message], own);
      // The newest message that has the words shows them.
      const shown = words.length && !rows.has(key) ? excerpt(message.body ?? "", words) : undefined;
      rows.set(key, shown ? { ...found, snippet: shown } : found);
    }
    return [...rows.values()]
      .sort((a, b) => b.latest.getTime() - a.latest.getTime() || a.iri.localeCompare(b.iri))
      .slice(0, limit);
  }
  async registerTypeIndex(account: string): Promise<"registered" | "missing"> {
    const index = await privateMailIndex(this.store, this.webId);
    if (!index) return "missing";
    await this.store.register(index, this.root(account));
    return "registered";
  }
  /**
   * Imports a mailbox, or several files, into an account. Messages without a Message-ID are named
   * by their content, so importing one again finds it.
   */
  async importMailbox(
    account: string,
    source: AsyncIterable<Uint8Array> | readonly MailSource[],
    options: ImportOptions = {},
  ): Promise<ImportResult> {
    const root = this.root(account);
    const result: ImportResult = {
      messages: 0,
      attachments: 0,
      bytes: 0,
      failed: 0,
      already: 0,
      failures: [],
      aborted: false,
      typeIndex: "missing",
    };
    const progress = () =>
      options.onProgress?.({
        messages: result.messages,
        attachments: result.attachments,
        bytes: result.bytes,
        failed: result.failed,
        already: result.already,
      });
    const owner = new OwnerTally();
    const storage = this.storageUrl;
    async function* counted(chunks: AsyncIterable<Uint8Array>) {
      for await (const chunk of chunks) {
        if (options.signal?.aborted) return;
        result.bytes += chunk.byteLength;
        yield chunk;
      }
    }
    /** Messages read before this one, whatever became of them. */
    const position = () => result.messages + result.already + result.failed;
    const reading: Promise<void>[] = [];
    const own = options.own ?? [];
    const known = await this.ownerAddresses(account).catch(() => []);
    // A single splitter owns recovery and ancestry; no lookahead can discard its predecessor.
    const items = importMbox(
      Array.isArray(source)
        ? (source as readonly MailSource[]).map((file) => ({
            ...file,
            chunks: counted(file.chunks),
          }))
        : counted(source as AsyncIterable<Uint8Array>),
      storage,
      account,
      options.mintId,
      {
        own: [...known, ...own],
        onError: (error, start) => {
          // What wasn't read any more because the person stopped didn't fail.
          if (options.signal?.aborted) return;
          result.failed++;
          const failure: ImportFailure = {
            iri: `Message ${position()}`,
            error,
            position: position(),
          };
          result.failures.push(failure);
          reading.push(introduction(start).then((said) => void Object.assign(failure, said)));
          progress();
        },
      },
    );
    async function* untilStopped() {
      try {
        yield* items;
      } catch (error) {
        // A file left half read when the person stopped is no fault of the file.
        if (!options.signal?.aborted) throw error;
      }
    }
    for await (const item of untilStopped()) {
      if (options.signal?.aborted) break;
      try {
        await persistImportedMail(this.store, item).catch(async (error: unknown) => {
          if (!(error instanceof OtherMessageError)) throw error;
          await persistImportedMail(this.store, await item.renamed());
        });
        owner.observe(item);
        result.messages++;
        result.attachments += item.attachments.length;
      } catch (error) {
        // The whole folder is refused, so no other message can be saved either.
        if (error instanceof PrivateContainerError && !result.messages) throw error;
        if (error instanceof AlreadyImportedError) {
          owner.observe(item);
          result.already++;
        } else {
          result.failed++;
          const message = item.mailbox.message(item.message);
          result.failures.push({
            iri: item.message,
            error,
            position: position(),
            ...(message.subjectLine ? { subject: message.subjectLine } : {}),
            ...(message.sender ? { from: displayAddress(message, message.sender, new Set()) } : {}),
          });
        }
      }
      progress();
    }
    await Promise.all(reading);
    result.aborted = options.signal?.aborted === true;
    try {
      await recordOwnerAddresses(this.store, root, [...own, ...owner.addresses()]);
    } catch {
      // Own addresses only refine Reply all; the imported mail is complete without them.
    }
    try {
      result.typeIndex = await this.registerTypeIndex(account);
    } catch (error) {
      result.typeIndex = "failed";
      result.typeIndexError = error;
    }
    return result;
  }
}
