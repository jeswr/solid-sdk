// AUTHORED-BY Claude Opus 5.6
import type { StoredProject, StoredTask } from "../lib/model/store";
import { announceAssignment, canAnnounce } from "./assignment-announce";
import type { TasksContextValue } from "./tasks-context";

/** Tells someone about a task just given to them; false when they will only see it in the project. */
export async function tellAssignee(
  tasks: Pick<TasksContextValue, "groupSession" | "sharingAvailable" | "shareAdapter">,
  project: StoredProject,
  { task }: StoredTask,
): Promise<boolean> {
  const { assignee } = task;
  if (!tasks.groupSession || !assignee) return false;
  // A manager tells only people the access rules grant now: `#members` is
  // writable by every Editor. Others cannot read the rules and rely on it.
  const granted =
    tasks.sharingAvailable && canAnnounce(tasks.groupSession)
      ? await tasks.shareAdapter(project).granted(assignee)
      : undefined;
  return (
    granted !== false &&
    (await announceAssignment(tasks.groupSession, {
      assignee,
      task: task.id,
      tracker: project.tracker.id,
      title: task.title ?? "",
    }))
  );
}
