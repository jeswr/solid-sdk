// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useRef } from "react";

/**
 * Calls `run` as someone goes to the header's search box, which is when an app gets what it has
 * loaded ready for the matches listed under it. Mail and Chat use it: their lists change often,
 * and most visits have no search. While `run` answers false, because the app is still loading, it
 * is called again as they type.
 */
export function useSearchFocus(run: () => boolean): void {
  const latest = useRef(run);
  useEffect(() => {
    latest.current = run;
  });
  useEffect(() => {
    let done = true;
    const focused = ({ target }: { target: EventTarget | null }) => {
      if (target instanceof HTMLInputElement && target.matches("[data-global-search]"))
        done = latest.current();
    };
    const typed = (event: Event) => {
      if (!done) focused(event);
    };
    // The box may have the focus already, as after a reload.
    focused({ target: document.activeElement });
    document.addEventListener("focusin", focused);
    document.addEventListener("input", typed);
    return () => {
      document.removeEventListener("focusin", focused);
      document.removeEventListener("input", typed);
    };
  }, []);
}
