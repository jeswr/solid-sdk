// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { Task } from "@jeswr/solid-task-model/task";
import { isomorphic } from "rdf-isomorphic";
import { ModelError } from "../model/errors";
import { type Resource, requireEtag } from "../model/io";
import { DataFactory, NS, Store } from "../model/rdf";
import type { StoredProject, StoredTask } from "../model/store";
import { createTask, type TaskDetails } from "../model/task";
import { IssueItem } from "./model";

/** A shared issue uses its full IRI for the cache key. HTTP requests use only the document. */
export function taskAddress(project: StoredProject, id: string): string {
  const state = project.tracker.stateDocument;
  return state ? `${state}#Iss${id}` : `${project.tracker.stateStore}${id}.ttl`;
}

export function stateTasks(resource: Resource, project: StoredProject): StoredTask[] {
  const tasks: StoredTask[] = [];
  for (const id of Task.issueSubjects(resource.dataset, project.tracker.id)) {
    if (!id.startsWith(`${resource.url}#`)) continue;
    const task = new IssueItem(id, resource.dataset, DataFactory);
    if (task.project === project.tracker.id && task.title?.trim())
      tasks.push({ ...resource, url: id, task: task.withTracker(project.tracker) });
  }
  return tasks;
}

export function stateTask(resource: Resource, project: StoredProject, id: string): StoredTask {
  const task = new IssueItem(id, resource.dataset, DataFactory);
  if (
    !id.startsWith(`${resource.url}#`) ||
    task.project !== project.tracker.id ||
    !task.title?.trim()
  )
    throw new ModelError(404, id);
  return { ...resource, url: id, task: task.withTracker(project.tracker) };
}

export function addStateTask(
  resource: Resource,
  project: StoredProject,
  data: TaskDetails,
  id: string,
): Store {
  const subject = DataFactory.namedNode(id);
  if (resource.dataset.match(subject).size || resource.dataset.match(null, null, subject).size)
    throw new ModelError(412, id, resource.etag);
  const added = createTask(id, data, project.tracker);
  return new Store([...resource.dataset, ...added]);
}

/** A sibling can advance the shared validator. Rebase only if this issue and its parent links
 * are unchanged. The next PUT is still conditional on the latest strong ETag. */
export function checkRevision(item: StoredTask, latest: Resource): void {
  if (requireEtag(item.etag) === latest.etag) return;
  const id = DataFactory.namedNode(item.task.id);
  const own = (dataset: Store) => [
    ...dataset.match(id),
    ...dataset.match(null, DataFactory.namedNode(`${NS.WF}dependent`), id),
  ];
  if (!isomorphic(own(item.dataset), own(latest.dataset)))
    throw new ModelError(412, item.url, latest.etag);
}
