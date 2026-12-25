// AUTHORED-BY Claude Opus 5.6
import type { TaskView } from "./types";

export interface ProjectCounts {
  open: number;
  closed: number;
}
const none: ProjectCounts = { open: 0, closed: 0 };
const counted = new WeakMap<readonly TaskView[], ReadonlyMap<string, ProjectCounts>>();

/**
 * How many tasks of a project are open and closed. The sidebar asks for every project, so all of
 * them are counted in one pass over the list rather than one pass each.
 */
export function projectCounts(views: readonly TaskView[], projectUrl: string): ProjectCounts {
  let counts = counted.get(views);
  if (!counts) {
    const all = new Map<string, ProjectCounts>();
    for (const view of views) {
      let count = all.get(view.projectUrl);
      if (!count) {
        count = { open: 0, closed: 0 };
        all.set(view.projectUrl, count);
      }
      count[view.state] += 1;
    }
    counts = all;
    counted.set(views, counts);
  }
  return counts.get(projectUrl) ?? none;
}
