// AUTHORED-BY Claude Opus 5.6
const GAP = 8;
let edges: Record<"top" | "right" | "bottom" | "left", number> | undefined;

/**
 * The room a menu or popover keeps to each edge of the screen. The phone app draws under the
 * status bar and the home indicator and says how large they are in --phone-top and so on, so a
 * menu must not open there. Measured once, and again after the screen turns.
 */
export function screenEdges(): NonNullable<typeof edges> | number {
  if (typeof window === "undefined") return GAP;
  if (!edges) {
    const style = getComputedStyle(document.documentElement);
    const edge = (side: string) =>
      GAP + (Number.parseFloat(style.getPropertyValue(`--phone-${side}`)) || 0);
    edges = {
      top: edge("top"),
      right: edge("right"),
      bottom: edge("bottom"),
      left: edge("left"),
    };
    window.addEventListener(
      "resize",
      () => {
        edges = undefined;
      },
      { once: true },
    );
  }
  return edges;
}

/** Whether the app draws under the system bars, as only the phone app does. */
export function underSystemBars(): boolean {
  const at = screenEdges();
  return typeof at === "object" && (at.top > GAP || at.bottom > GAP);
}
