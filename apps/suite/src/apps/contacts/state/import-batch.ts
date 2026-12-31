// AUTHORED-BY Claude Opus 5.6
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { Contact } from "@jeswr/solid-task-model/contacts";
import { DataFactory } from "n3";
import type { AddressBookData } from "../lib/model";
import type { ContactsModel } from "../lib/model/book";
import {
  absentOr,
  discardCreated,
  ensurePerson,
  openDocument,
  type SavedDocument,
  saveDocument,
} from "../lib/model/intent";
import { removePhoto, storePhoto } from "../lib/model/photo";
import {
  ContactsWriteError,
  retryConflicts,
  rootCause,
  type Snapshot,
} from "../lib/model/transport";
import { IntentRefusedError, intentName, newIntent, refusalReason } from "./intents";
import type { Intent, IntentJournal } from "./journal";

/** The most contacts written before the people index lists them. */
export const BATCH_SIZE = 64;
/** The most text one batch may hold: its record has to fit in the browser's storage. */
export const BATCH_CHARS = 400_000;
/** How many contacts are written at the same time. */
const PARALLEL_WRITES = 8;
/** How long a pod that asked for fewer requests is left alone. */
const BUSY_PAUSE = 1_000;

/**
 * Batches of growing size: one contact, one, two, four and so on. A pod that refuses them says so
 * before many were sent, and progress shows from the start.
 */
export function* batches<T>(items: readonly T[], sizeOf: (item: T) => number): Generator<T[]> {
  let start = 0;
  while (start < items.length) {
    const most = Math.min(BATCH_SIZE, Math.max(1, start));
    let end = start;
    let size = 0;
    do size += sizeOf(items[end++] as T);
    while (
      end < items.length &&
      end - start < most &&
      size + sizeOf(items[end] as T) <= BATCH_CHARS
    );
    yield items.slice(start, end);
    start = end;
  }
}

const statusOf = (error: unknown) => {
  const cause = rootCause(error);
  return cause instanceof ContactsWriteError || cause instanceof RdfFetchError
    ? cause.status
    : undefined;
};
/** Whether trying again can't help. An address in use by something else (412) stays in use. */
const isLasting = (error: unknown) => refusalReason(error) !== undefined || statusOf(error) === 412;

/** The contact's document once its picture is stored, or without the picture if it can't be. */
async function withPhoto(
  model: ContactsModel,
  intent: Intent,
  saved: SavedDocument,
  photos: ReadonlyMap<string, Blob> | undefined,
): Promise<SavedDocument> {
  const url = intent.photos?.[saved.url];
  if (!url) return saved;
  const { fetch } = model.transport;
  const photo = photos?.get(saved.url);
  try {
    if (photo) await storePhoto(fetch, url, photo);
    else {
      // The picture was only in the page that began this import.
      const { ok, status } = await fetch(url, { method: "HEAD" });
      if (!ok) throw new ContactsWriteError(status, url, null);
    }
    return saved;
  } catch (error) {
    // Stored by an earlier try whose answer was lost.
    if (photo && statusOf(error) === 412) return saved;
    if (!isLasting(error)) throw error;
  }
  delete intent.photos?.[saved.url];
  const { dataset } = await openDocument(saved);
  new Contact(`${saved.url}#this`, dataset, DataFactory).photo = undefined;
  return saveDocument({ ...saved, dataset });
}

/** Write a new contact's document, adopting the one an earlier try of the same import left. */
async function writePerson(model: ContactsModel, saved: SavedDocument) {
  const { dataset } = await openDocument(saved);
  try {
    await model.transport.commit([{ url: saved.url, dataset, etag: null }]);
  } catch (error) {
    if (statusOf(error) !== 412) throw error;
    await ensurePerson(model, saved);
  }
}

/** Take back contacts that can't be listed. Anything changed since it was written is kept. */
async function undo(model: ContactsModel, journal: IntentJournal, intent: Intent) {
  for (const saved of intent.people as SavedDocument[]) {
    await discardCreated(model, saved);
    await removePhoto(model.transport.fetch, intent.bookUrl, intent.photos?.[saved.url]);
  }
  journal.remove(intent);
}

export interface BatchResult {
  /** Why each contact that isn't saved wasn't, by document. */
  failures: Map<string, unknown>;
  /** The contacts saved without their picture. */
  withoutPhoto: Set<string>;
}

/** What the call that makes a record has, and a replay doesn't. */
interface Fresh {
  /** The address book, just read. */
  book: Snapshot<AddressBookData>;
  /** The pictures to store, by document. */
  photos: ReadonlyMap<string, Blob>;
}

