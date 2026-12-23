// AUTHORED-BY Claude Opus 5.6
/** Calendars and events, on the Calendar app's own model, folders and expansion. */
import {
  buildCalendar,
  buildEvent,
  CALENDAR_CLASS,
  type CalendarEvent,
  expandEvent,
  parseCalendar,
  parseEvent,
  type RecurrenceRule,
  WEEKDAYS,
  type Weekday,
} from "@jeswr/solid-scheduling/events";
import { z } from "zod";
import type { PodPort } from "../pod-port.js";
import { defineTool, type PodTool, READ_HINTS } from "../tool.js";
import { EverydayToolError } from "./error.js";
import { type AppReader, itemId, withAppReader } from "./reader.js";
import {
  ADD_HINTS,
  hintField,
  hintOf,
  jsonResult,
  limitField,
  quoted,
  truncatedField,
} from "./result.js";
import { block, fold, line, words } from "./text.js";
import {
  addDays,
  type Clock,
  clock,
  dayInput,
  dayOf,
  dayText,
  instant,
  isoLocal,
  requireKnownZone,
  resolveDay,
  startOfDay,
  timeInput,
  timeZoneInput,
  validZone,
  whenText,
  ZONE_ASSUMED,
} from "./time.js";
import { ALLOW_SHARED, createDocument } from "./writer.js";

const FOLDER = "calendar/";
const DEFAULT_CALENDAR = "calendar/personal.ttl";
/** A longer list of occurrences would not fit an answer anyway. */
const MAX_OCCURRENCES = 5000;
const MAX_RANGE_DAYS = 366;

export interface CalendarPlace {
  url: string;
  name: string;
  events: string;
}

/** Every calendar the Calendar app lists: registered ones and those in its usual folder. */
export async function readCalendars(pod: PodPort, reader: AppReader): Promise<CalendarPlace[]> {
  const urls = new Set<string>();
  const [registered, usual] = await Promise.all([
    reader.registrations(CALENDAR_CLASS),
    reader.files(new URL(FOLDER, pod.root).href),
  ]);
  for (const entry of registered) {
    if (entry.instance) urls.add(entry.instance);
    if (entry.container) for (const url of await reader.files(entry.container)) urls.add(url);
  }
  for (const url of usual) if (url.endsWith(".ttl")) urls.add(url);
  const calendars = await reader.each(urls, ({ url, dataset }) => {
    const calendar = parseCalendar(url, dataset);
    return calendar
      ? { url, name: line(calendar.title), events: `${url.replace(/\.ttl$/, "")}/` }
      : undefined;
  });
  return calendars.sort((a, b) => a.name.localeCompare(b.name, "en"));
}

export const eventShape = z.object({
  id: z.string(),
  title: z.string(),
  when: z.string().describe("The date and time in words, in the result's timeZone."),
  start: z.string().describe("Local time with offset, or YYYY-MM-DD for an all-day event."),
  end: z.string().optional().describe("For an all-day event, its last day (inclusive)."),
  allDay: z.boolean(),
  calendar: z.string(),
  location: z.string().optional(),
  notes: z.string().optional(),
  repeats: z.string().optional().describe("Set on every occurrence of a repeating event."),
});
export type EventItem = z.output<typeof eventShape>;

const SHORT_DAY = Object.fromEntries(
  Object.entries(WEEKDAYS).map(([key, name]) => [key, name.slice(0, 3)]),
) as Record<Weekday, string>;

function repeatText(rule: RecurrenceRule, timeZone: string): string {
  const unit = { DAILY: "day", WEEKLY: "week", MONTHLY: "month", YEARLY: "year" }[rule.frequency];
  const every = (rule.interval ?? 1) === 1 ? `every ${unit}` : `every ${rule.interval} ${unit}s`;
  const days = rule.byDay?.length
    ? ` on ${rule.byDay.map((day) => SHORT_DAY[day]).join(", ")}`
    : "";
  const until =
    rule.until === undefined
      ? ""
      : ` until ${dayText(typeof rule.until === "string" ? rule.until : dayOf(rule.until, timeZone))}`;
  return `${every}${days}${rule.count === undefined ? "" : `, ${rule.count} times`}${until}`;
}

const LONGEST_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
/** Such a rule never happens, and looking for its first date would take a very long time. */
function neverHappens(rule: RecurrenceRule): boolean {
  const { byMonth, byMonthDay } = rule;
  return Boolean(
    byMonth?.length &&
      byMonthDay?.length &&
      !byMonth.some((month) =>
        byMonthDay.some((day) => day <= (LONGEST_MONTH[month - 1] as number)),
      ),
  );
}

