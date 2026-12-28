// AUTHORED-BY Claude Opus 5.6
/**
 * Pulling a row of the list aside with one finger. The listeners are native because React's are
 * passive, and only a listener that isn't can stop the page scrolling under a row that moves.
 * `touch-action: pan-y` would do that too, but it also turns off the shell's swipe back.
 */

/** Which way the row goes: along the line of text, or against it. */
export type SwipeWay = "forward" | "back";

/** The screen's edges belong to going back (shell/phone/edge-swipe.ts). */
const EDGE = 24;
/** How far a finger moves before it is clear where it is going. */
const SLOP = 8;
/** The share of the row's width that makes the swipe count. */
const FAR = 0.35;
const SETTLE_MS = 160;
/** A click this soon after a swipe is the same finger. */
const CLICK_MS = 400;

export type RowSwipes = {
  allowed: (way: SwipeWay) => boolean;
  /** Draws what the swipe will do behind this row, or nothing once it is back in place. */
  show: (row: HTMLElement, way: SwipeWay | undefined) => void;
  act: (row: HTMLElement, way: SwipeWay) => void;
};

/** Watches the `tr[data-thread]` rows inside `list`. Returns the release. */
export function watchRowSwipes(list: HTMLElement, swipes: RowSwipes): () => void {
  let finger:
    | { row: HTMLElement; x: number; y: number; width: number; sign: 1 | -1; pulling: boolean }
    | undefined;
  let way: SwipeWay | undefined;
  let far = false;
  /** What is still to be done when the row has finished moving. */
  let settle: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let swipedAt = Number.NEGATIVE_INFINITY;

  const finish = () => {
    clearTimeout(timer);
    const run = settle;
    settle = undefined;
    run?.();
  };
  const clear = (row: HTMLElement) => {
    row.style.transition = row.style.transform = "";
    delete row.dataset.swipeFar;
    way = undefined;
    far = false;
    swipes.show(row, undefined);
  };
  const glide = (row: HTMLElement, to: string, then: () => void) => {
    settle = then;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return finish();
    row.style.transition = `transform ${SETTLE_MS}ms ease-out`;
    row.style.transform = to;
    timer = setTimeout(finish, SETTLE_MS);
  };
  /** Puts the row back without doing anything. */
  const letGo = () => {
    const from = finger;
    finger = undefined;
    if (from?.pulling) glide(from.row, "translateX(0)", () => clear(from.row));
  };

  const start = ({ touches, target }: TouchEvent) => {
    // A second finger zooms: it ends the swipe, also one that had gone far enough.
    if (finger) letGo();
    if (touches.length !== 1) return;
    finish();
    const touch = touches[0];
    const row = (target as Element | null)?.closest<HTMLElement>("tr[data-thread]");
    if (!touch || !row) return;
    if (touch.clientX <= EDGE || touch.clientX >= window.innerWidth - EDGE) return;
    // On a page that is zoomed in, one finger moves about.
    if ((window.visualViewport?.scale ?? 1) > 1) return;
    finger = {
      row,
      x: touch.clientX,
      y: touch.clientY,
      width: row.getBoundingClientRect().width,
      sign: document.documentElement.dir === "rtl" ? -1 : 1,
      pulling: false,
    };
  };
  const move = (event: TouchEvent) => {
    const touch = event.touches[0];
    if (!finger || !touch) return;
    const across = touch.clientX - finger.x;
    const down = Math.abs(touch.clientY - finger.y);
    if (!finger.pulling) {
      if (Math.max(Math.abs(across), down) < SLOP) return;
      // The page already scrolls, or is about to: the row stays put until the next touch.
      if (Math.abs(across) <= down || !event.cancelable) {
        finger = undefined;
        return;
      }
      finger.pulling = true;
    }
    event.preventDefault();
    const { row, width, sign } = finger;
    const wanted = across === 0 ? undefined : across * sign > 0 ? "forward" : "back";
    const next = wanted && swipes.allowed(wanted) ? wanted : undefined;
    if (next !== way) {
      way = next;
      swipes.show(row, next);
    }
    far = !!next && Math.abs(across) >= width * FAR;
    if (far) row.dataset.swipeFar = "true";
    else delete row.dataset.swipeFar;
    row.style.transform = next ? `translateX(${across}px)` : "";
  };
  const end = () => {
    const from = finger;
    if (!from?.pulling) {
      finger = undefined;
      return;
    }
    swipedAt = Date.now();
    const going = way;
    if (!going || !far) return letGo();
    finger = undefined;
    const right = (going === "forward") === (from.sign === 1);
    glide(from.row, `translateX(${right ? "100%" : "-100%"})`, () => {
      swipes.act(from.row, going);
      // The row may stay, as archived mail does in a label's list. If it goes, it goes unseen.
      requestAnimationFrame(() => clear(from.row));
    });
  };
  const click = (event: Event) => {
    if (Date.now() - swipedAt > CLICK_MS) return;
    event.preventDefault();
    event.stopPropagation();
  };

  const listeners = { touchstart: start, touchmove: move, touchend: end, touchcancel: letGo };
  const each = Object.entries(listeners) as [string, EventListener][];
  for (const [type, listener] of each)
    list.addEventListener(type, listener, { passive: type !== "touchmove" });
  list.addEventListener("click", click, true);
  return () => {
    for (const [type, listener] of each) list.removeEventListener(type, listener);
    list.removeEventListener("click", click, true);
    // Someone who leaves the list at once still meant the swipe.
    finish();
  };
}
