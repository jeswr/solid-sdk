// AUTHORED-BY Claude Opus 5.6
"use client";
/** What a finger does on a message: hold it for its menu, pull it to the right to reply. */
import { type RefObject, type TouchEvent, useEffect, useRef } from "react";

export const HOLD_MS = 450;
/** A finger is never quite still. */
const STILL = 10;
/** How far a message is pulled before letting go replies to it. */
export const SWIPE = 56;
const MAX_PULL = 80;
/** Things that have their own use for a finger. */
const OWN_TOUCH =
  "a, input, textarea, video, audio, .chat-reactions, .chat-voice-note, [role=menu], [role=dialog]";

export function useTouchMessage(
  article: RefObject<HTMLElement | null>,
  { onHold, onSwipe }: { onHold?: (() => void) | undefined; onSwipe?: (() => void) | undefined },
) {
  const touch = useRef<{ x: number; y: number; pull: number; held: boolean; scrolls: boolean }>(
    undefined,
  );
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const draw = (pull: number) => {
    const node = article.current;
    if (!node) return;
    if (pull) {
      node.style.setProperty("--chat-pull", `${pull}px`);
      node.dataset.pulled = pull >= SWIPE ? "far" : "near";
    } else {
      node.style.removeProperty("--chat-pull");
      delete node.dataset.pulled;
    }
  };
  const stop = () => {
    clearTimeout(timer.current);
    touch.current = undefined;
    draw(0);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  return {
    onTouchStart: (event: TouchEvent<HTMLElement>) => {
      stop();
      const finger = event.touches[0];
      const target = event.target as Element;
      // A dialog or menu of the message is outside it on the page, but its touches arrive here too.
      if (event.touches.length !== 1 || !finger || !event.currentTarget.contains(target)) return;
      if (target.closest(OWN_TOUCH)) return;
      touch.current = {
        x: finger.clientX,
        y: finger.clientY,
        pull: 0,
        held: false,
        scrolls: false,
      };
      if (!onHold) return;
      timer.current = setTimeout(() => {
        if (!touch.current) return;
        touch.current.held = true;
        navigator.vibrate?.(10);
        onHold();
      }, HOLD_MS);
    },
    onTouchMove: (event: TouchEvent<HTMLElement>) => {
      const start = touch.current;
      const finger = event.touches[0];
      if (!start || !finger || start.held || start.scrolls) return;
      const x = finger.clientX - start.x;
      const y = finger.clientY - start.y;
      if (Math.abs(x) < STILL && Math.abs(y) < STILL) return;
      clearTimeout(timer.current);
      // The first direction decides: down the list, or across this message.
      if (!start.pull && (!onSwipe || x < Math.abs(y) * 1.5)) {
        start.scrolls = true;
        return;
      }
      start.pull = Math.max(1, Math.min(MAX_PULL, x));
      draw(start.pull);
    },
    onTouchEnd: (event: TouchEvent<HTMLElement>) => {
      const start = touch.current;
      stop();
      // Letting go after holding is not a tap on what is under the finger.
      if (start?.held) event.preventDefault();
      else if (start && start.pull >= SWIPE) onSwipe?.();
    },
    onTouchCancel: stop,
    onContextMenu: (event: { preventDefault(): void }) => {
      // The phone's own menu for a held finger; a right click with a mouse has no touch.
      if (touch.current) event.preventDefault();
    },
  };
}
