// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { createConcurrentMapper } from "@/lib/parallel";
import { isAppDraft } from "./drafts.js";
import { type LoadedMail, MailError, type MailStore } from "./io.js";
import type { Message } from "./message.js";
import { documentOf, systemFolderDocument } from "./paths.js";
import { inboxMember } from "./snooze.js";

/** Where a message is kept. Sent, Starred and labels say something else about it and stay. */
export const PLACES = ["inbox", "archive", "spam", "trash"] as const;
export type Place = (typeof PLACES)[number];
/** Folders made when they are first used; a label is made by the person. */
const TITLES: Readonly<Record<string, string>> = {
  inbox: "Inbox",
  archive: "Archive",
  spam: "Spam",
  trash: "Trash",
  starred: "Starred",
};
const ATTEMPTS = 3;
/** Requests under way at once. */
const REQUESTS = 12;

/** What to change about one message; what is left out stays as it is. */
export interface MessageChange {
  snoozedUntil?: Date | null;
  ifSnoozedUntil?: Date | null;
  /** Keep it in exactly these places. */
  places?: readonly Place[];
  /** Undo a move only while the message is still where that move put it. */
  ifPlaces?: readonly Place[];
  read?: boolean;
  /** Folders to add it to (true) or take it out of (false): labels and Starred. */
  folders?: Readonly<Record<string, boolean>>;
}
export interface ChangeResult {
  done: string[];
  failed: { iri: string; error: unknown }[];
}
export const systemFolder = (root: string, key: string) => `${systemFolderDocument(root, key)}#it`;
const conflicted = (error: unknown) => error instanceof MailError && error.code === "conflict";
const uncertain = (error: unknown) => !(error instanceof MailError) || error.code === "http";
/** Filed under the account's Drafts: written, not sent. */
export const isUnsentDraft = (root: string, message: Message) =>
  message.folderIris.has(systemFolder(root, "drafts"));

/** Collects what went wrong for each message; the first reason stands. */
export class Failures {
  private readonly reasons = new Map<string, unknown>();
  has = (iri: string) => this.reasons.has(iri);
  add(iris: Iterable<string>, error: unknown): void {
    for (const iri of iris) if (!this.reasons.has(iri)) this.reasons.set(iri, error);
  }
  /** Runs the work, and notes a failure of it for each of these messages. */
  async during(iris: Iterable<string>, work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (error) {
      this.add(iris, error);
    }
  }
  of(iris: Iterable<string>): ChangeResult {
    const all = [...iris];
    return {
      done: all.filter((iri) => !this.reasons.has(iri)),
      failed: all.flatMap((iri) =>
        this.reasons.has(iri) ? [{ iri, error: this.reasons.get(iri) }] : [],
      ),
    };
  }
}
/**
 * Changes one document in one conditional save, and makes the change again on the newer version
 * when someone else saved it first. `change` answers whether there was anything to change. A kept
 * copy may be outdated, so "nothing to change" counts only once it is read again.
 */
