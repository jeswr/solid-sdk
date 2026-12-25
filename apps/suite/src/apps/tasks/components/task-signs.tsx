// AUTHORED-BY Claude Opus 5.6
"use client";
import { CircleAlert, Flag } from "lucide-react";
import { formatDue, isOverdue } from "../lib/format/due";
import type { TaskView } from "../lib/views/types";

/** The date as shown in lists and on cards. Late dates carry a mark as well as a colour. */
export function DueText({ task, now }: { task: TaskView; now: Date }) {
  return (
    <>
      {isOverdue(task, now) && task.state === "open" && (
        <>
          <CircleAlert className="tsk-late" size={13} aria-hidden="true" />
          <span className="tsk-sr-only">Overdue, </span>
        </>
      )}
      {formatDue(task, now)}
    </>
  );
}

/** The priority in words: the colour of the circle alone does not say it to everyone. */
export function PriorityTag({ priority }: { priority: number }) {
  if (priority >= 4) return null;
  return (
    <span className="tsk-priority" data-priority={priority}>
      <Flag size={12} aria-hidden="true" />
      <span className="tsk-sr-only">Priority </span>P{priority}
    </span>
  );
}
