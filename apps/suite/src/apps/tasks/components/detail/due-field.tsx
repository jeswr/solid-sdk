// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button } from "@jeswr/suite-ui";
import { useState } from "react";
import { formatDue, isOverdue } from "../../lib/format/due";
import type { TaskView } from "../../lib/views/types";
import { useNow } from "../../state/clock";
import { useTasks } from "../../state/tasks-context";
import { clearTaskDue, rescheduleTasks, setTaskDue } from "../../state/view-actions";
import { DueText } from "../task-signs";
import { ReschedulePopover } from "../views/reschedule-popover";

/** When the task is due, in the words its row uses; opens the same choices as the row. */
export function DueField({ view }: { view: TaskView }) {
  const tasks = useTasks();
  const now = useNow();
  const [open, setOpen] = useState(false);
  const dated = Boolean(view.due || view.allDay);
  const late = view.state === "open" && isOverdue(view, now);
  const text = dated ? formatDue(view, now) : "No due date";
  return (
    <ReschedulePopover
      open={open}
      onOpenChange={setOpen}
      align="start"
      current={view}
      onSelect={(dayKey) => {
        void rescheduleTasks([view], dayKey, tasks);
      }}
      onDue={(due) => {
        void setTaskDue(view, due, tasks);
      }}
      onClear={
        dated
          ? () => {
              void clearTaskDue(view, tasks);
            }
          : undefined
      }
      trigger={
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="tsk-detail-due"
          aria-label={`Due date, ${text}${late ? ", overdue" : ""}`}
          data-unset={!dated || undefined}
          data-overdue={late || undefined}
        >
          {dated ? <DueText task={view} now={now} /> : text}
        </Button>
      }
    />
  );
}
