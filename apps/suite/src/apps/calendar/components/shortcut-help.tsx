// AUTHORED-BY Claude Opus 5.6
"use client";
import { useShortcut } from "@/shell/shortcuts/provider";

/** What Calendar's own key handlers do, listed so that `?` can show it. */
export const CALENDAR_SHORTCUTS = [
  ["c", "New event"],
  ["t", "Go to today"],
  ["n", "Next day, week or month (or j)"],
  ["p", "Previous day, week or month (or k)"],
  ["d", "Day view"],
  ["w", "Week view"],
  ["m", "Month view"],
  ["a", "Agenda view"],
  ["Enter", "New event at the chosen time"],
  ["e", "Edit the open event"],
  ["Delete", "Delete the open event"],
  ["Escape", "Close the open event"],
] as const;

function Listed({ keys, label }: { keys: string; label: string }) {
  useShortcut({
    id: `calendar.${keys}`,
    keys,
    label,
    group: "Calendar",
    // The calendar owns these keys; this entry never handles them.
    when: () => false,
    run: () => {},
  });
  return null;
}
/** Rendered inside AppFrame: the shell, which lists the keys, is only there. */
export function CalendarShortcutHelp() {
  return CALENDAR_SHORTCUTS.map(([keys, label]) => <Listed key={keys} keys={keys} label={label} />);
}
