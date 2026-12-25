// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY GPT-6.3 Astra
import { requireHttp } from "../model/rdf";
import { addDays, localDayKey } from "./days";
import { labelUnion } from "./labels";
import {
  type ParsedQuery,
  parseQuery,
  type QueryContext,
  type QueryProject,
  quoteName,
} from "./query";
import { matchesText } from "./search";
import { taskDayKey } from "./today";
import type { PriorityLevel, TaskView } from "./types";

export type FilterDue = "overdue" | "today" | "next7" | "none" | "any";
export interface FilterQuery {
  v: 1;
  projects?: string[];
  labels?: string[];
  priorities?: PriorityLevel[];
  due?: FilterDue;
  assignedToMe?: boolean;
  text?: string;
  includeCompleted?: boolean;
}
/** A filter written as text (see query.ts). Releases that only know version 1 skip it. */
export interface WrittenFilter {
  v: 2;
  text: string;
}
export type AnyFilter = FilterQuery | WrittenFilter;
const fields = new Set([
  "v",
  "projects",
  "labels",
  "priorities",
  "due",
  "assignedToMe",
  "text",
  "includeCompleted",
]);
const dueValues = ["overdue", "today", "next7", "none", "any"];

/** Stored pod data is untrusted. Unsupported versions and malformed queries are skipped. */
export function parseFilterQuery(payload: string): AnyFilter | undefined {
  try {
    const value = JSON.parse(payload);
    if (value?.v === 2)
      return Object.keys(value).length === 2 &&
        typeof value.text === "string" &&
        !parseQuery(value.text).error
        ? { v: 2, text: value.text }
        : undefined;
    if (
      !value ||
      typeof value !== "object" ||
      Array.isArray(value) ||
      value.v !== 1 ||
      Object.keys(value).some((key) => !fields.has(key))
    )
      return undefined;
    for (const key of ["projects", "labels", "priorities"] as const) {
      if (!(key in value)) continue;
      const items = value[key];
      if (!Array.isArray(items)) return undefined;
      for (const item of items) {
        if (key === "priorities") {
          if (![1, 2, 3, 4].includes(item)) return undefined;
        } else {
          if (typeof item !== "string" || !item.trim()) return undefined;
          if (key === "projects") requireHttp(item);
        }
      }
    }
    if ("due" in value && !dueValues.includes(value.due)) return undefined;
    if ("text" in value && typeof value.text !== "string") return undefined;
    for (const key of ["assignedToMe", "includeCompleted"])
      if (key in value && typeof value[key] !== "boolean") return undefined;
    return value as FilterQuery;
  } catch {
    return undefined;
  }
}

export function serializeFilterQuery(query: AnyFilter): string {
  const payload = JSON.stringify(query);
  if (!parseFilterQuery(payload)) throw new TypeError("Invalid filter query.");
  return payload;
}

export interface SavedFilter {
  iri: string;
  name: string;
  query: AnyFilter;
}
export function savedFilters(
  views: readonly { iri: string; name: string; payload: string }[],
): SavedFilter[] {
  return views.flatMap(({ iri, name, payload }) => {
    const query = parseFilterQuery(payload);
    return query ? [{ iri, name, query }] : [];
  });
}

/** Share the parsed filter between the preview, profile lookups and the list. */
export function writtenMatches(
  tasks: readonly TaskView[],
  parsed: ParsedQuery,
  context: QueryContext,
): TaskView[] {
  if (parsed.error !== undefined) return [];
  const matches = parsed.matches(context);
  return tasks.filter((task) => task.state === "open" && matches(task));
}

/** AND across fields, OR within each list. Next 7 days includes today through day + 6. */
export function filterTasks(
  tasks: readonly TaskView[],
  query: AnyFilter,
  projects: readonly QueryProject[],
  now: Date,
  webId: string,
  nameOf?: (webId: string) => string,
): TaskView[] {
  if (query.v === 2)
    return writtenMatches(tasks, parseQuery(query.text), { now, webId, projects, nameOf });
  const today = localDayKey(now);
  const end = localDayKey(addDays(now, 7));
  const labels = labelUnion(projects, tasks).filter((label) =>
    query.labels?.some((name) => name.toLowerCase() === label.key),
  );
  return tasks.filter((task) => {
    if (!query.includeCompleted && task.state === "closed") return false;
    if (query.projects?.length && !query.projects.includes(task.projectUrl)) return false;
    if (query.priorities?.length && !query.priorities.includes(task.priority)) return false;
    if (query.assignedToMe && task.assignee !== webId) return false;
    if (query.text && !matchesText(task, query.text)) return false;
    if (
      query.labels?.length &&
      !labels.some((label) =>
        label.members.some(
          (member) =>
            member.projectUrl === task.projectUrl && task.labelIds.includes(member.labelId),
        ),
      )
    )
      return false;
    const day = taskDayKey(task);
    switch (query.due) {
      case "none":
        return day === undefined;
      case "overdue":
        return day !== undefined && day < today;
      case "today":
        return day === today;
      case "next7":
        return day !== undefined && day >= today && day < end;
      default:
        return true;
    }
  });
}

/** What `writeFilter` can't say as text, for the person to hear about. */
export function unwritten(query: FilterQuery, projects: readonly QueryProject[]): string[] {
  const missing = (query.projects ?? []).filter(
    (url) => !projects.some((project) => project.url === url),
  ).length;
  return [
    ...(missing ? [`${missing} ${missing === 1 ? "project" : "projects"} not open now`] : []),
    ...(query.includeCompleted ? ["completed tasks"] : []),
  ];
}

/** The ticked choices as text, so someone can start from them and refine. */
export function writeFilter(query: FilterQuery, projects: readonly QueryProject[]): string {
  const any = (terms: string[]) => (terms.length > 1 ? [`(${terms.join(" | ")})`] : terms);
  const due: Record<FilterDue, string[]> = {
    any: [],
    overdue: ["overdue"],
    today: ["today"],
    next7: ["7 days"],
    none: ["no date"],
  };
  return [
    ...any(
      (query.projects ?? []).flatMap((url) => {
        const project = projects.find((project) => project.url === url);
        if (!project) return [];
        // A leading # in a literal name must not turn this into a sub-project search.
        const name = quoteName(project.title.trim());
        return [name.startsWith("#") ? `# ${name}` : `#${name}`];
      }),
    ),
    ...any((query.labels ?? []).map((name) => `@${quoteName(name)}`)),
    ...any((query.priorities ?? []).map((priority) => `p${priority}`)),
    ...due[query.due ?? "any"],
    ...(query.assignedToMe ? ["assigned to me"] : []),
    ...(query.text?.trim() ? [`search: ${quoteName(query.text.trim())}`] : []),
  ].join(" & ");
}
