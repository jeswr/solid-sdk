// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useState } from "react";

/** Whether the window matches a media query. False on the server and until the page has mounted. */
export function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    const media = globalThis.matchMedia?.(query);
    if (!media) return;
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, [query]);
  return matches;
}
