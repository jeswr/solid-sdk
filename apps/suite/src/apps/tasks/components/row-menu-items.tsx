// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  toast,
} from "@jeswr/suite-ui";
import { Flag } from "lucide-react";
import { duplicateTaskData } from "../lib/detail/task-data";
import { storedTask } from "../lib/views/lookup";
import { type PriorityLevel, priorityValue, type TaskView } from "../lib/views/types";
import { useTasks } from "../state/tasks-context";

/** Priority, a copy and a link, from a row's menu without opening the task. */
export function RowMenuItems({
  task,
  href,
  disabled,
  issue,
}: {
  task: TaskView;
  href: string;
  disabled: boolean;
  issue: boolean;
}) {
  const tasks = useTasks();
  const stored = storedTask(tasks.tasks[task.projectUrl]?.items, task.url);
  const project = tasks.projects.find((project) => project.url === task.projectUrl);
  return (
    <>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger disabled={disabled}>Priority…</DropdownMenuSubTrigger>
        <DropdownMenuSubContent aria-label="Priority">
          <DropdownMenuRadioGroup
            value={String(task.priority)}
            onValueChange={(value) => {
              if (stored)
                void tasks.updateTask(stored, (task) => {
                  task.priority = priorityValue(Number(value) as PriorityLevel);
                });
            }}
          >
            {[1, 2, 3, 4].map((level) => (
              <DropdownMenuRadioItem key={level} value={String(level)}>
                <Flag size={16} className="tsk-flag" data-priority={level} aria-hidden="true" />P
                {level}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      {!issue && (
        <DropdownMenuItem
          disabled={disabled || !project}
          onSelect={() => {
            if (stored && project)
              void tasks.createTask(project, duplicateTaskData(stored, tasks.webId));
          }}
        >
          Duplicate
        </DropdownMenuItem>
      )}
      <DropdownMenuItem
        onSelect={() => {
          void navigator.clipboard.writeText(`${location.origin}${href}`).then(
            () => toast.success("Link copied"),
            () => toast.error("Couldn't copy the link"),
          );
        }}
      >
        Copy link
      </DropdownMenuItem>
    </>
  );
}
