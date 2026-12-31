// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import {
  createEventsRepository,
  EVENT_STATUS,
  type Invitation,
  RSVP_RESPONSE,
  type RsvpData,
} from "@jeswr/solid-events";
import { withJournalLock } from "@jeswr/solid-offline/journal";
import { NavigationLink, toast } from "@jeswr/suite-ui";
import { createElement } from "react";
import { type CalendarEvent, CalendarHttpError, calendarIO } from "@/apps/calendar/lib/model";
import {
  type AddedEntry,
  addEntries,
  addedHref,
  type CalendarEntry,
  type CalendarSeries,
  type EntryVersion,
  entryEvent,
  removeAdded,
  removeEntry,
  sameSchedule,
  usualCalendar,
} from "@/apps/calendar/state/add-to-calendar";
import { isGone } from "@/apps/calendar/state/first-calendar";
import { discoverCalendars, isPrivateCalendar } from "@/apps/calendar/state/repository";
import type { PodSession } from "@/lib/session/pod-session";
import { calendarBlock, calendarEntry } from "../lib/calendar";
import {
  hostOffered,
  noteInvitation,
  readReceipt,
  receiptKey,
  rememberHostOffer,
  usableVersion,
  writeOffered,
} from "../lib/invitations";
import { sessionGuard } from "../lib/reply-session";

const live = (event: Invitation | undefined) =>
  event?.publication === "published" && event.eventStatus !== EVENT_STATUS.cancelled;
const alike = (a: CalendarEntry, b: CalendarEntry) => JSON.stringify(a) === JSON.stringify(b);
const denied = (error: unknown) => (error as { status?: number })?.status === 403;
const NO_ACCESS = "You don't have access to this calendar.";

/** An event as it is now, and whether it belongs in the person's calendar. */
interface Version {
  event: Invitation;
  wanted: boolean;
  active(): boolean;
  reinstate?: boolean | undefined;
  onRemoving?(): void;
}
interface Decision {
  addTo?: string;
  remove?: EntryVersion;
}
type Retry = (decision?: Decision) => void;

function failed(error: unknown, { event, wanted, active }: Version, adding: boolean, retry: Retry) {
  if (!active()) return;
  toast.warning(
    denied(error)
      ? NO_ACCESS
      : wanted
        ? `Couldn't ${adding ? "put" : "update"} '${event.name}' in your calendar.`
        : `Couldn't take '${event.name}' out of your calendar.`,
    { action: { label: "Try again", onClick: () => retry() } },
  );
}

function blocked(event: Invitation) {
  return live(event) ? calendarBlock(event) : undefined;
}

/** Refuse partial discovery: a second calendar may already hold this very entry. */
async function ownCalendars(session: PodSession) {
  const { calendars, warnings } = await discoverCalendars(session);
  const unread = warnings.find(({ error }) => !isGone(error));
  if (unread) throw unread.error;
  return calendars;
}

function openSeries(series: CalendarSeries) {
  toast.info(`'${series.name}' repeats. Choose which dates to change in Calendar.`, {
    action: createElement(NavigationLink, { href: addedHref([series]) }, "Open in Calendar"),
  });
}

/** Dates that already match the invitation leave nothing to choose. */
function checkSeries(entry: AddedEntry, event: Invitation) {
  const mine = entry.existing?.data;
  if (mine?.recurrence && !sameSchedule(mine, entryEvent(calendarEntry(event))))
    openSeries({ url: entry.url, start: entry.start, name: mine.name });
}

function checkSession(active: Version["active"]) {
  if (!active()) throw new Error("You've signed out.");
}

function undoAction(active: () => boolean, undo: () => Promise<unknown>, failure: string) {
  return {
    label: "Undo",
    onClick: () => {
      if (!active()) return;
      void undo().catch((error) => {
        if (active()) toast.error(denied(error) ? NO_ACCESS : failure);
      });
    },
  };
}

