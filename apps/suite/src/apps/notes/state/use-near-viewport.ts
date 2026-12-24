// AUTHORED-BY Claude Opus 5.6
"use client";
import { type RefObject, useEffect, useRef, useState } from "react";

/** How far outside the window a card already counts as near it. */
const MARGIN = "600px 0px";

/**
 * True while an element is in or close to the window. A list of hundreds of cards mounts the
 * controls of the near ones only: their text, links and headings are always there to read, search
 * and focus. Where the browser can't tell, everything counts as near.
 */
export function useNearViewport(ref: RefObject<HTMLElement | null>, hold = false): boolean {
  const [near, setNear] = useState(() => typeof IntersectionObserver === "undefined");
  const held = useRef(hold);
  held.current = hold;
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) setNear(true);
        // Never take a control away from under focus, an open menu or work in progress.
        else if (
          !held.current &&
          !element.contains(document.activeElement) &&
          !element.querySelector('[data-state="open"]')
        )
          setNear(false);
      },
      { rootMargin: MARGIN },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return near;
}
