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
  /** Returns how to correct what it says, once the change has ended: nothing takes it back. */
  return useCallback((label: string, undo: () => Promise<boolean>) => {
    const actions = history.current;
    if (actions) {
      const id = actions.push({
        label,
        undo: async () => {
          if (!(await undo())) throw new Error("Not everything was restored");
        },
      });
      return (corrected: string | undefined) => actions.amend(id, corrected);
    }
    const options = { duration: 10_000, action: { label: "Undo", onClick: undo } };
    const id = toast(label, options);
    return (corrected: string | undefined) => {
      if (corrected === undefined) toast.dismiss(id);
      else toast(corrected, { ...options, id });
    };
  }, []);
}
