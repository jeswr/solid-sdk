// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  DropdownMenuItem,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@jeswr/suite-ui";
import { type ReactNode, useRef, useState } from "react";
import type { StoredProject } from "../lib/model/store";
import { projectCounts } from "../lib/views/counts";
import { deleteCompletedTasks } from "../state/bulk-actions";
import { useTasks } from "../state/tasks-context";

function useCompleted(project: StoredProject) {
  const tasks = useTasks();
  const count = projectCounts(tasks.views, project.url).closed;
  const load = tasks.tasks[project.url];
  const ready = load?.status === "ready" && !load.refreshing;
  return {
    count,
    enabled: ready && count > 0,
    reason: ready ? "No completed tasks" : "Loading tasks",
  };
}

function DisabledReason({
  reason,
  children,
}: {
  reason?: string | undefined;
  children: ReactNode;
}) {
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>{children}</TooltipTrigger>
        {reason && <TooltipContent>{reason}</TooltipContent>}
      </Tooltip>
    </TooltipProvider>
  );
}

/** aria-disabled keeps the explanation reachable through the menu's keyboard navigation. */
export function DeleteCompletedMenuItem({
  project,
  onSelect,
}: {
  project: StoredProject;
  onSelect: () => void;
}) {
  const { enabled, reason } = useCompleted(project);
  return (
    <DisabledReason reason={enabled ? undefined : reason}>
      <DropdownMenuItem
        aria-disabled={!enabled}
        className={enabled ? undefined : "text-muted-foreground"}
        onSelect={(event) => {
          if (enabled) onSelect();
          else event.preventDefault();
        }}
      >
        Delete completed tasks
      </DropdownMenuItem>
    </DisabledReason>
  );
}

export function DeleteCompletedDialog({
  project,
  open,
  onOpenChange,
  returnFocus,
  shown,
}: {
  project: StoredProject;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocus?: () => void;
  /** Completed tasks the current (filtered) view shows; the action still deletes all. */
  shown?: number | undefined;
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent
        onCloseAutoFocus={(event) => {
          if (returnFocus) {
            event.preventDefault();
            returnFocus();
          }
        }}
      >
        <DeleteCompletedQuestion project={project} shown={shown} />
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Counts only while the dialog is open: every project of the sidebar has one. */
function DeleteCompletedQuestion({
  project,
  shown,
}: {
  project: StoredProject;
  shown?: number | undefined;
}) {
  const tasks = useTasks();
  const { count, enabled } = useCompleted(project);
  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>Delete {count} completed tasks?</AlertDialogTitle>
        <AlertDialogDescription>
          {shown !== undefined && shown < count
            ? `This deletes all ${count} completed tasks in ${project.tracker.title ?? "Project"}, not only the ${shown} shown. `
            : `They'll be removed from ${project.tracker.title ?? "Project"}. `}
          You can undo this for a few seconds.{" "}
          {tasks.cache.isOwnProject(project.url)
            ? "Private copies stay in Trash for 30 days."
            : "After that, this can't be undone."}
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>Cancel</AlertDialogCancel>
        <AlertDialogAction
          variant="destructive"
          disabled={!enabled}
          onClick={() => deleteCompletedTasks(project, tasks)}
        >
          Delete
        </AlertDialogAction>
      </AlertDialogFooter>
    </>
  );
}

export function DeleteCompletedButton({
  project,
  shown,
}: {
  project: StoredProject;
  shown?: number;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const { enabled, reason } = useCompleted(project);
  return (
    <>
      <DisabledReason reason={enabled ? undefined : reason}>
        <span tabIndex={enabled ? undefined : 0}>
          <Button
            ref={trigger}
            type="button"
            variant="outline"
            disabled={!enabled}
            onClick={() => setOpen(true)}
          >
            Delete completed tasks
          </Button>
        </span>
      </DisabledReason>
      <DeleteCompletedDialog
        project={project}
        open={open}
        onOpenChange={setOpen}
        shown={shown}
        returnFocus={() => {
          const button = trigger.current;
          if (button?.disabled) button.parentElement?.focus();
          else button?.focus();
        }}
      />
    </>
  );
}
