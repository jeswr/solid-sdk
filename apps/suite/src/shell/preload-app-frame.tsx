// AUTHORED-BY Claude Opus 5.6
"use client";
import { preloadAppFrame } from "./app-frame-loaders";

// Started when this module runs, not in an effect: the shell's code then arrives with the app's
// own, while the sign-in is still being restored.
if (typeof window !== "undefined")
  void preloadAppFrame().catch(() => {
    /* The app frame asks again when it renders, and its error screen covers a second failure. */
  });

/** Mounted by the signed-in layout only, so a public page does not load the shell. */
export function PreloadAppFrame() {
  return null;
}
