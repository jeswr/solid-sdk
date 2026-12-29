// AUTHORED-BY Claude Opus 5.6
import { fetchRdf, RdfFetchError } from "@jeswr/fetch-rdf";
import { createPodScopedFetch, podScopedUrl } from "@jeswr/guarded-fetch";
import {
  type CalendarDate,
  type CalendarEvent,
  EventDoc,
  expandEvent,
  fromWallClock,
  type RecurrenceRule,
  readEvent,
  type StoredItem,
} from "@jeswr/solid-scheduling/events";
import { NS } from "@jeswr/suite-vocab";
import type { DatasetCore } from "@rdfjs/types";
import { DatasetWrapper, LiteralAs, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { calendarIO } from "../lib/model/io";
import type { CalendarAccount, CalendarWarning } from "./repository";
import { type CalendarInfo, calendarColour } from "./view";

/**
 * Calendars imported from Google. An import keeps all the events of a calendar in one document
 * and replaces it the next time it runs, so these are shown but never changed here.
 */

/** The class imports register their events under and give them. */
export const IMPORTED_EVENT_CLASS = `${NS.SCHEMA}Event`;
/** What was done in Google Calendar and when, from Takeout's activity log: not appointments. */
const ACTIVITY = /\/google-calendar-activity[^/]*\.ttl$/;
/** The generated id Google adds to the file name of a calendar that isn't the person's own. */
const GENERATED_ID = /_[^_]*@[a-z.]*calendar\.google\.com$/;

/** Whether a folder registered for events belongs to an import. */
export function isImportFolder(storageUrl: string, container: string): boolean {
  return (
    podScopedUrl(new URL("integrations/", storageUrl).href, container, { allowRoot: false }) !==
    undefined
  );
}
/** "Google Calendar", or the name of the calendar's file in a Takeout. */
export function importedTitle(url: string): string {
  const file = url.slice(url.lastIndexOf("/") + 1).replace(/\.ttl$/, "");
  if (!url.includes("/google-takeout/")) return "Google Calendar";
  let name = file;
  try {
    // The importer writes `%` as `~`.
    name = decodeURIComponent(file.replaceAll("~", "%"));
  } catch {
    // Not a name the importer wrote: shown as it is.
  }
  return name.replace(/\.ics$/i, "").replace(GENERATED_ID, "") || "Google Calendar";
}
/** The calendars in the folders that imports registered. A folder that is gone is no failure. */
export async function discoverImports(
  account: CalendarAccount,
  folders: readonly string[],
): Promise<{ imported: CalendarInfo[]; warnings: CalendarWarning[] }> {
  const io = calendarIO(account.fetch, account.storageUrl);
  const warnings: CalendarWarning[] = [];
  const listed = await Promise.all(
    folders.map(async (folder) => {
      try {
        return await io.listResources(folder);
      } catch (error) {
        if (!(error instanceof RdfFetchError && error.status === 404))
          warnings.push({
            calendarUrl: folder,
            title: "Events imported from Google could not be loaded",
            error,
          });
        return [];
      }
    }),
  );
  const urls = new Set(listed.flat().filter((url) => url.endsWith(".ttl") && !ACTIVITY.test(url)));
  const imported = [...urls].map(
    (url): CalendarInfo => ({
      url,
      title: importedTitle(url),
      colour: calendarColour(url),
      etag: null,
      container: `${url.replace(/\.ttl$/, "")}/`,
      imported: true,
    }),
  );
  return {
    imported: imported.sort((a, b) => a.title.localeCompare(b.title) || a.url.localeCompare(b.url)),
    warnings,
  };
}
class ImportedEvents extends DatasetWrapper {
  get ids(): string[] {
    return [...this.instancesOf(IMPORTED_EVENT_CLASS, TermWrapper)].map((event) => event.value);
  }
}
/**
 * One event as the importers write it, which is looser than Calendar's own: a title may be blank,
 * an event may end as it starts, and the days taken out of a series are wall-clock times in the
 * zone of its rule, not in the zone of this device.
 */
function readImported(url: string, dataset: DatasetCore): CalendarEvent | undefined {
  const doc = new EventDoc(url, dataset, DataFactory);
  if (!doc.name?.trim()) doc.name = "(no title)";
  const { start, end } = doc;
  if (start !== undefined && end !== undefined && +new Date(start) === +new Date(end))
    doc.end = undefined;
  const event = readEvent(url, dataset);
  const [rule] = doc.nodes(`${NS.SCHEDULING}recurrence`);
  if (!event || !rule) return event;
  const zone = rule.text(`${NS.SCHEMA}scheduleTimezone`);
  const date = (term: TermWrapper): CalendarDate => {
    const text = LiteralAs.string(term);
    if (zone && /T[\d:.]+$/.test(text))
      try {
        return fromWallClock(new Date(`${text}Z`), zone);
      } catch {
        // A zone this browser doesn't know, or a time its clocks skip: read as it stands.
      }
    return rule.dateValue(term);
  };
  return {
    ...event,
    recurrence: {
      ...(event.recurrence as RecurrenceRule),
      until: rule.read(`${NS.SCHEDULING}until`, date),
      exceptDate: rule.values(`${NS.SCHEMA}exceptDate`, date),
    },
  };
}
async function readImport(
  account: CalendarAccount,
  calendar: CalendarInfo,
): Promise<{ dataset: DatasetCore; etag: string | null }> {
  const { dataset, etag } = await fetchRdf(calendar.url, {
    fetch: createPodScopedFetch(account.storageUrl, { fetch: account.fetch }),
    headers: { "Cache-Control": "no-cache" },
  });
  return { dataset, etag: etag ?? null };
}
/** The events of an imported calendar in a range, each repeat on its own. */
export async function importedEventsInRange(
  account: CalendarAccount,
  calendar: CalendarInfo,
  from: Date,
  to: Date,
  timeZone: string,
  onUnreadable: (url: string, error: unknown) => void,
): Promise<StoredItem<CalendarEvent>[]> {
  const { dataset, etag } = await readImport(account, calendar);
  const events: StoredItem<CalendarEvent>[] = [];
  for (const url of new ImportedEvents(dataset, DataFactory).ids) {
    try {
      const event = readImported(url, dataset);
      if (event)
        for (const data of expandEvent(event, from, to, timeZone)) events.push({ url, etag, data });
    } catch (error) {
      // One event that can't be read must not hide the rest.
      onUnreadable(url, error);
    }
  }
  return events;
}
/** One event of an imported calendar; undefined when the import no longer has it. */
export async function importedEvent(
  account: CalendarAccount,
  calendar: CalendarInfo,
  url: string,
): Promise<StoredItem<CalendarEvent> | undefined> {
  try {
    const { dataset, etag } = await readImport(account, calendar);
    const data = readImported(url, dataset);
    return data && { url, etag, data };
  } catch (error) {
    const { status } = error as { status?: number };
    if (status === 404 || status === 410) return undefined;
    throw error;
  }
}
