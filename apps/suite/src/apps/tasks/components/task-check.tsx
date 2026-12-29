// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { memo, type RefObject, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import type { TaskView } from "../lib/views/types";
import { completeTask } from "../state/actions";
import { completionVisuals } from "../state/completion-visuals";
import { useTasksNow } from "../state/tasks-context";
import { reopenTask } from "../state/view-actions";

/** Whether the task is mid-completion (the check fills, then the row fades). */
export function useCompleting(task: TaskView) {
  const visuals = completionVisuals(useTasksNow()().cache);
  const completing = () => visuals.getSnapshot().has(task.url);
  return useSyncExternalStore(visuals.subscribe, completing, completing);
}

/** The completion circle shared by list rows and board cards: complete with Undo, or reopen. */
export function TaskCheck({
  task,
  pending,
  completing,
  tabIndex = -1,
}: {
  task: TaskView;
  pending: boolean;
  completing: boolean;
  tabIndex?: number;
}) {
  const now = useTasksNow();
  const toggle = useRef(() => {});
  useLayoutEffect(() => {
    toggle.current = () => {
      void (task.state === "closed"
        ? reopenTask(task, now())
        : completeTask(task, now(), { animate: true }));
    };
  });
  return (
    <Check
      priority={task.priority}
      tabIndex={tabIndex}
      checked={task.state === "closed" || completing}
      disabled={pending || completing}
      label={`${task.state === "closed" ? "Reopen" : "Complete"} '${task.title}'`}
      toggle={toggle}
    />
  );
}

/**
 * React rewrites an input's name and type whenever any of its props change, and the browser
 * takes time in proportion to the page for each. In a list of a thousand tasks that is seconds,
 * so the circle renders again only when it changes itself.
 */
const Check = memo(function Check({
  priority,
  tabIndex,
  checked,
  disabled,
  label,
  toggle,
}: {
  priority: number;
  tabIndex: number;
  checked: boolean;
  disabled: boolean;
  label: string;
  toggle: RefObject<() => void>;
}) {
  return (
    <label className="tsk-check-target">
      <input
        className="tsk-check"
        data-priority={priority}
        type="checkbox"
        tabIndex={tabIndex}
        checked={checked}
        disabled={disabled}
        aria-label={label}
        onChange={() => toggle.current()}
      />
    </label>
  );
});
