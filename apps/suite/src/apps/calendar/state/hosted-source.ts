// AUTHORED-BY Claude Opus 5.6
import { createEventsRepository, EVENT_STATUS } from "@jeswr/solid-events";
import { calendarEntry } from "../../events/lib/calendar";
import type { CalendarEvent, StoredItem } from "../lib/model";
import { entryEvent } from "./add-to-calendar";
import type { CalendarAccount } from "./repository";

/**
 * The events this person hosts and has published, read as the Events app lists them. Each says
 * what "Add to calendar" would write for it, its `uid` included. Only `hosted-events.ts` loads
 * this file, and only when needed: it brings the whole Events package with it.
 */
export async function readHosted(
  { fetch, storageUrl, webId, mode }: CalendarAccount,
  onUnread: (folder: string) => void,
): Promise<StoredItem<CalendarEvent>[]> {
  const events = await createEventsRepository({
    fetch,
    storageRoot: storageUrl,
    owner: webId,
    demo: mode === "demo",
  }).list(onUnread);
  return events
    .filter(
      ({ organizer, publication, eventStatus }) =>
        organizer === webId &&
        publication === "published" &&
        eventStatus !== EVENT_STATUS.cancelled,
    )
    .map((event) => ({
      url: event.url,
      etag: event.etag,
      data: entryEvent(calendarEntry(event)),
    }));
}
