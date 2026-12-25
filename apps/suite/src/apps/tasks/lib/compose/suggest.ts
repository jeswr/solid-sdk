// AUTHORED-BY Claude Opus 5.6
/** Suggestions while typing `#project`, `/section`, `+person`, `@label` or `!priority` in a new task's title. */
import type { ComposeContext, ComposePerson } from "./quick-add";

/** What the title can name, already narrowed to the task's project. */
export type SuggestContext = Pick<ComposeContext, "projects" | "labels" | "sections"> & {
  people?: readonly ComposePerson[];
};

export interface SuggestToken {
  marker: "#" | "/" | "+" | "@" | "!";
  /** What follows the marker, up to the caret. */
  query: string;
  start: number;
  end: number;
}
export type SuggestionKind = "project" | "section" | "assignee" | "label" | "priority" | "reminder";
export interface Suggestion {
  id: string;
  kind: SuggestionKind;
  label: string;
  /** Text that replaces the token, when quick add can read the choice back from the title. */
  insert?: string;
  /** Names with spaces cannot be written as one token, so they are set beside the title. */
  projectUrl?: string;
  labelName?: string;
  /** Someone whose name another member shares, chosen beside the title for the same reason. */
  assignee?: string;
}
const LIMIT = 6;
const NAME = /^[\p{L}\p{N}_][\p{L}\p{N}_-]*$/u;
const PRIORITIES: Suggestion[] = [1, 2, 3, 4].map((level) => ({
  id: `p${level}`,
  kind: "priority",
  label: `Priority ${level}`,
  insert: `p${level}`,
}));
const REMINDERS: Suggestion[] = [
  { id: "r30m", kind: "reminder", label: "Remind 30 minutes before", insert: "!30 minutes before" },
  { id: "r1h", kind: "reminder", label: "Remind 1 hour before", insert: "!1 hour before" },
  { id: "r1d", kind: "reminder", label: "Remind 1 day before", insert: "!1 day before" },
];

/** The token the caret is at the end of, if any. */
export function tokenAt(text: string, caret: number): SuggestToken | undefined {
  const match = /(?:^|\s)([#/+@!])([\p{L}\p{N}_-]*)$/u.exec(text.slice(0, caret));
  if (!match || /^\S/.test(text.slice(caret))) return undefined;
  const query = match[2] as string;
  return {
    marker: match[1] as SuggestToken["marker"],
    query,
    start: caret - query.length - 1,
    end: caret,
  };
}

/** Names that start with the query come first; both groups keep the caller's order. */
function rank<T>(items: readonly T[], name: (item: T) => string, query: string): T[] {
  const key = query.toLowerCase();
  const starts = items.filter((item) => name(item).toLowerCase().startsWith(key));
  const contains = items.filter(
    (item) => !starts.includes(item) && name(item).toLowerCase().includes(key),
  );
  return [...starts, ...contains].slice(0, LIMIT);
}

export function suggestionsFor(token: SuggestToken, ctx: SuggestContext): Suggestion[] {
  const query = token.query.toLowerCase();
  // A finished token needs no help, and must leave Enter to add the task.
  const exact = (names: readonly string[]) => names.some((name) => name.toLowerCase() === query);
  if (token.marker === "#")
    return exact(ctx.projects.map((project) => project.title))
      ? []
      : rank(ctx.projects, (project) => project.title, query).map((project) => ({
          id: project.url,
          kind: "project",
          label: project.title,
          ...(NAME.test(project.title)
            ? { insert: `#${project.title}` }
            : { projectUrl: project.url }),
        }));
  if (token.marker === "/") {
    const sections = ctx.sections ?? [];
    return exact(sections.map((section) => section.name))
      ? []
      : rank(sections, (section) => section.name, query).map((section) => ({
          id: section.id,
          kind: "section",
          label: section.name,
          insert: `/${section.name}`,
        }));
  }
  if (token.marker === "+") {
    const people = ctx.people ?? [];
    return exact(people.flatMap((person) => person.name ?? []))
      ? []
      : rank(
          people.filter(
            ({ webId }, index) => people.findIndex((person) => person.webId === webId) === index,
          ),
          (person) => person.label,
          query,
        ).map(({ webId, name, label }) => ({
          id: webId,
          kind: "assignee",
          label,
          ...(name === label ? { insert: `+${name}` } : { assignee: webId }),
        }));
  }
  if (token.marker === "@")
    return exact(ctx.labels)
      ? []
      : rank(ctx.labels, (label) => label, query).map((label) => ({
          id: label,
          kind: "label",
          label,
          ...(NAME.test(label) ? { insert: `@${label}` } : { labelName: label }),
        }));
  if (/^[1-4]$/.test(query)) return [];
  return [...PRIORITIES, ...REMINDERS].filter((item) =>
    `${item.label} ${item.insert}`.toLowerCase().includes(query),
  );
}

/**
 * Whether Enter may take this suggestion though nobody pointed at it: only once something was
 * typed after the marker and the name starts with it. In "Fix bug #12" a project called
 * "Project 12 plan" is worth showing, but Enter adds the task.
 */
export function anticipates(token: SuggestToken, suggestion: Suggestion): boolean {
  const query = token.query.toLowerCase();
  return (
    query !== "" &&
    // One of two people with the same name is for the person to point at.
    !suggestion.assignee &&
    [suggestion.label, suggestion.insert?.replace(/^[#/+@!]/, "") ?? ""].some((name) =>
      name.toLowerCase().startsWith(query),
    )
  );
}

/** The title with the token replaced (or taken out), and where the caret goes. */
export function acceptSuggestion(text: string, token: SuggestToken, suggestion: Suggestion) {
  const before = text.slice(0, token.start);
  const after = text.slice(token.end).replace(/^\s+/, "");
  const inserted = suggestion.insert ? `${suggestion.insert} ` : "";
  return { text: `${before}${inserted}${after}`, caret: before.length + inserted.length };
}
