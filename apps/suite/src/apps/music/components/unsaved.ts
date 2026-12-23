// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect } from "react";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";

/** Ask before the page closes while a form holds something that has not been saved. */
export function useUnsaved(dirty: boolean): void {
  useEffect(() => (dirty ? warnBeforeLeaving() : undefined), [dirty]);
}
