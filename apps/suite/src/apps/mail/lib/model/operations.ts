// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY GPT-6.3 Astra
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { DataFactory, Store } from "n3";
import { createConcurrentMapper } from "@/lib/parallel";
import { changeMessage, systemFolder } from "./changes.js";
import { folderCounts, pageThreads, threadMessages } from "./helpers.js";
import { type LoadedMail, MailError, type MailStore } from "./io.js";
import { MailboxDataset } from "./mailbox.js";
import type { Message } from "./message.js";
import { documentOf } from "./paths.js";
import { sleepingMessages, snoozeGroups } from "./snooze.js";

export { documentOf } from "./paths.js";

/** An account's folders and every message filed in one of them. */
export async function loadFiled(store: MailStore, root: string) {
  // Only the container itself may be absent; referenced resource failures must surface.
  let children: string[] = [];
  try {
    children = await store.list(new URL("folders/", root).href);
  } catch (error) {
    if (error instanceof RdfFetchError && (error.status === 401 || error.status === 403))
      throw new MailError("forbidden", error.status);
    if (!(error instanceof RdfFetchError && error.status === 404)) throw error;
  }
  const folders = await store.snapshot(children);
  // Counts tolerate dangling references (a deleted message, an interrupted thread merge):
  // a missing document is skipped rather than hiding every folder.
  const messages = await snapshotPresent(
    store,
    [...folders.folders].flatMap((f) => [...f.messageIris].map(documentOf)),
  );
  return { folders, messages };
}
/** Load folders and their messages to produce counts for a consistent loaded snapshot. */
export async function loadFolders(store: MailStore, root: string) {
  const { folders, messages } = await loadFiled(store, root);
  const threads = await snapshotPresent(
    store,
    [...messages.messages].flatMap((message) =>
      message.partOfThread ? [documentOf(message.partOfThread)] : [],
    ),
    true,
  );
  const loaded = new Set([...messages.messages].map((message) => documentOf(message.value)));
  const members = await snapshotPresent(
    store,
    [...threads.threads]
      .flatMap((thread) => [...thread.messageIris].map(documentOf))
      .filter((url) => !loaded.has(url)),
  );
  const combined = combine([folders, messages, threads, members]);
  return folderCounts(combined);
}
export async function loadThreads(
  store: MailStore,
  folderIri: string,
  offset = 0,
  limit = 50,
  sleeping = false,
) {
  const folder = await store.recall(documentOf(folderIri));
  const messages = await snapshotPresent(
    store,
    [...folder.mailbox.folder(folderIri).messageIris].map(documentOf),
  );
  const threads = await snapshotPresent(
    store,
    [...messages.messages].flatMap((m) => (m.partOfThread ? [documentOf(m.partOfThread)] : [])),
    true,
  );
  // A document loaded twice can differ between the loads (an autosave in between); the merged
  // copies then hold two values per field, which the model reads as none. Load each once.
  const loaded = new Set([...messages.messages].map((message) => documentOf(message.value)));
  const members = await snapshotPresent(
    store,
    [...threads.threads]
      .flatMap((t) => [...t.messageIris].map(documentOf))
      .filter((url) => !loaded.has(url)),
  );
  return pageThreads(
    combine([folder.mailbox, messages, threads, members]),
    folderIri,
    offset,
    limit,
    sleeping,
  );
}
// Several conversation plans can be reading their members at once. Bound the
// workers across snapshots, without queuing one promise per message in a mailbox.
const readTogether = createConcurrentMapper(12);

