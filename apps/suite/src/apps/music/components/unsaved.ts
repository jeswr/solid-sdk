// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect } from "react";
import { useDiscardQuestion } from "@/components/discard-question";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";

/** Protect the form when closing its dialog as well as when leaving the page. */
export function useUnsaved(dirty: boolean, discard: () => void) {
  useEffect(() => (dirty ? warnBeforeLeaving() : undefined), [dirty]);
  return useDiscardQuestion(dirty, "Discard your changes?", discard);
}
