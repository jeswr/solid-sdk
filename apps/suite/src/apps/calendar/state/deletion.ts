// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { parseLinkHeaders } from "@jeswr/storage-capabilities";
import { wacView } from "@/lib/wac-view";
import type { CalendarDate, CalendarEvent, StoredItem } from "../lib/model";
import {
  CalendarHttpError,
  calendarIO,
  deserializeDataset,
  isEntryDocument,
  serializeDataset,
  versionEntry,
} from "../lib/model";
import { planSeriesEdit, type SeriesMode, type SeriesMutations } from "./editing";
import type { CalendarAccount } from "./repository";
import { createTrash, type Deletion, TRASH_DAYS } from "./trash";
import { undoUpdate } from "./undo-change";

interface Document {
  body: string;
  type: string;
}
/**
 * An event as it is stored, for putting back exactly: the model leaves out what it cannot show
 * (a Place with its own address, say), and an event may have access rules of its own.
 */
interface StoredCopy {
  document: Document;
  /** The event's own access rules, and where they are kept; undefined when it has none. */
  rules: (Document & { url: string }) | undefined;
}
async function read(send: typeof globalThis.fetch, url: string): Promise<Document | undefined> {
  const response = await send(url, {
    headers: { Accept: "text/turtle", "Cache-Control": "no-cache" },
  });
  if (response.status === 404 || response.status === 410) return undefined;
  if (!response.ok) throw new CalendarHttpError(response.status, null);
  return {
    body: await response.text(),
    type: response.headers.get("content-type") ?? "text/turtle",
  };
}
/** Only when the pod says so: without an answer it isn't known. */
const isDeleted = (account: CalendarAccount, url: string) =>
  read(transport(account), url).then(
    (document) => !document,
    () => false,
  );
/** Access rules are seen as every sharing screen sees them, whatever the pod keeps them in. */
function transport(account: CalendarAccount) {
  return createPodScopedFetch(account.storageUrl, {
    fetch: wacView(account.fetch, account.storageUrl),
  });
}
async function storedCopy(account: CalendarAccount, url: string): Promise<StoredCopy> {
  const send = transport(account);
  const head = await send(url, { method: "HEAD", headers: { "Cache-Control": "no-cache" } });
  if (!head.ok) throw new CalendarHttpError(head.status, null);
  const [link, ...more] = parseLinkHeaders(head.headers.get("link"), url, {
    onOverflow: "throw",
  }).filter(({ rel }) => rel.includes("acl"));
  if (!link || more.length) throw new Error("The event's access rules could not be found");
  const [document, rules] = await Promise.all([read(send, url), read(send, link.target)]);
  if (!document) throw new CalendarHttpError(404, null);
  return { document, rules: rules && { ...rules, url: link.target } };
}
async function put(
  send: typeof globalThis.fetch,
  url: string,
  { body, type }: Document,
  condition: Record<string, string>,
): Promise<string | null> {
  const response = await send(url, {
    method: "PUT",
    redirect: "error",
    headers: { "Content-Type": type, ...condition },
    body,
  });
  if (!response.ok) throw new CalendarHttpError(response.status, response.headers.get("etag"));
  return response.headers.get("etag");
}
const NEW = { "If-None-Match": "*" };
/**
 * An event with access rules of its own comes back empty first: what it says is only written
 * once its rules are in place, so nobody sees more of it than they could before.
 */
async function putBack(account: CalendarAccount, url: string, copy: StoredCopy): Promise<void> {
  const send = transport(account);
  const { rules } = copy;
  let { document } = copy;
  if (isEntryDocument(url)) {
    const dataset = await deserializeDataset(document.body, url);
    versionEntry(url, dataset);
    document = { type: "text/turtle", body: await serializeDataset(dataset) };
  }
  if (!rules) {
    await put(send, url, document, NEW);
    return;
  }
  const etag =
    (await put(send, url, { body: "", type: document.type }, NEW)) ??
    (await send(url, { method: "HEAD" })).headers.get("etag");
  // Without a version to name, which a pod always gives, nothing more is written.
  const same = { "If-Match": String(etag) };
  try {
    await put(send, rules.url, rules, NEW);
    if (!(await read(send, rules.url))) throw new Error("The event's access was not restored");
    await put(send, url, document, same);
  } catch (error) {
    await send(url, { method: "DELETE", redirect: "error", headers: same }).catch(() => undefined);
    throw error;
  }
}

