// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect } from "react";
import { useDiscardQuestion } from "@/components/discard-question";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";

/** Closing a Health form, or leaving its page, asks first while it holds something unsaved. */
export function useUnsavedForm(unsaved: boolean, title: string, onClose: () => void) {
  useEffect(() => (unsaved ? warnBeforeLeaving() : undefined), [unsaved]);
  return useDiscardQuestion(unsaved, title, onClose);
}