/** The same operation for the host and a guest. Never look outside this person's calendars. */
async function follow(
  session: PodSession,
  { event, wanted, active, onRemoving, reinstate }: Version,
  was: CalendarEntry | undefined,
  adding: boolean,
  retry: Retry,
  decision?: Decision,
): Promise<{ entry?: AddedEntry; removed?: boolean; skipped?: boolean }> {
  checkSession(active);
  const why = wanted && blocked(event);
  if (why) {
    // The last successful version is still the one to compare on edit or cancellation.
    toast.warning(`Couldn't copy '${event.name}'. ${why}`);
    return { skipped: true };
  }
  const calendars = await ownCalendars(session);
  checkSession(active);
  const next = calendarEntry(event);
  if (!wanted) {
    const result = await removeEntry(session, calendars, next, was, decision?.remove, () => {
      checkSession(active);
      onRemoving?.();
    });
    checkSession(active);
    if (result === "none") return {};
    if ("series" in result) {
      openSeries(result.series);
      return {};
    }
    if ("changed" in result) {
      const why = was
        ? ", because you changed it there"
        : result.differs
          ? ", with other details than the event has"
          : "";
      toast.info(`'${event.name}' is still in your calendar${why}.`, {
        action: { label: "Take it out", onClick: () => retry({ remove: result.changed }) },
      });
      return {};
    }
    const { undo } = result.removed;
    const { deletionNote } = await import("@/apps/calendar/state/deletion");
    checkSession(active);
    toast.success(`'${event.name}' is no longer in your calendar`, {
      description: deletionNote(result.removed),
      ...(undo && {
        duration: 10_000,
        action: undoAction(active, undo, "Couldn't bring the event back."),
      }),
    });
    return { removed: true };
  }

  const chosen = adding
    ? usualCalendar(
        session.webId,
        calendars.filter(({ imported }) => !imported),
      )
    : undefined;
  const visible =
    chosen && decision?.addTo !== chosen.url && !(await isPrivateCalendar(session, chosen));
  checkSession(active);
  const result = await addEntries(session, calendars, visible ? undefined : chosen, [
    { ...next, was: was ?? null, reinstate },
  ]);
  checkSession(active);
  if (result.denied) throw new CalendarHttpError(403, null);
  if (result.failed.length) throw new Error("Couldn't save the entry");
  const [entry] = result.entries;
  if (!entry) {
    if (visible)
      toast.info(
        `'${event.name}' isn't in your calendar. Other people may be able to see your ${chosen.title} calendar.`,
        { action: { label: "Add it anyway", onClick: () => retry({ addTo: chosen.url }) } },
      );
    return {};
  }
  checkSeries(entry, event);
  if (entry.outcome === "added")
    toast.success(`'${event.name}' is in your ${entry.calendar.title} calendar`, {
      action: undoAction(
        active,
        () => removeAdded(session, [entry]),
        `Couldn't take '${event.name}' out of your calendar.`,
      ),
    });
  return { entry };
}

/** Publishing adds an entry. An edit changes only the fields the person left alone. */
export function ownCalendar(session: PodSession) {
  const active = sessionGuard(session);
  const latest = new Map<string, Version>();
  // Keep the last successful offer through an interrupted save in this editor.
  const shown = new Map<string, CalendarEntry | undefined>();
  let queue: Promise<void> = Promise.resolve();

  function run(url: string, adding: boolean, prompt?: Version, decision?: Decision) {
    queue = queue.then(async () => {
      const version = latest.get(url) as Version;
      const retry = (answer?: Decision) => {
        if (active() && latest.get(url) === version) void run(url, adding, version, answer);
      };
      try {
        await withJournalLock(receiptKey(session.webId, url), async () => {
          checkSession(active);
          if (prompt) {
            // The other tab may have published the invitation again while this prompt was open.
            const current = await createEventsRepository({
              fetch: session.fetch,
              storageRoot: session.storageUrl,
              owner: session.webId,
            }).read(url);
            checkSession(active);
            if (
              latest.get(url) !== prompt ||
              !usableVersion(current.etag) ||
              current.etag !== prompt.event.etag ||
              current.publication !== prompt.event.publication ||
              current.eventStatus !== prompt.event.eventStatus
            ) {
              toast.info("The invitation has changed. Your calendar is unchanged.");
              return;
            }
          }
          const { entry, skipped } = await follow(
            session,
            version,
            shown.get(url),
            adding,
            retry,
            decision,
          );
          checkSession(active);
          if (skipped) return;
          const offered = entry && !entry.existing ? calendarEntry(version.event) : undefined;
          shown.set(url, offered);
          rememberHostOffer(session, version.event, !!offered);
        });
      } catch (error) {
        failed(error, version, adding, retry);
      }
    });
    return queue;
  }

  return (event: Invitation, before?: Invitation): Promise<void> => {
    if (!active()) return queue;
    const version = { event, active, wanted: live(event), reinstate: !!before && !live(before) };
    const was = before && live(before) ? calendarEntry(before) : undefined;
    latest.set(event.url, version);
    if (!version.wanted && !live(before)) return queue;
    const confirmed = before && was && hostOffered(session, before);
    if (version.wanted && was && alike(calendarEntry(event), was)) {
      if (confirmed) rememberHostOffer(session, event, true);
      return queue;
    }
    if (confirmed || !shown.has(event.url)) shown.set(event.url, confirmed ? was : undefined);
    return run(event.url, !live(before));
  };
}

