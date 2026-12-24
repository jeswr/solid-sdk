// AUTHORED-BY Claude Opus 5.6
"use client";
import { useCallback, useEffect, useRef } from "react";
import type { PodSession } from "@/lib/session/types";
import { reportUnsaved, type Unsaved } from "../lib/unsaved";

/**
 * For a form that shows its own errors: call this with what failed. While the form is open it
 * does nothing. Once the form has closed, the person is told in the shell's message instead.
 */
export function useLeftUnsaved(session: PodSession | undefined): (unsaved: Unsaved) => void {
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  return useCallback(
    (unsaved) => {
      if (session && !open.current) reportUnsaved(session, unsaved);
    },
    [session],
  );
}
