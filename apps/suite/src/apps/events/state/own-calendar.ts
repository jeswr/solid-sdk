// AUTHORED-BY Claude Opus 5.6
import { EVENT_STATUS, type Invitation, RSVP_RESPONSE, type RsvpData } from "@jeswr/solid-events";
import { toast } from "@jeswr/suite-ui";
import {
  addEntries,
  type CalendarEntry,
  removeAdded,
  removeEntry,
  usualCalendar,
} from "@/apps/calendar/state/add-to-calendar";
import { discoverCalendars, isPrivateCalendar } from "@/apps/calendar/state/repository";
import type { CalendarInfo } from "@/apps/calendar/state/view";
import type { PodSession } from "@/lib/session/pod-session";
import { calendarEntry } from "../lib/calendar";
import { readReceipt, writeOffered } from "../lib/invitations";

const live = (event: Invitation | undefined) =>
  event?.publication === "published" && event.eventStatus !== EVENT_STATUS.cancelled;

type Found = Awaited<ReturnType<typeof discoverCalendars>>;

/** An event as it is now, and whether it belongs in the person's calendar. */
interface Version {
  event: Invitation;
  wanted: boolean;
}

/**
 * Keeps events in the person's own calendar for as long as they are wanted there. It is the same
 * entry that "Add to calendar" makes, so there is never a second. One that the person took out
 * stays out, what they changed there stays as they left it, and someone without a calendar is not
 * given one. Calendars are only ever looked for in the person's own pod, and one that other
 * people may be able to see gets a new entry only when the person says so.
 *
 * `was` is what the calendar last got; `settled` hears of each version that it got since.
 */
