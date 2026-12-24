// AUTHORED-BY Claude Opus 5.6
import { draftAttachmentPrefix } from "./drafts.js";
import { MailError, type MailStore } from "./io.js";
import type { Message } from "./message.js";
import { documentOf } from "./operations.js";
import { systemFolderDocument } from "./paths.js";

/** Where a message is kept. Sent, Starred and labels say something else about it and stay. */
export const PLACES = ["inbox", "archive", "spam", "trash"] as const;
export type Place = (typeof PLACES)[number];
const TITLES: Record<Place, string> = {
  inbox: "Inbox",
  archive: "Archive",
  spam: "Spam",
  trash: "Trash",
};
const ATTEMPTS = 3;
const folderOf = (root: string, place: Place) => `${systemFolderDocument(root, place)}#it`;
const conflicted = (error: unknown) => error instanceof MailError && error.code === "conflict";

async function loadMessage(store: MailStore, iri: string) {
  const loaded = await store.load(documentOf(iri));
  const message = loaded.mailbox.findMessage(iri);
  if (!message) throw new MailError("not-found", 404);
  return { loaded, message };
}
/** Adds a message to a folder's own list or takes it off, reading again after another change. */
async function listIn(
  store: MailStore,
  folder: string,
  iri: string,
  on: boolean,
  title?: string,
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const loaded = await store.load(documentOf(folder), true);
    let found = loaded.mailbox.findFolder(folder);
    if (on === Boolean(found?.messageIris.has(iri))) return;
    if (!found) {
      found = loaded.mailbox.createFolder(folder);
      found.title = title;
    }
    if (on) found.addMessage(iri);
    else found.removeMessage(iri);
    try {
      await store.save(loaded);
      return;
    } catch (error) {
      if (!conflicted(error) || attempt === ATTEMPTS) throw error;
    }
  }
}

const isDraft = (root: string, message: Message) =>
  message.folderIris.has(`${systemFolderDocument(root, "drafts")}#it`);

/**
 * Keeps a message in exactly these places. It is listed in its new place before it leaves the old
 * one: an interrupted move shows it twice, never nowhere, and repeating the move finishes it. An
 * unsent draft stays only in Drafts; a write to it would conflict with an open Compose.
 */
export async function setPlaces(
  store: MailStore,
  root: string,
  iri: string,
  places: readonly Place[],
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const { loaded, message } = await loadMessage(store, iri);
    if (isDraft(root, message)) return;
    const now = PLACES.filter((place) => message.folderIris.has(folderOf(root, place)));
    const added = places.filter((place) => !now.includes(place));
    const removed = now.filter((place) => !places.includes(place));
    for (const place of places)
      await listIn(store, folderOf(root, place), iri, true, TITLES[place]);
    if (added.length || removed.length) {
      for (const place of added) message.folderIris.add(folderOf(root, place));
      for (const place of removed) message.folderIris.delete(folderOf(root, place));
      try {
        await store.save(loaded);
      } catch (error) {
        if (!conflicted(error) || attempt === ATTEMPTS) throw error;
        continue;
      }
    }
    // With nothing to take off the message, an interrupted move may still have left it listed.
    const leave = removed.length ? removed : PLACES.filter((place) => !places.includes(place));
    for (const place of leave) await listIn(store, folderOf(root, place), iri, false);
    return;
  }
}

/**
 * Deletes a message kept in this place (Trash or Spam) from the pod, with the files stored for it.
 * A message that is no longer there, such as one an interrupted move left listed, only leaves the
 * place's list; answers whether anything was deleted.
 *
 * The message's own document goes first, under its validator: one that was put back meanwhile stays
 * whole. After that everything else is tried, so a failure leaves as little as possible behind.
 */
export async function deleteForever(
  store: MailStore,
  root: string,
  iri: string,
  place: "trash" | "spam",
  remove: (url: string, etag: string | null) => Promise<void>,
): Promise<boolean> {
  if (!iri.startsWith(`${root}messages/`)) throw new TypeError("Invalid mail resource");
  const url = documentOf(iri);
  const loaded = await store.load(url, true);
  const message = loaded.mailbox.findMessage(iri);
  if (!message?.folderIris.has(folderOf(root, place))) {
    await listIn(store, folderOf(root, place), iri, false);
    return false;
  }
  await remove(url, loaded.etag);
  const original = url.replace(/\.ttl$/, ".eml");
  // Only files stored for this message: a document could list any address.
  const prefix = draftAttachmentPrefix(root, iri);
  const files = [...message.attachments].filter(
    (file) => file.startsWith(prefix) && /^\d+$/.test(file.slice(prefix.length)),
  );
  if (message.encoding === original) files.push(original);
  const folders = [...message.folderIris].filter((folder) => folder.startsWith(`${root}folders/`));
  const steps = [
    ...files.map((file) => () => remove(file, null)),
    () => leaveConversation(store, root, message, iri, remove),
    ...folders.map((folder) => () => listIn(store, folder, iri, false)),
  ];
  const failures: unknown[] = [];
  for (const step of steps) await step().catch((error: unknown) => failures.push(error));
  if (failures.length) throw failures[0];
  return true;
}

async function leaveConversation(
  store: MailStore,
  root: string,
  message: Message,
  iri: string,
  remove: (url: string, etag: string | null) => Promise<void>,
): Promise<void> {
  const thread = message.partOfThread;
  if (!thread?.startsWith(`${root}threads/`)) return;
  for (let attempt = 1; ; attempt++) {
    const loaded = await store.load(documentOf(thread), true);
    const found = loaded.mailbox.findThread(thread);
    if (!found) return;
    found.removeMessage(iri);
    try {
      if ([...found.messageIris].length) await store.save(loaded);
      else await remove(documentOf(thread), loaded.etag);
      return;
    } catch (error) {
      if (!conflicted(error) || attempt === ATTEMPTS) throw error;
    }
  }
}