/** Write the contacts' documents. Returns the record of the ones that are there to be listed. */
async function writePeople(
  model: ContactsModel,
  journal: IntentJournal,
  intent: Intent,
  { failures, withoutPhoto }: BatchResult,
  fresh: Fresh | undefined,
): Promise<Intent> {
  const people = intent.people as SavedDocument[];
  let unreachable: unknown;
  const write = async (index: number) => {
    const before = people[index] as SavedDocument;
    failures.delete(before.url);
    try {
      // Out of reach: the rest would only fail the same way.
      if (unreachable !== undefined) throw unreachable;
      const saved = await withPhoto(model, intent, before, fresh?.photos);
      people[index] = saved;
      if (saved !== before) withoutPhoto.add(saved.url);
      await writePerson(model, saved);
    } catch (error) {
      failures.set(before.url, error);
      if (statusOf(error) === undefined && !isLasting(error)) unreachable = error;
    }
  };
  let next = 0;
  await Promise.all(
    Array.from({ length: PARALLEL_WRITES }, async () => {
      while (next < people.length) await write(next++);
    }),
  );
  // Several writes at once may be more than a pod allows: those go again, one after another.
  const isBusy = ({ url }: SavedDocument) => [429, 503].includes(statusOf(failures.get(url)) ?? 0);
  // (A replay has a later load to come.)
  const busy = fresh ? people.flatMap((saved, index) => (isBusy(saved) ? [index] : [])) : [];
  if (busy.length) await new Promise((resolve) => setTimeout(resolve, BUSY_PAUSE));
  for (const index of busy) {
    await write(index);
    if (isBusy(people[index] as SavedDocument)) break;
  }
  const waiting: SavedDocument[] = [];
  const landed: SavedDocument[] = [];
  for (const saved of people) {
    const error = failures.get(saved.url);
    if (error === undefined) landed.push(saved);
    else if (!isLasting(error)) waiting.push(saved);
    else
      await removePhoto(model.transport.fetch, intent.bookUrl, intent.photos?.[saved.url]).catch(
        () => {},
      );
  }
  // Those that wait keep this record, and the ones that were written get one of their own.
  let listing = intent;
  if (waiting.length)
    listing = newIntent("import", intent.bookUrl, intent.bookUrl, {
      ...(intent.photos ? { photos: intent.photos } : {}),
    });
  listing.people = landed;
  listing.completed = ["people"];
  if (landed.length) journal.put(listing);
  else journal.remove(listing);
  if (waiting.length) {
    intent.people = waiting;
    journal.put(intent);
  }
  return listing;
}

/**
 * Add the contacts of an "import" record: their documents several at a time, then one write of
 * the people index for all of them.
 *
 * What was refused for good leaves nothing behind. What may still succeed stays recorded, for the
 * next load to finish or undo. A replay doesn't have the pictures (`fresh`), so it leaves out any
 * that had not been stored yet.
 */
export async function addPeople(
  model: ContactsModel,
  journal: IntentJournal,
  intent: Intent,
  fresh?: Fresh,
): Promise<BatchResult> {
  const result: BatchResult = { failures: new Map(), withoutPhoto: new Set() };
  if (intent.phase === "rollback") {
    await undo(model, journal, intent);
    return result;
  }
  const book = fresh?.book ?? (await model.loadAddressBook(intent.bookUrl));
  const listing = intent.completed.includes("people")
    ? intent
    : await writePeople(model, journal, intent, result, fresh);
  // Found again by a later load, one may have been edited or deleted since.
  const open = (saved: SavedDocument) =>
    fresh ? openDocument(saved) : absentOr(() => model.loadContact(saved.url));
  const landed = listing.people as SavedDocument[];
  if (!landed.length) return result;
  try {
    const found = await Promise.all(landed.map(open));
    const entries = found.flatMap((person) =>
      person ? [{ url: person.url, name: person.data.name }] : [],
    );
    await model.addIndexEntries(book, entries);
    if (book.url.endsWith("/index.ttl")) {
      // A later group failure must never roll back a card the people index already lists.
      if (!listing.completed.includes("index")) {
        listing.completed.push("index");
        journal.put(listing);
      }
      await retryConflicts(async () =>
        model.transport.commit(await model.planListing(book, entries)),
      );
    }
    journal.remove(listing);
  } catch (error) {
    for (const { url } of landed) result.failures.set(url, error);
    if (refusalReason(error) && !listing.completed.includes("index")) {
      listing.phase = "rollback";
      journal.put(listing);
      // Left for the next load when it can't be undone now either.
      await undo(model, journal, listing).catch(() => {});
    }
  }
  return result;
}

/** Finish or undo what an earlier page, tab or failure left of an import. */
export async function resumePeople(
  model: ContactsModel,
  journal: IntentJournal,
  intent: Intent,
): Promise<void> {
  const people = intent.people as SavedDocument[];
  const { failures } = await addPeople(model, journal, intent);
  for (const error of failures.values()) if (!isLasting(error)) throw error;
  const refused = people.filter(({ url }) => failures.has(url));
  const [first] = refused;
  if (!first) return;
  const cause = failures.get(first.url);
  throw new IntentRefusedError(
    await intentName({ ...intent, people: refused }),
    "import",
    refusalReason(cause) ?? "its place in your address book is taken.",
    cause,
  );
}