function follower(
  session: PodSession,
  settled: (version: Version, removed: boolean) => void = () => {},
) {
  const latest = new Map<string, Version>();
  /** What each entry still shows, while a change to it has not been saved. */
  const shown = new Map<string, CalendarEntry>();
  let queue: Promise<void> = Promise.resolve();

  async function put(
    event: Invitation,
    was: CalendarEntry | undefined,
    { calendars, warnings }: Found,
    target: CalendarInfo | undefined,
  ) {
    const { entries, failed } = await addEntries(session, calendars, target, [
      // Unknown, any difference may be the person's own and is kept.
      { ...calendarEntry(event), was: was ?? calendarEntry(event) },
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
    was: CalendarEntry | undefined,
    { calendars, warnings }: Found,
    sure: boolean,
  ) {
    const { source } = calendarEntry(event);
    const expected = sure ? undefined : (was ?? calendarEntry(event));
    const found = await removeEntry(session, calendars, source, expected);
    if (found === "none") complete(warnings);
    else if (found === "removed") toast.success(`'${event.name}' is no longer in your calendar`);
    else
      toast.info(
        `'${event.name}' is still in your calendar, ${was ? "because you changed it there" : "with other details than the event has"}.`,
        { action: { label: "Take it out", onClick: () => void run(event.url, false, true) } },
      );
    return found === "removed";
  }
  /** It may be in a calendar that couldn't be read; one that was deleted holds nothing. */
  function complete(warnings: Found["warnings"]) {
    if (warnings.some(({ error }) => (error as { status?: number }).status !== 404))
      throw new Error("A calendar could not be read");
  }
  /** `sure`: the person has answered the question this would otherwise ask. */
  async function follow(url: string, adding: boolean, sure: boolean) {
    const version = latest.get(url) as Version;
    const { event, wanted } = version;
    const was = shown.get(url);
    const found = await discoverCalendars(session);
    let removed = false;
    if (!wanted) removed = await takeOut(event, was, found, sure);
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
    if (latest.get(url) === version) shown.delete(url);
    else shown.set(url, calendarEntry(event));
    settled(version, removed);
  }
  function run(url: string, adding: boolean, sure = false): Promise<void> {
    queue = queue
      .then(() => follow(url, adding, sure))
      .catch(() => {
        const { event, wanted } = latest.get(url) as Version;
        toast.warning(
          wanted
            ? `Couldn't ${adding ? "put" : "update"} '${event.name}' in your calendar.`
            : `Couldn't take '${event.name}' out of your calendar.`,
          { action: { label: "Try again", onClick: () => void run(url, adding, sure) } },
        );
      });
    return queue;
  }
  return {
    /** Starts from this version. `adding`: make the entry if there is none. */
    change(version: Version, was: CalendarEntry | undefined, adding: boolean): Promise<void> {
      const { url } = version.event;
      if (was && !shown.has(url)) shown.set(url, was);
      latest.set(url, version);
      return run(url, adding);
    },
    /** Takes note of a version that changes nothing the entry shows. */
    keep(version: Version): Promise<void> {
      latest.set(version.event.url, version);
      return queue;
    },
  };
}
/** Whether two entries show the same. */
const alike = (a: CalendarEntry, b: CalendarEntry) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Keeps the events a person hosts in their own calendar. Publishing puts one there; an edit
 * changes that entry; cancelling or no longer sharing takes it out.
 *
 * Call the result with each version that is saved, and the one before it.
 */
export function ownCalendar(session: PodSession) {
  const { change, keep } = follower(session);
  return (event: Invitation, before?: Invitation): Promise<void> => {
    const version = { event, wanted: live(event) };
    const was = before && calendarEntry(before);
    if (!version.wanted && !live(before)) return keep(version);
    // Nothing the entry shows has changed.
    if (version.wanted && live(before) && was && alike(calendarEntry(event), was))
      return keep(version);
    return change(version, was ?? calendarEntry(event), !live(before));
  };
}

const accepts = (response: RsvpData["response"] | undefined) =>
  response === RSVP_RESPONSE.yes || response === RSVP_RESPONSE.maybe;

/**
 * Keeps other people's events in the person's calendar once they have said yes or maybe. The host
 * is never asked for news: a change of the event reaches the calendar when the person opens the
 * invitation again. What the calendar last got is kept beside the reply on this device, so that a
 * change can be told from what the person wrote there.
 */
function answeredCalendar(session: PodSession) {
  const { change, keep } = follower(session, ({ event, wanted }, removed) =>
    writeOffered(session.webId, event.url, wanted ? calendarEntry(event) : undefined, removed),
  );
  let queue: Promise<void> = Promise.resolve();
  /** One after another, so that each starts from what the one before it left in the calendar. */
  function next(event: Invitation, response?: RsvpData["response"]): Promise<void> {
    queue = queue.then(async () => {
      const receipt = readReceipt(session.webId, event.url);
      const offered = receipt?.offered;
      const wanted = live(event) && accepts(response ?? receipt?.response);
      // Opened again: only what an answer put there, or still has to, is brought up to date.
      if (!response && !offered && !(receipt?.due && wanted)) return;
      if (offered && wanted && alike(calendarEntry(event), offered)) {
        // Also what a "Try again" from before then goes by.
        await keep({ event, wanted });
        // Such a try may have been under way, and have taken the entry out.
        if (readReceipt(session.webId, event.url)?.offered)
          writeOffered(session.webId, event.url, offered);
        else await change({ event, wanted }, undefined, true);
      } else await change({ event, wanted }, offered, !offered);
    });
    return queue;
  }
  return {
    /** The person has just answered. */
    answered: (event: Invitation, response: RsvpData["response"]) => next(event, response),
    /** The event as it is now, read again after an earlier answer. */
    opened: (event: Invitation) => next(event),
  };
}
const answered = new WeakMap<PodSession, ReturnType<typeof answeredCalendar>>();
/** One for each session, so that changes stay in order when an invitation is left and reopened. */
export function invitedCalendar(session: PodSession): ReturnType<typeof answeredCalendar> {
  const existing = answered.get(session);
  if (existing) return existing;
  const made = answeredCalendar(session);
  answered.set(session, made);
  return made;
}