export async function loadThread(
  store: MailStore,
  threadIri: string,
  versions?: Map<string, string | null>,
) {
  const thread = (
    await readTogether([threadIri], (iri) => store.recall(documentOf(iri)))
  )[0] as LoadedMail;
  const message = thread.mailbox.findMessage(threadIri);
  if (message) {
    versions?.set(documentOf(threadIri), thread.etag);
    return [message];
  }
  const messages = await snapshotPresent(
    store,
    [...thread.mailbox.thread(threadIri).messageIris].map(documentOf),
    false,
    versions,
  );
  return threadMessages(combine([thread.mailbox, messages]), threadIri);
}
/** Keep even missing thread lookups for grouping search hits in the same snapshot. */
export async function loadSnoozes(store: MailStore, messages: Iterable<Message>) {
  const groups = snoozeGroups(messages);
  const checked = new Set([...groups.mixed.keys()].map(documentOf));
  const threads = await snapshotPresent(store, [...checked], true);
  const sleeping = sleepingMessages(groups, (iri) => !!threads.findThread(iri));
  return { checked, threads, sleeping };
}

/**
 * Every message of the conversations these messages belong to, by conversation. One whose
 * document can't be read is left out. `loaded` are messages already read.
 */
export async function loadConversations(
  store: MailStore,
  loaded: MailboxDataset,
  messages: readonly Message[],
  snoozes: Awaited<ReturnType<typeof loadSnoozes>>,
): Promise<Map<string, Message[]>> {
  const wanted = new Set(messages.flatMap((m) => m.partOfThread ?? []));
  const remaining = [...wanted].map(documentOf).filter((url) => !snoozes.checked.has(url));
  const threads = await snapshotPresent(store, remaining, true);
  const known = new Map([...loaded.messages].map((message) => [message.value, message]));
  const members = [...threads.threads, ...snoozes.threads.threads]
    .filter((thread) => wanted.has(thread.value))
    .map((thread) => [thread.value, [...thread.messageIris]] as const);
  const missing = members.flatMap(([, iris]) => iris.filter((iri) => !known.has(iri)));
  const read = new Set([...known.keys()].map(documentOf));
  const others = await snapshotPresent(
    store,
    missing.map(documentOf).filter((url) => !read.has(url)),
  );
  for (const message of others.messages) known.set(message.value, message);
  return new Map(
    members.map(([thread, iris]) => [thread, iris.flatMap((iri) => known.get(iri) ?? [])]),
  );
}
/** Referenced thread metadata may be absent or unreadable without hiding readable messages. */
export function unavailableThread(error: unknown): boolean {
  return error instanceof MailError && [401, 403, 404, 410].includes(error.status);
}
/** Loads documents with bounded concurrency, skipping absent documents. */
export async function snapshotPresent(
  store: MailStore,
  urls: string[],
  threadMetadata = false,
  versions?: Map<string, string | null>,
): Promise<MailboxDataset> {
  const unique = [...new Set(urls)];
  const dataset = new Store();
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < unique.length) {
      const url = unique[next++] as string;
      try {
        dataset.addQuads([...(await store.quads(url, versions))]);
      } catch (error) {
        if (
          (error instanceof MailError && error.code === "not-found") ||
          (threadMetadata && unavailableThread(error))
        )
          continue;
        failed = true;
        throw error;
      }
    }
  };
  await readTogether(Array.from({ length: Math.min(12, unique.length) }), worker);
  return new MailboxDataset(dataset, DataFactory);
}
function combine(datasets: MailboxDataset[]): MailboxDataset {
  const dataset = new Store();
  for (const source of datasets) dataset.addQuads([...source]);
  return new MailboxDataset(dataset, DataFactory);
}
export async function setRead(
  store: MailStore,
  messageIri: string,
  read: boolean,
  at: Date,
): Promise<void> {
  await changeMessage(store, new URL("..", messageIri).href, messageIri, { read }, at);
}
/** An unsent draft is left alone, except that it can be taken out of Drafts. */
export async function setLabel(
  store: MailStore,
  root: string,
  messageIri: string,
  folderIri: string,
  present: boolean,
): Promise<void> {
  await changeMessage(store, root, messageIri, { folders: { [folderIri]: present } });
}
export async function setStarred(
  store: MailStore,
  root: string,
  messageIri: string,
  starred: boolean,
): Promise<void> {
  await setLabel(store, root, messageIri, systemFolder(root, "starred"), starred);
}
