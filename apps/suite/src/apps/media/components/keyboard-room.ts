// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect } from "react";

/** Less than this is a browser's own bar coming or going. */
const KEYBOARD_PX = 100;

/**
 * Safari, and Chrome on Android, lay the on-screen keyboard over the page without making it
 * shorter, and with it whatever stands at the bottom of a dialog. While that is so, media.css
 * keeps Media's dialogs within the part of the page that is in view.
 */
export function useKeyboardRoom(): void {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const { dataset, style } = document.documentElement;
    const clear = () => {
      delete dataset.mediaKeyboard;
      style.removeProperty("--media-room");
      style.removeProperty("--media-room-top");
    };
    let tallest = 0;
    const update = () => {
      const room = Math.min(viewport.height, window.innerHeight);
      tallest = Math.max(tallest, room);
      // Zoomed in, the part in view is smaller too, and the person moves it themselves.
      const zoomed = viewport.scale > 1.01;
      if (!zoomed && window.innerHeight - viewport.height > KEYBOARD_PX) {
        dataset.mediaKeyboard = "";
        style.setProperty("--media-room", `${viewport.height}px`);
        style.setProperty("--media-room-top", `${viewport.offsetTop}px`);
      } else clear();
      // The dialog got shorter around the field that is being typed in, whichever way that came.
      const field = document.activeElement;
      if (!zoomed && tallest - room > KEYBOARD_PX && field?.closest(".media-dialog"))
        field.scrollIntoView({ block: "nearest" });
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      clear();
    };
  }, []);
}