/** Occurrences touching the civil days `from` to `to` (both included) in the zone. */
function occurrences(
  event: CalendarEvent,
  from: string,
  to: string,
  timeZone: string,
): CalendarEvent[] {
  if (event.recurrence) {
    const started =
      typeof event.start === "string" ? event.start : event.start.toISOString().slice(0, 10);
    if (started < "1900-01-01") throw new Error("series starts too long ago to expand");
    if (neverHappens(event.recurrence)) return [];
  }
  // An all-day event belongs to its dates, not to an instant, so its range is not shifted by zone.
  return typeof event.start === "string"
    ? expandEvent(
        event,
        new Date(`${from}T00:00:00Z`),
        new Date(`${addDays(to, 1)}T00:00:00Z`),
        timeZone,
      )
    : expandEvent(
        event,
        startOfDay(from, timeZone),
        startOfDay(addDays(to, 1), timeZone),
        timeZone,
      );
}

function describe(event: CalendarEvent, id: string, calendar: string, timeZone: string): EventItem {
  const common = {
    id,
    title: line(event.name) || "(no title)",
    calendar,
    location: line(event.location) || undefined,
    notes: block(event.description, 500),
    repeats: event.recurrence && repeatText(event.recurrence, timeZone),
  };
  if (typeof event.start === "string") {
    const last = event.end === undefined ? event.start : addDays(event.end as string, -1);
    return {
      ...common,
      when:
        last === event.start
          ? `${dayText(event.start)}, all day`
          : `${dayText(event.start)} to ${dayText(last)}, all day`,
      start: event.start,
      end: last,
      allDay: true,
    };
  }
  const end = event.end as Date | undefined;
  return {
    ...common,
    when: whenText(event.start, end, timeZone),
    start: isoLocal(event.start, timeZone),
    end: end && isoLocal(end, timeZone),
    allDay: false,
  };
}

/** Expanded events for a range, in date order with all-day events first each day. */
export async function readEvents(
  pod: PodPort,
  reader: AppReader,
  calendars: readonly CalendarPlace[],
  range: { from: string; to: string; timeZone: string },
): Promise<EventItem[]> {
  const files = await Promise.all(calendars.map((calendar) => reader.files(calendar.events)));
  const owner = new Map(
    calendars.flatMap((calendar, at) =>
      (files[at] ?? []).map((url) => [url, calendar.name] as const),
    ),
  );
  const found: { sort: string; item: EventItem }[] = [];
  const events = await reader.each(owner.keys(), ({ url, dataset }) => {
    const event = parseEvent(url, dataset);
    return event && { url, event };
  });
  for (const { url, event } of events) {
    // Expanding a long series takes real time that nothing can interrupt, so look between events.
    await new Promise((resolve) => setImmediate(resolve));
    if (!reader.active || found.length >= MAX_OCCURRENCES) {
      reader.incomplete = true;
      break;
    }
    try {
      for (const occurrence of occurrences(event, range.from, range.to, range.timeZone)) {
        const item = describe(occurrence, itemId(pod, url), owner.get(url) ?? "", range.timeZone);
        const day =
          typeof occurrence.start === "string"
            ? occurrence.start
            : dayOf(occurrence.start, range.timeZone);
        const time = typeof occurrence.start === "string" ? "" : occurrence.start.toISOString();
        found.push({ sort: `${day} ${time}`, item });
      }
    } catch (error) {
      reader.note(error);
    }
  }
  return found
    .sort((a, b) => (a.sort < b.sort ? -1 : a.sort > b.sort ? 1 : a.item.id < b.item.id ? -1 : 1))
    .map(({ item }) => item);
}

function findCalendar(
  calendars: readonly CalendarPlace[],
  name: string,
): CalendarPlace | undefined {
  const wanted = fold(name);
  return calendars.find((calendar) => fold(calendar.name) === wanted);
}

function unknownCalendar(calendars: readonly CalendarPlace[], name: string): EverydayToolError {
  return new EverydayToolError(
    calendars.length
      ? `There is no calendar called ${quoted(name)}. The calendars are: ${calendars.map((calendar) => quoted(calendar.name)).join(", ")}.`
      : `There is no calendar called ${quoted(name)}, because this pod has no calendars yet. Leave calendar out to use a new one called "Personal".`,
  );
}

const REPEATS: Record<string, RecurrenceRule> = {
  daily: { frequency: "DAILY" },
  weekdays: { frequency: "WEEKLY", byDay: ["MO", "TU", "WE", "TH", "FR"] },
  weekly: { frequency: "WEEKLY" },
  monthly: { frequency: "MONTHLY" },
  yearly: { frequency: "YEARLY" },
};

