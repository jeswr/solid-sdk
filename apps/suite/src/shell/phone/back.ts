// AUTHORED-BY Claude Opus 5.6
/** What the Android back button does: close what is open, then go back, then leave the app. */

const LAYERS = [
  "dialog[open]",
  '[role="dialog"][data-state="open"]',
  '[role="dialog"][aria-modal="true"]',
  '[role="alertdialog"]',
  '[role="menu"][data-state="open"]',
  '[role="listbox"][data-state="open"]',
].join(",");

/**
 * Asks the topmost open dialog, sheet or menu to close, as Escape does, and returns it. The page
 * behind it must not move, even if it stays (a question that needs an answer).
 */
export function closeTopLayer(root: Document = document): HTMLElement | undefined {
  const open = [...root.querySelectorAll<HTMLElement>(LAYERS)].filter(
    (layer) => layer.dataset.state !== "closed" && layer.getClientRects().length > 0,
  );
  const top = open.at(-1);
  if (!top) return undefined;
  const focused = root.activeElement;
  const target = focused && top.contains(focused) ? focused : top;
  target.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Escape",
      code: "Escape",
      bubbles: true,
      cancelable: true,
    }),
  );
  return top;
}

/** Whether a layer that was asked to close is still on the screen. */
export const stillOpen = (layer: HTMLElement) =>
  layer.isConnected && layer.dataset.state !== "closed";

const withoutSlash = (path: string) => path.replace(/\/+$/, "") || "/";
/** Start pages that move straight on to one of their own pages. */
const LANDS_ON: Record<string, string> = { "/drive": "/drive/my", "/tasks": "/tasks/inbox" };

export interface BackOptions {
  pathname: string;
  /** Where the app opens for this account: going back from here leaves the app. */
  startPage: string;
  signedIn: boolean;
  /** Whether the WebView has a page to go back to. */
  canGoBack: boolean;
}

/** With nothing open: leave from the first screen, else go back, else go to the first screen. */
export function backStep(options: BackOptions): "leave" | "back" | "start" {
  const { canGoBack, signedIn } = options;
  const here = withoutSlash(options.pathname);
  const start = withoutSlash(options.startPage);
  if (here === start || here === LANDS_ON[start]) return "leave";
  if (canGoBack) return "back";
  return signedIn ? "start" : "leave";
}
