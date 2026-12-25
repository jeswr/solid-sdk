// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5

import { RdfFetchError } from "@jeswr/fetch-rdf";
import type { ContactsModel } from "../lib/model/book";
import { registerAddressBook } from "../lib/model/discovery";
import {
  absentOr,
  discardCreated,
  ensureCreated,
  ensureDeleted,
  ensurePerson,
  ensureReplaced,
  membership,
  openDocument,
  personLink,
  type SavedDocument,
  saveDocument,
} from "../lib/model/intent";
import { ContactsWriteError, PartialWriteError } from "../lib/model/transport";
import { trashContainer, trashDocument } from "../lib/model/trash";
import type { Intent, IntentJournal, MergeDuplicate } from "./journal";
import { ensureBook, ensurePrivateIndex } from "./recovery";

export interface DeleteToken {
  person: SavedDocument;
  labels: string[];
  /** The trash document holding the contact; absent for records journaled before trash. */
  trash?: string;
}
export class IntentConflictError extends ContactsWriteError {
  constructor(cause: ContactsWriteError) {
    super(cause.status, cause.url, cause.etag);
    this.name = "IntentConflictError";
    this.message =
      "Contacts changed elsewhere, so an unfinished operation was stopped. Existing contacts and any created copies were kept; you may see duplicates.";
    this.cause = cause;
  }
}
/** What a failure was caused by, past the reports of what was saved before it. */
export function rootCause(error: unknown): unknown {
  let cause = error;
  while (cause instanceof PartialWriteError) cause = cause.cause;
  return cause;
}
const MAY_PASS = [401, 408, 409, 412, 429];
/**
 * Why a write can't succeed however often it is tried, or undefined when it may: the pod answered
 * with a refusal that lasts, its storage is full, or the document is over its size limit.
 */
export function refusalReason(error: unknown): string | undefined {
  const cause = rootCause(error);
  if (cause instanceof RangeError) return "it is more than your address book can hold.";
  if (!(cause instanceof ContactsWriteError || cause instanceof RdfFetchError)) return undefined;
  const { status } = cause;
  if (status === 507) return "your storage is full.";
  if (status === undefined || status < 400 || status >= 500 || MAY_PASS.includes(status))
    return undefined;
  return status === 403
    ? "you don't have permission to change this address book."
    : "your storage refused it.";
}
/** The person an operation is about, or the address book itself. */
export async function intentName(intent: Intent): Promise<string> {
  const name = intent.person && (await openDocument(intent.person)).data.name;
  return name ? `“${name}”` : "Your address book";
}
const REFUSED: Record<Intent["kind"], string> = {
  book: "wasn't created",
  create: "wasn't added",
  delete: "wasn't deleted",
  merge: "wasn't merged",
  migrate: "wasn't moved",
  restore: "wasn't restored",
};
/** An operation was refused for good before any of it was saved, so it is not tried again. */
export class IntentRefusedError extends Error {
  /** Why, as a sentence of its own. */
  readonly reason: string;
  constructor(name: string, kind: Intent["kind"], reason: string, cause: unknown) {
    super(`${name} ${REFUSED[kind]}: ${reason}`, { cause });
    this.reason = reason.charAt(0).toUpperCase() + reason.slice(1);
    this.name = "IntentRefusedError";
  }
}
export function newIntent(
  kind: Intent["kind"],
  bookUrl: string,
  destination: string,
  details: Partial<
    Pick<
      Intent,
      "person" | "source" | "trash" | "labels" | "destinations" | "duplicates" | "selection"
    >
  > = {},
): Intent {
  return {
    id: crypto.randomUUID(),
    kind,
    bookUrl,
    destination,
    destinations: [destination],
    startedAt: new Date().toISOString(),
    completed: [],
    repairs: [],
    labels: [],
    phase: "forward",
    ...details,
  };
}

