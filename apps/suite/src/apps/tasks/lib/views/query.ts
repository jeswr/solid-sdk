// AUTHORED-BY Claude Opus 5.6
/**
 * Filters written as text: `(today | overdue) & #Work & !@waiting`. `&` is and, `|` is or, `!` is
 * not, and brackets group. Everything between those signs is one condition.
 */
import { inputLocale } from "../format/locale";
import { parseQuickAdd } from "../quickadd";
import { addDays, dateFromDayKey, localDayKey } from "./days";
import { type LabelProject, labelUnion } from "./labels";
import { matchesText } from "./search";
import { taskDayKey } from "./today";
import type { TaskView } from "./types";

export interface QueryProject extends LabelProject {
  sections?: readonly { id: string; name: string }[];
  /** The URL of the project this one is shown inside. */
  parent?: string | undefined;
}
export interface QueryContext {
  now: Date;
  webId: string;
  projects: readonly QueryProject[];
  /** A person's name, for "assigned to: Mira". Without it only their WebID matches. */
  nameOf?: ((webId: string) => string) | undefined;
}
/** Decides one task; built once per list so that names are looked up only once. */
type Test = (task: TaskView) => boolean;
type Condition = (ctx: QueryContext) => Test;
export type ParsedQuery = { matches: Condition; error?: undefined } | { error: string };

export const MAX_QUERY = 500;

const day = (test: (key: string | undefined, today: string, now: Date) => boolean): Condition => {
  return ({ now }) => {
    const today = localDayKey(now);
    return (task) => test(taskDayKey(task), today, now);
  };
};
const within = (days: number): Condition =>
  day(
    (key, today, now) => key !== undefined && key >= today && key < localDayKey(addDays(now, days)),
  );

const fixed = new Map<string, Condition>(
  Object.entries({
    all: () => () => true,
    today: day((key, today) => key === today),
    tomorrow: day((key, _, now) => key === localDayKey(addDays(now, 1))),
    yesterday: day((key, _, now) => key === localDayKey(addDays(now, -1))),
    overdue: day((key, today) => key !== undefined && key < today),
    "no date": day((key) => key === undefined),
    // Both undated tasks and those due on a whole day, so "!no time" is what has a time of day.
    "no time": () => (task) => task.due === undefined || task.allDay !== undefined,
    recurring: () => (task) => task.recurring,
    "no priority": () => (task) => task.priority === 4,
    "no labels": () => (task) => task.labelIds.length === 0,
    "no section": () => (task) => task.sectionId === undefined,
    subtask: () => (task) => task.parentId !== undefined,
    "assigned to me":
      ({ webId }) =>
      (task) =>
        task.assignee === webId,
    "assigned to others":
      ({ webId }) =>
      (task) =>
        task.assignee !== undefined && task.assignee !== webId,
    assigned: () => (task) => task.assignee !== undefined,
    unassigned: () => (task) => task.assignee === undefined,
  } satisfies Record<string, Condition>),
);
/** Other ways people write the same thing, Todoist's among them. */
const aliases = new Map(
  Object.entries({
    "view all": "all",
    "over due": "overdue",
    od: "overdue",
    "no due date": "no date",
    "no due": "no date",
    "no due time": "no time",
    repeating: "recurring",
    "no label": "no labels",
    "sub-task": "subtask",
    "sub-tasks": "subtask",
    subtasks: "subtask",
    "assigned to: me": "assigned to me",
    "assigned to: others": "assigned to others",
  }),
);

/** Stands for `\*`, a star that is part of a name; nobody can type it into a one-line field. */
const STAR = "\u0001";
const plain = (text: string) => text.replaceAll(STAR, "*");

/** `work*` matches every name that starts with "work". */
function nameMatcher(pattern: string): (name: string) => boolean {
  const parts = pattern.toLowerCase().split("*").map(plain);
  if (parts.length === 1) return (name) => name.trim().toLowerCase() === parts[0];
  const [first = "", ...rest] = parts;
  const last = rest.pop() as string;
  return (name) => {
    const text = name.trim().toLowerCase();
    if (!text.startsWith(first)) return false;
    let at = first.length;
    for (const part of rest) {
      const found = text.indexOf(part, at);
      if (found < 0) return false;
      at = found + part.length;
    }
    return text.length - last.length >= at && text.endsWith(last);
  };
}

/** "-30 days", "+2 weeks" and "3 days ago", which nobody types to say when a task is due. */
const OFFSET = /^(?:([+-]\d{1,4}) (day|week)s?|(\d{1,4}) (day|week)s? ago|(yesterday))$/;

