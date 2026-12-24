// AUTHORED-BY Claude Opus 5.6
/**
 * Changing or ending part of a repeating event, with the same outcome as the Calendar app: one
 * occurrence becomes an exception in the series and, if it only moved, an event of its own; a
 * change to the later ones ends the series there and starts another.
 */
import {
  asDate,
  type CalendarDate,
  type CalendarEvent,
  EventDoc,
  expandEvent,
  fromWallClock,
  NS,
  type RecurrenceRule,
  type Weekday,
  wallClock,
  writeRule,
} from "@jeswr/solid-scheduling/events";
import type { DatasetCore, Term } from "@rdfjs/types";
import type { Store } from "n3";
import { EverydayToolError } from "./error.js";
import { addDays, dayOf, startOfDay } from "./time.js";
import { FRESH } from "./writer.js";

/** Working through a repeating event can't be interrupted, so bound it: 68 years of days. */
export const EXPANSION = { maxDates: 25_000 };

export type Which = "this" | "following" | "all";
export interface SeriesChange {
  /** What the existing document becomes; null when it goes. */
  series: CalendarEvent | null;
  /** The part that now lives in a document of its own. */
  split?: CalendarEvent;
}

const civil = (date: CalendarDate): date is string => typeof date === "string";
const iso = (date: Date) => date.toISOString().slice(0, 10);

/** Occurrences touching the civil days `from` to `to` (both included) in the zone. */
export function occurrences(
  event: CalendarEvent,
  from: string,
  to: string,
  timeZone: string,
): CalendarEvent[] {
  if (event.recurrence) {
    const started = civil(event.start) ? event.start : iso(event.start);
    if (started < "1900-01-01") throw new Error("series starts too long ago to expand");
  }
  // An all-day event belongs to its dates, not to an instant, so its range is not shifted by zone.
  const [first, end] = civil(event.start)
    ? [asDate(from), asDate(addDays(to, 1))]
    : [startOfDay(from, timeZone), startOfDay(addDays(to, 1), timeZone)];
  return expandEvent(event, first, end, timeZone, EXPANSION);
}

/** Wall-clock fields as UTC fields, so that adding a day never meets a clock change. */
const wall = (date: CalendarDate, zone: string) =>
  civil(date) ? asDate(date) : wallClock(date, zone);

/**
 * What a series becomes when the occurrence starting at `at` is changed to `edited`, or removed
 * when that is null. `edited` is the changed occurrence, carrying the repeat rule it should have.
 */
export function changeSeries(
  series: CalendarEvent,
  at: CalendarDate,
  edited: CalendarEvent | null,
  which: Which,
  callerZone: string,
): SeriesChange {
  const rule = series.recurrence;
  if (!rule) return { series: edited };
  const zone = series.timeZone ?? callerZone;
  const allDay = civil(edited?.start ?? at);
  const by = edited ? +wall(edited.start, zone) - +wall(at, zone) : 0;
  const move = (date: CalendarDate): CalendarDate => {
    const to = new Date(+wall(date, zone) + by);
    return allDay ? iso(to) : fromWallClock(to, zone, "offset-before");
  };
  if (which === "this")
    return {
      series: { ...series, recurrence: { ...rule, exceptDate: [...(rule.exceptDate ?? []), at] } },
      ...(edited ? { split: { ...edited, recurrence: undefined } } : {}),
    };
  // How many came before counts towards a limited number of repeats, removed ones included.
  const earlier =
    +asDate(at) <= +asDate(series.start)
      ? 0
      : expandEvent(
          { ...series, recurrence: { ...rule, exceptDate: [] } },
          asDate(series.start),
          asDate(at),
          zone,
          EXPANSION,
        ).filter((one) => +asDate(one.start) < +asDate(at)).length;
  if (!earlier && !edited) return { series: null };
  // From the very start, "following" is all of it, which can keep its document.
  if (which === "all" || +asDate(at) === +asDate(series.start)) {
    if (!edited) return { series: null };
    const start = move(series.start);
    const length =
      edited.end === undefined ? undefined : +asDate(edited.end) - +asDate(edited.start);
    const end = length === undefined ? undefined : new Date(+asDate(start) + length);
    const next = edited.recurrence;
    return {
      series: {
        ...edited,
        start,
        end: end && (allDay ? iso(end) : end),
        recurrence: next && { ...next, exceptDate: next.exceptDate?.map(move) },
        uid: series.uid,
      },
    };
  }
  const until = civil(at) ? addDays(at, -1) : new Date(Math.floor(+at / 1000) * 1000 - 1000);
  const ended = earlier ? { ...series, recurrence: { ...rule, count: undefined, until } } : null;
  if (!edited) return { series: ended };
  const next = edited.recurrence;
  return {
    series: ended,
    split: {
      ...edited,
      recurrence: next && {
        ...next,
        count:
          next.count !== undefined && next.count === rule.count ? next.count - earlier : next.count,
        exceptDate: next.exceptDate?.filter((date) => +asDate(date) >= +asDate(at)).map(move),
      },
    },
  };
}

