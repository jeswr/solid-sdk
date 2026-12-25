// AUTHORED-BY Claude Opus 5.6
/** How often an open board is checked for what others have drawn: a small request each time. */
export const LOOK_MS = 3000;
/** Checks while the page is on screen, until it is told to stop. */
export function lookOften(check: () => void): () => void {
  const timer = setInterval(() => {
    if (document.visibilityState === "visible") check();
  }, LOOK_MS);
  return () => clearInterval(timer);
}
