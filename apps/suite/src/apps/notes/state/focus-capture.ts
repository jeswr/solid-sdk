// AUTHORED-BY Claude Opus 5.6
/** Put the caret in the box for a new note. False on a view without one, or while it is saving. */
export function focusCapture(): boolean {
  const field = document
    .querySelector(".notes-capture")
    ?.querySelector<HTMLInputElement>(
      ':is([aria-label="Take a note"], [aria-label="Note title"]):not(:disabled)',
    );
  field?.focus();
  return !!field;
}