const addInput = z.object({
  title: z.string().trim().min(1).max(200),
  date: dayInput.describe('First day: YYYY-MM-DD, "today" or "tomorrow".'),
  startTime: timeInput
    .optional()
    .describe("24-hour HH:MM. Leave out for an all-day event such as a birthday or a trip."),
  endTime: timeInput.optional().describe("24-hour HH:MM. One hour after the start if left out."),
  endDate: dayInput
    .optional()
    .describe("Last day (inclusive) if the event ends on a later day than it starts."),
  timeZone: timeZoneInput,
  location: z.string().max(500).optional(),
  notes: z.string().max(10_000).optional(),
  calendar: z.string().max(200).optional().describe("Name of an existing calendar."),
  repeat: z.enum(["daily", "weekdays", "weekly", "monthly", "yearly"]).optional(),
  repeatUntil: dayInput.optional().describe("Last day the event may repeat on."),
  allowShared: z.boolean().optional().describe(ALLOW_SHARED),
});

/** Turn the request into the event the Calendar app would have saved. */
export function newEvent(input: z.output<typeof addInput>, at: Clock): CalendarEvent {
  if (input.startTime || !/^\d/.test(input.date))
    requireKnownZone(
      at,
      input.startTime ? "a time needs one to be right" : `it decides which day ${input.date} is`,
    );
  const first = resolveDay(input.date, at);
  const last = input.endDate ? resolveDay(input.endDate, at) : first;
  if (last < first) throw new EverydayToolError("The event would end before it starts.");
  if (!input.startTime && input.endTime)
    throw new EverydayToolError("Give a startTime as well, or leave endTime out for all day.");
  if (input.repeatUntil && !input.repeat)
    throw new EverydayToolError("repeatUntil needs repeat: daily, weekly and so on.");
  const until = input.repeatUntil && resolveDay(input.repeatUntil, at);
  if (until && until < first)
    throw new EverydayToolError("repeatUntil is before the first day of the event.");
  const recurrence = input.repeat && {
    ...(REPEATS[input.repeat] as RecurrenceRule),
    ...(until ? { until } : {}),
  };
  const common = {
    name: input.title,
    location: input.location?.trim() || undefined,
    description: input.notes?.trim() || undefined,
    uid: crypto.randomUUID(),
    ...(recurrence ? { recurrence } : {}),
  };
  if (!input.startTime) return { ...common, start: first, end: addDays(last, 1) };
  const start = instant(first, input.startTime, at.timeZone);
  let end: Date;
  if (input.endTime) {
    end = instant(last, input.endTime, at.timeZone);
    if (+end <= +start)
      throw new EverydayToolError(
        input.endDate
          ? "The event would end before it starts."
          : `${input.endTime} is not after ${input.startTime}. If the event ends the next day, pass endDate.`,
      );
  } else {
    if (last !== first)
      throw new EverydayToolError("Give an endTime for an event that ends on a later day.");
    end = new Date(+start + 3_600_000);
  }
  return { ...common, start, end, timeZone: at.timeZone };
}

