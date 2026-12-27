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

/** On a phone the first tap opens the device, still inside the gesture.
 * Both choices go through the same image checks and description form. */
export function useNotePictures() {
  const input = useRef<HTMLInputElement>(null);
  const phone = useMedia("(max-width: 639px) and (pointer: coarse)");
  const browse = () => chooseFiles(input.current, { maxBytes: 20 * 1024 * 1024 });
  return {
    input,
    add: phone ? () => input.current?.click() : browse,
    browse: phone ? browse : undefined,
  };
}
