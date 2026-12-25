// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { useLayoutEffect } from "react";
import { useDiscardQuestion } from "@/components/discard-question";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";

export function useHealthDraft(unsaved: boolean) {
  // Install and retire the warning before the sheet is painted. A close followed
  // immediately by navigation must never ask about a draft that was just saved.
  useLayoutEffect(() => (unsaved ? warnBeforeLeaving() : undefined), [unsaved]);
}

/** Closing a Health form, or leaving its page, asks first while it holds something unsaved. */
export function useUnsavedForm(unsaved: boolean, title: string, onClose: () => void) {
  useHealthDraft(unsaved);
  return useDiscardQuestion(unsaved, title, onClose);
}
