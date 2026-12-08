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

// Trackers in one project collection share a pod boundary (as in lib/projects/tree.ts).
const collection = (project: StoredProject) => new URL("./", project.url).href;

/** The archived parent of an archived project, when it is listed too. */
export function archivedParent(
  archived: readonly StoredProject[],
  project: StoredProject,
): StoredProject | undefined {
  const parent = project.tracker.parent;
  return archived.find(
    (item) =>
      item !== project && item.tracker.id === parent && collection(item) === collection(project),
  );
}

/**
 * The project and its archived sub-projects, parents first: archiving with "cascade" stamps
 * every descendant, so Restore brings the whole family back (review L7).
 */
export function archivedFamily(
  archived: readonly StoredProject[],
  project: StoredProject,
): StoredProject[] {
  const family = [project];
  for (let index = 0; index < family.length; index += 1) {
    const parent = family[index] as StoredProject;
    for (const item of archived)
      if (!family.includes(item) && archivedParent(archived, item) === parent) family.push(item);
  }
  return family;
}
