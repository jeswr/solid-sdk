// AUTHORED-BY Claude Opus 5.6
import { useEffect } from "react";

// Each app renders its own shell, so what a move between apps needs to remember lives here.
let previousPath: string | undefined;
/** The last thing the person did was press a key or follow a link, not press elsewhere. */
let following = false;

function onPointerDown() {
  following = false;
}
function onKeyDown() {
  following = true;
}
function onClick(event: MouseEvent) {
  if (event.target instanceof Element && event.target.closest("a[href]")) following = true;
}

/**
 * Moving to another app removes the link that was pressed, and the browser then drops focus to
 * the top of the page. After a key press or a link, put it on the new page's main area, without
 * scrolling. Focus that is anywhere else, such as an autofocused field, is left alone.
 */
export function useRouteFocus(pathname: string): void {
  useEffect(() => {
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("click", onClick, true);
    };
  }, []);
  useEffect(() => {
    const moved = previousPath !== undefined && previousPath !== pathname;
    previousPath = pathname;
    if (!moved || !following) return;
    following = false;
    if (document.activeElement && document.activeElement !== document.body) return;
    document.getElementById("main-content")?.focus({ preventScroll: true });
  }, [pathname]);
}
