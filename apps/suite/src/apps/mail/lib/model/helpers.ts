// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY GPT-6.3 Astra
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory } from "n3";
import type { MailboxDataset } from "./mailbox.js";
import type { Message } from "./message.js";
import { inboxFolder, inboxMember, returnTime, snoozed } from "./snooze.js";
import type { Thread } from "./thread.js";

/**
 * Whether the subject carries any value for the predicate, readable by the model or not. The
 * generated getters return `undefined` for a value they refuse (language-tagged, duplicated,
 * another datatype) and their setters replace every value, so "set if unset" must ask this,
 * not the getter, or it overwrites what another client wrote.
 */
export function hasStoredValue(
  node: { value: string; dataset: DatasetCore },
  predicate: string,
): boolean {
  return (
    node.dataset.match(DataFactory.namedNode(node.value), DataFactory.namedNode(predicate), null)
      .size > 0
  );
}
/**
 * Whether a message shows in a folder: mail in Trash or Spam shows only there, whatever else it is
 * filed under, so its labels and Sent are still in place when it is put back. Inbox and Archive
 * may still list a message that says it is kept elsewhere, when a move stopped half way; the
 * message is right.
 */
function shownIn(folder: string): (message: Message) => boolean {
  const container = folder.slice(0, folder.lastIndexOf("/") + 1);
  const place = (key: string) => `${container}system%3A${key}.ttl#it`;
  const away = ["trash", "spam"].map(place);
  if (away.includes(folder)) return () => true;
  const elsewhere = ["inbox", "archive"].map(place).filter((iri) => iri !== folder);
  return (message) =>
    !away.some((iri) => message.folderIris.has(iri)) &&
    (elsewhere.length > 1 ||
      message.folderIris.has(folder) ||
      !elsewhere.some((iri) => message.folderIris.has(iri)));
}
function addMember<T>(index: Map<string, Set<T>>, key: string, value: T): void {
  const members = index.get(key);
  if (members) members.add(value);
  else index.set(key, new Set([value]));
}
/** Counts describe the loaded snapshot; dangling membership is counted but not assumed unread. */
export function folderCounts(mailbox: MailboxDataset) {
  const index = threadIndex(mailbox);
  const hidden = new Set<string>();
  let sleepingUnread = 0;
  let nextReturn: Date | undefined;
  const now = Date.now();
  for (const row of index.rows) {
    const until = returnTime(row.messages);
    if (!snoozed(until, now)) continue;
    if (!nextReturn || until < nextReturn) nextReturn = until;
    if (row.messages.some((message) => !message.isRead)) sleepingUnread++;
    for (const message of row.messages) {
      if (!inboxMember(message.folderIris)) continue;
      hidden.add(message.value);
    }
  }
  const memberships = new Map<string, Set<string>>();
  for (const m of index.messages.values())
    for (const folder of m.folderIris) addMember(memberships, folder, m.value);
  const unreadRows = new Set(
    index.rows.filter((row) => row.messages.some((m) => !m.isRead)).map((row) => row.id),
  );
  return [...mailbox.folders].map((folder) => {
    const shown = shownIn(folder.value);
    const inbox = inboxFolder(folder.value);
    const members = new Set(
      [...folder.messageIris, ...(memberships.get(folder.value) ?? [])].filter((iri) => {
        const message = index.messages.get(iri);
        return !message || (shown(message) && !(inbox && hidden.has(iri)));
      }),
    );
    const unreadThreads = new Set<string>();
    let unread = 0;
    for (const iri of members) {
      const m = index.messages.get(iri);
      if (m && !m.isRead) unread++;
      for (const row of index.byMessage.get(iri) ?? [])
        if (unreadRows.has(row.id)) unreadThreads.add(row.id);
    }
    return {
      folder,
      ...(inbox && nextReturn
        ? { nextReturn, sleeping: { total: hidden.size, unread: sleepingUnread } }
        : {}),
      total: members.size,
      unread,
      unreadThreads: unreadThreads.size,
    };
  });
}
function sent(m: Message | undefined): number {
  return m?.dateSent?.getTime() ?? 0;
}
/**
 * Generated live sets answer `has` by re-validating every member, so membership checks in a
 * per-message loop must run against a plain snapshot read once.
 */
