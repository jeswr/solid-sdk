// AUTHORED-BY Claude Opus 5.6
import { EVENT_STATUS, type Invitation } from "@jeswr/solid-events";
import { toast } from "@jeswr/suite-ui";
import {
  addEntries,
  removeAdded,
  removeEntry,
  usualCalendar,
} from "@/apps/calendar/state/add-to-calendar";
import { discoverCalendars } from "@/apps/calendar/state/repository";
import type { PodSession } from "@/lib/session/pod-session";
import { calendarEntry } from "../lib/calendar";

const live = (event: Invitation | undefined) =>
  event?.publication === "published" && event.eventStatus !== EVENT_STATUS.cancelled;

/**
 * Keeps the events a person hosts in their own calendar. Publishing puts one there; an edit
 * changes that entry; cancelling or no longer sharing takes it out. It is the same entry that
 * "Add to calendar" makes, so there is never a second. One that the person took out stays out,
 * and someone without a calendar is not given one. Calendars are only ever looked for in the
 * person's own pod.
 *
 * Call the result with each version that is saved, and the one before it.
 */
export function ownCalendar(session: PodSession) {
  const latest = new Map<string, Invitation>();
  let queue: Promise<void> = Promise.resolve();

  async function follow(url: string, adding: boolean) {
    const event = latest.get(url) as Invitation;
    const { calendars, warnings } = await discoverCalendars(session);
    let done = false;
    if (live(event)) {
      const target = adding ? usualCalendar(session.webId, calendars) : undefined;
      const { entries, failed } = await addEntries(session, calendars, target, [
        calendarEntry(event),
      ]);
      if (failed.length) throw new Error("The entry was not saved");
      done = !!entries.length;
      if (entries[0]?.outcome === "added")
        toast.success(`'${event.name}' is in your ${entries[0].calendar.title} calendar`, {
          action: {
            label: "Undo",
            onClick: () =>
              void removeAdded(session, entries).catch(() =>
                toast.error(`Couldn't take '${event.name}' out of your calendar.`),
              ),
          },
        });
    } else {
      done = await removeEntry(session, calendars, calendarEntry(event).source);
      if (done) toast.success(`'${event.name}' is no longer in your calendar`);
    }
    // It may be in a calendar that couldn't be read; one that was deleted holds nothing.
    if (!done && warnings.some(({ error }) => (error as { status?: number }).status !== 404))
      throw new Error("A calendar could not be read");
  }
  function run(url: string, adding: boolean): Promise<void> {
    queue = queue
      .then(() => follow(url, adding))
      .catch(() => {
        const event = latest.get(url) as Invitation;
        toast.warning(
          live(event)
            ? `Couldn't ${adding ? "put" : "update"} '${event.name}' in your calendar.`
            : `Couldn't take '${event.name}' out of your calendar.`,
          { action: { label: "Try again", onClick: () => void run(url, adding) } },
        );
      });
    return queue;
  }
  return (event: Invitation, before?: Invitation): Promise<void> => {
    latest.set(event.url, event);
    if (!live(event) && !live(before)) return queue;
    const said = (version: Invitation) => JSON.stringify(calendarEntry(version));
    // The person's own changes to the entry are kept when nothing it shows has changed.
    if (before && live(event) && live(before) && said(event) === said(before)) return queue;
    return run(event.url, !live(before));
  };
}