/** Keep the last day a rule names when an event changes between all-day and timed. */
export function ruleFor(rule: RecurrenceRule, start: CalendarDate, zone: string): RecurrenceRule {
  if (rule.until === undefined || civil(rule.until) === civil(start)) return rule;
  return {
    ...rule,
    until: civil(rule.until)
      ? fromWallClock(new Date(+asDate(rule.until) + 86_399_000), zone, "offset-before")
      : dayOf(rule.until, zone),
  };
}

const DAYS: readonly Weekday[] = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

/**
 * The rule for a series whose occurrences move from one day to another. A rule that names the
 * one day it falls on follows the move; one that names several has no single right answer.
 */
export function movedRule(rule: RecurrenceRule, from: string, to: string): RecurrenceRule {
  if (from === to) return rule;
  const next = { ...rule };
  const [before, after] = [asDate(from), asDate(to)];
  if (rule.byDay?.length) {
    if (rule.byDay.length > 1 || rule.frequency !== "WEEKLY") throw several();
    next.byDay = [DAYS[after.getUTCDay()] as Weekday];
  }
  if (rule.byMonthDay?.length) {
    if (rule.byMonthDay.length > 1 || rule.byMonthDay[0] !== before.getUTCDate()) throw several();
    next.byMonthDay = [after.getUTCDate()];
  }
  if (rule.byMonth?.length) {
    if (rule.byMonth.length > 1) throw several();
    next.byMonth = [after.getUTCMonth() + 1];
  }
  return next;
}
const several = () =>
  new EverydayToolError(
    'This event repeats on set days, so moving one of them to another day can only be done for that one: use which: "this". To change the days it repeats on, pass repeat, or ask the person to edit it in the Calendar app.',
  );

const same = (a: CalendarDate | undefined, b: CalendarDate | undefined) =>
  typeof a === typeof b && (a === b || +(a as Date) === +(b as Date));
const sameRule = (a?: RecurrenceRule, b?: RecurrenceRule) =>
  JSON.stringify(a) === JSON.stringify(b);

/** Whether anything the Calendar app shows would differ. */
export function sameEvent(a: CalendarEvent, b: CalendarEvent): boolean {
  return (
    same(a.start, b.start) &&
    same(a.end, b.end) &&
    (["name", "location", "description", "timeZone", "inCalendar", "uid"] as const).every(
      (key) => a[key] === b[key],
    ) &&
    sameRule(a.recurrence, b.recurrence)
  );
}

/** Remove a blank node that nothing points at any more, with everything only it led to. */
export function prune(dataset: DatasetCore, node: Term): void {
  if (node.termType !== "BlankNode" || dataset.match(null, null, node).size) return;
  for (const quad of [...dataset.match(node)]) {
    dataset.delete(quad);
    prune(dataset, quad.object);
  }
}

/**
 * Write only what differs between two versions of an event into its document, so that whatever
 * else another app keeps there stays.
 */
export function writeEvent(
  dataset: Store,
  url: string,
  before: CalendarEvent,
  after: CalendarEvent,
): void {
  const doc = new EventDoc(`${url}#it`, dataset, FRESH);
  const replaceNode = (predicate: string) => {
    const old = doc.nodes(predicate).map((node) => node as unknown as Term);
    doc.clear(predicate);
    for (const node of old) prune(dataset, node);
  };
  if (after.name !== before.name) doc.name = after.name;
  if (!same(after.start, before.start)) doc.start = after.start;
  if (!same(after.end, before.end)) doc.end = after.end;
  if (after.timeZone !== before.timeZone) doc.timeZone = after.timeZone;
  if (after.location !== before.location) {
    // A place with its own address is not shown as text; the new words stand in for it.
    replaceNode(`${NS.SCHEMA}location`);
    doc.location = after.location;
  }
  if (after.description !== before.description) doc.description = after.description;
  if (after.uid !== before.uid) doc.uid = after.uid;
  if (after.inCalendar !== before.inCalendar) doc.inCalendar = after.inCalendar;
  if (sameRule(after.recurrence, before.recurrence)) return;
  const predicate = `${NS.SCHEDULING}recurrence`;
  if (!after.recurrence) replaceNode(predicate);
  else writeRule(doc.nodes(predicate)[0] ?? doc.link(predicate), after.recurrence);
}
