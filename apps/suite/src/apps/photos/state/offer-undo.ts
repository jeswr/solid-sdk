// AUTHORED-BY Claude Opus 5.6
"use client";
import { toast } from "@jeswr/suite-ui";
import { useCallback, useRef } from "react";
import { useOptionalUndo } from "@/shell/undo/provider";

/**
 * Says what was done and offers to undo it: from the message, and with the suite's Ctrl+Z.
 * `undo` resolves with whether everything came back.
 */
export function useOfferUndo() {
  const shell = useOptionalUndo();
  const history = useRef(shell);
  history.current = shell;
  return useCallback((label: string, undo: () => Promise<boolean>) => {
    if (history.current)
      history.current.push({
        label,
        undo: async () => {
          if (!(await undo())) throw new Error("Not everything was restored");
        },
      });
    else toast(label, { duration: 10_000, action: { label: "Undo", onClick: undo } });
  }, []);
}
