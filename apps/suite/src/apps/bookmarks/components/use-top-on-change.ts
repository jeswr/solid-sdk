// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useRef } from "react";

/**
 * Goes back to the top of the page when what a list shows changes: a search made far down a long
 * list otherwise opened in the middle of its results, with the newest out of sight.
 */
export function useTopOnChange(shown: string) {
  const last = useRef(shown);
  useEffect(() => {
    if (last.current === shown) return;
    last.current = shown;
    const page = document.getElementById("main-content");
    if (page) page.scrollTop = 0;
  }, [shown]);
}
