// AUTHORED-BY Claude Opus 5.6
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { ModelNode } from "@jeswr/solid-scheduling/events";
import { NS } from "@jeswr/suite-vocab";
import { DataFactory } from "n3";
import { createConcurrentMapper } from "@/lib/parallel";
import { ensureTypeRegistrations } from "../../docs/lib/model/type-index";
import { CalendarHttpError, calendarIO } from "../lib/model";
import { type CalendarAccount, calendarFetch } from "./repository";
import type { CalendarInfo } from "./view";

type Own = Pick<CalendarInfo, "url" | "container">;
const gone = (status: number | undefined) => status === 404 || status === 410;
const statusOf = (error: unknown) => (error as { status?: number }).status;
const DELETES_AT_ONCE = 6;

/** Changes a calendar's name and colour; whatever else its document says stays. */
export async function updateCalendar(
  account: CalendarAccount,
  { url }: Pick<CalendarInfo, "url">,
  { title, colour }: { title: string; colour: string },
): Promise<void> {
  const name = title.trim();
  if (!name) throw new TypeError("A calendar needs a name");
  await calendarIO(account.fetch, account.storageUrl).editDocument(url, (dataset) => {
    const calendar = new ModelNode(`${url}#it`, dataset, DataFactory);
    calendar.setText(`${NS.DCT}title`, name);
    calendar.setText(`${NS.SCHEMA}color`, colour);
    return true;
  });
}

/** The addresses of a calendar's events; one made without a folder has none. */
export async function calendarEvents(
  account: CalendarAccount,
  { container }: Pick<CalendarInfo, "container">,
): Promise<string[]> {
  try {
    return await calendarIO(account.fetch, account.storageUrl).listResources(container);
  } catch (error) {
    if (gone(statusOf(error))) return [];
    throw error;
  }
}

/** Thrown when some events are still there, and so the calendar too. */
export class CalendarNotEmptyError extends Error {
  constructor(readonly left: number) {
    super(
      `${left} ${left === 1 ? "event" : "events"} couldn't be deleted, so the calendar is still here. Please try again.`,
    );
    this.name = "CalendarNotEmptyError";
  }
}

/**
 * Deletes one of the person's own calendars: its events, then their folder, then the calendar's
 * document and its entry in their index. The calendar stays on the list until all its events are
 * gone, so stopping half way leaves nothing behind that can't be seen, and trying again goes on.
 */
export async function deleteCalendar(account: CalendarAccount, calendar: Own): Promise<void> {
  const { url, container } = calendar;
  const io = calendarIO(account.fetch, account.storageUrl);
  const send = createPodScopedFetch(account.storageUrl, { fetch: account.fetch });
  const remove = async (target: string) => {
    const response = await send(target, { method: "DELETE", redirect: "error" });
    if (!response.ok && !gone(response.status)) throw new CalendarHttpError(response.status, null);
  };
  const events = await calendarEvents(account, calendar);
  const results = await createConcurrentMapper(DELETES_AT_ONCE)(events, (event) =>
    remove(event).then(
      () => 0,
      () => 1,
    ),
  );
  const left = results.reduce<number>((sum, failed) => sum + failed, 0);
  if (left) throw new CalendarNotEmptyError(left);
  await remove(container);
  await remove(url);
  const { indexUrl } = await ensureTypeRegistrations({
    webId: account.webId,
    podRoot: account.storageUrl,
    registrations: [],
    fetchImpl: calendarFetch(account),
  });
  await io.editDocument(indexUrl, (dataset) => {
    const entries = [
      ...dataset.match(
        null,
        DataFactory.namedNode(`${NS.RDF}type`),
        DataFactory.namedNode(`${NS.SOLID}TypeRegistration`),
      ),
    ]
      .map(({ subject }) => new ModelNode(subject, dataset, DataFactory))
      .filter(
        (node) =>
          node.iri(`${NS.SOLID}instance`) === `${url}#it` ||
          node.iri(`${NS.SOLID}instanceContainer`) === container,
      );
    for (const node of entries)
      for (const quad of [...dataset.match(node as never)]) dataset.delete(quad);
    return entries.length > 0;
  });
}
