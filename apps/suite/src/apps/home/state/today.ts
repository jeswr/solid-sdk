// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/**
 * What Home shows for today, read from the records it has already loaded: no extra requests,
 * and the same live updates and saved copies as the cards.
 */

import { EVENT_STATUS, eventDates } from "@jeswr/solid-events";
import { resolveSuiteResource } from "@jeswr/suite-sdk/shared";
import { NS } from "@jeswr/suite-vocab";
import { type CalendarEvent, expandEvent, readEvent } from "@/apps/calendar/lib/model";
import { invitationData } from "@/apps/events/lib/agenda";
import { isOverdue } from "@/apps/tasks/lib/format/due";
import { taskDetails } from "@/apps/tasks/lib/model/task";
import { localDayKey } from "@/apps/tasks/lib/views/days";
import { appItemPage } from "@/lib/app-item";
import { encodeRef } from "@/lib/refs";
import { type DomainItem, isWorkbookIndex, MEAL_PLAN } from "../lib/model/discovery";
import { subjectOf } from "../lib/model/rdf";
import { itemHref } from "./presentation";

/** Events look a week ahead, so a quiet day still says what comes next. */
export const DAYS_AHEAD = 7;
const CALENDAR = `${NS.SCHEDULING}Calendar`;
/** A saved link isn't work begun, and a diary isn't shown unasked. */
const NOT_WORK = new Set(["bookmarks", "journal"]);

export interface TodayEvent {
  key: string;
  item: DomainItem;
  title: string;
  /** The local day it is listed under, `yyyy-mm-dd`; a running event is listed today. */
  day: string;
  /** Absent for an all-day event. */
  start?: Date | undefined;
  end?: Date | undefined;
  location?: string | undefined;
}

export interface TodayTask {
  item: DomainItem;
  title: string;
  day: string;
  overdue: boolean;
  /** Absent for a task due on a day, not at a time. */
  due?: Date | undefined;
}

/** What the Events and Tasks cards show, without the records it was read from. */
export interface TodayLists {
  events: (Omit<TodayEvent, "item"> & { href: string })[];
  tasks: (Omit<TodayTask, "item"> & { href: string; url: string })[];
  /** Something may be missing. */
  partial: boolean;
}

export function shiftDay(now: Date, days: number): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
}

/** One malformed record never hides the others. */
function tryRead<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

/** The day a record is listed under, or nothing outside the week that starts today. */
function dayOf(event: CalendarEvent, now: Date): string | undefined {
  const today = localDayKey(now);
  const start = typeof event.start === "string" ? event.start : localDayKey(event.start);
  if (start >= localDayKey(shiftDay(now, DAYS_AHEAD))) return undefined;
  if (start >= today) return start;
  // Began earlier: listed today only while it runs. A civil end date is exclusive.
  const { end } = event;
  const runs =
    typeof end === "string"
      ? end > today
      : end !== undefined && end > new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return runs ? today : undefined;
}

/**
 * This week's events, soonest first. It depends only on the day, not the minute, because
 * expanding long series is slow; `stillOn` then drops what has finished.
 */
export function weekEvents(
  items: readonly DomainItem[],
  now: Date,
  zone: string,
): { events: TodayEvent[]; unread: boolean } {
  let unread = false;
  // A day's margin on both sides: all-day dates are civil days, not instants in this zone.
  const from = shiftDay(now, -1);
  const to = shiftDay(now, DAYS_AHEAD + 1);
  const events = items
    .filter((item) => item.dataType?.id === "agenda" && item.subject.termType === "NamedNode")
    // A calendar is listed with its events but is not one.
    .filter((item) => !subjectOf(item.dataset, item.subject).types.includes(CALENDAR))
    .flatMap((item) => {
      const found = tryRead(() => {
        const invitation = invitationData(item.subject.value, item.dataset);
        if (invitation) {
          if (
            invitation.eventStatus === EVENT_STATUS.cancelled ||
            invitation.publication === "draft"
          )
            return [];
          // Home keeps this list for the week. Keep the following dates too so that
          // listsOn can advance offline, with room for the clock difference either side.
          return eventDates(invitation, { from: now, most: DAYS_AHEAD + 2 }).map(
            ({ start, end }) => ({
              name: invitation.name,
              location: invitation.location,
              start,
              end,
            }),
          );
        }
        const event = readEvent(item.subject.value, item.dataset);
        return event && expandEvent(event, from, to, zone);
      });
      // It may be on this week, so the week can't be called clear.
      if (!found) unread = true;
      return (found ?? []).flatMap((event): TodayEvent[] => {
        const day = dayOf(event, now);
        if (!day) return [];
        const timed = typeof event.start !== "string";
        return [
          {
            key: JSON.stringify([item.url, item.subject.value, event.start]),
            item,
            title: event.name,
            day,
            location: event.location,
            ...(timed
              ? { start: event.start as Date, end: new Date(event.end ?? event.start) }
              : {}),
          },
        ];
      });
    });
  events.sort(
    (a, b) =>
      a.day.localeCompare(b.day) ||
      (a.start?.getTime() ?? 0) - (b.start?.getTime() ?? 0) ||
      a.title.localeCompare(b.title),
  );
  return { events, unread };
}

/**
 * Whether events or tasks may be missing. A document cut to its newest records counts only
 * when it holds events or tasks, or nothing of it is shown: a long music import does not.
 */
export function mayMissToday(data: {
  status: string;
  items: readonly DomainItem[];
  failures: readonly unknown[];
  truncated: boolean;
  limited: ReadonlyMap<string, unknown>;
}): boolean {
  if (data.status !== "ready" || data.failures.length > 0 || data.truncated) return true;
  if (!data.limited.size) return false;
  const shown = data.items.filter((item) => data.limited.has(item.url));
  return (
    shown.some((item) => item.dataType?.id === "agenda" || item.dataType?.id === "tasks") ||
    new Set(shown.map((item) => item.url)).size < data.limited.size
  );
}

