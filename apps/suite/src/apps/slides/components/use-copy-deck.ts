// AUTHORED-BY Claude Opus 5.6
"use client";
import { type Deck, slidePictures } from "@jeswr/solid-slides";
import { toast } from "@jeswr/suite-ui";
import { useRef, useState } from "react";
import { copyPictures, picturesToCopy } from "../lib/copy";
import { UNTITLED } from "../lib/templates";
import { useSlides } from "../state/slides-context";

/** Gives `to`, a copy of `deck` at `from`, its own pictures, and says how many it couldn't. */
export async function copyDeckPictures(
  slides: ReturnType<typeof useSlides>,
  from: string,
  to: string,
  deck: Deck,
): Promise<number> {
  const pictures = picturesToCopy(slides.session, from, deck.slides.flatMap(slidePictures));
  if (!pictures.length) return 0;
  toast.info("Copying the pictures too. This can take a moment.");
  const left = await copyPictures(slides, from, to, pictures);
  if (left)
    toast.warning(
      `${left === 1 ? "1 picture" : `${left} pictures`} couldn't be copied and may stop showing.`,
    );
  return left;
}
/** Copying a presentation into this account's own, pictures included; one copy at a time. */
export function useCopyDeck() {
  const slides = useSlides();
  const [copying, setCopying] = useState(false);
  // The ref stops a second click that lands before the disabled state renders.
  const running = useRef(false);
  /** Answers the copy's address once it is complete. */
  const copy = async (url: string, deck: Deck): Promise<string | undefined> => {
    if (running.current) return;
    running.current = true;
    setCopying(true);
    try {
      const name = deck.name.trim() || UNTITLED;
      const now = new Date();
      const to = slides.store.add({ ...deck, name: `${name} (copy)`, created: now, modified: now });
      if (!(await copyDeckPictures(slides, url, to, deck))) toast.success(`Copied “${name}”`);
      return to;
    } finally {
      running.current = false;
      setCopying(false);
    }
  };
  return { copying, copy };
}