/** All multi-document operations use the same durable checkpoint/replay lifecycle. */
export class IntentRunner {
  constructor(
    private model: ContactsModel,
    private webId: string,
    private deleted: (token: DeleteToken) => void,
  ) {}
  async run(journal: IntentJournal, intent: Intent): Promise<void> {
    try {
      await this.replay(journal, intent);
    } catch (error) {
      const cause = rootCause(error);
      const reason = refusalReason(cause);
      if (reason && !intent.completed.length && !intent.repairs.length) {
        journal.remove(intent);
        throw new IntentRefusedError(await intentName(intent), intent.kind, reason, cause);
      }
      if (!(cause instanceof ContactsWriteError && cause.status === 412)) throw error;
      if (intent.kind === "delete" && intent.phase === "reconcile") {
        // Try the existing non-destructive repair once. A conflicting repair must not block loading.
        try {
          await this.replay(journal, intent);
        } catch {
          // Keep the surviving document even when its links cannot safely be repaired.
        }
      }
      if (intent.kind === "merge") {
        try {
          await this.relinkDuplicates(intent);
        } catch {
          // As above: a surviving duplicate document is never deleted after a conflict.
        }
      }
      // Never clean up a created destination or retry a stale source DELETE after a conflict.
      journal.remove(intent);
      throw new IntentConflictError(cause);
    }
  }
  /** A conflicting merge stops before deleting a duplicate; restore links it already lost. */
  private async relinkDuplicates(intent: Intent): Promise<void> {
    // A failing step is still recorded as attempting: its effect may have landed.
    const touched = new Set([...intent.completed, intent.attempting]);
    for (const duplicate of intent.duplicates as MergeDuplicate[]) {
      const url = duplicate.person.url;
      const surviving = await absentOr(() => this.model.loadContact(url));
      if (!surviving) continue;
      if (touched.has(`unlink:${url}`))
        await personLink(this.model, intent.bookUrl, surviving, true);
      for (const label of duplicate.labels) {
        if (touched.has(`remove:${url}:${label}`))
          await membership(this.model, intent.bookUrl, label, `${url}#this`, true);
      }
      // The contact survives, so the copy we may have put in the trash must not.
      if (touched.has(`trash:${url}`))
        await discardCreated(this.model, duplicate.trash as SavedDocument);
    }
  }
  /** The trash copies a merge makes, kept in its record so a replay adopts the same documents. */
  private async planTrash(journal: IntentJournal, intent: Intent): Promise<void> {
    const duplicates = intent.duplicates as MergeDuplicate[];
    if (duplicates.every((duplicate) => duplicate.trash)) return;
    for (const duplicate of duplicates) {
      const url = new URL(`${crypto.randomUUID()}.ttl`, trashContainer(intent.bookUrl)).href;
      const dataset = trashDocument(url, await openDocument(duplicate.person), {
        deletedAt: new Date(),
        labels: duplicate.labels.map((label) => `${label}#this`),
        deletedBy: this.webId,
      });
      duplicate.trash = await saveDocument({ url, etag: null, dataset });
    }
    journal.put(intent);
  }
  private async replay(journal: IntentJournal, intent: Intent): Promise<void> {
    const checkpoint = (step: string) => {
      if (!intent.completed.includes(step)) intent.completed.push(step);
      if (/^https?:/.test(step) && !intent.destinations.includes(step))
        intent.destinations.push(step);
      delete intent.attempting;
      journal.put(intent);
    };
    const step = async (name: string, work: () => Promise<unknown>) => {
      if (intent.completed.includes(name)) return;
      intent.attempting = name;
      journal.put(intent); // Also covers an acknowledged effect whose response is lost.
      await work();
      checkpoint(name);
    };
    try {
      if (!intent.completed.includes("done")) {
        if (intent.kind === "book") {
          await step("book", async () => {
            if (!(await absentOr(() => this.model.loadAddressBook(intent.bookUrl))))
              await ensureBook(this.model, this.webId, checkpoint);
          });
          // Re-read the pointers even if bootstrapping was confirmed before a reload.
          for (let attempt = 1; ; attempt++) {
            try {
              const index = await ensurePrivateIndex(this.model, this.webId, checkpoint);
              intent.destination = index;
              journal.put(intent);
              await step("registration", () =>
                registerAddressBook(this.model, index, checkpoint, intent.bookUrl),
              );
              break;
            } catch (error) {
              const cause = rootCause(error);
              // An index that must not be written to leaves the address book working but unlisted.
              if (cause instanceof ContactsWriteError && cause.status === 403) break;
              // Every app adds itself to the same few documents, on a new pod often at this very
              // moment. Read again, and add to what is there now.
              if (!(cause instanceof ContactsWriteError && cause.status === 412) || attempt === 3)
                throw error;
            }
          }
        } else {
          const saved = intent.person as SavedDocument;
          const person = await openDocument(saved);
          const id = `${saved.url}#this`;
          if (intent.kind === "delete") {
            if (intent.phase === "reconcile") {
              const surviving = await absentOr(() => this.model.loadContact(saved.url));
              intent.phase = surviving ? "rollback" : "forward";
              intent.repairs = [...intent.completed];
              if (intent.attempting) intent.repairs.push(intent.attempting);
              journal.put(intent);
            }
            if (intent.phase === "rollback") {
              const surviving = await absentOr(() => this.model.loadContact(saved.url));
              if (surviving) {
                // Only repair removals we performed or may have performed. Merge current RDF.
                const removed = new Set(intent.repairs);
                if (removed.has("index"))
                  await step("repair:index", () =>
                    personLink(this.model, intent.bookUrl, surviving, true),
                  );
                for (const label of intent.labels) {
                  if (removed.has(label))
                    await step(`repair:${label}`, () =>
                      membership(this.model, intent.bookUrl, label, id, true),
                    );
                }
                // The contact survives, so the copy we may have put in the trash must not.
                const trash = intent.trash;
                if (trash && removed.has("trash"))
                  await step("repair:trash", () => discardCreated(this.model, trash));
                checkpoint("rolled-back");
              } else {
                // A DELETE can finish after a failed response and the first reconciliation.
                intent.phase = "forward";
                journal.put(intent);
              }
            }
            if (intent.phase === "forward") {
              // Copy first: nothing is unlinked until the contact is safely in the trash.
              const trash = intent.trash;
              if (trash) await step("trash", () => ensureCreated(this.model, trash));
              for (const label of intent.labels)
                await step(label, () => membership(this.model, intent.bookUrl, label, id, false));
              await step("index", () => personLink(this.model, intent.bookUrl, person, false));
              await step("delete", () => ensureDeleted(this.model, saved));
            }
          } else if (intent.kind === "merge") {
            // Copy first: nothing changes until every duplicate is safely in the trash. Then the
            // merged primary, its labels, and each duplicate's labels, index and RDF.
            await this.planTrash(journal, intent);
            for (const { person: copy, trash } of intent.duplicates as MergeDuplicate[])
              if (!intent.completed.includes(`delete:${copy.url}`))
                await step(`trash:${copy.url}`, () =>
                  ensureCreated(this.model, trash as SavedDocument),
                );
            await step("person", () => ensureReplaced(this.model, saved));
            await step("index", () => personLink(this.model, intent.bookUrl, person, true));
            for (const label of intent.labels)
              await step(`add:${label}`, () =>
                membership(this.model, intent.bookUrl, label, id, true),
              );
            for (const duplicate of intent.duplicates as MergeDuplicate[]) {
              const url = duplicate.person.url;
              for (const label of duplicate.labels)
                await step(`remove:${url}:${label}`, () =>
                  membership(this.model, intent.bookUrl, label, `${url}#this`, false),
                );
              await step(`unlink:${url}`, async () =>
                personLink(this.model, intent.bookUrl, await openDocument(duplicate.person), false),
              );
              await step(`delete:${url}`, () => ensureDeleted(this.model, duplicate.person));
            }
          } else {
            // A discarded add whose person write may not have landed: finish it only if it did.
            if (
              intent.abandoned &&
              !intent.completed.length &&
              !(await absentOr(() => this.model.loadContact(saved.url)))
            ) {
              journal.remove(intent);
              return;
            }
            await step("person", () => ensurePerson(this.model, saved));
            const current = await this.model.loadContact(saved.url);
            await step("index", () => personLink(this.model, intent.bookUrl, current, true));
            for (const label of intent.labels)
              await step(label, () => membership(this.model, intent.bookUrl, label, id, true));
            // A migration's flat original, or the trash document a restore came from, goes last.
            const source = intent.source;
            if (source) await step("source", () => ensureDeleted(this.model, source));
          }
        }
        checkpoint("done");
      }
      if (intent.kind === "delete" && !intent.completed.includes("rolled-back"))
        this.deleted({
          person: intent.person as SavedDocument,
          labels: intent.labels,
          ...(intent.trash ? { trash: intent.trash.url } : {}),
        });
      journal.remove(intent);
    } catch (error) {
      if (error instanceof PartialWriteError) {
        // Include confirmed transport steps even when the enclosing stage did not finish.
        intent.completed = [...new Set([...intent.completed, ...error.completed])];
      }
      if (intent.kind === "delete" && intent.phase === "forward") intent.phase = "reconcile";
      journal.put(intent);
      throw error;
    }
  }
}
