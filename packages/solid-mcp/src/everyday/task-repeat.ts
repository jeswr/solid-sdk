// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
/**
 * Completing a repeating task as the Tasks app does: the finished one is kept as a closed copy
 * beside it, and the task itself moves on to its next date.
 */
import {
  type CalendarEvent,
  expandEvent,
  ModelNode,
  type RecurrenceRule,
  WEEKDAYS,
  type Weekday,
} from "@jeswr/solid-scheduling/events";
import { parseTask, Task, taskSubject } from "@jeswr/solid-task-model";
import { NS } from "@jeswr/suite-vocab";
import type { Term } from "@rdfjs/types";
import { DataFactory, type Store } from "n3";
import { MemoryNode } from "../memory-context.js";
import { EverydayToolError } from "./error.js";
import type { AppDocument, AppReader } from "./reader.js";
import { EXPANSION, prune } from "./series.js";
import { dayOf, startOfDay } from "./time.js";
import { relocated } from "./writer.js";

const S = NS.SCHEDULING;
/** Links a finished copy and the task it came from, so that neither app completes it twice. */
const OPERATION = `${S}completionOperation`;

export interface TaskRule {
  rule: RecurrenceRule;
  /** "The second Tuesday" is 2 with one weekday; the last is -1. */
  position: number | undefined;
}
const node = (dataset: Store, url: string) => new ModelNode(taskSubject(url), dataset, DataFactory);

const unreadableRule = () =>
  new EverydayToolError(
    "How often this task repeats can't be worked out here. Ask the person to tick it off in the Tasks app.",
  );

export function taskRule(dataset: Store, url: string): TaskRule | undefined {
  const [from] = node(dataset, url).nodes(`${S}recurrence`);
  if (!from) return undefined;
  const byDay = from.nodes(`${NS.SCHEMA}byDay`).map((day) => {
    const name = day.value.slice(day.value.lastIndexOf("/") + 1);
    const known = Object.entries(WEEKDAYS).find(([, value]) => value === name);
    if (!known) throw unreadableRule();
    return known[0] as Weekday;
  });
  const frequency = from.text(`${S}frequency`) as RecurrenceRule["frequency"];
  const monthDay = from.number(`${NS.SCHEMA}byMonthDay`);
  const position = from.number(`${S}bySetPos`);
  // Only combinations the Tasks app makes: guessing at another could set a wrong date.
  const known =
    position === undefined
      ? !byDay.length || frequency === "WEEKLY"
      : frequency === "MONTHLY" &&
        byDay.length === 1 &&
        monthDay === undefined &&
        [-1, 1, 2, 3, 4, 5].includes(position);
  if (!known || (monthDay !== undefined && frequency !== "MONTHLY")) throw unreadableRule();
  return {
    rule: {
      frequency,
      interval: from.number(`${S}interval`),
      count: from.number(`${S}count`),
      until: from.date(`${S}until`),
      byDay,
      byMonthDay: monthDay === undefined ? [] : [monthDay],
    },
    position,
  };
}

const PERIOD = { DAILY: 1, WEEKLY: 7, MONTHLY: 31, YEARLY: 366 };
const DAY = 86_400_000;

/** The first date after `due`: a civil day for an all-day task, or the same clock time in the zone. */
export function nextDue(
  { rule, position }: TaskRule,
  due: Date | string,
  timeZone: string,
): Date | string | undefined {
  const { until } = rule;
  const event: CalendarEvent = {
    name: "task",
    start: due,
    timeZone,
    recurrence: {
      ...rule,
      // The number of times is counted by the finished copies, not from the moved date.
      count: undefined,
      until: typeof due === "string" && until instanceof Date ? dayOf(until, timeZone) : until,
    },
  };
  const inPosition = (at: Date | string) => {
    if (position === undefined) return true;
    const day = typeof at === "string" ? at : dayOf(at, timeZone);
    const [year, month, date] = day.split("-").map(Number) as [number, number, number];
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return position === -1 ? date + 7 > last : Math.ceil(date / 7) === position;
  };
  const start = +new Date(due);
  const step = (rule.interval ?? 1) * PERIOD[rule.frequency] * DAY;
  let from = start + 1;
  // Mostly the next period has one; the 31st, 29 February or a fifth Monday can take longer.
  for (const periods of [2, 14, 60]) {
    const to = Math.min(start + periods * step, Date.UTC(9999, 0));
    try {
      const found = expandEvent(event, new Date(from), new Date(to), timeZone, EXPANSION).find(
        (one) => +new Date(one.start) > start && inPosition(one.start),
      );
      if (found) return found.start;
    } catch (error) {
      if (error instanceof RangeError || error instanceof TypeError) throw unreadableRule();
      throw error;
    }
    from = to;
  }
  return undefined;
}

