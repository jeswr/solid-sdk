// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useRef } from "react";

/**
 * Text not yet saved to the pod, kept for this tab so a reload or a stray click elsewhere does
 * not lose it. Session storage is dropped with the tab, and each key names its account.
 */
const PREFIX = "suite.tasks.draft.v1";
export const draftKey = (webId: string | undefined, place: string) =>
  `${PREFIX}:${webId ?? ""}:${place}`;

export function readDraft(key: string): Record<string, string> {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(key) ?? "{}");
    return Object.fromEntries(
      Object.entries(value as object).filter(([, text]) => typeof text === "string"),
    );
  } catch {
    return {};
  }
}

export function writeDraft(key: string, fields: Record<string, string>): void {
  try {
    if (Object.values(fields).some((text) => text.trim()))
      sessionStorage.setItem(key, JSON.stringify(fields));
    else sessionStorage.removeItem(key);
  } catch {
    // Storage can be full or blocked; the text is still on screen.
  }
}

/** Keep `fields` as this key's draft while mounted; it survives an unmount until cleared. */
export function useKeepDraft(key: string, fields: Record<string, string>): void {
  const serialised = JSON.stringify(fields);
  const first = useRef(true);
  useEffect(() => {
    // Opening must not clear a draft before it has been read back.
    if (first.current) {
      first.current = false;
      return;
    }
    writeDraft(key, JSON.parse(serialised) as Record<string, string>);
  }, [key, serialised]);
}
