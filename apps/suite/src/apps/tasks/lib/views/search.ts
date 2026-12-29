// AUTHORED-BY Claude Opus 5.5
/**
 * In-view task search (06-tasks §1 "Search tasks", §3 filtered empty state, §8 `f`).
 * Matches every whitespace-separated term against the task name and description,
 * ignoring case and accents, so "cafe rent" finds "Pay café rent".
 */
import type { TaskView } from "./types";

function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();
}

/** The search terms of a query; an empty list means "no filter". */
export function searchTerms(query: string): string[] {
  return fold(query).split(/\s+/).filter(Boolean);
}

/** True when every term occurs in the task's name or description. */
export function matchesText(task: Pick<TaskView, "title" | "description">, query: string) {
  const terms = searchTerms(query);
  if (!terms.length) return true;
  const haystack = fold(`${task.title}\n${task.description ?? ""}`);
  return terms.every((term) => haystack.includes(term));
}

/** The tasks matching `query`, in their original order; a blank query keeps them all. */
export function searchTasks<T extends Pick<TaskView, "title" | "description">>(
  tasks: readonly T[],
  query: string,
): readonly T[] {
  return searchTerms(query).length ? tasks.filter((task) => matchesText(task, query)) : tasks;
}
