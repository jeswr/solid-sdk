// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useLayoutEffect } from "react";

/** The address someone was at in Chat before this one. Nothing on the page they first opened. */
let before: string | undefined;
let here: string | undefined;

/** Called once, around everything Chat shows, with its address. */
export function useArrivals(pathname: string): void {
  // A layout effect: `useArrival` below it reads the answer in an effect, which comes later.
  useLayoutEffect(() => {
    if (here !== pathname) before = here;
    here = pathname;
  }, [pathname]);
  useLayoutEffect(
    () => () => {
      before = undefined;
      here = undefined;
    },
    [],
  );
}
/**
 * What was pressed to come here may be gone with the page it was on, as on a phone, where the list
 * and a conversation replace each other. The keyboard and a screen reader then go to what `place`
 * finds, once `ready`, rather than to the top of the page.
 */
export function useArrival(
  key: string,
  ready: boolean,
  place: (from: string) => HTMLElement | null | undefined,
): void {
  // biome-ignore lint/correctness/useExhaustiveDependencies: arriving is the trigger
  useEffect(() => {
    if (!ready || before === undefined) return;
    if (document.activeElement && document.activeElement !== document.body) return;
    place(before)?.focus({ preventScroll: true });
  }, [key, ready]);
}
