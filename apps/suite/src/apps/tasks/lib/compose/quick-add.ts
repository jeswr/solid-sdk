// AUTHORED-BY Codex GPT-6.1-Sol
import { fieldLocale } from "../format/locale";
import { humanise, type RecurrenceRule } from "../model/recurrence";
import type { Reminder } from "../model/reminders";
import { parseQuickAdd as parseTokens } from "../quickadd";
import { MAX_MARKERS } from "../quickadd/bound";
import { reminderPhrase } from "../quickadd/parse";
import { localCalendar, toInstant } from "../quickadd/time";

export type ChipKind =
  | "due"
  | "repeat"
  | "project"
  | "section"
  | "label"
  | "priority"
  | "assignee"
  | "reminder";
export type ChipId = `${ChipKind}:${number}`;
/** Apart from any place in the text, so removing a typed section does not remove the default. */
export const DEFAULT_SECTION = -1;
export interface Chip {
  /** Stable for unchanged input: kind + UTF-16 span start (0 or below for defaults). */
  id: ChipId;
  kind: ChipKind;
  label: string;
  /** Half-open UTF-16 offsets into the original input; defaults have an empty span. */
  span: { start: number; end: number };
  invalid?: boolean;
}
export interface ComposeDue {
  date: Date;
  allDay?: string;
}
export interface ComposeSection {
  id: string;
  name: string;
  projectUrl: string;
}
/** Someone a project is shared with; the same person has one entry for each name they go by. */
export interface ComposePerson {
  webId: string;
  /** What can be typed for them. Absent when it could mean someone else too. */
  name?: string;
  /** The name to show. */
  label: string;
}
export interface ComposeContext {
  now: Date;
  tz: string;
  locale?: "en-GB" | "en-US";
  projects: { url: string; title: string }[];
  labels: string[];
  /** Named with "/" once the task's project is known. */
  sections?: ComposeSection[];
  /** Who a project's tasks can be given to: named with "+" once the task's project is known. */
  people?: (projectUrl: string) => readonly ComposePerson[];
  /** Chosen beside the title, so names are looked up there whatever project the title says. */
  projectUrl?: string;
  /** A sub-task stays where its parent is: "#" and "/" are only text. */
  subtask?: boolean;
  defaults?: { projectUrl?: string; sectionId?: string; sectionName?: string; due?: ComposeDue };
  /** Suppressed chip ids from removeChip; those tokens remain literal title text. */
  keepText?: Set<ChipId>;
}
export interface ComposeResult {
  title: string;
  /** Typed in its own field; the parser never sets it. */
  description?: string;
  due?: ComposeDue;
  recurrence?: RecurrenceRule;
  priority: 1 | 2 | 3 | 4;
  project?: { kind: "existing"; url: string } | { kind: "create"; name: string };
  sectionId?: string;
  assignee?: string;
  labels: { name: string; existing: boolean }[];
  reminders: Reminder[];
  chips: Chip[];
  canSubmit: boolean;
}

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 0; i < a.length; i++) {
    const next = [i + 1];
    for (let j = 0; j < b.length; j++)
      next.push(
        Math.min(
          (next[j] as number) + 1,
          (row[j + 1] as number) + 1,
          (row[j] as number) + (a[i] === b[j] ? 0 : 1),
        ),
      );
    row = next;
  }
  return row[b.length] as number;
}

/** Stable input order breaks ties within each matching tier. */
function matchName(name: string, names: string[]): string | undefined {
  const query = name.toLowerCase();
  return (
    names.find((name) => name.toLowerCase() === query) ??
    names.find((name) => name.toLowerCase().startsWith(query)) ??
    names.find((name) => {
      const value = name.toLowerCase();
      let index = 0;
      for (const char of value) if (char === query[index]) index++;
      return index === query.length || distance(query, value) <= 2;
    })
  );
}

