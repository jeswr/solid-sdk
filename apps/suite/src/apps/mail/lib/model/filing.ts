// AUTHORED-BY Claude Opus 5.6
import { createConcurrentMapper } from "@/lib/parallel";
import {
  type ChangeResult,
  changeList,
  changeMessage,
  Failures,
  type Place,
  systemFolder,
} from "./changes.js";
import { draftAttachmentPrefix } from "./drafts.js";
import { MailError, type MailStore } from "./io.js";
import type { Message } from "./message.js";
import { documentOf } from "./paths.js";

const ATTEMPTS = 3;
const conflicted = (error: unknown) => error instanceof MailError && error.code === "conflict";
type Remove = (url: string, etag: string | null) => Promise<void>;

/** Keeps a message in exactly these places. */
export async function setPlaces(
  store: MailStore,
  root: string,
  iri: string,
  places: readonly Place[],
): Promise<void> {
  await changeMessage(store, root, iri, { places });
}

/** Collects, for each address, the messages whose deletion it follows from. */
class Follow extends Map<string, string[]> {
  note(address: string, iri: string): void {
    const iris = this.get(address);
    if (iris) iris.push(iri);
    else this.set(address, [iri]);
  }
}
/** The files stored for this message; its document could list any address. */
function filesOf(root: string, message: Message, iri: string): string[] {
  const prefix = draftAttachmentPrefix(root, iri);
  const original = documentOf(iri).replace(/\.ttl$/, ".eml");
  return [
    ...[...message.attachments].filter(
      (file) => file.startsWith(prefix) && /^\d+$/.test(file.slice(prefix.length)),
    ),
    ...(message.encoding === original ? [original] : []),
  ];
}
/**
 * Deletes the messages kept in this place (Trash or Spam) from the pod, with the files stored for
 * them. One that is no longer there, such as one an interrupted move left listed, only leaves the
 * place's list; `gone` names what went.
 *
 * A message's own document goes first, under its validator: one that was put back meanwhile stays
 * whole. After that everything else is tried, so a failure leaves as little as possible behind.
 * Each conversation and each folder's list is saved once for all of them.
 */
export async function deleteMessages(
  store: MailStore,
  root: string,
  iris: readonly string[],
  place: "trash" | "spam",
  remove: Remove,
): Promise<ChangeResult & { gone: string[] }> {
  const each = createConcurrentMapper(12);
  const failures = new Failures();
  const files = new Follow();
  const threads = new Follow();
  const folders = new Follow();
  const gone: string[] = [];
  await each(iris, (iri) =>
    failures.during([iri], async () => {
      if (!iri.startsWith(`${root}messages/`)) throw new TypeError("Invalid mail resource");
      const loaded = await store.load(documentOf(iri), true);
      const message = loaded.mailbox.findMessage(iri);
      if (!message?.folderIris.has(systemFolder(root, place))) {
        folders.note(systemFolder(root, place), iri);
        return;
      }
      // Read before it goes, so that nothing it names is forgotten.
      const named = filesOf(root, message, iri);
      const thread = message.partOfThread;
      const listed = [...message.folderIris].filter((folder) =>
        folder.startsWith(`${root}folders/`),
      );
      await remove(documentOf(iri), loaded.etag);
      gone.push(iri);
      for (const file of named) files.note(file, iri);
      if (thread?.startsWith(`${root}threads/`)) threads.note(thread, iri);
      for (const folder of listed) folders.note(folder, iri);
    }),
  );
  await each([...files], ([file, from]) => failures.during(from, () => remove(file, null)));
  await each([...threads], ([thread, leaving]) =>
    failures.during(leaving, () => leaveConversation(store, thread, leaving, remove)),
  );
  await each([...folders], ([folder, leaving]) =>
    failures.during(leaving, () => changeList(store, root, folder, leaving, false)),
  );
  return { ...failures.of(iris), gone };
}
async function leaveConversation(
  store: MailStore,
  thread: string,
  iris: readonly string[],
  remove: Remove,
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const loaded = await store.load(documentOf(thread), true);
    const found = loaded.mailbox.findThread(thread);
    if (!found) return;
    for (const iri of iris) found.removeMessage(iri);
    try {
      if ([...found.messageIris].length) await store.save(loaded);
      else await remove(documentOf(thread), loaded.etag);
      return;
    } catch (error) {
      if (!conflicted(error) || attempt === ATTEMPTS) throw error;
    }
  }
}
