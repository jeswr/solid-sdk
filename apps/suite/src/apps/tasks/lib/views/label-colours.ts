// AUTHORED-BY Codex GPT-6.1-Sol
import type { StoredProject } from "../model/store";
import { projectColour } from "./project-colours";

/** A stored project never changes in place, so its labels are read once for all the rows. */
const known = new WeakMap<StoredProject, ReadonlyMap<string, string | undefined>>();
function colours(project: StoredProject) {
  let found = known.get(project);
  if (!found) {
    const first = new Map<string, string | undefined>();
    for (const label of project.tracker.labels) {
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