export async function changeDocument(
  store: MailStore,
  url: string,
  change: (loaded: LoadedMail) => boolean | Promise<boolean>,
  create = false,
  confirmWrite?: (stored: LoadedMail) => boolean,
): Promise<void> {
  let loaded = await store.recall(url, create);
  for (let attempt = 1; ; attempt++) {
    if (!(await change(loaded))) {
      if (attempt > 1) return;
    } else {
      try {
        await store.save(loaded);
        return;
      } catch (error) {
        // A missing response can mean the write succeeded. Check the pod
        // directly, never a kept document or a partial offline copy.
        if (confirmWrite && uncertain(error)) {
          // Retry a broken read once. Never repeat the write on that evidence.
          const current = await store.load(url).catch((failure: unknown) => {
            if (!uncertain(failure)) throw failure;
            return store.load(url);
          });
          if (!current.spare && confirmWrite(current)) return;
        }
        if (!conflicted(error) || attempt === ATTEMPTS) throw error;
      }
    }
    loaded = await store.load(url, create);
  }
}
/** Adds messages to a folder's own list, or takes them off it, in one save. */
export function changeList(
  store: MailStore,
  root: string,
  folder: string,
  iris: Iterable<string>,
  on: boolean,
  confirm?: (changing: string[]) => Promise<string[]>,
): Promise<void> {
  const title = Object.keys(TITLES).find((key) => systemFolder(root, key) === folder);
  return changeDocument(
    store,
    documentOf(folder),
    async ({ mailbox }) => {
      let found = mailbox.findFolder(folder);
      const listed = new Set(found?.messageIris);
      const wanted = [...iris].filter((iri) => listed.has(iri) !== on);
      const changing = confirm ? await confirm(wanted) : wanted;
      if (!changing.length) return false;
      if (!found) {
        // A label that is gone stays gone.
        if (title === undefined) throw new MailError("not-found", 404);
        found = mailbox.createFolder(folder);
        found.title = TITLES[title];
      }
      for (const iri of changing) {
        if (on) found.addMessage(iri);
        else found.removeMessage(iri);
      }
      return true;
    },
    // Nothing is on the list of a folder that doesn't exist.
    title !== undefined || !on,
  );
}
/** Groups the folders each message goes on or off by folder: one list, one save. */
function byFolder(iris: readonly string[], folders: (iri: string) => Iterable<string>) {
  const groups = new Map<string, string[]>();
  for (const iri of iris)
    for (const folder of folders(iri)) {
      const group = groups.get(folder);
      if (group) group.push(iri);
      else groups.set(folder, [iri]);
    }
  return [...groups];
}
interface Plan {
  snoozedUntil?: Date | null;
  on: Set<string>;
  off: Set<string>;
  read: boolean | undefined;
}
function planFor(root: string, message: Message, change: MessageChange): Plan {
  const plan: Plan = { on: new Set(), off: new Set(), read: change.read };
  // An unsent draft stays only in Drafts: a write to it would conflict with an open Compose.
  // Taking it out of Drafts still works.
  // One that came with an import is mail like any other.
  const drafts =
    isAppDraft(root, message.value) && isUnsentDraft(root, message) && systemFolder(root, "drafts");
  if (!drafts && change.snoozedUntil !== undefined) {
    if (change.snoozedUntil && !Number.isFinite(change.snoozedUntil.getTime()))
      throw new TypeError("Invalid return time");
    plan.snoozedUntil = change.snoozedUntil;
  } else if (!drafts && change.places && !change.places.includes("inbox")) plan.snoozedUntil = null;
  if (change.places && !drafts)
    for (const place of PLACES)
      plan[change.places.includes(place) ? "on" : "off"].add(systemFolder(root, place));
  for (const [folder, on] of Object.entries(change.folders ?? {}))
    if (!drafts || folder === drafts) plan[on ? "on" : "off"].add(folder);
  return plan;
}
/** Applies the plan to the message; answers whether anything changed, and notes what it left. */
function apply(
  message: Message,
  { on, off, read, snoozedUntil }: Plan,
  at: Date,
  left: Set<string>,
): boolean {
  const folders = new Set(message.folderIris);
  const added = [...on].filter((folder) => !folders.has(folder));
  const removed = [...off].filter((folder) => folders.has(folder));
  for (const folder of added) message.folderIris.add(folder);
  for (const folder of removed) {
    message.folderIris.delete(folder);
    left.add(folder);
  }
  const marks = read !== undefined && message.isRead !== read;
  if (marks) message.setRead(read, at);
  const rescheduled =
    snoozedUntil !== undefined && message.snoozedUntil?.getTime() !== snoozedUntil?.getTime();
  if (rescheduled) message.snoozedUntil = snoozedUntil ?? undefined;
  return rescheduled || marks || added.length > 0 || removed.length > 0;
}
/**
 * Changes many messages, saving every document at most once: each message, and the list of each
 * folder they join or leave. A message is listed in its new folder before it leaves the old one:
 * an interrupted move shows it twice, never nowhere, and repeating the move finishes it. One that
 * fails doesn't stop the rest.
 */
