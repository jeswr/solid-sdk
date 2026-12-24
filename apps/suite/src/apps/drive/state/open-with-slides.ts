// AUTHORED-BY Claude Opus 5.6
"use client";

import { deckHref } from "../../slides/lib/deck-link";
import { openWithSlides, openWithSlidesState, probeSlidesWritable } from "../lib/open-with/slides";
import { createOpenWithController } from "./open-with";

export const { useOpenWith: useOpenWithSlides } = createOpenWithController({
  name: "Slides",
  state: openWithSlidesState,
  probeWritable: probeSlidesWritable,
  async convert(item, session) {
    const { url, warning } = await openWithSlides(item, session);
    return { url, href: deckHref(url), warning };
  },
});
