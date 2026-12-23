// AUTHORED-BY Claude Opus 5.6
/**
 * What Home shows for today, read from the records it has already loaded: no extra requests,
 * and the same live updates and saved copies as the cards.
 */

import { resolveSuiteResource } from "@jeswr/suite-sdk/shared";
import { type CalendarEvent, expandEvent, parseEvent } from "@/apps/calendar/lib/model";
import { taskDetails } from "@/apps/tasks/lib/model/task";
import { localDayKey } from "@/apps/tasks/lib/views/days";
import { encodeRef } from "@/lib/refs";
import type { DomainItem } from "../lib/model/discovery";
import { subjectOf } from "../lib/model/rdf";
import { itemHref } from "./presentation";

/** Events look a week ahead, so a quiet day still says what comes next. */
const DAYS_AHEAD = 7;

export interface TodayEvent {
  key: string;
  item: DomainItem;
  title: string;
  /** The local day it is listed under, `yyyy-mm-dd`; a running event is listed today. */
  day: string;
  /** Absent for an all-day event. */
  start?: Date;
  location?: string | undefined;
}

export interface TodayTask {
  item: DomainItem;
  title: string;
  day: string;
  overdue: boolean;
  /** Absent for a task due on a day, not at a time. */
  due?: Date;
}

function shiftDay(now: Date, days: number): Date {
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

function listed(event: CalendarEvent, now: Date): Pick<TodayEvent, "day" | "start"> | undefined {
  const today = localDayKey(now);
  const last = localDayKey(shiftDay(now, DAYS_AHEAD));
  if (typeof event.start === "string") {
    // Civil dates: the end is exclusive, and no end means one day.
    const ended =
      typeof event.end === "string"
        ? event.end <= today && event.start < today
        : event.start < today;
    if (ended || event.start >= last) return undefined;
    return { day: event.start < today ? today : event.start };
  }
  const end = event.end === undefined ? event.start : new Date(event.end);
  const day = localDayKey(event.start);
  if (end < now || day >= last) return undefined;
  return { day: day < today ? today : day, start: event.start };
}

/** Events that are running or still to come in the next week, soonest first. */
export function upcomingEvents(
  items: readonly DomainItem[],
  now: Date,
  zone: string,
): TodayEvent[] {
  // A day's margin on both sides: all-day dates are civil days, not instants in this zone.
  const from = shiftDay(now, -1);
  const to = shiftDay(now, DAYS_AHEAD + 1);
  const events = items
    .filter((item) => item.dataType?.id === "agenda")
    .flatMap((item) =>
      (
        tryRead(() => {
          const event = parseEvent(item.url, item.dataset);
          return event && expandEvent(event, from, to, zone);
        }) ?? []
      ).flatMap((event) => {
        const when = listed(event, now);
        if (!when) return [];
        const { name: title, location } = event;
        return [{ key: JSON.stringify([item.url, event.start]), item, title, location, ...when }];
      }),
    );
  return events.sort(
    (a, b) =>
      a.day.localeCompare(b.day) ||
      (a.start?.getTime() ?? 0) - (b.start?.getTime() ?? 0) ||
      a.title.localeCompare(b.title),
  );
}

/** Open tasks due today or earlier, oldest first. */
export function dueTasks(items: readonly DomainItem[], now: Date): TodayTask[] {
  const today = localDayKey(now);
  return items
    .filter((item) => item.dataType?.id === "tasks")
    .flatMap((item) => {
      const task = tryRead(() => taskDetails(item.url, item.dataset));
      if (task?.state !== "open" || !(task.allDay || task.dueDate)) return [];
      const day = task.allDay ?? tryRead(() => localDayKey(task.dueDate as Date));
      if (!day || day > today) return [];
      const due = task.allDay ? undefined : task.dueDate;
      return [{ item, title: task.title, day, overdue: day < today, ...(due ? { due } : {}) }];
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
  const { app, href } = resolveSuiteResource(
    { url: item.url, rdfTypes: subjectOf(item.dataset, item.subject).types },
    { encodeRef, storageUrl },
  );
  return href.startsWith("/drive/") && item.dataType?.id !== "files"
    ? { app: "home" as const, href: itemHref(item) }
    : { app, href };
}

/** Work to pick up again: the latest changes to documents, notes, files and the like. */
export function recentWork(items: readonly DomainItem[], storageUrl: string, limit = 6) {
  return items
    .filter((item) => item.modified && item.domain.id === "documents")
    .sort((a, b) => Date.parse(b.modified as string) - Date.parse(a.modified as string))
    .slice(0, limit)
    .map((item) => ({ item, ...openIn(item, storageUrl) }));
}
