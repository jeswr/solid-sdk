// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6

import { RdfFetchError } from "@jeswr/fetch-rdf";
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { PrivateContainerError } from "@/lib/private-container-error";
import { normaliseAddress } from "../address";
import { sanitizeMessageHtml } from "../mime";
import {
  attachmentStore,
  attachToDraft,
  createDraft,
  type Draft,
  type DraftCreation,
  type DraftInput,
  deleteForever,
  detachFromDraft,
  discardCreation,
  discardDraft,
  documentOf,
  editOwnerAddresses,
  importMbox,
  isAppDraft,
  loadFolders,
  loadThread,
  loadThreads,
  MAX_DRAFT_ATTACHMENT_BYTES,
  MailError,
  MailStore,
  type Message,
  mailDocument,
  mailRoot,
  type Place,
  persistImportedMail,
  readDraft,
  readOwnerAddresses,
  recordOwnerAddresses,
  reportingLostConnection,
  type SavedDraft,
  type SentDemoDraft,
  sendDemoDraft,
  setLabel,
  setPlaces,
  setRead,
  setStarred,
  snapshotPresent,
  unavailableThread,
  updateDraft,
} from "../model";
import { mailAddressName, mailAttachments, privateMailIndex } from "../model/client-support";
import { type QuotedText, QuoteError, splitQuotedText } from "../quotes";
import { evaluateQuery, parseQuery } from "../search";
import { isMissing } from "./errors";
import { folderIriFromKey, folderKey, SYSTEM_KEYS } from "./keys";
import { OwnerTally } from "./owner";
import type {
  BatchResult,
  FolderView,
  ImportOptions,
  ImportResult,
  MessageView,
  Placement,
  ThreadPage,
  ThreadRow,
  ThreadView,
} from "./types";

/**
 * A response body of at most `limit` bytes, or undefined when it is larger. A declared length
 * over the limit is refused before any of the body is read; otherwise reading stops at the limit.
 */