/**
 * Deletes an event, or part of a series, and returns what brings it back, with the access it
 * had. That is undefined when that access can't be known, so can't be given back: `noUndo` says
 * why. Works offline too: the deletion then waits in the outbox like any other change, and
 * bringing the event back takes it out again.
 */
export async function deleteEvent(
  /** What reads and writes the calendar that holds the event. */
  account: CalendarAccount,
  mutations: Pick<
    SeriesMutations,
    "resolve" | "create" | "update" | "delete" | "withdrawal" | "written"
  >,
  source: StoredItem<CalendarEvent>,
  occurrence: CalendarDate,
  mode: SeriesMode,
  zone: string,
  {
    shared = false,
    keep,
  }: {
    /** In another person's calendar only its owner may know who could see the event. */
    shared?: boolean;
    /** Where in Trash an event that goes altogether is copied to first (`trash.ts`). */
    keep?: string;
  } = {},
): Promise<(() => Promise<void>) | undefined> {
  const { url, data } = source;
  const { original } = planSeriesEdit(data, occurrence, null, mode, zone);
  const etag = await mutations.resolve(url, source.etag, false);
  if (original) {
    await mutations.update(url, original, etag);
    const { loadEvent } = calendarIO(account.fetch, account.storageUrl);
    return undoUpdate({ mutations, load: loadEvent, url, before: data, written: original });
  }
  // Still waiting to be created: it never had any access.
  if (!etag) {
    await mutations.delete(url, etag);
    return () => mutations.create(url, data);
  }
  const copy = shared ? undefined : await storedCopy(account, url).catch(() => undefined);
  if (keep) await mutations.delete(url, etag, false, false, keep);
  else await mutations.delete(url, etag);
  const withdraw = mutations.withdrawal?.(url);
  if (!copy && !withdraw) return undefined;
  return async () => {
    // The connection went after the event was read: its deletion may still be waiting. It may
    // also have been carried out, with only the answer lost.
    if (withdraw?.() && !(await isDeleted(account, url))) return;
    if (!copy) throw new Error("The event is already deleted");
    await putBack(account, url, copy);
  };
}
/** An invitation taken out by Events goes through the same private Trash and Undo as Calendar.
 * This is a foreground, conditional deletion. It never waits in Calendar's offline queue. */
export async function deleteEntry(
  account: CalendarAccount,
  url: string,
  etag: string,
): Promise<Deletion> {
  const trash = createTrash(account);
  const io = calendarIO(account.fetch, account.storageUrl);
  return trash.deleting(async (keep) => {
    const copy = await storedCopy(account, url).catch(() => undefined);
    await trash.removing({ kind: "delete", url, etag, keep }, () => io.removeEvent(url, etag));
    return copy && (() => putBack(account, url, copy));
  });
}

/** What the message with Undo says. */
export const deletedText = ({ name, recurrence }: CalendarEvent, mode: SeriesMode) =>
  `Deleted '${name}'${recurrence && mode !== "this" ? " and its repeats" : ""}`;
const NO_UNDO = "It can't be brought back, because your pod didn't say who could see it.";
const NOT_KEPT = "It isn't in Trash, because your pod couldn't keep a private copy there.";
/** Said when a deletion that waited was sent, and its event couldn't be kept. */
export const notKeptLater = (name: string | undefined) =>
  `${name ? `'${name}', which you deleted,` : "An event you deleted"} isn't in Trash, because your pod couldn't keep a private copy there.`;
/** What else the message says; nothing when Undo and Trash both have the event. */
export function deletionNote({ undo, kept }: Pick<Deletion, "undo" | "kept">): string | undefined {
  if (undo) return kept === false ? NOT_KEPT : undefined;
  return kept ? `You can restore it from Trash for ${TRASH_DAYS} days.` : NO_UNDO;
}