/** The finished copies of a task beside it, and one whose completion was never finished. */
async function readCopies(reader: AppReader, original: AppDocument) {
  const subject = taskSubject(original.url);
  const folder = new URL(".", original.url).href;
  const known = new Set(
    node(original.dataset, original.url)
      .nodes(OPERATION)
      .map((n) => n.value),
  );
  const files = (await reader.files(folder)).filter((url) => url !== original.url);
  const copies = (
    await reader.each(files, ({ url, dataset }) => {
      const data = parseTask(url, dataset);
      return data?.state === "closed" && data.clonedFrom === subject
        ? {
            url,
            due: data.dueDate,
            ended: +(data.endedAt ?? 0),
            // Its own mark, which the task then lacks, means that saving stopped half way.
            orphan:
              !known.has(url) &&
              node(dataset, url)
                .nodes(OPERATION)
                .some((n) => n.value === url),
          }
        : undefined;
    })
  ).sort((a, b) => b.ended - a.ended);
  return { copies, complete: !reader.partial };
}

export interface Completion {
  /** The finished copy to save first; undefined when there is none to make. */
  copy?: { url: string; dataset: Store };
  /** When the task is due next; undefined when that was the last time. */
  next?: Date | string;
}

/** Work out a completion and change `document` to match. Save `copy` before it. */
export async function completeRepeating(
  document: AppDocument,
  {
    now,
    timeZone,
    due,
    read,
  }: {
    now: Date;
    timeZone: string;
    /** The day an all-day task is due on, else its due time. */
    due: Date | string | undefined;
    read: <T>(use: (reader: AppReader) => Promise<T>) => Promise<T>;
  },
): Promise<Completion> {
  const { url, dataset } = document;
  const repeat = taskRule(dataset, url);
  const task = new Task(taskSubject(url), dataset, DataFactory);
  const stored = task.dueDate;
  const { copies, complete } = await read((reader) => readCopies(reader, document));
  const orphans = copies.filter((copy) => copy.orphan);
  const orphan = orphans.find((copy) => copy.due && stored && +copy.due === +stored) ?? orphans[0];
  // Even an unbounded series may have an unlinked finished copy left by an
  // interrupted completion. A partial read cannot rule one out.
  if (!complete)
    throw new EverydayToolError(
      "The tasks already done could not all be read, so nothing was changed. Try again.",
    );
  const done = copies.length - orphans.length;
  const last = !repeat || (repeat.rule.count !== undefined && done + 1 >= repeat.rule.count);
  const next = last ? undefined : nextDue(repeat, due ?? now, timeZone);
  const mark = (where: Store, at: string, copy: string) => {
    const links = new MemoryNode(taskSubject(at), where, DataFactory).terms(OPERATION);
    links.add(DataFactory.namedNode(copy));
  };
  if (next === undefined) {
    task.state = "closed";
    task.modified = now;
    if (orphan) mark(dataset, url, orphan.url);
    return {};
  }
  const copyUrl = orphan?.url ?? new URL(`${crypto.randomUUID()}.ttl`, url).href;
  let copy: Store | undefined;
  if (!orphan) {
    copy = relocated(dataset, url, copyUrl);
    const finished = new Task(taskSubject(copyUrl), copy, DataFactory);
    finished.state = "closed";
    finished.endedAt = now;
    finished.modified = now;
    finished.clonedFrom = taskSubject(url);
    const own = node(copy, copyUrl);
    for (const predicate of [
      `${S}recurrence`,
      `${S}hasReminder`,
      OPERATION,
      `${NS.DCT}identifier`,
    ]) {
      const old = own.nodes(predicate).map((value) => value as unknown as Term);
      own.clear(predicate);
      for (const value of old) prune(copy, value);
    }
    mark(copy, copyUrl, copyUrl);
  }
  const at = typeof next === "string" ? startOfDay(next, timeZone) : next;
  const by = +at - +(stored ?? now);
  for (const reminder of node(dataset, url).nodes(`${S}hasReminder`)) {
    // One set before the due time moves with it by itself.
    const time = reminder.date(`${S}triggerTime`);
    if (time instanceof Date) reminder.setDate(`${S}triggerTime`, new Date(+time + by));
  }
  task.modified = now;
  mark(dataset, url, copyUrl);
  return { next, ...(copy ? { copy: { url: copyUrl, dataset: copy } } : {}) };
}
