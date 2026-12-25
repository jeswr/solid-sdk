// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useRef } from "react";

/**
 * Covers the cells until they can be edited. Reading needs no waiting for, so a wheel or a finger
 * still scrolls them.
 */
export function Preparing({ scroll }: { scroll: (by: WheelEventInit) => void }) {
  const cover = useRef<HTMLDivElement>(null);
  const latest = useRef(scroll);
  latest.current = scroll;
  const finger = useRef<{ x: number; y: number }>(undefined);
  useEffect(() => {
    const element = cover.current;
    if (!element) return;
    // React's own wheel listener can't stop the page from zooming or going back.
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const { deltaX, deltaY, deltaMode, clientX, clientY, ctrlKey, metaKey, shiftKey } = event;
      latest.current({ deltaX, deltaY, deltaMode, clientX, clientY, ctrlKey, metaKey, shiftKey });
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, []);
  return (
    <div
      ref={cover}
      className="sht-grid-preparing"
      role="status"
      onPointerDown={({ pointerType, clientX, clientY }) => {
        if (pointerType === "touch") finger.current = { x: clientX, y: clientY };
      }}
      onPointerMove={({ clientX, clientY }) => {
        const from = finger.current;
        if (!from) return;
        finger.current = { x: clientX, y: clientY };
        latest.current({ deltaX: from.x - clientX, deltaY: from.y - clientY, clientX, clientY });
      }}
      onPointerUp={() => {
        finger.current = undefined;
      }}
      onPointerCancel={() => {
        finger.current = undefined;
      }}
    >
      Getting this spreadsheet ready to edit…
    </div>
  );
}
