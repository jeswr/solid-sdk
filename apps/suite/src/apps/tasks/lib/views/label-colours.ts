// AUTHORED-BY Codex GPT-6.1-Sol
import type { StoredProject } from "../model/store";
import type { Category } from "../model/tracker";
import { projectColour } from "./project-colours";

/** A stored project never changes in place, so its labels are read from RDF once. */
const labels = new WeakMap<StoredProject, readonly Category[]>();
function labelsOf(project: StoredProject): readonly Category[] {
  let found = labels.get(project);
  if (!found) {
    found = project.tracker.labels;
    labels.set(project, found);
  }
  return found;
}
/** Every project's labels by lower-case name, as `unionLabels` has them. */
export function projectLabels(projects: readonly StoredProject[]): Map<string, Category[]> {
  const result = new Map<string, Category[]>();
  for (const project of projects)
    for (const label of labelsOf(project)) {
      const key = label.name.toLowerCase();
      result.set(key, [...(result.get(key) ?? []), label]);
    }
  return result;
}
const known = new WeakMap<StoredProject, ReadonlyMap<string, string | undefined>>();
function colours(project: StoredProject) {
  let found = known.get(project);
  if (!found) {
    const first = new Map<string, string | undefined>();
    for (const label of labelsOf(project)) {
      const key = label.name.toLowerCase();
      if (!first.has(key)) first.set(key, projectColour(label.color)?.hex);
    }
    found = first;
    known.set(project, found);
  }
  return found;
}
/** Union labels share the first category's colour in project order, even when neutral. */
export function labelColour(name: string, projects: readonly StoredProject[]): string | undefined {
  const key = name.toLowerCase();
  const project = projects.find((project) => colours(project).has(key));
  return project && colours(project).get(key);
}
