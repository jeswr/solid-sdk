// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
"use client";
import { toast } from "@jeswr/suite-ui";
import { UNDO_SHORTCUTS } from "../lib/shortcut-settings";
import { useShortcut } from "../shortcuts/provider";
import { type UndoActions, useOptionalUndo } from "./provider";
import { BUTTON_ONLY_TOAST, HISTORY_TOAST } from "./toasts";

/** Surfaces with their own undo (whiteboard, spreadsheet grid) opt out with this ancestor attribute. */
export const NATIVE_UNDO_SELECTOR = '[data-undo-scope="native"]';
/**
 * True when the key belongs to an app surface: focus is inside one, or nothing is focused
 * (the body) on a page that shows one, where the person is still working in that surface.
 */
const ownsUndo = () => {
  const focused = document.activeElement;
  if (focused && focused !== document.body) return !!focused.closest(NATIVE_UNDO_SELECTOR);
  return !!document.querySelector(NATIVE_UNDO_SELECTOR);
};

/**
 * The newest message on screen that offers Undo, whoever showed it. With `newer`, only one that
 * came after the last change in the shell's history.
 */
function offeredUndo(newer: boolean): { message: HTMLElement; button: HTMLElement } | undefined {
  const offers = [
    ...document.querySelectorAll<HTMLElement>(
      `[data-sonner-toast]:not([data-removed="true"], .${BUTTON_ONLY_TOAST})${newer ? ":not([data-undo-older])" : ""}`,
    ),
  ].flatMap((message) => {
    const button = [...message.querySelectorAll<HTMLElement>("[data-button]")].find(
      ({ textContent }) => textContent === "Undo",
    );
    return button ? [{ message, button }] : [];
  });
  return offers.sort(
    (a, b) => Number(a.message.dataset.index) - Number(b.message.dataset.index),
  )[0];
}

/** Presses that message's Undo, so the key does exactly what the button does. */
function takeOffer(newer: boolean): boolean {
  const offer = offeredUndo(newer);
  if (!offer) return false;
  const label = offer.message.querySelector("[data-title]")?.textContent?.trim();
  offer.button.click();
  // The shell's own history says what it undid; an app's Undo may say nothing.
  if (!offer.message.classList.contains(HISTORY_TOAST))
    toast(label ? `Undoing: ${label}` : "Undoing the last change", { duration: 3_000 });
  return true;
}

/** Register inside ShortcutsProvider, alongside the shell's other global commands. */
export function UndoShortcuts() {
  const actions = useOptionalUndo();
  return actions ? <RegisteredUndoShortcuts actions={actions} /> : null;
}
function RegisteredUndoShortcuts({ actions }: { actions: UndoActions }) {
  const { undo, redo, canUndo, canRedo } = actions;
  useShortcut({
    ...UNDO_SHORTCUTS.undo,
    run: () => {
      if (!takeOffer(canUndo())) void undo();
    },
    // Nothing to undo, or an app surface with its own undo, leaves the key alone.
    when: () => (canUndo() || !!offeredUndo(false)) && !ownsUndo(),
    allowInEditable: false,
  });
  useShortcut({
    ...UNDO_SHORTCUTS.redo,
    run: () => {
      void redo();
    },
    when: () => canRedo() && !ownsUndo(),
    allowInEditable: false,
  });
  return null;
}
