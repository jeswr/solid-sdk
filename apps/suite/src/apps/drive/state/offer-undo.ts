// AUTHORED-BY Claude Opus 5.6
"use client";
import { toast } from "@jeswr/suite-ui";
import { useCallback, useLayoutEffect, useRef } from "react";
import { useOptionalUndo } from "@/shell/undo/provider";
import { noteFiled } from "./leaving";

/** How long a message with an Undo button stays without the shell's history. */
const OFFER_MS = 8_000;

/** Take a change back. Resolves with whether everything is as it was. */
export type UndoChange = (options: {
  /** The shell says "Undone: …" itself, so a plain success needs no message. */
  quiet: boolean;
}) => Promise<boolean>;

interface UndoMessage {
  readonly description?: string | undefined;
  /** How it is said without the shell's history, which has its own way. */
  readonly show?: (label: string, options: Parameters<typeof toast>[1]) => unknown;
}

/**
 * Say what was done, and let the person take it back from the message or with Ctrl+Z. `undo` is
 * left out for a change that can't safely be reversed.
 */
export function useOfferUndo() {
  const history = useRef<ReturnType<typeof useOptionalUndo>>(null);
  const shell = useOptionalUndo();
  useLayoutEffect(() => {
    history.current = shell;
  });
  return useCallback((label: string, undo?: UndoChange, more: UndoMessage = {}) => {
    const { description, show = toast } = more;
    if (!undo || !history.current) {
      show(label, {
        ...(more.show ? {} : { duration: OFFER_MS }),
        ...(description ? { description } : {}),
        ...(undo ? { action: { label: "Undo", onClick: () => undo({ quiet: false }) } } : {}),
      });
      return;
    }
    if (description) toast(description, { duration: OFFER_MS });
    const note = noteFiled();
    history.current.push({
      label,
      undo: async () => {
        note(false);
        try {
          if (!(await undo({ quiet: true }))) throw new Error("Not everything could be put back");
        } catch (error) {
          // It stays in the history, to be tried again.
          note(true);
          throw error;
        }
      },
    });
  }, []);
}
