// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3 Astra

import { durationMilliseconds } from "@jeswr/solid-scheduling/events";
import { type SuiteToken, tokens } from "@jeswr/suite-ui/tokens";
import { dateLocale } from "@/lib/dates";
import { type MonthCell, monthGrid } from "../lib/layout";
import type {
  CalendarDate,
  CalendarEvent,
  RecurrenceRule,
  Reminder,
  StoredItem,
  Weekday,
} from "../lib/model";
import type { DueTask } from "./due-task";
import type { CalendarAccount } from "./repository";

export const VIEWS = ["month", "week", "day", "agenda"] as const;
export type CalendarView = (typeof VIEWS)[number];
/**
 * The view an arrow, Home or End key selects in the Month | Week | Day | Agenda radio group,
 * starting from the focused option (the ARIA radio pattern: moving selects, wrapping at the
 * ends); undefined for any other key or a key with a modifier. In a right-to-left layout
 * ArrowLeft moves to the next option and ArrowRight to the previous one, as the toggle
 * group's roving focus does, so focus and selection stay on the same option.
 */
export function viewForKey(
  from: CalendarView,
  key: { key: string; altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean },
  dir: "ltr" | "rtl" = "ltr",
): CalendarView | undefined {
  if (key.altKey || key.ctrlKey || key.metaKey || key.shiftKey) return undefined;
  const index = VIEWS.indexOf(from);
  const forward = dir === "rtl" ? -1 : 1;
  const step: Record<string, number> = {
    ArrowRight: index + forward,
    ArrowDown: index + 1,
    ArrowLeft: index - forward,
    ArrowUp: index - 1,
    Home: 0,
    End: VIEWS.length - 1,
  };
  const next = step[key.key];
  return next === undefined ? undefined : VIEWS[(next + VIEWS.length) % VIEWS.length];
}
export interface CalendarInfo {
  url: string;
  title: string;
  colour: string;
  etag: string | null;
  container: string;
  /** Written by an import, which replaces it when it next runs: shown, never changed here. */
  imported?: true;
  /** The events the person hosts in the Events app (`hosted-events.ts`): changed there, not here. */
  hosted?: true;
  /** Kept in someone else's pod, and added to this person's list. */
  shared?: SharedFrom;
}
export interface SharedFrom {
  /** The address it is kept at; the owner's name is only what they, or their pod, say it is. */
  host: string;
  owner?: string;
  /** Whether this account may add, change and delete events there. */
  canEdit: boolean;
  /** Last known access while offline. Only a fresh answer can authorise sending a change. */
  savedAccess?: true;
  /** What its documents are saved with: scoped to where it is kept. */
  account: CalendarAccount;
  /** The same, reading through the copy this device keeps for offline use. */
  reader: CalendarAccount;
}
/** Shown, but never changed here. */
export const isReadOnly = ({
  imported,
  hosted,
  shared,
}: Pick<CalendarInfo, "imported" | "hosted" | "shared">) =>
  Boolean(imported || hosted || (shared && !shared.canEdit));
/** "Bob Meadow (bob.example)", or the host alone. */
export const sharedOwner = ({ owner, host }: Pick<SharedFrom, "owner" | "host">) =>
  owner ? `${owner} (${host})` : host;
/** The account that reads and writes a calendar's documents. */
export const accountOf = (account: CalendarAccount, { shared }: Pick<CalendarInfo, "shared">) =>
  shared?.account ?? account;
export interface Occurrence extends StoredItem<CalendarEvent> {
  id: string;
  calendar: CalendarInfo;
}
// Store portable colours from the suite's app tokens. Chips use neutral theme text/surfaces.
export const PALETTE = [
  "--app-calendar",
  "--app-drive",
  "--app-tasks",
  "--app-chat",
  "--app-mail",
  "--app-home",
  "--app-notes",
  "--app-photos",
].map((name) => (tokens.find((token) => token.name === name) as SuiteToken).light);
/** What each colour of the palette is called, in the same order. */
export const COLOUR_NAMES = [
  "Brown",
  "Blue",
  "Green",
  "Purple",
  "Red",
  "Teal",
  "Olive",
  "Pink",
] as const;
/** Only portable hex colours and our literal theme palette may reach CSS. */
export function calendarColour(url: string, value?: string): string {
  if (
    value &&
    (/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(value) || PALETTE.includes(value))
  )
    return value;
  let hash = 0;
  for (const char of url) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  return PALETTE[hash % PALETTE.length] as string;
}
export function isView(value: string): value is CalendarView {
  return VIEWS.some((v) => v === value);
}
export function dateKey(date: CalendarDate): string {
  if (typeof date === "string") return date;
  return `${date.getFullYear().toString().padStart(4, "0")}-${(date.getMonth() + 1).toString().padStart(2, "0")}-${date.getDate().toString().padStart(2, "0")}`;
}
export function localDate(key: string): Date {
  return new Date(`${key}T00:00:00`);
}
export function parseDate(value: string | null | undefined, today = new Date()): string {
  if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = localDate(value);
    if (
      Number.isFinite(+date) &&
      dateKey(date) === value &&
      date.getFullYear() >= 1 &&
      date.getFullYear() <= 9999
    )
      return value;
  }
  return dateKey(today);
}
export function addDays(key: string, days: number): string {
  const date = localDate(key);
  date.setDate(date.getDate() + days);
  return dateKey(date);
}
export function addMonths(key: string, months: number): string {
  const date = localDate(key);
  const day = date.getDate();
  date.setDate(1);
  date.setMonth(date.getMonth() + months);
  const last = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  date.setDate(Math.min(day, last));
  return dateKey(date);
}
export function visibleRange(
  view: CalendarView,
  key: string,
  weekStart: number,
  agendaDays = 30,
): { from: string; to: string } {
  if (view === "month") {
    const date = localDate(key);
    const grid = monthGrid(date.getFullYear(), date.getMonth() + 1, weekStart);
    return {
      from: (grid.flat()[0] as MonthCell).date,
      to: addDays((grid.flat()[41] as MonthCell).date, 1),
    };
  }
  const from =
    view === "week" ? addDays(key, -((localDate(key).getDay() - weekStart + 7) % 7)) : key;
  return { from, to: addDays(from, view === "week" ? 7 : view === "agenda" ? agendaDays : 1) };
}
/**
 * The month-aligned window loaded for a visible range: two whole months either side, so
 * stepping nearby (or going offline) reuses one cached load instead of refetching.
 */
export function warmWindow(from: string, to: string): { from: string; to: string } {
  const first = (key: string) => `${key.slice(0, 8)}01`;
  return { from: addMonths(first(from), -2), to: addMonths(first(addDays(to, -1)), 3) };
}
/**
 * Reuse any loaded window (same account and calendars) that covers [from, to); otherwise
 * warm a new one. `keys` are `rangeKey` values of the range cache.
 */
