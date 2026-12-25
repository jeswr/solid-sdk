// AUTHORED-BY Claude Opus 5.6
/** Open the box for a new note and put the caret in it. False on a view without one, or while it is saving. */
export function focusCapture(): boolean {
  const field = document
    .querySelector(".notes-capture")
    ?.querySelector<HTMLInputElement>(
      ':is([aria-label="Take a note"], [aria-label="Note title"]):not(:disabled)',
    );
  field?.focus();
  if (field?.getAttribute("aria-label") === "Take a note") field.click();
  return !!field;
}
