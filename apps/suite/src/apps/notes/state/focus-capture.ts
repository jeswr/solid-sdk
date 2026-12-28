// AUTHORED-BY Claude Opus 5.6
/** Asks the box for a new note to open, sent to the box itself. */
export const OPEN_CAPTURE = "notes-open-capture";
/** How long a sidebar that is closing may still take the focus for itself. */
const SETTLES = 600;

/**
 * Open the box for a new note with the caret in it. False on a view without one, or while it is
 * saving.
 */
export function focusCapture(): boolean {
  const box = document.querySelector<HTMLElement>(".notes-capture");
  const field = box?.querySelector<HTMLInputElement>(
    ':is([aria-label="Take a note"], [aria-label="Note title"]):not(:disabled)',
  );
  if (!box || !field) return false;
  field.focus();
  // Behind a sidebar that is still closing nothing takes the focus, and the sidebar gives it to
  // the page once it has gone. So the box is opened outright, and has the caret afterwards.
  const reached = document.activeElement === field;
  // The caret alone does not open the closed box.
  if (field.getAttribute("aria-label") === "Take a note")
    box.dispatchEvent(new CustomEvent(OPEN_CAPTURE));
  if (!reached) keepCaret(box);
  return true;
}

function keepCaret(box: HTMLElement) {
  const until = Date.now() + SETTLES;
  const stop = () => {
    clearInterval(timer);
    document.removeEventListener("pointerdown", stop, true);
    document.removeEventListener("keydown", stop, true);
  };
  const timer = setInterval(() => {
    if (Date.now() > until || !box.isConnected) stop();
    else if (!box.contains(document.activeElement))
      box
        .querySelector<HTMLElement>(
          '[aria-label="List item 1"], textarea, [aria-label="Take a note"]',
        )
        ?.focus();
  }, 50);
  // The person has gone on to something else.
  document.addEventListener("pointerdown", stop, true);
  document.addEventListener("keydown", stop, true);
}