function snapshot(live: Iterable<string> | undefined): Set<string> {
  return new Set(live ?? []);
}
export function threadMessages(mailbox: MailboxDataset, thread: string): Message[] {
  const members = snapshot(mailbox.findThread(thread)?.messageIris);
  return [...mailbox.messages]
    .filter((m) => members.has(m.value) || m.partOfThread === thread)
    .sort(byDate);
}
function byDate(a: Message, b: Message): number {
  return sent(a) - sent(b) || a.value.localeCompare(b.value);
}
/** Stable newest-first paging over the loaded snapshot. */
export interface ThreadPageRow {
  id: string;
  thread: Thread | undefined;
  messages: Message[];
}
/** Index each membership direction once; no per-thread whole-mailbox scans. */
function threadIndex(mailbox: MailboxDataset) {
  const messages = new Map([...mailbox.messages].map((m) => [m.value, m]));
  const byThread = new Map(
    [...mailbox.threads].map((thread) => [
      thread.value,
      { id: thread.value, thread, messages: [] as Message[] },
    ]),
  );
  const byMessage = new Map<string, Set<ThreadPageRow>>();
  const add = (row: ThreadPageRow, message: Message) => {
    row.messages.push(message);
    addMember(byMessage, message.value, row);
  };
  for (const message of messages.values()) {
    const row = byThread.get(message.partOfThread as string);
    if (row) add(row, message);
  }
  for (const row of byThread.values())
    for (const iri of row.thread.messageIris) {
      const message = messages.get(iri);
      if (message && !byMessage.get(iri)?.has(row)) add(row, message);
    }
  const rows: ThreadPageRow[] = [...byThread.values()];
  for (const message of messages.values())
    if (!byMessage.has(message.value)) {
      const row = { id: message.value, thread: undefined, messages: [message] };
      rows.push(row);
      byMessage.set(message.value, new Set([row]));
    }
  return { messages, rows, byMessage };
}
export function pageThreads(
  mailbox: MailboxDataset,
  folder: string,
  offset = 0,
  limit = 50,
  sleeping = false,
) {
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1)
    throw new TypeError("Invalid page");
  const members = snapshot(mailbox.findFolder(folder)?.messageIris);
  const shown = shownIn(folder);
  const inFolder = (m: Message) => (members.has(m.value) || m.folderIris.has(folder)) && shown(m);
  const inbox = inboxFolder(folder);
  const now = Date.now();
  const threads = threadIndex(mailbox)
    .rows.filter((row) => row.messages.some(inFolder))
    .map((row) => {
      row.messages.sort(byDate);
      const until = inbox ? returnTime(row.messages) : undefined;
      return {
        row,
        date: until?.getTime() ?? sent(row.messages.at(-1)),
        hidden: snoozed(until, now),
      };
    })
    .filter((entry) => entry.hidden === sleeping);
  threads.sort(
    (a, b) => (sleeping ? a.date - b.date : b.date - a.date) || a.row.id.localeCompare(b.row.id),
  );
  const next = offset + limit;
  return {
    items: threads.slice(offset, next).map(({ row }) => row),
    total: threads.length,
    next: next < threads.length ? next : null,
  };
}
/** Update both directions, preserving other labels. */
export function setMembership(
  mailbox: MailboxDataset,
  message: string,
  folder: string,
  present: boolean,
): void {
  const m = mailbox.findMessage(message);
  const f = mailbox.findFolder(folder);
  if (!m || !f) throw new TypeError("Missing message or folder");
  if (present) {
    m.folderIris.add(folder);
    f.addMessage(message);
  } else {
    m.folderIris.delete(folder);
    f.removeMessage(message);
  }
}
