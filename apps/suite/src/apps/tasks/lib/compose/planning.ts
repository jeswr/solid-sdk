// AUTHORED-BY Codex GPT-6.1-Sol

import type { NewTask } from "../../state/tasks-cache";
import type { StoredProject } from "../model/store";
import { unionLabels } from "../model/tracker";
import { memberName } from "../views/member-name";
import { priorityValue } from "../views/types";
import { splitPaste } from "./paste";
import {
  type ComposeContext,
  type ComposePerson,
  type ComposeResult,
  parseQuickAdd,
} from "./quick-add";

/** Words that always mean the person using the app, whatever another member calls themselves. */
const OWN_NAMES = ["me", "you"];

/**
 * Who a shared project's tasks can be given to. Each can be typed by full name, and by a first
 * name only they have; a name that could mean two people is only offered to pick from.
 */
export function projectPeople(
  { tracker }: StoredProject,
  nameOf: (webId: string) => string,
  self?: string,
): ComposePerson[] {
  if (!tracker.groupMembers.some((member) => member !== self)) return [];
  const members = tracker.groupMembers.map((webId) => {
    const name = nameOf(webId);
    return { webId, name, first: name.split(/\s/)[0] as string };
  });
  const count = (names: string[]) => {
    const counts = new Map<string, number>();
    for (const name of names) {
      const key = name.toLowerCase();
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return (name: string) => counts.get(name.toLowerCase()) === 1;
  };
  const onlyName = count(members.map((member) => member.name));
  const onlyFirst = count(members.map((member) => member.first));
  return members.flatMap(({ webId, name, first }): ComposePerson[] => {
    if (webId === self)
      return [
        { webId, name, label: name },
        { webId, name: "me", label: name },
      ];
    const reserved = (word: string) => OWN_NAMES.includes(word.toLowerCase());
    // A name that is someone else's first name is not enough to go on either.
    if (!onlyName(name) || reserved(name) || (first === name && !onlyFirst(first)))
      return [{ webId, label: `${name} (${memberName(webId)})` }];
    return [
      { webId, name, label: name },
      ...(first !== name && onlyFirst(first) && !reserved(first)
        ? [{ webId, name: first, label: name }]
        : []),
    ];
  });
}

export function composeContext(
  projects: readonly StoredProject[],
  defaults: ComposeContext["defaults"],
  now: Date,
  tz: string,
  locale: "en-GB" | "en-US" = "en-GB",
  nameOf?: (webId: string) => string,
  self?: string,
): ComposeContext {
  const active = projects.filter((project) => !project.tracker.archivedAt);
  const people = new Map<string, readonly ComposePerson[]>();
  return {
    projects: active.map((project) => ({ url: project.url, title: project.tracker.title ?? "" })),
    labels: [...unionLabels(active.map((project) => project.tracker)).values()].flatMap((labels) =>
      labels.slice(0, 1).map((label) => label.name),
    ),
    sections: active.flatMap((project) =>
      project.tracker.sections.map(({ id, name }) => ({ id, name, projectUrl: project.url })),
    ),
    ...(nameOf
      ? {
          people: (url: string) => {
            const project = active.find((project) => project.url === url);
            const known = people.get(url) ?? (project ? projectPeople(project, nameOf, self) : []);
            people.set(url, known);
            return known;
          },
        }
      : {}),
    ...(defaults ? { defaults } : {}),
    now,
    tz,
    locale,
  };
}

/** Only absent names are materialised in the target tracker; casing retains its identity. */
export function missingLabels(project: StoredProject, names: readonly string[]): string[] {
  const known = new Set(project.tracker.labels.map((label) => label.name.toLowerCase()));
  return names.filter((name) => {
    const key = name.toLowerCase();
    if (known.has(key)) return false;
    known.add(key);
    return true;
  });
}

/** Run after ensureLabels, so every type refers to the target tracker. */
export function taskSubmission(
  result: ComposeResult,
  project: StoredProject,
  parent?: string,
): NewTask {
  const labelIds = result.labels.map(({ name }) => {
    const label = project.tracker.labels.find(
      (label) => label.name.toLowerCase() === name.toLowerCase(),
    );
    if (!label) throw new Error(`Label @${name} has not been saved`);
    return label.id;
  });
  return {
    title: result.title,
    ...(result.description ? { description: result.description } : {}),
    due: result.due?.date,
    allDay: result.due?.allDay,
    recurrence: result.recurrence,
    priority: priorityValue(result.priority),
    reminders: result.reminders,
    sectionId: project.tracker.sections.some((section) => section.id === result.sectionId)
      ? result.sectionId
      : undefined,
    labelIds,
    ...(result.assignee && project.tracker.groupMembers.includes(result.assignee)
      ? { assignee: result.assignee }
      : {}),
    ...(parent ? { parent } : {}),
  };
}

export interface PasteEntry {
  result: ComposeResult;
  /** Index in this flattened list; every parent precedes its children. */
  parentIndex?: number;
}
export function planPaste(text: string, ctx: ComposeContext): PasteEntry[] {
  const entries: PasteEntry[] = [];
  for (const task of splitPaste(text)) {
    const parentIndex = entries.length;
    const result = parseQuickAdd(task.title, ctx);
    entries.push({ result });
    if (!task.children.length) continue;
    // Children go where the task above them goes; one in a project still to be made has no names.
    const inside: ComposeContext = {
      ...ctx,
      subtask: true,
      defaults: {
        ...(result.project?.kind === "existing" ? { projectUrl: result.project.url } : {}),
        ...(result.sectionId ? { sectionId: result.sectionId } : {}),
        ...(ctx.defaults?.due ? { due: ctx.defaults.due } : {}),
      },
    };
    for (const child of task.children)
      entries.push({ result: parseQuickAdd(child, inside), parentIndex });
  }
  return entries;
}
