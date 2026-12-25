// AUTHORED-BY Claude Opus 5.6
"use client";
import { ListedShortcuts } from "@/shell/shortcuts/listed-shortcuts";

/** What the grid's own keys do, listed so `?` can show them. */
export const SHEETS_SHORTCUTS = [
  ["Escape Tab", "Leave the grid (Escape, then Shift+Tab goes back)"],
  ["Tab", "Next cell (Shift+Tab goes to the previous one)"],
  ["Enter", "Finish the cell and move down (Shift+Enter moves up)"],
  ["Cmd/Ctrl+ArrowDown", "End of the filled cells (any arrow key)"],
  ["Shift+ArrowDown", "Select more cells (any arrow key)"],
  ["Cmd/Ctrl+A", "Select every cell"],
  ["F2", "Edit the cell"],
  ["Cmd/Ctrl+Alt+Shift+C", "Read the column's heading aloud (R instead of C for the row's)"],
  ["Cmd/Ctrl+Alt+M", "Add a comment"],
] as const;

export function SheetsShortcutHelp() {
  return <ListedShortcuts group="Sheets" shortcuts={SHEETS_SHORTCUTS} />;
}
