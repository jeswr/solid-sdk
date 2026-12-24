// AUTHORED-BY Claude Opus 5.6
"use client";
import { useShortcut } from "@/shell/shortcuts/provider";

/** What the row and view handlers already do, listed so `?` can show it. */
export const TASKS_SHORTCUTS = [
  ["q", "Add a task"],
  ["ArrowDown", "Next task"],
  ["ArrowUp", "Previous task"],
  ["Enter", "Open the task"],
  ["e", "Complete the task, or every selected task"],
  ["t", "Set the due date"],
  ["m", "Due tomorrow"],
  ["w", "Due in a week"],
  ["1", "Priority 1 (press 2, 3 or 4 for the others)"],
  ["l", "Labels"],
  ["r", "Repeat"],
  ["F2", "Edit the title"],
  ["a", "Add a task to the same section"],
  ["v", "Move to a project"],
  ["s", "Move to a section"],
  ["Ctrl+]", "Make a sub-task of the task above, also Alt+Shift+→"],
  ["Ctrl+[", "Move a sub-task back out, also Alt+Shift+←"],
  ["Alt+ArrowUp", "Move up (Alt+ArrowDown moves down)"],
  ["x", "Select the task"],
  ["Shift+ArrowDown", "Select more tasks"],
  ["Cmd/Ctrl+A", "Select every task shown"],
  ["Delete", "Delete the task"],
  ["f", "Filter this view"],
  ["b", "Board (Shift+L goes back to the list)"],
] as const;

function Listed({ keys, label }: { keys: string; label: string }) {
  useShortcut({
    id: `tasks.${keys}`,
    keys,
    label,
    group: "Tasks",
    // The focused row owns these keys; this entry never handles them.
    when: () => false,
    run: () => {},
  });
  return null;
}

export function TasksShortcutHelp() {
  return TASKS_SHORTCUTS.map(([keys, label]) => <Listed key={keys} keys={keys} label={label} />);
}