const accepts = (response: RsvpData["response"] | undefined) =>
  response === RSVP_RESPONSE.yes || response === RSVP_RESPONSE.maybe;

export interface TimeReview {
  before: CalendarEvent;
  after: CalendarEvent;
  href: string;
  /** The person has checked both times. Refuse a newer invitation, reply or calendar edit. */
  update(checked: Invitation): Promise<boolean>;
}

function review(
  session: PodSession,
  event: Invitation,
  entry: AddedEntry,
  revision: string | undefined,
  active: () => boolean,
): TimeReview | undefined {
  const item = entry.existing;
  const before = item?.data;
  const after = entryEvent(calendarEntry(event));
  // One time can't stand in for a series. "Add to calendar" shows both schedules instead.
  if (!before || before.recurrence || after.recurrence) return undefined;
  if (+before.start === +after.start && Number(before.end) === Number(after.end)) return undefined;
  return {
    before,
    after,
    href: addedHref([entry]),
    update: checkedTimeUpdate(session, event, revision, active, async () => {
      const io = calendarIO(session.fetch, session.storageUrl);
      // Only the two times the person saw, against precisely the version they saw.
      await io.saveEvent(
        item.url,
        { ...before, start: after.start, end: after.end },
        { etag: item.etag as string },
      );
    }),
  };
}

/** Both the invitation and its Calendar entry offer this choice. A reply from another
 * tab or a later invitation invalidates either offer, even without a previous receipt. */
export function checkedTimeUpdate(
  session: PodSession,
  event: Invitation,
  revision: string | undefined,
  active: () => boolean,
  save: () => Promise<unknown>,
): TimeReview["update"] {
  return (checked) =>
    withJournalLock(receiptKey(session.webId, event.url), async () => {
      if (
        !active() ||
        !live(checked) ||
        checked.url !== event.url ||
        checked.organizer !== event.organizer ||
        !alike(calendarEntry(checked), calendarEntry(event)) ||
        readReceipt(session.webId, event.url)?.revision !== revision
      )
        return false;
      await save();
      return active();
    });
}

/** A host opening Events after a fresh sign-in can check the same two times as a guest.
 * No reply or change is implied by opening their own invitation. */
export function hostedTime(
  session: PodSession,
  event: Invitation,
): Promise<TimeReview | undefined> {
  const active = sessionGuard(session);
  const key = receiptKey(session.webId, event.url);
  return withJournalLock(key, async () => {
    if (!active() || blocked(event) || hostOffered(session, event)) return;
    const calendars = await ownCalendars(session);
    if (!active()) return;
    const { entries, denied, failed } = await addEntries(session, calendars, undefined, [
      { ...calendarEntry(event), was: null },
    ]);
    if (!active()) return;
    if (denied) throw new CalendarHttpError(403, null);
    if (failed.length) throw new Error("Couldn't check the calendar entry.");
    if (entries[0]) {
      checkSeries(entries[0], event);
      return review(
        session,
        event,
        entries[0],
        readReceipt(session.webId, event.url)?.revision,
        active,
      );
    }
  });
}