function formatDue(due: ComposeDue, ctx: ComposeContext): string {
  const date = localCalendar(due.date, ctx.tz);
  const today = localCalendar(ctx.now, ctx.tz);
  const days =
    (Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) -
      Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())) /
    86400000;
  const label =
    days === 0
      ? "Today"
      : days === 1
        ? "Tomorrow"
        : new Intl.DateTimeFormat(fieldLocale(ctx.locale ?? "en-GB"), {
            timeZone: "UTC",
            ...(days > 1 && days <= 6
              ? ({ weekday: "short" } as const)
              : ({
                  day: "numeric",
                  month: "short",
                  ...(date.getUTCFullYear() === today.getUTCFullYear()
                    ? {}
                    : ({ year: "numeric" } as const)),
                } as const)),
          }).format(date);
  if (due.allDay) return label;
  const time = new Intl.DateTimeFormat(fieldLocale(ctx.locale ?? "en-GB"), {
    timeZone: "UTC",
    timeStyle: "short",
  }).format(date);
  return `${label} ${time}`;
}

function dueValue(due: NonNullable<ReturnType<typeof parseTokens>["due"]>, tz: string): ComposeDue {
  if (due.kind === "dateTime") return { date: new Date(due.dateTime) };
  const midnight = new Date(`${due.date}T00:00:00Z`);
  let date = toInstant(midnight, tz);
  if (!date) {
    // Midnight can be skipped while the calendar date still exists. Find the
    // transition's first instant, including gaps that end between whole hours.
    let lower = midnight.getTime() - 86400000;
    let upper = midnight.getTime() + 86400000;
    while (lower < upper) {
      const middle = Math.floor((lower + upper) / 2);
      if (localCalendar(new Date(middle), tz).toISOString().slice(0, 10) < due.date)
        lower = middle + 1;
      else upper = middle;
    }
    date = new Date(lower);
    if (localCalendar(date, tz).toISOString().slice(0, 10) !== due.date)
      throw new RangeError("Nonexistent local date");
  }
  return { date, allDay: due.date };
}

/** The longest of these names written after the marker, spaces included. */
function namedToken<T extends { name?: string }>(
  text: string,
  kind: "section" | "assignee",
  options: readonly T[],
  ctx: ComposeContext,
) {
  const sorted = options
    .flatMap((option) => (option.name ? [{ option, name: option.name }] : []))
    .sort((a, b) => b.name.length - a.name.length);
  const markers = kind === "section" ? /(?<!\S)\/(?=\S)/g : /(?<!\S)\+(?=\S)/g;
  for (const marker of [...text.matchAll(markers)].slice(0, MAX_MARKERS)) {
    const start = marker.index;
    if (ctx.keepText?.has(`${kind}:${start}`)) continue;
    const rest = text.slice(start + 1);
    const found = sorted.find(
      ({ name }) =>
        rest.slice(0, name.length).toLowerCase() === name.toLowerCase() &&
        /^[,.;!?]?(?:\s|$)/.test(rest.slice(name.length)),
    );
    if (found) return { option: found.option, start, end: start + 1 + found.name.length };
  }
}

