// AUTHORED-BY Claude Opus 5.6
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import type { CalendarDate, CalendarEvent, StoredItem } from "../lib/model";
import { CalendarHttpError } from "../lib/model";
import { planSeriesEdit, type SeriesMode, type SeriesMutations } from "./editing";
import type { CalendarAccount } from "./repository";

/**
 * The stored document as it is, for putting back exactly: the model leaves out what it cannot
 * show (a Place with its own address, say). Undefined when it cannot be read now (offline).
 */
async function storedCopy(
  account: CalendarAccount,
  url: string,
): Promise<{ body: string; type: string } | undefined> {
  try {
    const response = await createPodScopedFetch(account.storageUrl, { fetch: account.fetch })(url, {
      headers: { Accept: "text/turtle", "Cache-Control": "no-cache" },
    });
    if (!response.ok) return undefined;
    return {
      body: await response.text(),
      type: response.headers.get("content-type") ?? "text/turtle",
    };
  } catch {
    return undefined;
  }
}
async function putBack(
  account: CalendarAccount,
  url: string,
  copy: { body: string; type: string },
): Promise<void> {
  const response = await createPodScopedFetch(account.storageUrl, { fetch: account.fetch })(url, {
    method: "PUT",
    redirect: "error",
    headers: { "Content-Type": copy.type, "If-None-Match": "*" },
    body: copy.body,
  });
  if (!response.ok) throw new CalendarHttpError(response.status, response.headers.get("etag"));
}

/**
 * Deletes an event, or part of a series, and returns what brings it back. Works offline too:
 * the deletion, and its undoing, then wait in the outbox like any other change.
 */
export async function deleteEvent(
  account: CalendarAccount,
  mutations: Pick<SeriesMutations, "resolve" | "create" | "update" | "delete">,
  source: StoredItem<CalendarEvent>,
  occurrence: CalendarDate,
  mode: SeriesMode,
  zone: string,
): Promise<() => Promise<void>> {
  const { url, data } = source;
  const { original } = planSeriesEdit(data, occurrence, null, mode, zone);
  const etag = await mutations.resolve(url, source.etag, false);
  if (original) {
    await mutations.update(url, original, etag);
    return async () =>
      mutations.update(url, data, await mutations.resolve(url, source.etag, false));
  }
  const copy = await storedCopy(account, url);
  await mutations.delete(url, etag);
  return () => (copy ? putBack(account, url, copy) : mutations.create(url, data));
}
/** What the message with Undo says. */
export const deletedText = ({ name, recurrence }: CalendarEvent, mode: SeriesMode) =>
  `Deleted '${name}'${recurrence && mode !== "this" ? " and its repeats" : ""}`;
