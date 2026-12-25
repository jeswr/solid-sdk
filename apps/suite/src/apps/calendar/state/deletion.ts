// AUTHORED-BY Claude Opus 5.6
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { parseLinkHeaders } from "@jeswr/storage-capabilities";
import { wacView } from "@/lib/wac-view";
import type { CalendarDate, CalendarEvent, StoredItem } from "../lib/model";
import { CalendarHttpError, calendarIO } from "../lib/model";
import { planSeriesEdit, type SeriesMode, type SeriesMutations } from "./editing";
import type { CalendarAccount } from "./repository";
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
  const { document, rules } = copy;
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
  /** In another person's calendar only its owner may know who could see the event. */
  { shared = false }: { shared?: boolean } = {},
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
  await mutations.delete(url, etag);
  if (copy) return () => putBack(account, url, copy);
  const withdraw = mutations.withdrawal?.(url);
  return (
    withdraw &&
    (async () => {
      if (!withdraw()) throw new Error("The event is already deleted");
    })
  );
}
/** What the message with Undo says. */
export const deletedText = ({ name, recurrence }: CalendarEvent, mode: SeriesMode) =>
  `Deleted '${name}'${recurrence && mode !== "this" ? " and its repeats" : ""}`;
/** Why a deletion can't be undone, said with it. */
export const noUndo = "It can't be brought back, because your pod didn't say who could see it.";
