// AUTHORED-BY GPT-6.3 Astra
"use client";
import { useEffect, useRef, useState } from "react";
import { chooseFiles } from "@/shell/pickers/pick";

export function useMedia(query: string) {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const media = matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [query]);
  return matches;
}

const IMAGES = "image/png,image/jpeg,image/gif,image/webp,image/svg+xml";

/** Keep the system photo library on the first tap, even when the Suite picker is offline. */
export function useNoteImages() {
  const input = useRef<HTMLInputElement>(null);
  const device = useMedia("(pointer: coarse), (max-width: 639px)");
  const browse = () => chooseFiles(input.current, { maxBytes: 20 * 1024 * 1024 });
  return {
    input,
    // Some phones only offer the photo library for the wildcard. Both paths validate each file.
    accept: device ? "image/*" : IMAGES,
    choose: device ? () => input.current?.click() : browse,
    other: device ? browse : undefined,
  };
}