export function calendarTools(
  pod: PodPort,
  readOnly: boolean,
  defaultZone: string | undefined,
): PodTool[] {
  return [
    defineTool(
      {
        name: "calendar_list",
        aliases: [],
        title: "See calendar events",
        readOnly: true,
        annotations: READ_HINTS,
        description:
          'List the person\'s calendar events for a day or a range of days, in date order. Repeating events are already worked out for you, and daylight saving is handled. Use for "what\'s on tomorrow?", "am I free on Friday?" or, with query, "when is the dentist?". For a general "what does my day look like?", use day_overview.',
        inputSchema: z.object({
          from: dayInput
            .default("today")
            .describe('First day: YYYY-MM-DD, "today" or "tomorrow". Default today.'),
          to: dayInput
            .optional()
            .describe("Last day, inclusive. Default: the same day as from. At most 366 days."),
          timeZone: timeZoneInput,
          calendar: z.string().max(200).optional().describe("Only this calendar, by name."),
          query: z
            .string()
            .max(200)
            .optional()
            .describe("Only events whose title, place or notes contain these words."),
          limit: limitField(50, 200),
        }),
        outputSchema: z.object({
          from: z.string(),
          to: z.string(),
          timeZone: z.string(),
          events: z.array(eventShape),
          calendars: z.array(z.string()),
          truncated: truncatedField,
          hint: hintField,
        }),
        async handler(input) {
          const at = clock(input.timeZone, defaultZone);
          const from = resolveDay(input.from, at);
          const to = input.to ? resolveDay(input.to, at) : from;
          if (to < from) throw new EverydayToolError("to is before from. Swap them.");
          if (addDays(from, MAX_RANGE_DAYS) <= to)
            throw new EverydayToolError("Ask for at most 366 days at a time.");
          const query = words(input.query ?? "");
          return withAppReader(pod, async (reader) => {
            const calendars = await readCalendars(pod, reader);
            const only = input.calendar && findCalendar(calendars, input.calendar);
            if (input.calendar && !only) throw unknownCalendar(calendars, input.calendar);
            const all = await readEvents(pod, reader, only ? [only] : calendars, {
              from,
              to,
              timeZone: at.timeZone,
            });
            reader.requireSomeAccess();
            const events = all.filter((event) => {
              const text = fold(`${event.title} ${event.location ?? ""} ${event.notes ?? ""}`);
              return query.every((word) => text.includes(word));
            });
            const shown = events.slice(0, input.limit);
            const more = events.length - shown.length;
            return jsonResult({
              from,
              to,
              timeZone: at.timeZone,
              events: shown,
              calendars: calendars.map((calendar) => calendar.name),
              truncated: more > 0 || reader.incomplete,
              hint: hintOf(
                more > 0 &&
                  `${more} more events are not shown. Ask for fewer days, or raise limit (up to 200).`,
                ...reader.hints(),
                !at.known && ZONE_ASSUMED,
                calendars.length === 0 &&
                  !reader.incomplete &&
                  "This pod has no calendars yet. calendar_add creates one.",
              ),
            });
          });
        },
      },
      readOnly,
    ),
    defineTool(
      {
        name: "calendar_add",
        aliases: [],
        title: "Add a calendar event",
        readOnly: false,
        annotations: ADD_HINTS,
        description:
          'Add one event to the person\'s calendar, where their Calendar app shows it. For example {"title":"Dentist","date":"tomorrow","startTime":"15:30","timeZone":"Europe/London"}, or {"title":"Holiday","date":"2027-07-03","endDate":"2027-07-10"} for all day. Nobody is invited and no reminder is set. It never changes or removes an existing event. For something to do rather than somewhere to be, use tasks_add.',
        inputSchema: addInput,
        outputSchema: z.object({
          added: eventShape,
          timeZone: z.string(),
          hint: hintField,
        }),
        async handler(input) {
          if (input.timeZone) validZone(input.timeZone);
          const at = clock(input.timeZone, defaultZone);
          const event = newEvent(input, at);
          const calendars = await withAppReader(pod, async (reader) => {
            const found = await readCalendars(pod, reader);
            reader.requireSomeAccess();
            // A partial list could make a second calendar, or say that one does not exist.
            if (reader.incomplete)
              throw new EverydayToolError(
                "The pod took too long to list its calendars, so nothing was saved. Try again.",
              );
            return found;
          });
          let target: CalendarPlace | undefined;
          if (input.calendar) {
            target = findCalendar(calendars, input.calendar);
            if (!target) throw unknownCalendar(calendars, input.calendar);
          } else
            target =
              calendars.find((calendar) => itemId(pod, calendar.url) === DEFAULT_CALENDAR) ??
              findCalendar(calendars, "Personal") ??
              calendars[0];
          const created = !target;
          if (!target) {
            const url = new URL(DEFAULT_CALENDAR, pod.root).href;
            await createDocument(pod, url, buildCalendar(url, { title: "Personal" }), {
              place: "the new calendar",
              listTool: "calendar_list",
              allowShared: input.allowShared,
            });
            target = { url, name: "Personal", events: `${url.slice(0, -4)}/` };
          }
          const url = new URL(`${crypto.randomUUID()}.ttl`, target.events).href;
          await createDocument(
            pod,
            url,
            buildEvent(url, { ...event, inCalendar: `${target.url}#it` }),
            {
              place: `the calendar ${quoted(target.name)}`,
              listTool: "calendar_list",
              allowShared: input.allowShared,
            },
          );
          return jsonResult({
            added: describe(event, itemId(pod, url), target.name, at.timeZone),
            timeZone: at.timeZone,
            hint: hintOf(
              created && 'This pod had no calendar, so one called "Personal" was created.',
              !input.calendar &&
                calendars.length > 1 &&
                `Other calendars: ${calendars
                  .filter((calendar) => calendar !== target)
                  .map((calendar) => quoted(calendar.name))
                  .join(", ")}.`,
            ),
          });
        },
      },
      readOnly,
    ),
  ];
}