function dayOf(phrase: string, now: Date): string | undefined {
  const offset = OFFSET.exec(phrase);
  if (offset) {
    const [, signed, unit, ago, agoUnit] = offset;
    const count = signed ? Number(signed) : -Number(ago ?? 1);
    return localDayKey(addDays(now, count * ((unit ?? agoUnit) === "week" ? 7 : 1)));
  }
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const { due, title, spans } = parseQuickAdd(phrase, { now, tz, locale: inputLocale() });
  // "tomorrow #Work" is two conditions without the & between them, not a date.
  if (!due || title || spans.some((span) => span.kind !== "due")) return undefined;
  return due.kind === "date" ? due.date : localDayKey(new Date(due.dateTime));
}

const WEEKDAY = /^(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*$/;
const DAY_AND_MONTH = /^(?:\d{1,2}(?:st|nd|rd|th)? (?:of )?[a-z]+|[a-z]+ \d{1,2}(?:st|nd|rd|th)?)$/;
/** No task was made in the future, so "friday" and "3 apr" mean the last ones here. */
function pastDayOf(phrase: string, now: Date): string | undefined {
  const key = dayOf(phrase, now);
  if (key === undefined || key <= localDayKey(now)) return key;
  if (WEEKDAY.test(phrase)) return localDayKey(addDays(dateFromDayKey(key), -7));
  if (DAY_AND_MONTH.test(phrase)) {
    const year = Number(key.slice(0, 4)) - 1;
    return `${year}${key.slice(4)}`;
  }
  return key;
}
const createdDay = (task: TaskView) => task.created && localDayKey(task.created);

/** A date is read again each time, so "due before: friday" keeps meaning the next Friday. */
function dated(
  phrase: string,
  test: (key: string, wanted: string) => boolean,
  keyOf = taskDayKey,
  read = dayOf,
): Condition {
  // "3/4", "3-4-2027" and "3.4.2027", but not "2027-4-3" or "9-10am".
  if (/(?<![\d/-])\d{1,2}(?:[/-]\d{1,2}(?![\d]|\s*[ap]\.?m)|\.\d{1,2}\.\d{2,4})/i.test(phrase))
    throw new Error(
      `Write the month in "${phrase}" as a word, such as 3 Apr: people read such dates in two ways.`,
    );
  if (!read(phrase, new Date())) throw new Error(`"${phrase}" is not a date Tasks can read.`);
  return ({ now }) => {
    // Checked above. On a day when it can't be read, no comparison with it holds.
    const wanted = read(phrase, now) as string;
    return (task) => {
      const key = keyOf(task);
      return key !== undefined && test(key, wanted);
    };
  };
}

const comparisons = {
  before: (key: string, wanted: string) => key < wanted,
  after: (key: string, wanted: string) => key > wanted,
  on: (key: string, wanted: string) => key === wanted,
};

/** The projects themselves and everything inside them, however deep. */
function withSubprojects(projects: readonly QueryProject[], roots: Set<string>): Set<string> {
  const urls = new Set(roots);
  for (let size = -1; size !== urls.size; ) {
    size = urls.size;
    for (const { url, parent } of projects) if (parent && urls.has(parent)) urls.add(url);
  }
  return urls;
}

const JOIN = "Join conditions with & (and) or | (or).";

function condition(text: string): Condition {
  const term = text.toLowerCase().replace(/\s+/g, " ");
  const known = fixed.get(aliases.get(term) ?? term);
  if (known) return known;
  const priority = /^(?:p|priority )([1-4])$/.exec(term);
  if (priority) return () => (task) => task.priority === Number(priority[1]);
  const days = /^(?:next )?(\d{1,3}) days?$/.exec(term);
  if (days) return within(Number(days[1]));
  const search = /^search:\s*(.+)$/i.exec(text);
  if (search) return () => (task) => matchesText(task, plain(search[1] as string));
  const person = /^assigned to:?\s+(.+)$/i.exec(text);
  if (person)
    return ({ nameOf }) => {
      const matches = nameMatcher(person[1] as string);
      return ({ assignee }) => {
        if (assignee === undefined) return false;
        const name = nameOf?.(assignee).trim() ?? "";
        return [assignee, name, name.replace(/\s.*$/, "")].some(matches);
      };
    };
  const nested = text.startsWith("##");
  const name = text.slice(nested ? 2 : 1).trim();
  if (/^[@#/]/.test(text) && !name)
    throw new Error(
      `Write a ${text[0] === "@" ? "label" : text[0] === "#" ? "project" : "section"} name after ${nested ? "##" : text[0]}.`,
    );
  if (text.startsWith("@"))
    return ({ projects }) => {
      const matches = nameMatcher(name);
      const ids = new Set(
        labelUnion(projects, [])
          .filter((label) => matches(label.name))
          .flatMap((label) =>
            label.members.map((member) => `${member.projectUrl} ${member.labelId}`),
          ),
      );
      return (task) => task.labelIds.some((id) => ids.has(`${task.projectUrl} ${id}`));
    };
  if (text.startsWith("#"))
    return ({ projects }) => {
      const matches = nameMatcher(name);
      const urls = (test: (title: string) => boolean) =>
        new Set(projects.filter((project) => test(project.title)).map((project) => project.url));
      const found = nested ? withSubprojects(projects, urls(matches)) : urls(matches);
      // A project whose own name starts with "#" was always found by "##name".
      if (nested) for (const url of urls(nameMatcher(`#${name}`))) found.add(url);
      return (task) => found.has(task.projectUrl);
    };
  if (text.startsWith("/"))
    return ({ projects }) => {
      const matches = nameMatcher(name);
      const ids = new Set(
        projects.flatMap((project) =>
          (project.sections ?? [])
            .filter((section) => matches(section.name))
            .map((section) => section.id),
        ),
      );
      return (task) => task.sectionId !== undefined && ids.has(task.sectionId);
    };
  const bound = /^(?:due |date )?(before|after):?\s+(.+)$/.exec(term);
  if (bound) return dated(bound[2] as string, comparisons[bound[1] as "before" | "after"]);
  const created = /^created(?: (before|after|on))?:?\s+(.+)$/.exec(term);
  if (created)
    return dated(
      created[2] as string,
      comparisons[(created[1] ?? "on") as keyof typeof comparisons],
      createdDay,
      pastDayOf,
    );
  const on = /^(?:(?:due|date):?\s+)?(.+)$/.exec(term)?.[1] as string;
  if (dayOf(on, new Date())) return dated(on, comparisons.on);
  if (/\S\s+(?:[@#/]\S|p[1-4]\b)/i.test(text)) throw new Error(JOIN);
  const words = plain(text);
  throw new Error(`Tasks doesn't know "${words}". To look for words, write "search: ${words}".`);
}

/** Operators split conditions; `\` before one keeps it as part of a name. */
function tokens(text: string): string[] {
  const result: string[] = [];
  let word = "";
  const end = () => {
    if (word.trim()) result.push(`=${word.trim()}`);
    word = "";
  };
  for (let at = 0; at < text.length; at++) {
    const char = text[at] as string;
    if (char === "\\" && at + 1 < text.length) {
      const next = text[++at] as string;
      word += next === "*" ? STAR : next;
    } else if ("&|()".includes(char) || (char === "!" && !word.trim())) {
      end();
      result.push(char);
    } else word += char;
  }
  end();
  return result;
}

/** Never throws: text that cannot be read comes back with a sentence that says why. */
export function parseQuery(text: string): ParsedQuery {
  const list = tokens(text);
  let at = 0;
  const either = (): Condition => {
    const parts = [both()];
    while (list[at] === "|") {
      at++;
      parts.push(both());
    }
    if (parts.length === 1) return parts[0] as Condition;
    return (ctx) => {
      const tests = parts.map((part) => part(ctx));
      return (task) => tests.some((test) => test(task));
    };
  };
  const both = (): Condition => {
    const parts = [one()];
    while (list[at] === "&") {
      at++;
      parts.push(one());
    }
    if (parts.length === 1) return parts[0] as Condition;
    return (ctx) => {
      const tests = parts.map((part) => part(ctx));
      return (task) => tests.every((test) => test(task));
    };
  };
  const one = (): Condition => {
    const token = list[at++];
    if (token === "!") {
      const inner = one();
      return (ctx) => {
        const test = inner(ctx);
        return (task) => !test(task);
      };
    }
    if (token === "(") {
      const inner = either();
      if (list[at++] !== ")") throw new Error("A bracket is not closed.");
      return inner;
    }
    if (token?.startsWith("=")) return condition(token.slice(1));
    throw new Error(
      token === undefined
        ? "Something is missing at the end."
        : `Something is missing before "${token}".`,
    );
  };
  try {
    if (!list.length) throw new Error("Write what to look for, such as today & p1.");
    if (text.length > MAX_QUERY) throw new Error(`Keep the filter under ${MAX_QUERY} characters.`);
    const matches = either();
    if (at < list.length)
      throw new Error(list[at] === ")" ? "There is a closing bracket too many." : JOIN);
    return { matches };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

/** Keeps a name's own signs from being read as operators. */
export const quoteName = (name: string) => name.replace(/[&|()*\\]/g, "\\$&");
