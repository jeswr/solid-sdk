// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Avatar, AvatarFallback } from "@jeswr/suite-ui";
import type { TaskView } from "../lib/views/types";
import { useMemberNames } from "../lib/views/use-member-names";
import { useTaskData } from "../state/task-data";
import { useTasksNow } from "../state/tasks-context";

/** Two letters for a name ("Ben Okafor" is BO) or for the pod name in a short WebID label. */
function initials(name: string): string {
  const words = name.split(/\s+/).filter(Boolean);
  const [first = "", second] = words;
  return (second ? `${[...first][0]}${[...second][0]}` : first.slice(0, 2)).toUpperCase();
}
export function AssigneeAvatar({ task }: { task: TaskView }) {
  const shared = useTaskData(
    ({ projects }) =>
      Boolean(task.assignee) &&
      (projects.find((project) => project.url === task.projectUrl)?.tracker.groupMembers.length ??
        0) > 1,
  );
  if (!task.assignee || !shared) return null;
  return <MemberAvatar webId={task.assignee} />;
}
function MemberAvatar({ webId }: { webId: string }) {
  const { groupSession } = useTasksNow()();
  const name = useMemberNames([webId])(webId);
  const own = groupSession?.webId === webId;
  const label = `Assigned to ${own ? "you" : name}`;
  return (
    <Avatar className="tsk-assignee-avatar" title={label} role="img" aria-label={label}>
      <AvatarFallback>{initials((own && groupSession.displayName) || name)}</AvatarFallback>
    </Avatar>
  );
}