/** All-day events last the day; a timed one goes when it ends. */
export function stillOn(event: Pick<TodayEvent, "start" | "end">, now: Date): boolean {
  return !event.start || !event.end || event.end > now || event.start >= now;
}

/** What fits on Home: timed events first, so all-day ones never push out a meeting. */
export function headline<E extends Pick<TodayEvent, "day" | "start">>(
  events: readonly E[],
  limit: number,
): E[] {
  if (events.length <= limit) return [...events];
  const day = events[0]?.day;
  const chosen = new Set(
    [
      ...events.filter((event) => event.day === day && event.start),
      ...events.filter((event) => event.day === day && !event.start),
      ...events.filter((event) => event.day !== day),
    ].slice(0, limit),
  );
  return events.filter((event) => chosen.has(event));
}

/** Home and Tasks agree on the instant a timed task becomes late. */
const late = (day: string, due: Date | undefined, now: Date) =>
  isOverdue(due ? { due } : { allDay: day }, now);

/** Open tasks due today or earlier, oldest first. */
export function dueTasks(items: readonly DomainItem[], now: Date): TodayTask[] {
  const today = localDayKey(now);
  return items
    .filter((item) => item.dataType?.id === "tasks" && item.subject.value === `${item.url}#it`)
    .flatMap((item) => {
      const task = tryRead(() => taskDetails(item.url, item.dataset));
      if (task?.state !== "open" || !(task.allDay || task.dueDate)) return [];
      const day = task.allDay ?? tryRead(() => localDayKey(task.dueDate as Date));
      if (!day || day > today) return [];
      const due = task.allDay ? undefined : task.dueDate;
      return [
        { item, title: task.title, day, overdue: late(day, due, now), ...(due ? { due } : {}) },
      ];
    })
    .sort(
      (a, b) =>
        a.day.localeCompare(b.day) ||
        (a.due?.getTime() ?? 0) - (b.due?.getTime() ?? 0) ||
        a.title.localeCompare(b.title),
    );
}

/** Where a record opens: its own app, or Home's page for data no app shows. */
export function openIn(item: DomainItem, storageUrl: string) {
  // Apps open a document by its `#it`. One record of an import only has Home's page.
  const { termType, value } = item.subject;
  if (termType === "NamedNode" && value.includes("#") && !value.endsWith("#it"))
    return { app: "home" as const, href: itemHref(item) };
  // A hosted invitation also says schema:Event, but its own link opens Events.
  if (item.dataType?.id === "agenda") {
    const page = appItemPage(item.url, storageUrl);
    if (page?.app === "events") return { app: page.app, href: page.href };
  }
  const { app, href } = resolveSuiteResource(
    {
      url: isWorkbookIndex(item) ? new URL(".", item.url).href : item.url,
      rdfTypes: subjectOf(item.dataset, item.subject).types,
    },
    { encodeRef, storageUrl },
  );
  return href.startsWith("/drive/") && item.dataType?.id !== "files"
    ? { app: "home" as const, href: itemHref(item) }
    : { app, href };
}

/**
 * The coming week's events and tasks. More than one day of tasks, because a saved copy may be
 * opened tomorrow; `listsOn` picks a day's.
 */
export function todayLists(
  items: readonly DomainItem[],
  now: Date,
  zone: string,
  storageUrl: string,
): TodayLists {
  const { events, unread } = weekEvents(items, now, zone);
  return {
    partial: unread,
    events: events.map(({ item, ...event }) => ({
      ...event,
      href: openIn(item, storageUrl).href,
    })),
    tasks: dueTasks(items, shiftDay(now, DAYS_AHEAD)).map(({ item, ...task }) => ({
      ...task,
      url: item.url,
      href: openIn(item, storageUrl).href,
    })),
  };
}

/** The part of the lists that belongs to `now`, whichever day they were made on. */
export function listsOn({ events, tasks }: TodayLists, now: Date) {
  const today = localDayKey(now);
  return {
    events: events.flatMap((event) =>
      event.day >= today
        ? stillOn(event, now)
          ? [event]
          : []
        : // Listed under an earlier day: only a timed event says whether it still runs.
          event.end && event.end > now
          ? [{ ...event, day: today }]
          : [],
    ),
    tasks: tasks
      .filter((task) => task.day <= today)
      .map((task) => ({ ...task, overdue: late(task.day, task.due, now) })),
  };
}

/**
 * Where to go on with a record: itself, or its app when only the app's own page can open it. An
 * app lists what is in its own folder, so a record kept elsewhere stays on Home's page.
 */
function resumeIn(item: DomainItem, storageUrl: string) {
  // A week's plan is not a recipe: Recipes shows it on its own page, wherever it is kept.
  if (subjectOf(item.dataset, item.subject).types.includes(MEAL_PLAN))
    return { app: "recipes" as const, href: "/recipes?view=plan" };
  const found = openIn(item, storageUrl);
  const app = found.app === "home" ? item.dataType?.app : undefined;
  const page = app && appItemPage(item.url, storageUrl);
  return page && page.app === app ? { app, href: page.href } : found;
}

/** Work to pick up again: the latest documents, notes and files. */
export function recentWork(items: readonly DomainItem[], storageUrl: string, limit = 6) {
  return items
    .filter(
      (item) =>
        item.modified && item.domain.id === "documents" && !NOT_WORK.has(item.dataType?.id ?? ""),
    )
    .sort((a, b) => Date.parse(b.modified as string) - Date.parse(a.modified as string))
    .slice(0, limit)
    .map((item) => ({ item, ...resumeIn(item, storageUrl) }));
}