async function cappedBlob(response: Response, limit: number): Promise<Blob | undefined> {
  const body = response.body;
  if (!body) return new Blob([]);
  if (Number(response.headers.get("content-length")) > limit) {
    await body.cancel();
    return undefined;
  }
  const reader = body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    size += chunk.value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(chunk.value);
  }
  return new Blob(chunks);
}
function address(iri: string): string {
  return decodeURIComponent(iri.replace(/^mailto:/i, ""));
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
/** The people of a conversation: who wrote, or who it went to when only the reader wrote. */
function people(newest: readonly Message[], owner: Own) {
  const names = (iris: (message: Message) => Iterable<string>) => [
    ...new Set(newest.flatMap((m) => [...iris(m)].map((iri) => displayAddress(m, iri, owner)))),
  ];
  const participants = names((m) => (m.sender ? [m.sender] : []));
  return participants.length && newest.every((m) => !m.sender || isOwn(m.sender, owner))
    ? { participants, recipients: names((m) => [...m.to, ...m.cc]) }
    : { participants };
}
/** Mail in Trash and Spam is left out of search and suggestions, as it is out of every other folder. */
const putAway = (message: Message) =>
  [...message.folderIris].some((folder) => ["trash", "spam"].includes(folderKey(folder)));
function row(iri: string, messages: Message[], owner: Own): ThreadRow {
  const newest = [...messages].sort(newestFirst);
  const latest = newest[0];
  return {
    iri,
    subject: latest?.subjectLine ?? "(No subject)",
    ...people(newest, owner),
    snippet: (latest?.body ?? "").replace(/\s+/g, " ").trim().slice(0, 140),
    latest: latest?.dateSent ?? new Date(0),
    count: messages.length,
    unread: messages.some((m) => !m.isRead),
    starred: messages.some((m) => [...m.folderIris].some((f) => folderKey(f) === "starred")),
    hasAttachment: messages.some((m) => m.attachments.size > 0),
  };
}
function newestFirst(a: Message, b: Message): number {
  return (b.dateSent?.getTime() ?? 0) - (a.dateSent?.getTime() ?? 0);
}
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
    const folders = counts.map(({ folder, total, unreadThreads }) => {
      const key = folderKey(folder.value);
      return {
        iri: folder.value,
        key,
        title: folder.title ?? key,
        system: !key.startsWith("label:"),
        stored: true,
        total,
        unread: unreadThreads,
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
    // Only the folder's 404 means an empty page; dangling members must surface errors.
    const folder = await this.store.load(documentOf(folderIri), true);
    if (!folder.exists) return { items: [], total: 0, next: null };
    const [page, own] = await Promise.all([
      loadThreads(this.store, folderIri, offset, limit),
      this.own(this.root(account)),
    ]);
    return {
      ...page,
      items: page.items.map(({ id, messages }) => row(id, messages, own)),
    };
  }
  async thread(threadIri: string): Promise<ThreadView> {
    const [own, messages] = await Promise.all([
      this.own(this.rootOf(threadIri)),
      loadThread(this.store, threadIri),
    ]);
    const views: MessageView[] = [];
    for (const message of messages) {
      const text = message.body ?? "";
      const body = quotedBody(text);
      views.push({
        iri: message.value,
        from: message.sender ? headerAddress(message, message.sender, own) : "Unknown sender",
        fromMe: isOwn(message.sender, own),
        to: [...message.to].map((iri) => headerAddress(message, iri, own)),
        cc: [...message.cc].map((iri) => headerAddress(message, iri, own)),
        date: message.dateSent ?? new Date(0),
        subject: message.subjectLine ?? "(No subject)",
        text,
        ...(message.bodyHtml === undefined ? {} : { html: sanitizeMessageHtml(message.bodyHtml) }),
        quoted: body.quoted,
        truncated: body.truncated,
        ...(message.encoding === undefined ? {} : { originalUrl: message.encoding }),
        read: message.isRead,
        starred: [...message.folderIris].some((f) => folderKey(f) === "starred"),
        draft:
          isAppDraft(this.rootOf(message.value), message.value) &&
          [...message.folderIris].some((f) => folderKey(f) === "drafts"),
        demoSent:
          isAppDraft(this.rootOf(message.value), message.value) &&
          message.folderIris.has(folderIriFromKey(this.rootOf(message.value), "sent")),
        labels: [...message.folderIris],
        attachments: await mailAttachments(this.store, message.value),
      });
    }
    return { iri: threadIri, subject: views[0]?.subject ?? "(No subject)", messages: views };
  }
  private async batch(
    iris: string[],
    operation: (iri: string) => Promise<void>,
  ): Promise<BatchResult> {
    const result: BatchResult = { done: [], failed: [] };
    for (const iri of new Set(iris)) {
      try {
        await operation(iri);
        result.done.push(iri);
      } catch (error) {
        result.failed.push({ iri, error });
      }
    }
    return result;
  }
  markRead(iris: string[], read: boolean): Promise<BatchResult> {
    return this.batch(iris, async (iri) => {
      this.rootOf(iri);
      await setRead(this.store, iri, read, new Date());
    });
  }
  async star(iri: string, on: boolean): Promise<void> {
    await setStarred(this.store, this.rootOf(iri), iri, on);
  }
  /** Files each message in exactly the given places; one that fails doesn't stop the rest. */
  file(placement: Placement): Promise<BatchResult> {
    const places = new Map(placement.map((item) => [item.iri, item.places]));
    return this.batch([...places.keys()], (iri) =>
      setPlaces(this.store, this.rootOf(iri), iri, places.get(iri) as Place[]),
    );
  }
  /**
   * Deletes the messages kept in this place from the pod; the others only leave its list.
   * `deleted` counts what went. This can't be undone.
   */
  async deleteForever(
    iris: string[],
    place: "trash" | "spam",
  ): Promise<BatchResult & { deleted: number }> {
    let deleted = 0;
    const result = await this.batch(iris, async (iri) => {
      if (await deleteForever(this.store, this.rootOf(iri), iri, place, this.remove)) deleted++;
    });
    return { ...result, deleted };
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
    await setLabel(this.store, root, iri, folderIri, on);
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
  async draft(iri: string): Promise<Draft> {
    return readDraft(this.store, this.rootOf(iri), iri);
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
    });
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
  async discardDraft(draft: SavedDraft): Promise<void> {
    await discardDraft(this.store, this.rootOf(draft.iri), draft, this.remove);
  }
  /** Discards a draft whose first save failed part of the way. */
  async discardCreation(account: string, creation: DraftCreation): Promise<void> {
    await discardCreation(this.store, this.root(account), creation, this.remove);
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
  async detachFromDraft(
    draft: SavedDraft,
    url: string,
  ): Promise<SavedDraft & { leftover: boolean }> {
    return detachFromDraft(this.store, this.rootOf(draft.iri), draft, url, this.remove);
  }
  async createLabel(account: string, title: string): Promise<string> {
    const name = title.trim();
    if (
      !name ||
      name.length > 100 ||
      /^system:/i.test(name) ||
      Array.from(name).some((char) => char.charCodeAt(0) < 32)
    )
      throw new TypeError("Choose a label of 1–100 characters without a reserved system: prefix");
    const folders = await this.folders(account);
    if (folders.some((f) => f.title.toLocaleLowerCase() === name.toLocaleLowerCase()))
      throw new TypeError("A label with this name already exists");
    const url = mailDocument(this.root(account), "folders", name);
    const loaded = await this.store.load(url, true);
    if (loaded.exists) throw new MailError("conflict", 412);
    const iri = `${url}#it`;
    loaded.mailbox.createFolder(iri).title = name;
    await this.store.save(loaded);
    return iri;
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
    return messages.sort(newestFirst);
  }
  /** The account's newest messages across its folders, at most `cap`, newest first. */
  async newestMessages(account: string, cap: number): Promise<Message[]> {
    const folders = await this.folders(account);
    const snapshot = await this.store.snapshot(
      folders.filter((f) => f.stored).map((f) => documentOf(f.iri)),
    );
    const iris = [...snapshot.folders].flatMap((f) => [...f.messageIris].map(documentOf));
    // A few reads at a time; a member whose document is gone is skipped, not fatal to search.
    return [...(await snapshotPresent(this.store, iris)).messages].sort(newestFirst).slice(0, cap);
  }
  async search(account: string, query: string, limit = 200): Promise<ThreadRow[]> {
    const ast = parseQuery(query);
    if (!Number.isSafeInteger(limit) || limit < 1) throw new TypeError("Invalid search limit");
    const messages = await this.newestMessages(account, 5000);
    const matches = messages.filter(
      (m) =>
        !putAway(m) &&
        evaluateQuery(ast, {
          from: m.sender ? searchAddress(m, m.sender) : "",
          to: [...m.to, ...m.cc].map((iri) => searchAddress(m, iri)),
          subject: m.subjectLine ?? "",
          snippet: (m.body ?? "").replace(/\s+/g, " ").slice(0, 140),
          hasAttachment: m.attachments.size > 0,
          unread: !m.isRead,
          dateSent: m.dateSent?.getTime() ?? 0,
        }),
    );
    const own = await this.own(this.root(account));
    const rows = new Map<string, ThreadRow>();
    const threads = new Map<string, Message[] | undefined>();
    for (const message of matches) {
      const iri = message.partOfThread;
      if (!iri) {
        rows.set(message.value, row(message.value, [message], own));
        continue;
      }
      if (!threads.has(iri)) {
        try {
          threads.set(iri, await loadThread(this.store, iri));
        } catch (error) {
          if (!unavailableThread(error)) throw error;
          threads.set(iri, undefined);
        }
      }
      const loaded = threads.get(iri);
      const key = loaded ? iri : message.value;
      rows.set(key, row(key, loaded ?? [message], own));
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
  async importMailbox(
    account: string,
    source: AsyncIterable<Uint8Array>,
    options: ImportOptions = {},
  ): Promise<ImportResult> {
    this.root(account);
    const result: ImportResult = {
      messages: 0,
      attachments: 0,
      bytes: 0,
      failed: 0,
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
      });
    const mint = options.mintId ?? (() => crypto.randomUUID());
    const owner = new OwnerTally();
    const storage = this.storageUrl;
    async function* counted() {
      for await (const chunk of source) {
        if (options.signal?.aborted) return;
        result.bytes += chunk.byteLength;
        yield chunk;
      }
    }
    // A single splitter owns recovery and ancestry; no lookahead can discard its predecessor.
    for await (const item of importMbox(counted(), storage, account, mint, {
      onError: (error) => {
        result.failed++;
        result.failures.push({ iri: `Message ${result.messages + result.failed}`, error });
        progress();
      },
    })) {
      if (options.signal?.aborted) break;
      try {
        await persistImportedMail(this.store, item);
        owner.observe(item);
        result.messages++;
        result.attachments += item.attachments.length;
      } catch (error) {
        // The whole folder is refused, so no other message can be saved either.
        if (error instanceof PrivateContainerError && !result.messages) throw error;
        result.failed++;
        result.failures.push({ iri: item.message, error });
      }
      progress();
    }
    result.aborted = options.signal?.aborted === true;
    try {
      await recordOwnerAddresses(this.store, this.root(account), owner.addresses());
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