/** Pure adapter: scheduling values use the model's shape; token offsets always refer to text. */
export function parseQuickAdd(text: string, ctx: ComposeContext): ComposeResult {
  let working = text;
  const chips: Chip[] = [];
  const reminders: Reminder[] = [];
  const keep = (kind: ChipKind, start = 0) => ctx.keepText?.has(`${kind}:${start}`) === true;
  const mask = (start: number, end: number) => {
    working = working.slice(0, start) + "\u0000".repeat(end - start) + working.slice(end);
  };
  for (const marker of [...text.matchAll(/(?<!\S)!\s*(?=[\p{L}\p{N}+-])/gu)].slice(
    0,
    MAX_MARKERS,
  )) {
    const start = marker.index;
    const rest = working.slice(start + marker[0].length);
    const offset = /^(\d+)\s*(h(?:ours?)?|m(?:inutes?)?|d(?:ays?)?)\s+before\b/i.exec(rest);
    let length: number;
    let reminder: Reminder;
    let when: string;
    if (offset) {
      length = offset[0].length;
      const unit = (offset[2] as string)[0]?.toLowerCase();
      const n = Number(offset[1]);
      reminder = { offset: unit === "d" ? `-P${n}D` : `-PT${n}${unit === "h" ? "H" : "M"}` };
      when = `${n} ${unit === "d" ? "day" : unit === "h" ? "hour" : "minute"}${n === 1 ? "" : "s"} before`;
    } else {
      const phrase = reminderPhrase(rest, ctx);
      if (!phrase) continue;
      const parsed = parseTokens(phrase, ctx);
      const span = parsed.spans.find((span) => span.kind === "due" && span.start === 0);
      if (!span || !parsed.due || span.end !== phrase.length) continue;
      length = span.end;
      const due = dueValue(parsed.due, ctx.tz);
      reminder = { time: due.date };
      when = formatDue(due, ctx);
    }
    const end = start + marker[0].length + length;
    mask(start, end);
    if (!keep("reminder", start)) {
      reminders.push(reminder);
      chips.push({
        id: `reminder:${start}`,
        kind: "reminder",
        label: `Remind ${when}`,
        span: { start, end },
      });
    }
  }
  let parsed = parseTokens(working, ctx);
  const titles = ctx.projects.map((project) => project.title);
  const named = parsed.project && matchName(parsed.project, titles);
  const projectSpan = parsed.spans.find((span) => span.kind === "project");
  const namesProject =
    projectSpan !== undefined &&
    !ctx.subtask &&
    !keep("project", projectSpan.start) &&
    // "Fix bug #12" names a ticket, not a project, unless a project's name starts that way.
    !(
      /^\d+$/.test(parsed.project as string) &&
      !ctx.projects.some((project) => project.title.startsWith(parsed.project as string))
    );
  // Undefined for a project that is still to be created: nothing in it can be named yet.
  const target =
    ctx.projectUrl ??
    (namesProject
      ? ctx.projects.find((project) => project.title === named)?.url
      : ctx.defaults?.projectUrl);
  const inSection = namedToken(
    working,
    "section",
    ctx.subtask ? [] : (ctx.sections ?? []).filter((section) => section.projectUrl === target),
    ctx,
  );
  const person = namedToken(working, "assignee", (target && ctx.people?.(target)) || [], ctx);
  // A section called "Friday" is not a date.
  for (const token of [inSection, person]) if (token) mask(token.start, token.end);
  if (inSection || person) parsed = parseTokens(working, ctx);
  const dueSpan = parsed.spans.find((span) => span.kind === "due");
  const repeatSpan = parsed.spans.find((span) => span.kind === "recurrence");
  const prioritySpan = parsed.spans.find((span) => span.kind === "priority");
  const result: ComposeResult = {
    title: "",
    priority: keep("priority", prioritySpan?.start) ? 4 : parsed.priority,
    labels: [],
    reminders,
    chips,
    canSubmit: false,
  };
  const due = keep("due", dueSpan?.start)
    ? undefined
    : parsed.due && !(keep("repeat", repeatSpan?.start) && !dueSpan)
      ? dueValue(parsed.due, ctx.tz)
      : ctx.defaults?.due;
  if (due) result.due = due;
  if (parsed.recurrence && !keep("repeat", repeatSpan?.start)) {
    result.recurrence = {
      frequency: parsed.recurrence.freq,
      interval: parsed.recurrence.interval,
      ...(parsed.recurrence.byDay ? { byDay: parsed.recurrence.byDay } : {}),
      ...(parsed.recurrence.bySetPos !== undefined ? { bySetPos: parsed.recurrence.bySetPos } : {}),
      ...(parsed.recurrence.byMonthDay ? { byMonthDay: parsed.recurrence.byMonthDay[0] } : {}),
    };
  }
  for (const span of parsed.spans) {
    const kind = span.kind === "recurrence" ? "repeat" : span.kind;
    if (kind === "project" ? !namesProject : keep(kind, span.start)) continue;
    let label: string;
    if (kind === "project") {
      const project = ctx.projects.find((project) => project.title === named);
      result.project = project
        ? { kind: "existing", url: project.url }
        : { kind: "create", name: parsed.project as string };
      label = project ? `#${project.title}` : `Create project '${parsed.project}'`;
    } else if (kind === "label") {
      const raw = text.slice(span.start + 1, span.end);
      const name = matchName(raw, ctx.labels);
      const resolved = { name: name ?? raw, existing: name !== undefined };
      if (!result.labels.some((label) => label.name.toLowerCase() === resolved.name.toLowerCase()))
        result.labels.push(resolved);
      label = `@${resolved.name}`;
    } else if (kind === "due") label = `Due ${formatDue(due as ComposeDue, ctx)}`;
    else if (kind === "repeat") {
      const rule = humanise(result.recurrence as RecurrenceRule, due?.date ?? ctx.now, ctx.tz);
      label = `Repeats ${rule.charAt(0).toLowerCase()}${rule.slice(1)}`;
    } else label = `P${result.priority}`;
    chips.push({
      id: `${kind}:${span.start}`,
      kind,
      label,
      span: { start: span.start, end: span.end },
    });
  }
  if (!result.project && ctx.defaults?.projectUrl)
    result.project = { kind: "existing", url: ctx.defaults.projectUrl };
  if (person) {
    result.assignee = person.option.webId;
    chips.push({
      id: `assignee:${person.start}`,
      kind: "assignee",
      label: `+${person.option.label}`,
      span: { start: person.start, end: person.end },
    });
  }
  if (inSection) {
    result.sectionId = inSection.option.id;
    chips.push({
      id: `section:${inSection.start}`,
      kind: "section",
      label: `/${inSection.option.name}`,
      span: { start: inSection.start, end: inSection.end },
    });
  } else if (
    ctx.defaults?.sectionId &&
    !keep("section", DEFAULT_SECTION) &&
    result.project?.kind === "existing" &&
    result.project.url === ctx.defaults.projectUrl
  ) {
    result.sectionId = ctx.defaults.sectionId;
    chips.push({
      id: `section:${DEFAULT_SECTION}`,
      kind: "section",
      label: ctx.defaults.sectionName ?? "Section",
      span: { start: 0, end: 0 },
    });
  }
  if (due && !chips.some((chip) => chip.kind === "due"))
    chips.push({
      id: "due:0",
      kind: "due",
      label: `Due ${formatDue(due, ctx)}`,
      span: { start: 0, end: 0 },
    });
  if (!due) {
    result.reminders = [];
    for (const chip of chips) if (chip.kind === "reminder") chip.invalid = true;
  }
  chips.sort((a, b) => a.span.start - b.span.start);
  let cursor = 0;
  const title: string[] = [];
  for (const chip of chips) {
    if (chip.span.start === chip.span.end) continue;
    title.push(text.slice(cursor, chip.span.start));
    cursor = chip.span.end;
  }
  title.push(text.slice(cursor));
  result.title = title.join(" ").trim().replace(/\s+/g, " ");
  result.canSubmit = result.title.length > 0;
  return result;
}

/**
 * Removing a chip restores only its literal token by suppressing its stable id.
 * Text remains unchanged (so spans stay valid). Pass the returned keepText into the next
 * parse; other tokens of that kind still parse. Clear/rebase ids when editing the text.
 */
export function removeChip(
  text: string,
  chip: Chip,
  keepText = new Set<ChipId>(),
): { text: string; keepText: Set<ChipId> } {
  return { text, keepText: new Set([...keepText, chip.id]) };
}
