// AUTHORED-BY Claude Opus 5.6
"use client";
import type { RadioGroup } from "radix-ui";
import { type ComponentProps, useRef } from "react";

type Handlers = Pick<
  ComponentProps<typeof RadioGroup.Root>,
  "onKeyDown" | "onKeyUp" | "onFocus" | "onBlur"
>;

/**
 * For the root of a Radix radio group. Radix moves the focus a moment after an arrow key goes
 * down, and chooses the option that gets it only while the key is still down. After a quick tap,
 * or on a busy page, the focus is then on an option that isn't chosen. This chooses it when the
 * key was up before the focus arrived.
 */
export function useArrowChoice({ onKeyDown, onKeyUp, onFocus, onBlur }: Handlers = {}): Handlers {
  const arrow = useRef<"down" | "released">(undefined);
  return {
    onKeyDown: (event) => {
      onKeyDown?.(event);
      // Radix prevents the default of the arrow keys it moves the focus for, and of no others.
      const moves = event.defaultPrevented && event.key.startsWith("Arrow");
      arrow.current = moves ? "down" : undefined;
    },
    onKeyUp: (event) => {
      onKeyUp?.(event);
      if (arrow.current) arrow.current = "released";
    },
    onFocus: (event) => {
      onFocus?.(event);
      const released = arrow.current === "released";
      arrow.current = undefined;
      if (released && event.target.getAttribute("role") === "radio") event.target.click();
    },
    onBlur: (event) => {
      onBlur?.(event);
      // An arrow that moved nothing must not choose an option when the focus comes back.
      if (!event.currentTarget.contains(event.relatedTarget)) arrow.current = undefined;
    },
  };
}
