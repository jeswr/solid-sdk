// AUTHORED-BY Claude Opus 5.6
"use client";
import { ListedShortcuts } from "@/components/listed-shortcuts";

/** What Calendar's own key handlers do, listed so that `?` can show it. */
const CALENDAR_SHORTCUTS = [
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

export function CalendarShortcutHelp() {
  return <ListedShortcuts app="Calendar" entries={CALENDAR_SHORTCUTS} />;
}
