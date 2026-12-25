// AUTHORED-BY Claude Opus 5.6
/** How long after someone's edit or touch they count as still being there. */
export const THERE_FOR_MS = 120_000;

const SIGNS = ["pointerdown", "keydown", "wheel", "focus"] as const;

/** Whether anybody is at this screen, so a spreadsheet left open asks its server for little. */
export function watchAttention() {
  let until = Date.now() + THERE_FOR_MS;
  const seen = () => {
    until = Date.now() + THERE_FOR_MS;
  };
  for (const sign of SIGNS) window.addEventListener(sign, seen, { capture: true, passive: true });
  return {
    present: () => Date.now() < until && navigator.onLine && document.visibilityState === "visible",
    stop() {
      for (const sign of SIGNS) window.removeEventListener(sign, seen, { capture: true });
    },
  };
}