export function loadWindow(
  keys: Iterable<string>,
  webId: string,
  calendars: string[],
  from: string,
  to: string,
): { from: string; to: string } {
  const base = JSON.stringify([webId, [...calendars].sort()]);
  for (const key of keys) {
    const [owner, loaded, start, end] = JSON.parse(key) as [string, string[], string, string];
    if (JSON.stringify([owner, loaded]) === base && start <= from && to <= end)
      return { from: start, to: end };
  }
  return warmWindow(from, to);
}
/** Whether an event overlaps the half-open civil range [from, to). */
export function occursIn(event: CalendarEvent, from: string, to: string): boolean {
  return occursOn(event, from) || (dateKey(event.start) >= from && dateKey(event.start) < to);
}
export function stepDate(view: CalendarView, key: string, step: number): string {
  return view === "month"
    ? addMonths(key, step)
    : addDays(key, step * (view === "week" ? 7 : view === "agenda" ? 30 : 1));
}
export function calendarHref(view: CalendarView, date: string): string {
  return `/calendar/${view}?d=${encodeURIComponent(date)}`;
}
export function rangeKey(webId: string, calendars: string[], from: string, to: string): string {
  return JSON.stringify([webId, [...calendars].sort(), from, to]);
}
/** `short` fits a phone's toolbar: "Wed 23 Dec", "21 – 27 Dec", without the year. */
export function rangeTitle(
  view: CalendarView,
  date: string,
  weekStart: number,
  short = false,
): string {
  const start = localDate(date);
  if (short && view !== "month") {
    const text = (key: string, options: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat(dateLocale(), options).format(localDate(key)).replace(",", "");
    const dayMonth = { day: "numeric", month: "short" } as const;
    if (view === "day") return text(date, { ...dayMonth, weekday: "short" });
    const range = visibleRange(view, date, weekStart);
    const last = addDays(range.to, -1);
    // Within a month the language decides which part comes first: "Dec 20 – 26", "20 – 26 Dec".
    if (range.from.slice(0, 7) === last.slice(0, 7))
      return new Intl.DateTimeFormat(dateLocale(), dayMonth).formatRange(
        localDate(range.from),
        localDate(last),
      );
    return `${text(range.from, dayMonth)} – ${text(last, dayMonth)}`;
  }
  if (view === "day")
    return new Intl.DateTimeFormat(dateLocale(), {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    })
      .format(start)
      .replace(",", "");
  if (view === "month")
    return new Intl.DateTimeFormat(dateLocale(), { month: "long", year: "numeric" }).format(start);
  const range = visibleRange(view, date, weekStart);
  return new Intl.DateTimeFormat(dateLocale(), {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).formatRange(localDate(range.from), localDate(addDays(range.to, -1)));
}
export function occursOn(event: CalendarEvent, day: string): boolean {
  const start = typeof event.start === "string" ? +localDate(event.start) : +event.start;
  const end =
    event.end === undefined
      ? typeof event.start === "string"
        ? +localDate(addDays(event.start, 1))
        : start + 1
      : typeof event.end === "string"
        ? +localDate(event.end)
        : +event.end;
  return start < +localDate(addDays(day, 1)) && end > +localDate(day);
}
export function eventTime(event: CalendarEvent): string {
  if (typeof event.start === "string") return "All day";
  const format = new Intl.DateTimeFormat(dateLocale(), { hour: "2-digit", minute: "2-digit" });
  return event.end instanceof Date
    ? `${format.format(event.start)}–${format.format(event.end)}`
    : format.format(event.start);
}
/** In the reader's time, unless a zone is named. */
export function eventDateRange(event: CalendarEvent, timeZone?: string): string {
  const format = new Intl.DateTimeFormat(dateLocale(), { dateStyle: "full" });
  if (typeof event.start === "string") {
    const end = typeof event.end === "string" ? addDays(event.end, -1) : event.start;
    return `${format.formatRange(localDate(event.start), localDate(end))} · All day`;
  }
  const timed = new Intl.DateTimeFormat(dateLocale(), {
    dateStyle: "full",
    timeStyle: "short",
    ...(timeZone && { timeZone }),
  });
  return event.end instanceof Date
    ? timed.formatRange(event.start, event.end)
    : timed.format(event.start);
}
export function recurrenceSummary(rule: RecurrenceRule): string {
  const frequency = { DAILY: "Daily", WEEKLY: "Weekly", MONTHLY: "Monthly", YEARLY: "Yearly" }[
    rule.frequency
  ];
  const base =
    rule.interval && rule.interval > 1
      ? `Every ${rule.interval} ${{ DAILY: "days", WEEKLY: "weeks", MONTHLY: "months", YEARLY: "years" }[rule.frequency]}`
      : frequency;
  const days = { MO: "Mon", TU: "Tue", WE: "Wed", TH: "Thu", FR: "Fri", SA: "Sat", SU: "Sun" };
  const weekdays = rule.byDay?.map((day) => {
    const name = days[day.slice(-2) as Weekday];
    if (day.length === 2) return name;
    const nth = Number(day.slice(0, -2));
    return `the ${nth === -1 ? "last" : ["first", "second", "third", "fourth"][nth - 1]} ${name}`;
  });
  return `${base}${weekdays?.length ? ` on ${weekdays.join(", ")}` : ""}${rule.count ? ` · ${rule.count} occurrences` : ""}${rule.until ? ` · until ${new Intl.DateTimeFormat(dateLocale(), { dateStyle: "medium" }).format(typeof rule.until === "string" ? localDate(rule.until) : rule.until)}` : ""}`;
}
export interface Preferences {
  hidden: string[];
  view: CalendarView;
  weekStart: number;
  /** The person picked `weekStart` themselves; otherwise it follows the browser's language. */
  weekStartChosen?: boolean;
  /** Other people's calendars whose reminders this device shows: none unless switched on. */
  reminders?: string[];
  /** The colour chosen for the events the person hosts. */
  hostedColour?: string;
}
export function preferencesKey(webId: string): string {
  return `suite:calendar:${webId}`;
}
export function defaultWeekStart(locale?: {
  region?: string;
  weekInfo?: { firstDay: number };
  getWeekInfo?: () => { firstDay: number };
}): number {
  const first = locale?.weekInfo?.firstDay ?? locale?.getWeekInfo?.().firstDay;
  return first === undefined ? 1 : first % 7;
}
/**
 * The first day of the week where the person is, from the browser's languages. A language without
 * a region ("en") says nothing about the place, so the next one is asked; Monday if none knows.
 */
export function browserWeekStart(languages: readonly string[]): number {
  for (const language of languages)
    try {
      const locale = new Intl.Locale(language);
      if (locale.region) return defaultWeekStart(locale);
    } catch {
      /* Not a language tag. */
    }
  return 1;
}
/** Only a chosen first day is stored, so an unchosen one keeps following the browser. */
export function storedPreferences({ weekStart, weekStartChosen, ...rest }: Preferences): string {
  return JSON.stringify(weekStartChosen ? { ...rest, weekStart, weekStartChosen } : rest);
}
export function readPreferences(raw: string | null, weekStart: number): Preferences {
  const fallback: Preferences = { hidden: [], view: "week", weekStart };
  if (!raw) return fallback;
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== "object") return fallback;
    const texts = (list: unknown): string[] =>
      Array.isArray(list) ? list.filter((id): id is string => typeof id === "string") : [];
    const reminders = texts(value.reminders);
    return {
      hidden: texts(value.hidden),
      ...(reminders.length ? { reminders } : {}),
      ...(typeof value.hostedColour === "string" ? { hostedColour: value.hostedColour } : {}),
      view: isView(value.view) ? value.view : "week",
      ...(Number.isInteger(value.weekStart) && value.weekStart >= 0 && value.weekStart <= 6
        ? // Earlier versions stored the default too; one equal to it still follows the browser.
          {
            weekStart: value.weekStart,
            ...(value.weekStartChosen !== true && value.weekStart === weekStart
              ? {}
              : { weekStartChosen: true }),
          }
        : { weekStart }),
    };
  } catch {
    return fallback;
  }
}
/** Whether this device reminds the person of a calendar's events: another person's only if asked. */
export const remindsOf = ({ reminders = [] }: Preferences, { url, shared }: CalendarInfo) =>
  !shared || reminders.includes(url);
