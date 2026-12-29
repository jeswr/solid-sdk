// AUTHORED-BY Claude Opus 5.5
/** Live-region copy for every drag phase and keyboard move (06-tasks §4.4). */

import type { Swimlane } from "../board/swimlanes";
import type { StoredProject } from "../model/store";
import { dateFromDayKey, shortDayLabel } from "../views/days";
import { memberName } from "../views/member-name";
import type { TaskView } from "../views/types";
import type { DropPlan, DropTarget, ProjectName } from "./types";

export function projectNames(projects: readonly StoredProject[]): ProjectName[] {
  return projects.map((project) => ({
    url: project.url,
    title: project.tracker.title ?? "",
    sections: project.tracker.sections,
    labels: project.tracker.labels,
  }));
}

const quoted = (title: string) => `'${title}'`;

export function sectionLabel(
  projects: readonly ProjectName[],
  projectUrl: string,
  sectionId: string | undefined,
): string {
  const project = projects.find((item) => item.url === projectUrl);
  return project?.sections.find((section) => section.id === sectionId)?.name ?? "No section";
}

const projectLabel = (projects: readonly ProjectName[], url: string) =>
  projects.find((project) => project.url === url)?.title || "Project";

const dayLabel = (dayKey: string) => shortDayLabel(dateFromDayKey(dayKey));

const titleOf = (views: readonly TaskView[], match: (view: TaskView) => boolean) =>
  quoted(views.find(match)?.title ?? "a task");

function laneSuffix(
  lane: Swimlane | undefined,
  projectUrl: string,
  projects: readonly ProjectName[],
): string {
  if (!lane) return "";
  const name =
    lane.group === "priority"
      ? `P${lane.value}`
      : lane.group === "assignee"
        ? lane.value
          ? memberName(lane.value)
          : "Unassigned"
        : lane.value
          ? (projects
              .find((project) => project.url === projectUrl)
              ?.labels?.find((label) => label.id === lane.value)?.name ?? lane.value)
          : "No label";
  return ` in ${name}`;
}

export function pickupMessage(task: TaskView): string {
  return `Picked up ${quoted(task.title)}.`;
}

export function cancelMessage(task: TaskView): string {
  return `Cancelled moving ${quoted(task.title)}.`;
}

export function overMessage(
  task: TaskView,
  target: DropTarget | undefined,
  views: readonly TaskView[],
  projects: readonly ProjectName[],
): string {
  const name = quoted(task.title);
  if (!target) return `${name} is not over a drop target.`;
  switch (target.kind) {
    case "project":
      return `${name} is over ${projectLabel(projects, target.projectUrl)}.`;
    case "day":
      return `${name} is over ${dayLabel(target.dayKey)}.`;
    case "section":
      return `${name} is over ${sectionLabel(projects, target.projectUrl, target.sectionId)}${laneSuffix(target.lane, target.projectUrl, projects)}.`;
    case "task": {
      if (target.container.kind === "day")
        return target.container.dayKey
          ? `${name} is over ${dayLabel(target.container.dayKey)}.`
          : `${name} is not over a drop target.`;
      const over = titleOf(views, (view) => view.url === target.url);
      const row = laneSuffix(target.container.lane, target.container.projectUrl, projects);
      return target.placement === "child"
        ? `${name} would become a sub-task of ${over}.`
        : `${name} is ${target.placement} ${over}${row}.`;
    }
  }
}

/** Announced on drop while the write is in flight; the outcome follows when it settles. */
export function movingMessage(task: TaskView): string {
  return `Moving ${quoted(task.title)}…`;
}

/** The outcome when a planned move rolled back or could not be written. */
export function failedMessage(task: TaskView): string {
  return `Couldn't move ${quoted(task.title)}.`;
}

/**
 * The outcome of a written plan. A sorted list (`manual` false) shows no
 * manual order, so its section moves name no position.
 */
export function dropMessage(
  task: TaskView,
  plan: DropPlan,
  views: readonly TaskView[],
  projects: readonly ProjectName[],
  manual = true,
  flat = false,
): string {
  const name = quoted(task.title);
  switch (plan.kind) {
    case "none":
      return `${name} was dropped in its original place.`;
    case "project":
      return `Moved ${name} to ${projectLabel(projects, plan.projectUrl)}.`;
    case "reschedule":
      return `Moved ${name} to ${dayLabel(plan.dayKey)}.`;
    case "position": {
      if (plan.parentId && !flat) {
        const parent = titleOf(views, (view) => view.id === plan.parentId);
        return plan.parentChanged
          ? `Made ${name} a sub-task of ${parent}.`
          : `Moved ${name} to position ${plan.index} under ${parent}.`;
      }
      const section = `${sectionLabel(projects, plan.projectUrl, plan.sectionId)}${laneSuffix(plan.lane, plan.projectUrl, projects)}`;
      const message = manual
        ? `Moved ${name} to ${section}, position ${plan.index}.`
        : `Moved ${name} to ${section}.`;
      const limit = projects
        .find((project) => project.url === plan.projectUrl)
        ?.sections.find((section) => section.id === plan.sectionId)?.wipLimit;
      const count =
        views.filter(
          (view) =>
            view.url !== task.url &&
            view.projectUrl === plan.projectUrl &&
            view.sectionId === plan.sectionId &&
            view.state === "open",
        ).length + Number(task.state === "open");
      return `${message}${limit !== undefined && count > limit ? " Over WIP limit" : ""}`;
    }
  }
}

/** Says where a task went when it leaves its list; a reorder in place needs no toast. */
export function moveToast(plan: DropPlan, projects: readonly ProjectName[]): string | undefined {
  switch (plan.kind) {
    case "project":
      return `Moved to ${projectLabel(projects, plan.projectUrl)}`;
    case "reschedule":
      return `Moved to ${dayLabel(plan.dayKey)}`;
    case "position":
      return plan.sectionChanged
        ? `Moved to ${sectionLabel(projects, plan.projectUrl, plan.sectionId)}`
        : undefined;
    default:
      return undefined;
  }
}
