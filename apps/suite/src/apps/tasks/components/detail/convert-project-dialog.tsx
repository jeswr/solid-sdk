// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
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
  toast,
} from "@jeswr/suite-ui";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { encodeRef } from "@/lib/refs";
import type { TaskView } from "../../lib/views/types";
import {
  conversionLosses,
  conversionSubtasks,
  convertToProject,
} from "../../state/convert-project";
import { useTasks } from "../../state/tasks-context";

function list(items: readonly string[]): string {
  return items.length < 2
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/** Confirms what "Convert to project" keeps and deletes, then runs it (06-tasks §2.8). */
export function ConvertProjectDialog({
  view,
  description,
  open,
  onOpenChange,
}: {
  view: TaskView;
  description: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const tasks = useTasks();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const found = conversionSubtasks(tasks.cache, view.id);
  const subtasks = found.urls.length;
  const losses = list(conversionLosses(view));
  const kept = [
    subtasks
      ? `Its ${subtasks} sub-task${subtasks === 1 ? " moves" : "s move"} into the new project.`
      : "",
    found.hidden.length ? "Sub-tasks you just deleted stay deleted." : "",
    description ? "Its description becomes the project description." : "",
  ].filter(Boolean);
  const convert = async () => {
    setBusy(true);
    const result = await convertToProject(tasks.cache, view);
    setBusy(false);
    onOpenChange(false);
    if (!result) {
      toast.error(`Couldn't convert '${view.title}' to a project`);
      return;
    }
    const title = result.project.tracker.title ?? view.title;
    const href = `/tasks/p/${encodeRef(result.project.url)}`;
    if (!result.complete) {
      if (!result.total) {
        // Nothing to count: the description copy or the final delete failed.
        toast.error(`Couldn't finish converting '${view.title}'. The task was kept.`, {
          action: { label: "Open project", onClick: () => router.push(href) },
        });
        return;
      }
      toast.error(
        `Couldn't finish converting: ${result.moved} of ${result.total} sub-tasks moved to ${title}`,
        { action: { label: "Open project", onClick: () => router.push(href) } },
      );
      return;
    }
    toast.success(`Converted to project ${title}`);
    router.push(href);
  };
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Convert '{view.title}' to a project?</AlertDialogTitle>
          <AlertDialogDescription>
            {[...kept, `The task itself is deleted, with its ${losses}.`].join(" ")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            disabled={busy}
            onClick={(event) => {
              event.preventDefault();
              void convert();
            }}
          >
            Convert
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
