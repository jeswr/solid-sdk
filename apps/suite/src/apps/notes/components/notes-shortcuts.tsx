// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
"use client";
import { useState } from "react";
import { ShortcutHelpSheet } from "@/shell/shortcuts/help-sheet";
import { useShortcut } from "@/shell/shortcuts/provider";
import type { StoredNote } from "../lib/model/store";
import { focusCapture } from "../state/focus-capture";
import { useNotesContext } from "../state/notes-context";
import type { useNotesSelection } from "../state/use-notes-selection";

function NotesKey({
  keys,
  label,
  run,
  when,
}: {
  keys: string;
  label: string;
  run: () => void;
  when: () => boolean;
}) {
  useShortcut({ id: `notes.${keys}`, keys, label, run, when, group: "Notes" });
  return null;
}

export function NotesShortcuts({
  notes,
  state,
  focused,
  focus,
  reorder,
}: {
  notes: readonly StoredNote[];
  state: ReturnType<typeof useNotesSelection>;
  focused: string | undefined;
  focus: (url: string) => void;
  /** Moves a card among those of its section; absent where the list has a fixed order. */
  reorder?: (url: string, step: 1 | -1) => void;
}) {
  const [help, setHelp] = useState(false);
  const context = useNotesContext();
  // Single-key actions follow real keyboard focus at key time, never a stale remembered card.
  const activeNote = () => {
    const element = document.activeElement;
    const url =
      element instanceof Element
        ? element.closest<HTMLElement>(".notes-card")?.dataset.noteUrl
        : undefined;
    return url === undefined ? undefined : notes.find((note) => note.url === url);
  };
  const targets = () => {
    if (state.selected.length) return state.selected;
    const current = activeNote();
    return current ? [current] : [];
  };
  const act = (action: (targets: readonly StoredNote[]) => Parameters<typeof state.run>[0]) => {
    const list = targets();
    if (list.length) void state.run(action(list), list);
  };
  // Open menus and listboxes own their keys (typeahead): a letter typed there is not a shortcut.
  // Every shortcut asks on every key, so where the focus is answers first: looking through the
  // whole page is slow with hundreds of cards.
  const owners =
    '[role="dialog"], [role="alertdialog"], dialog[open], [role="menu"], [role="listbox"]';
  const available = () =>
    !document.activeElement?.closest(`textarea, [role="menuitem"], ${owners}`) &&
    !document.querySelector(owners);
  const moveFocus = (direction: number) => {
    const index = notes.findIndex((note) => note.url === focused);
    const next =
      notes[
        index < 0
          ? direction > 0
            ? 0
            : notes.length - 1
          : Math.max(0, Math.min(notes.length - 1, index + direction))
      ];
    if (next) focus(next.url);
  };
  const open = () => {
    const element = document.activeElement;
    const current = activeNote();
    if (current && element instanceof HTMLElement && element.closest(".notes-card-body"))
      context.openNote(current, element);
  };
  const bindings = [
    { keys: "j", label: "Next note", run: () => moveFocus(1) },
    { keys: "k", label: "Previous note", run: () => moveFocus(-1) },
    ...(reorder
      ? (
          [
            ["Shift+J", "Move note later", 1],
            ["Shift+K", "Move note earlier", -1],
          ] as const
        ).map(([keys, label, step]) => ({
          keys,
          label,
          run: () => {
            const current = activeNote();
            if (current) reorder(current.url, step);
          },
        }))
      : []),
    { keys: "o", label: "Open note", run: open },
    {
      keys: "Enter",
      label: "Open focused note",
      run: open,
      when: () => available() && !!document.activeElement?.closest(".notes-card-body"),
    },
    {
      keys: "e",
      label: "Archive or unarchive notes",
      run: () =>
        act((list) => ({
          type: list.every((note) => note.location === "archived") ? "unarchive" : "archive",
        })),
    },
    {
      keys: "#",
      label: "Delete notes",
      run: () => act(() => ({ type: "trash" })),
    },
    {
      keys: "f",
      label: "Pin or unpin notes",
      run: () =>
        act((list) => ({
          type: list.every((note) => context.prefs.pinned.includes(note.url)) ? "unpin" : "pin",
        })),
    },
    {
      keys: "x",
      label: "Select note",
      run: () => {
        const current = activeNote();
        if (current && !state.busy) state.selection.toggle(current.url);
      },
    },
    {
      keys: "Cmd/Ctrl+A",
      label: "Select all notes",
      run: () => state.selectAll(),
      // Elsewhere on the page the keys keep selecting its text.
      when: () =>
        available() &&
        (state.selected.length > 0 || !!document.activeElement?.closest(".notes-card")),
    },
    {
      keys: "Escape",
      label: "Clear selection",
      run: () => {
        if (!state.busy) state.selection.clear();
      },
    },
    {
      keys: "c",
      label: "New note",
      // Views without a capture bar (Archive, Trash, Search, Reminders) never write a note here.
      run: focusCapture,
    },
    {
      keys: "/",
      label: "Search notes",
      run: () => document.querySelector<HTMLElement>("[data-global-search]")?.focus(),
    },
    { keys: "?", label: "Keyboard shortcuts", run: () => setHelp(true) },
  ];
  return (
    <>
      {bindings.map((binding) => (
        <NotesKey key={binding.keys} {...binding} when={binding.when ?? available} />
      ))}
      <ShortcutHelpSheet open={help} onOpenChange={setHelp} />
    </>
  );
}