export function setReminding(prefs: Preferences, url: string, on: boolean): Preferences {
  const { reminders = [], ...rest } = prefs;
  const others = reminders.filter((id) => id !== url);
  const next = on ? [...others, url] : others;
  return next.length ? { ...rest, reminders: next } : rest;
}
/** The settings without anything about a calendar that left the list. */
export const forgetCalendar = (prefs: Preferences, url: string): Preferences => ({
  ...setReminding(prefs, url, false),
  hidden: prefs.hidden.filter((id) => id !== url),
});
export function projectTimed(events: Occurrence[], from: string, dayCount: number) {
  return Array.from({ length: dayCount }, (_, day) => {
    const date = addDays(from, day);
    return events
      .filter((e) => !spansDays(e.data) && occursOn(e.data, date))
      .map((event) => {
        const start = event.data.start as Date;
        const end = event.data.end instanceof Date ? event.data.end : new Date(+start + 1800000);
        const startMinute = dateKey(start) < date ? 0 : start.getHours() * 60 + start.getMinutes();
        const endMinute = dateKey(end) > date ? 1440 : end.getHours() * 60 + end.getMinutes();
        return {
          id: `${event.id}:${day}`,
          day,
          startMinute,
          endMinute: Math.min(1440, Math.max(startMinute + 1, endMinute)),
          event,
        };
      });
  }).flat();
}
/** A multi-day occurrence is listed on every intersecting visible civil day; tasks when due. */
export function agendaGroups(
  events: Occurrence[],
  from: string,
  to: string,
  tasks: readonly DueTask[] = [],
): { day: string; events: Occurrence[]; tasks: DueTask[] }[] {
  const groups: ReturnType<typeof agendaGroups> = [];
  for (let day = from; day < to; day = addDays(day, 1)) {
    const matches = events.filter((event) => occursOn(event.data, day));
    const due = tasks.filter((task) => dateKey(task.due) === day);
    if (matches.length || due.length) groups.push({ day, events: matches, tasks: due });
  }
  return groups;
}

