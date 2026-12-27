// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button } from "@jeswr/suite-ui";
import { type RefObject, useRef, useState } from "react";
import type { TaskView } from "../../lib/views/types";
import { useTasks } from "../../state/tasks-context";
import { rescheduleTasks } from "../../state/view-actions";
import { ReschedulePopover } from "./reschedule-popover";
import { ViewGroup } from "./view-group";

/** What was due before today, with one button that moves all of it. */
export function OverdueGroup({
  rows,
  heading,
}: {
  rows: readonly TaskView[];
  /** Takes focus once the group has gone. */
  heading: RefObject<HTMLHeadingElement | null>;
}) {
  const tasks = useTasks();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failures, setFailures] = useState<TaskView[]>([]);
  return (
    <>
      {rows.length > 0 && (
        <ViewGroup
          title="Overdue"
          rows={rows}
          collapsible
          destructive
          container={{ kind: "day" }}
          actions={
            <ReschedulePopover
              open={open}
              onOpenChange={setOpen}
              onCloseFocus={() => {
                (trigger.current?.isConnected && !trigger.current.disabled
                  ? trigger.current
                  : heading.current
                )?.focus();
              }}
              onSelect={(dayKey) => {
                setBusy(true);
                void rescheduleTasks([...rows], dayKey, tasks)
                  .then((result) => setFailures(result.failed.map(({ item }) => item)))
                  .finally(() => setBusy(false));
              }}
              trigger={
                <Button ref={trigger} type="button" variant="ghost" size="sm" disabled={busy}>
                  Reschedule all
                </Button>
              }
            />
          }
        />
      )}
      {failures.length > 0 && (
        <div role="alert">
          <p>Couldn't reschedule these tasks:</p>
          <ul>
            {failures.map((task) => (
              <li dir="auto" key={task.url}>
                {task.title}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
