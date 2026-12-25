// AUTHORED-BY Claude Opus 5.6
"use client";
import { useSyncExternalStore } from "react";

const never = () => () => {};
/** Whether the person mostly uses a finger, which changes "Click" to "Tap". */
export const useCoarsePointer = (): boolean =>
  useSyncExternalStore(
    never,
    () => matchMedia("(pointer: coarse)").matches,
    () => false,
  );