export function reminderSummary(reminder: Reminder): string {
  if (reminder.triggerTime)
    return new Intl.DateTimeFormat(dateLocale(), {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(reminder.triggerTime);
  const seconds = durationMilliseconds(reminder.triggerOffset as string) / 1000;
  if (seconds === 0) return "At event start";
  let remaining = Math.abs(seconds);
  const labels: string[] = [];
  for (const [scale, label] of [
    [86400, "day"],
    [3600, "hour"],
    [60, "minute"],
    [1, "second"],
  ] as const) {
    const count = Math.floor(remaining / scale);
    if (count) {
      labels.push(`${count} ${label}${count === 1 ? "" : "s"}`);
      remaining %= scale;
    }
  }
  return `${labels.join(" ")} ${seconds < 0 ? "before" : "after"}`;
}

/** Milliseconds in a day, the length from which a timed event belongs in the all-day row. */
const DAY = 86400000;
/** Shown as a bar over whole days: an all-day event, or a timed one of a day or longer. */
export function spansDays({ start, end }: CalendarEvent): boolean {
  return typeof start === "string" || (end instanceof Date && +end - +start >= DAY);
}
/** Where a new event starts when none was picked: the next full hour today, 09:00 another day. */
export function newEventTimes(day: string, now = new Date()): { start: Date; end: Date } {
  const start = localDate(day);
  start.setHours(day === dateKey(now) ? now.getHours() + 1 : 9);
  return { start, end: new Date(+start + 3600000) };
}
/** The minute a time grid opens at: a little before now, else before the first event, else 08:00. */
export function openingMinute(events: Occurrence[], days: readonly string[], now: Date): number {
  if (days.includes(dateKey(now))) return Math.max(0, now.getHours() * 60 + now.getMinutes() - 90);
  const starts = events
    .filter((event) => !spansDays(event.data))
    .map(({ data }) => (data.start as Date).getHours() * 60 + (data.start as Date).getMinutes());
  return starts.length ? Math.max(0, Math.min(...starts) - 30) : 480;
}

/** Whether a calendar is the one that failed, or in the folder of imports that did. */
const within = (calendar: string, failed: string) =>
  calendar === failed || (failed.endsWith("/") && calendar.startsWith(failed));
/** Reconcile only a selection that intersects the refreshed range. */
export function reconcileOccurrence(
  selected: Occurrence | undefined,
  events: Occurrence[],
  from: string,
  to: string,
  failedCalendars: string[] = [],
): Occurrence | undefined {
  if (!selected || failedCalendars.some((url) => within(selected.calendar.url, url)))
    return selected;
  const start = dateKey(selected.data.start);
  if (start >= to || (start < from && !occursOn(selected.data, from))) return selected;
  return events.find((event) => event.id === selected.id);
}