export async function changeMessages(
  store: MailStore,
  root: string,
  changes: ReadonlyMap<string, MessageChange>,
  at: Date = new Date(),
): Promise<ChangeResult> {
  if (!Number.isFinite(at.getTime())) throw new TypeError("Invalid read date");
  const failures = new Failures();
  const each = createConcurrentMapper(REQUESTS);
  const iris = [...changes.keys()];
  const plans = new Map<string, Plan>();
  const left = new Map(iris.map((iri) => [iri, new Set<string>()]));
  const waiting = () => iris.filter((iri) => plans.has(iri) && !failures.has(iri));
  const matches = (message: Message, places: readonly Place[]) =>
    PLACES.every(
      (place) => message.folderIris.has(systemFolder(root, place)) === places.includes(place),
    );
  // Undo may reverse a move only while both its placement and return time
  // still hold. Use the same check before listing and on every save attempt.
  const stillMoved = (message: Message, { ifPlaces, ifSnoozedUntil }: MessageChange) =>
    !ifPlaces ||
    (matches(message, ifPlaces) &&
      (ifSnoozedUntil === undefined ||
        message.snoozedUntil?.getTime() === ifSnoozedUntil?.getTime()));
  const planned = (iri: string) => plans.get(iri) as Plan;
  const find = ({ mailbox }: LoadedMail, iri: string): Message => {
    const message = mailbox.findMessage(iri);
    if (!message) throw new MailError("not-found", 404);
    return message;
  };
  await each(iris, (iri) =>
    failures.during([iri], async () => {
      const change = changes.get(iri) as MessageChange;
      // Check before joining a folder, even if the other device didn't notify this tab.
      if (change.ifPlaces) store.changed(documentOf(iri));
      const message = find(await store.recall(documentOf(iri)), iri);
      if (stillMoved(message, change)) {
        plans.set(iri, planFor(root, message, change));
      } else if (change.ifPlaces && change.places && matches(message, change.places)) {
        // The original move may have added a listing but failed to save the message.
        // Keep its placement and tidy only a stray listing left by that move.
        plans.set(iri, planFor(root, message, {}));
        left.set(iri, new Set(change.ifPlaces.map((place) => systemFolder(root, place))));
      }
    }),
  );
  await each(
    byFolder(waiting(), (iri) => planned(iri).on),
    ([folder, joining]) =>
      failures.during(joining, () => changeList(store, root, folder, joining, true)),
  );
  await each(waiting(), (iri) =>
    failures.during([iri], async () => {
      const { on, off, read, snoozedUntil } = planned(iri);
      const timeOnly = !on.size && !off.size && read === undefined;
      if (timeOnly && snoozedUntil === undefined) return;
      const from = left.get(iri) as Set<string>;
      const change = changes.get(iri) as MessageChange;
      const confirmTime = (stored: LoadedMail) => {
        const current = find(stored, iri);
        return (
          inboxMember(current.folderIris) &&
          current.snoozedUntil?.getTime() === snoozedUntil?.getTime()
        );
      };
      const edit = (loaded: LoadedMail) => {
        const message = find(loaded, iri);
        from.clear();
        if (!stillMoved(message, change)) {
          // Another writer won the conditional save. Only take back our provisional
          // listings, and leave any folder the new message actually uses alone.
          plans.set(iri, planFor(root, message, {}));
          for (const folder of on) if (!message.folderIris.has(folder)) from.add(folder);
          return false;
        }
        const { ifSnoozedUntil } = change;
        if (
          !change.ifPlaces &&
          ifSnoozedUntil !== undefined &&
          (message.snoozedUntil?.getTime() !== ifSnoozedUntil?.getTime() ||
            !inboxMember(message.folderIris))
        )
          throw new MailError("conflict", 412);
        return apply(message, planned(iri), at, from);
      };
      await changeDocument(store, documentOf(iri), edit, false, timeOnly ? confirmTime : undefined);
    }),
  );
  // A later move can win while the folder itself is being saved. Recheck its membership
  // on every attempt, using a separate queue from the folder operations that await these reads.
  const recheck = createConcurrentMapper(REQUESTS);
  const confirm = (folder: string) => async (changing: string[]) => {
    const allowed = await recheck(changing, async (iri) => {
      if (!changes.get(iri)?.ifPlaces) return true;
      return !find(await store.load(documentOf(iri)), iri).folderIris.has(folder);
    });
    return changing.filter((_, index) => allowed[index]);
  };
  await each(
    byFolder(waiting(), (iri) => {
      // With nothing to take off the message, an interrupted move may still have left it listed.
      const from = left.get(iri) as Set<string>;
      return from.size ? from : planned(iri).off;
    }),
    ([folder, leaving]) =>
      failures.during(leaving, () =>
        changeList(store, root, folder, leaving, false, confirm(folder)),
      ),
  );
  return failures.of(iris);
}
/** One message, which fails with the reason itself. */
export async function changeMessage(
  store: MailStore,
  root: string,
  iri: string,
  change: MessageChange,
  at?: Date,
): Promise<void> {
  const { failed } = await changeMessages(store, root, new Map([[iri, change]]), at);
  if (failed[0]) throw failed[0].error;
}
