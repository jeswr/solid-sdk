// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { EVENT_STATUS, type Invitation } from "@jeswr/solid-events";
import { toast } from "@jeswr/suite-ui";
import {
  addEntries,
  removeAdded,
  removeEntry,
  usualCalendar,
} from "@/apps/calendar/state/add-to-calendar";
import { discoverCalendars, isPrivateCalendar } from "@/apps/calendar/state/repository";
import type { CalendarInfo } from "@/apps/calendar/state/view";
import type { PodSession } from "@/lib/session/pod-session";
import { calendarBlock, calendarEntry } from "../lib/calendar";

const live = (event: Invitation | undefined) =>
  event?.publication === "published" && event.eventStatus !== EVENT_STATUS.cancelled;

type Found = Awaited<ReturnType<typeof discoverCalendars>>;

/**
 * Keeps the events a person hosts in their own calendar. Publishing puts one there; an edit
 * changes that entry; cancelling or no longer sharing takes it out. It is the same entry that
 * "Add to calendar" makes, so there is never a second. One that the person took out stays out,
 * what they changed there stays as they left it, and someone without a calendar is not given one.
 * Calendars are only ever looked for in the person's own pod, and one that other people may be
 * able to see gets a new entry only when the person says so.
 *
 * Call the result with each version that is saved, and the one before it.
 */
export function ownCalendar(session: PodSession) {
  const latest = new Map<string, Invitation>();
  /** The version each entry still shows, while a change to it has not been saved. */
  const shown = new Map<string, Invitation>();
  let queue: Promise<void> = Promise.resolve();

  async function put(
    event: Invitation,
    was: Invitation,
    { calendars, warnings }: Found,
    target: CalendarInfo | undefined,
  ) {
    const { entries, failed } = await addEntries(session, calendars, target, [
      { ...calendarEntry(event), was: calendarEntry(was) },
    ]);
    if (failed.length) throw new Error("The entry was not saved");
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
    if (!entries.length) complete(warnings);
    return entries.length > 0;
  }
  async function takeOut(
    event: Invitation,
    was: Invitation | undefined,
    { calendars, warnings }: Found,
  ) {
    const found = await removeEntry(
      session,
      calendars,
      calendarEntry(event).source,
      was && calendarEntry(was),
    );
    if (found === "none") complete(warnings);
    else if (found === "removed") toast.success(`'${event.name}' is no longer in your calendar`);
    else
      toast.info(`'${event.name}' is still in your calendar, because you changed it there.`, {
        action: { label: "Take it out", onClick: () => void run(event.url, false, true) },
      });
  }
  /** It may be in a calendar that couldn't be read; one that was deleted holds nothing. */
  function complete(warnings: Found["warnings"]) {
    if (warnings.some(({ error }) => (error as { status?: number }).status !== 404))
      throw new Error("A calendar could not be read");
  }
  /** `sure`: the person has answered the question this would otherwise ask. */
  async function follow(url: string, adding: boolean, sure: boolean) {
    const event = latest.get(url) as Invitation;
    const was = shown.get(url) ?? event;
    const blocked = live(event) && calendarBlock(event);
    if (blocked) {
      toast.warning(`Couldn't copy '${event.name}'. ${blocked}`);
      // The last successful version is still the one to compare on edit or cancellation.
      return;
    }
    const found = await discoverCalendars(session);
    if (!live(event)) await takeOut(event, sure ? undefined : was, found);
    else {
      let target: CalendarInfo | undefined;
      let visible: CalendarInfo | undefined;
      if (adding) {
        target = usualCalendar(
          session.webId,
          found.calendars.filter(({ imported }) => !imported),
        );
        if (target && !sure && !(await isPrivateCalendar(session, target))) {
          visible = target;
          target = undefined;
        }
      }
      const there = await put(event, was, found, target);
      if (visible && !there)
        toast.info(
          `'${event.name}' isn't in your calendar. Other people may be able to see your ${visible.title} calendar.`,
          { action: { label: "Add it anyway", onClick: () => void run(url, true, true) } },
        );
    }
    // A newer version can have been saved meanwhile: its turn starts from what this one wrote.
    if (latest.get(url) === event) shown.delete(url);
    else shown.set(url, event);
  }
  function run(url: string, adding: boolean, sure = false): Promise<void> {
    queue = queue
      .then(() => follow(url, adding, sure))
      .catch(() => {
        const event = latest.get(url) as Invitation;
        toast.warning(
          live(event)
            ? `Couldn't ${adding ? "put" : "update"} '${event.name}' in your calendar.`
            : `Couldn't take '${event.name}' out of your calendar.`,
          { action: { label: "Try again", onClick: () => void run(url, adding, sure) } },
        );
      });
    return queue;
  }
  return (event: Invitation, before?: Invitation): Promise<void> => {
    if (before && !shown.has(event.url)) shown.set(event.url, before);
    latest.set(event.url, event);
    if (!live(event) && !live(before)) return queue;
    const said = (version: Invitation) => JSON.stringify(calendarEntry(version));
    // Nothing the entry shows has changed.
    if (before && live(event) && live(before) && said(event) === said(before)) return queue;
    return run(event.url, !live(before));
  };
}
