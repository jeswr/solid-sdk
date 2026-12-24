// AUTHORED-BY Claude Opus 5.6
import type { StoredProject } from "../model/store";
import type { QueryProject } from "./query";

/** What a filter needs to know about each project: its name, labels and sections. */
export const queryProjects = (projects: readonly StoredProject[]): QueryProject[] =>
  projects.map(({ url, tracker }) => ({
    url,
    title: tracker.title ?? "Project",
    labels: tracker.labels,
    sections: tracker.sections,
  }));
