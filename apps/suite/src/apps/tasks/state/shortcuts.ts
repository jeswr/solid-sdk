// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { type KeyboardEvent, useCallback } from "react";
import type { PriorityLevel } from "../lib/views/types";

export type TasksCommand =
  | { type: "focus" | "reorder" | "extend"; direction: -1 | 1 }
  | { type: "priority"; level: PriorityLevel }
  | { type: "reschedule"; days: 1 | 7 }
  | { type: "nest"; outdent: boolean }
  | {
      type:
        | "open"
        | "select"
        | "clear"
        | "complete"
        | "edit"
        | "due"
        | "labels"
        | "repeat"
        | "delete"
        | "menu"
        | "add"
        | "section"
        | "project"
        | "selectAll";
    };
interface KeyInput {
  key: string;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  isComposing?: boolean;
  editable?: boolean;
}
/** The Tasks scope deliberately reserves Space/x for selection. */
export function tasksCommand(key: KeyInput): TasksCommand | undefined {
  if (key.editable || key.isComposing) return;
  // Tab always leaves the list, so nesting has keys of its own. `]` needs AltGr on some keyboards,
  // which is why the arrows do it too.
  if (key.ctrlKey && !key.metaKey && !key.altKey && !key.shiftKey && /^[[\]]$/.test(key.key))
    return { type: "nest", outdent: key.key === "[" };
  if (key.ctrlKey || key.metaKey)
    return !key.altKey && !key.shiftKey && key.key.toLowerCase() === "a"
      ? { type: "selectAll" }
      : undefined;
  if (key.altKey) {
    if (!key.shiftKey && (key.key === "ArrowUp" || key.key === "ArrowDown"))
      return { type: "reorder", direction: key.key === "ArrowUp" ? -1 : 1 };
    if (key.shiftKey && (key.key === "ArrowLeft" || key.key === "ArrowRight"))
      return { type: "nest", outdent: key.key === "ArrowLeft" };
    return;
  }
  if (key.shiftKey) {
    if (key.key === "ArrowUp" || key.key === "ArrowDown")
      return { type: "extend", direction: key.key === "ArrowUp" ? -1 : 1 };
    return key.key === "F10" ? { type: "menu" } : undefined;
  }
  if (["ArrowDown", "j", "ArrowUp", "k"].includes(key.key))
    return { type: "focus", direction: key.key === "ArrowDown" || key.key === "j" ? 1 : -1 };
  if (/^[1-4]$/.test(key.key)) return { type: "priority", level: Number(key.key) as PriorityLevel };
  if (key.key === "m" || key.key === "w")
    return { type: "reschedule", days: key.key === "m" ? 1 : 7 };
  switch (key.key) {
    case "Enter":
      return { type: "open" };
    case " ":
    case "x":
      return { type: "select" };
    case "Escape":
      return { type: "clear" };
    case "e":
      return { type: "complete" };
    case "F2":
      return { type: "edit" };
    case "t":
    case "d":
      return { type: "due" };
    case "l":
      return { type: "labels" };
    case "r":
      return { type: "repeat" };
    case "a":
      return { type: "add" };
    case "s":
      return { type: "section" };
    case "v":
      return { type: "project" };
    case "Delete":
    case "Backspace":
      return { type: "delete" };
  }
}
/** View-scope §8 keys: `b` opens the board, Shift+L the list. */
export function viewModeShortcut(key: KeyInput): "board" | "list" | undefined {
  if (key.editable || key.isComposing || key.ctrlKey || key.metaKey || key.altKey) return;
  if (!key.shiftKey && key.key === "b") return "board";
  if (key.shiftKey && (key.key === "L" || key.key === "l")) return "list";
}
export function useTasksShortcuts(execute: (command: TasksCommand) => void) {
  return useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      // Native controls and portaled editors retain their own keyboard interaction.
      if (event.target !== event.currentTarget) return;
      const command = tasksCommand({
        key: event.key,
        altKey: event.altKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey,
        isComposing: event.nativeEvent.isComposing,
        editable: event.currentTarget.matches('input, textarea, select, [contenteditable="true"]'),
      });
      if (!command) return;
      event.preventDefault();
      execute(command);
    },
    [execute],
  );
}
