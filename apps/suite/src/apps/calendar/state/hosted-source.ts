// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { createEventsRepository } from "@jeswr/solid-events";
import { scheduledEvent } from "../../events/lib/agenda";
import { calendarEntry } from "../../events/lib/calendar";
import type { CalendarEvent, StoredItem } from "../lib/model";
import { entryEvent } from "./add-to-calendar";
import type { CalendarAccount } from "./repository";

/**
 * The events this person hosts and has published, read as the Events app lists them. Each says
 * when it meets next, with the same `uid` as "Add to calendar". Only `hosted-events.ts` loads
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
  const now = new Date();
  return events.flatMap((event) => {
    if (event.organizer !== webId || event.publication !== "published") return [];
    const meeting = scheduledEvent(event, now);
    if (!meeting) return [];
    const { url, etag } = event;
    return [{ url, etag, data: entryEvent(calendarEntry({ ...meeting, url, etag })) }];
  });
}
