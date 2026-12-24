// AUTHORED-BY Claude Opus 5.6
/**
 * An iPhone has no back button: people swipe in from the screen's edge instead. The web view's own
 * gesture is not used, because it moves the page behind an open dialog, goes forward as well, and
 * draws a picture of the page before under the finger, which after a sign-out is someone else's.
 */

/** How near the edge a swipe starts, and how far it goes. */
const EDGE = 24;
const FAR = 72;

/** Whether the finger is on something that moves or draws sideways itself. */
function movesItself(target: EventTarget | null): boolean {
  for (let element = target as Element | null; element; element = element.parentElement)
    if (element.scrollLeft !== 0 || getComputedStyle(element).touchAction === "none") return true;
  return false;
}

/** Calls `back` for each swipe from the edge where a line of text starts. Returns the release. */
export function watchEdgeSwipe(back: () => void): () => void {
  let from: { x: number; y: number } | undefined;
  /** How far in from the edge the text starts at, whichever side that is. */
  const inward = (x: number) =>
    document.documentElement.dir === "rtl" ? window.innerWidth - x : x;
  const start = ({ touches, target }: TouchEvent) => {
    const touch = touches[0];
    from =
      touch && touches.length === 1 && inward(touch.clientX) <= EDGE && !movesItself(target)
        ? { x: inward(touch.clientX), y: touch.clientY }
        : undefined;
  };
  const end = ({ changedTouches }: TouchEvent) => {
    const touch = changedTouches[0];
    if (!from || !touch) return;
    const across = inward(touch.clientX) - from.x;
    const down = Math.abs(touch.clientY - from.y);
    from = undefined;
    if (across >= FAR && down < across / 2) back();
  };
  const cancel = () => {
    from = undefined;
  };
  const listeners = { touchstart: start, touchend: end, touchcancel: cancel };
  const each = Object.entries(listeners) as [string, EventListener][];
  for (const [type, listener] of each)
    window.addEventListener(type, listener, { passive: true, capture: true });
  return () => {
    for (const [type, listener] of each) window.removeEventListener(type, listener, true);
  };
}
