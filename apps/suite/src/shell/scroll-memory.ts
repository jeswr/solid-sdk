// AUTHORED-BY Claude Opus 5.6
import { useEffect } from "react";
import { normalizePathname } from "@/lib/route-params";
import { pageEntry } from "./lib/back-layer";

/**
 * Lists open where the person left them. The browser remembers how far the window was scrolled,
 * but here the page's main area scrolls, so the shell remembers that for each history entry.
 */

const SCROLLER = "main.suite-main";
/** How long the content may take to come back before the page stays where it is. */
export const WAIT_MS = 5_000;
/** How long the content must keep its height: parts above the place can still be on their way. */
const HOLD_MS = 1_000;

interface Page {
  /** Its history entry. */
  key: string;
  path: string;
  href: string;
}
const tops = new Map<string, number>();
/** The page on screen. */
let shown: Page | undefined;
/** The page a link led here from: a "Back" link on this page returns to it. */
let opener: Page | undefined;
/** The entry that Back or Forward went to, until its page is on screen. */
let returning: string | undefined;
/** The last press was in the page itself, not in the menus around it. */
let pressedInPage = false;
let stop: (() => void) | undefined;

const scroller = () => document.querySelector<HTMLElement>(SCROLLER);
const here = (): Page => ({
  key: pageEntry(),
  path: window.location.pathname,
  href: window.location.pathname + window.location.search,
});

const HANDS = ["pointerdown", "touchstart", "wheel", "keydown"];

/** Scrolls to `top` once the content reaches that far, unless something else scrolls first. */
function bringBack(key: string, top: number) {
  stop?.();
  tops.set(key, top);
  const until = performance.now() + WAIT_MS;
  let ours = -1;
  let height = 0;
  let since = 0;
  let frame = 0;
  let held: HTMLElement | undefined;
  const end = () => {
    cancelAnimationFrame(frame);
    if (held) held.style.overflowAnchor = "";
    for (const hand of HANDS) window.removeEventListener(hand, end, true);
    document.removeEventListener("scroll", scrolled, true);
    stop = undefined;
  };
  /** An app that finds the place itself, as Photos and Recipes do, has the last word. */
  const scrolled = (event: Event) => {
    const main = event.target as HTMLElement;
    if (main !== scroller() || ours < 0 || main.scrollTop === 0) return;
    const furthest = main.scrollHeight - main.clientHeight;
    if (Math.abs(main.scrollTop - ours) <= 1 || Math.abs(main.scrollTop - furthest) <= 1) return;
    end();
    remember(event);
  };
  const step = () => {
    const now = performance.now();
    const main = scroller();
    if (main) {
      // The browser would move the place along with whatever appears above it.
      if (main !== held) main.style.overflowAnchor = "none";
      held = main;
      // A page that says it is still loading isn't at its height yet, however long that takes.
      if (main.scrollHeight !== height || main.querySelector('[aria-busy="true"]')) since = now;
      height = main.scrollHeight;
      const furthest = main.scrollHeight - main.clientHeight;
      const wanted = Math.min(top, Math.max(0, furthest));
      if (Math.abs(main.scrollTop - wanted) > 1) main.scrollTop = wanted;
      ours = main.scrollTop;
      if (furthest < top) since = now;
    }
    if (now > until || (main && now - since >= HOLD_MS)) end();
    else frame = requestAnimationFrame(step);
  };
  for (const hand of HANDS) window.addEventListener(hand, end, true);
  document.addEventListener("scroll", scrolled, true);
  stop = end;
  step();
}

const remember = (event: Event) => {
  const main = event.target;
  if (stop || !shown || !(main instanceof HTMLElement) || !main.matches(SCROLLER)) return;
  const page = here();
  // While the next page opens, the address is already its own.
  if (page.path !== shown.path) return;
  shown = page;
  tops.set(page.key, main.scrollTop);
};
const pressed = (event: Event) => {
  pressedInPage =
    event.target instanceof Element && !!event.target.closest(".suite-main, .suite-topbar");
};
/**
 * An entry added to the page on screen, as when a message opens beside its list, starts where the
 * page is now. Browsers that don't announce it leave the place alone on a Back to it.
 */
const added = (event: Event) => {
  if ((event as Event & { navigationType?: string | null }).navigationType !== "push") return;
  const page = here();
  const main = scroller();
  if (main && page.path === shown?.path && !tops.has(page.key)) tops.set(page.key, main.scrollTop);
};
const popped = () => {
  const page = here();
  if (page.path !== shown?.path) {
    returning = page.key;
    return;
  }
  // Another view of the page on screen.
  shown = page;
  opener = undefined;
  const top = tops.get(page.key);
  if (top !== undefined) bringBack(page.key, top);
};

/**
 * Must hear Back after the layers, which keep a Back that only closes something to themselves:
 * `instrumentation-client.ts` calls this last. Calling again changes nothing.
 */
export function watchScroll(): void {
  document.addEventListener("scroll", remember, true);
  document.addEventListener("click", pressed, true);
  window.addEventListener("popstate", popped, true);
  (window as { navigation?: EventTarget }).navigation?.addEventListener(
    "currententrychange",
    added,
  );
}

/** Tells the memory which page is on screen now. */
export function pageShown(pathname: string): void {
  const page = here();
  // A second Back pressed meanwhile is already further on.
  if (normalizePathname(page.path) !== pathname) return;
  if (shown?.key === page.key && shown.path === page.path) return;
  const back = returning === page.key;
  // "Back to Inbox" on a message is a link, and means the same as Back.
  const linkBack = !back && pressedInPage && opener?.href === page.href ? opener : undefined;
  // Read before it is written: without the Navigation API both visits have the same key.
  const top = tops.get((linkBack ?? page).key);
  stop?.();
  returning = undefined;
  opener = back || linkBack ? undefined : shown;
  shown = page;
  if (!back) tops.set(page.key, 0);
  if ((back || linkBack) && top !== undefined) bringBack(page.key, top);
}

export function useScrollMemory(pathname: string): void {
  useEffect(() => pageShown(pathname), [pathname]);
}
