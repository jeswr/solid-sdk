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
    const update = () => {
      // Zoomed in, the part in view is smaller too, and the person moves it themselves.
      const covered = viewport.scale <= 1.01 && window.innerHeight - viewport.height > KEYBOARD_PX;
      if (!covered) return clear();
      const opening = dataset.mediaKeyboard === undefined;
      dataset.mediaKeyboard = "";
      style.setProperty("--media-room", `${viewport.height}px`);
      style.setProperty("--media-room-top", `${viewport.offsetTop}px`);
      // The dialog got shorter around the field that is being typed in.
      const field = document.activeElement;
      if (opening && field?.closest(".media-dialog")) field.scrollIntoView({ block: "nearest" });
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      clear();
    };
  }, []);
}