/** Serialise the read, conditional change and receipt together across tabs, including a retry.
 * A missing receipt can prompt a comparison but never authorises a write or supplies an answer. */
export function invitedCalendar(session: PodSession) {
  const active = sessionGuard(session);
  function next(event: Invitation, response?: RsvpData["response"]) {
    const { webId, storageUrl } = session;
    const { url } = event;
    const key = receiptKey(webId, url);
    const revision = readReceipt(webId, url)?.revision;
    const run = (decision?: Decision): Promise<TimeReview | undefined> =>
      withJournalLock(key, async () => {
        if (!active()) return;
        // Say so once, for the answer. Looking at the invitation again changes nothing.
        if (!response && !decision && blocked(event)) return;
        const receipt = readReceipt(webId, url);
        if (
          receipt?.revision !== revision ||
          (response && receipt?.response && response !== receipt.response)
        )
          return;
        const samePod = !receipt?.calendar || receipt.calendar.storage === storageUrl;
        const progress = samePod ? receipt?.calendar : undefined;
        if (progress && progress.modified > event.modified) return;
        const seen = {
          storage: storageUrl,
          modified: event.modified,
          // Never let an unbounded version from a host crowd the reply out of its receipt.
          version: JSON.stringify([
            usableVersion(event.etag) ? event.etag : null,
            event.eventStatus,
            event.publication,
          ]),
        };
        if (decision && progress && progress.version !== seen.version) return;
        if (
          samePod &&
          receipt?.response &&
          (!progress || +progress.modified !== +seen.modified || progress.version !== seen.version)
        )
          noteInvitation(webId, key, receipt, {
            ...progress,
            ...seen,
            leftOut: progress?.leftOut ?? false,
          });
        // An incomplete reply is never permission to take an entry out. A cancellation
        // that was already applied stays due until the event is on again.
        const was = samePod && receipt?.response ? receipt.offered : undefined;
        const wanted = live(event) && accepts(response ?? receipt?.response);
        const checking =
          !decision?.remove && !response && !was && !(samePod && receipt?.due && wanted);
        if (
          checking &&
          (!live(event) || progress?.leftOut || receipt?.response === RSVP_RESPONSE.no)
        )
          return;
        if (wanted && was && !progress?.removing && alike(calendarEntry(event), was)) {
          writeOffered(webId, url, was, false, {
            revision,
            calendar: { ...seen, leftOut: false },
          });
          return;
        }
        const version = {
          event,
          active,
          wanted: checking || wanted,
          reinstate: wanted && progress?.removing,
          onRemoving() {
            const latest = readReceipt(webId, url);
            if (!latest || latest.revision !== revision) throw new Error("The reply has changed.");
            noteInvitation(webId, key, latest, { ...seen, leftOut: false, removing: true });
          },
        };
        const adding = !checking && (!was || !!progress?.removing) && !progress?.leftOut;
        const retry = (answer: Decision = {}) => {
          if (active()) void run(answer);
        };
        try {
          const { entry, removed, skipped } = await follow(
            session,
            version,
            was,
            adding,
            retry,
            decision,
          );
          checkSession(active);
          if (skipped) return;
          if (!checking)
            writeOffered(
              webId,
              url,
              entry && !entry.existing ? calendarEntry(event) : undefined,
              removed || (!wanted && progress?.removing),
              {
                revision,
                calendar: {
                  ...seen,
                  leftOut: wanted && !entry && !adding && !!(was || progress?.leftOut),
                },
              },
            );
          if (entry) return review(session, event, entry, revision, active);
        } catch (error) {
          failed(error, version, adding, retry);
        }
      }).catch(() => {
        // The browser can refuse the lock before the calendar operation even starts.
        if (active())
          toast.warning("Couldn't check your calendar. Open the invitation again to try again.");
        return undefined;
      });
    return run();
  }
  return { opened: (event: Invitation) => next(event), answered: next };
}
