// AUTHORED-BY Claude Opus 5.6
"use client";
import { usePathname } from "next/navigation";
import { type CSSProperties, memo } from "react";
import { encodeRef } from "@/lib/refs";
import { isOverdue } from "../lib/format/due";
import { rowName } from "../lib/format/row-name";
import { firstLine } from "../lib/views/first-line";
import type { TaskView } from "../lib/views/types";
import { useNow } from "../state/clock";
import { TaskLink } from "./task-link";
import { DueText, PriorityTag } from "./task-signs";

/** A row far from view: enough to find, link and select it, at the height of the full row. */
export const LightRow = memo(function LightRow({
  task,
  depth,
  tabIndex,
  selected,
  watch,
}: {
  task: TaskView;
  depth: number;
  tabIndex: number;
  selected: boolean;
  watch: (node: HTMLElement | null) => (() => void) | undefined;
}) {
  const pathname = usePathname();
  const now = useNow();
  const note = firstLine(task.description);
  return (
    <tr
      ref={watch}
      className="tsk-row"
      data-tsk-row={task.url}
      data-task-url={task.url}
      data-depth={depth}
      data-closed={task.state === "closed" || undefined}
      style={{ "--tsk-depth": depth } as CSSProperties}
      aria-label={rowName(task, now)}
      aria-selected={selected}
      tabIndex={tabIndex}
    >
      <td className="tsk-completion-cell">
        <span className="tsk-check-target" />
      </td>
      <td className="tsk-row-body">
        <TaskLink
          dir="auto"
          className="tsk-task-title"
          tabIndex={-1}
          prefetch={false}
          href={`${pathname}?task=${encodeRef(task.url)}`}
        >
          {task.title}
        </TaskLink>
        {note && <p className="tsk-row-note">{note}</p>}
        {(task.due || task.allDay || task.priority < 4) && (
          <div className="tsk-meta">
            {(task.due || task.allDay) && (
              <span
                className="tsk-due"
                data-overdue={(task.state === "open" && isOverdue(task, now)) || undefined}
              >
                <DueText task={task} now={now} />
              </span>
            )}
            <PriorityTag priority={task.priority} />
          </div>
        )}
      </td>
    </tr>
  );
});
