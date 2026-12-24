// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Deck } from "@jeswr/solid-slides";
import { toast } from "@jeswr/suite-ui";
import { useRef, useState } from "react";
import { copyPictures, picturesToCopy } from "../lib/copy";
import { UNTITLED } from "../lib/templates";
import { useSlides } from "../state/slides-context";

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
      const pictures = picturesToCopy(
        slides.session,
        url,
        deck.slides.map((slide) => slide.image),
      );
      const to = slides.store.add({ ...deck, name: `${name} (copy)`, created: now, modified: now });
      if (pictures.length) toast.info("Copying the pictures too. This can take a moment.");
      const left = pictures.length ? await copyPictures(slides, url, to, pictures) : 0;
      if (left)
        toast.warning(
          `${left === 1 ? "1 picture" : `${left} pictures`} couldn't be copied and may stop showing.`,
        );
      else toast.success(`Copied “${name}”`);
      return to;
    } finally {
      running.current = false;
      setCopying(false);
    }
  };
  return { copying, copy };
}
