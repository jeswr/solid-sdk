// AUTHORED-BY Claude Opus 5.6
import type { StoredProject } from "../model/store";
import { projectHierarchy } from "../projects/tree";
import type { QueryProject } from "./query";

/** What a filter needs to know about each project: its name, labels, sections and parent. */
export function queryProjects(projects: readonly StoredProject[]): QueryProject[] {
  const parents = new Map(
    projectHierarchy(projects).map((node) => [node.project.url, node.parentUrl]),
  );
  return projects.map(({ url, tracker }) => ({
    url,
    title: tracker.title ?? "Project",
    labels: tracker.labels,
    sections: tracker.sections,
    parent: parents.get(url),
  }));
}
