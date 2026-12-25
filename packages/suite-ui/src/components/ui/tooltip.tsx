// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
// Adapted from shadcn/ui (MIT), new-york-v4 registry. See THIRD_PARTY_NOTICES.md.
"use client";

import { Tooltip as TooltipPrimitive } from "radix-ui";
import type * as React from "react";
import { DensityProvider, useDensity } from "../../lib/density.js";
import { cn } from "../../lib/utils.js";

function TooltipProvider({
  delayDuration = 0,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  return (
    <TooltipPrimitive.Provider
      data-slot="tooltip-provider"
      delayDuration={delayDuration}
      {...props}
    />
  );
}

function Tooltip({ ...props }: React.ComponentProps<typeof TooltipPrimitive.Root>) {
  return (
    <DensityProvider>
      <TooltipPrimitive.Root data-slot="tooltip" {...props} />
    </DensityProvider>
  );
}

/** The keys that move from one control to another, as opposed to opening or closing something. */
const MOVING = /^(Tab|Arrow|Home|End|F6)/;
/** Whether the last thing the person did was move to a control with the keyboard. */
let movedByKey = true;
if (typeof window !== "undefined") {
  const note = (event: Event) => {
    // A touch screen's own keyboard also sends keys, but only its Tab moves the focus.
    const moving = window.matchMedia?.("(hover: none)").matches ? /^Tab$/ : MOVING;
    movedByKey = event instanceof KeyboardEvent && moving.test(event.key);
  };
  window.addEventListener("pointerdown", note, true);
  window.addEventListener("keydown", note, true);
}

/**
 * Focus opens the tooltip only for people who came to the control by keyboard. A dialog that
 * focuses its Close button after a click, a tap or Enter would otherwise open one that covers
 * what is beneath and takes the first Escape.
 */
function TooltipTrigger({
  onFocus,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
  return (
    <TooltipPrimitive.Trigger
      data-slot="tooltip-trigger"
      onFocus={(event) => {
        onFocus?.(event);
        // Radix leaves the tooltip closed when the event's default is prevented; focus stays.
        if (!movedByKey) event.preventDefault();
      }}
      {...props}
    />
  );
}

function TooltipContent({
  className,
  sideOffset = 0,
  children,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content>) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        data-slot="tooltip-content"
        data-density={useDensity()}
        sideOffset={sideOffset}
        className={cn(
          "z-50 w-fit origin-(--radix-tooltip-content-transform-origin)  rounded-md bg-foreground px-3 py-1.5 text-xs text-balance text-background         ",
          className,
        )}
        {...props}
      >
        {children}
        <TooltipPrimitive.Arrow className="z-50 size-2.5 translate-y-[calc(-50%_-_2px)] rotate-45 rounded-[2px] bg-foreground fill-foreground" />
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  );
}

export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger };
