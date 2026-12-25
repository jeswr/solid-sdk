// AUTHORED-BY Claude Opus 5.6
"use client";
import { type RefObject, useLayoutEffect } from "react";
import { movedPlace } from "../lib/merge-text";

/**
 * Keeps the cursor of a field beside the same words when someone else's words arrive in it while
 * this person is writing there. The browser would move it to the end.
 */
export function useKeptCaret(field: RefObject<HTMLTextAreaElement | null>, value: string) {
  // While this renders, the field still shows what it did before.
  const shown = field.current;
  const before =
    shown && shown.value !== value && shown === shown.ownerDocument.activeElement
      ? { text: shown.value, from: shown.selectionStart, to: shown.selectionEnd }
      : undefined;
  useLayoutEffect(() => {
    if (before)
      field.current?.setSelectionRange(
        movedPlace(before.text, value, before.from),
        movedPlace(before.text, value, before.to),
      );
  });
}
