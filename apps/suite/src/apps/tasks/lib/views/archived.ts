// AUTHORED-BY Claude Opus 5.5
/**
 * Archived projects (06-tasks §5.2): trackers carrying `prov:invalidatedAtTime`, newest
 * first. The Issues trackers keep their own lifecycle and are never listed here.
 */
import { isIssuesProject } from "../issues/model";
import type { StoredProject } from "../model/store";

export function archivedProjects(projects: readonly StoredProject[]): StoredProject[] {
  return projects
    .filter((project) => project.tracker.archivedAt && !isIssuesProject(project))
    .sort(
      (a, b) =>
        (b.tracker.archivedAt as Date).getTime() - (a.tracker.archivedAt as Date).getTime() ||
        (a.tracker.title ?? "").localeCompare(b.tracker.title ?? ""),
    );
}
