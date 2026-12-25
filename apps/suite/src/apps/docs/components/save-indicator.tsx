// AUTHORED-BY Codex
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Check, LoaderCircle, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { CollabMode } from "../editor/collaboration";
import type { SaveState } from "../lib/editor/logic";
import { collabHint } from "../lib/editor/poll-merge";
/**
 * The words follow every write, for whoever looks. Out loud it says only what needs attention:
 * that saving failed, that the connection went, and that all is well again.
 */
export function SaveIndicator({
  status,
  state,
  offline = false,
  detail,
}: {
  status: string;
  state: SaveState;
  offline?: boolean;
  /** How other people's changes arrive, shown with the full status on hover. */
  detail?: string | undefined;
}) {
  const [announcement, setAnnouncement] = useState("");
  const trouble = useRef<"failed" | "offline" | undefined>(undefined);
  /** When saving first failed after the connection came back. */
  const failing = useRef<number>(undefined);
  const failed = state === "failed" || state === "retrying";
  // Without the age of the save, which changes by itself.
  const words = status.split(" · ")[0] as string;
  useEffect(() => {
    // A device says it is online a moment before it is, so the first save may fail. Only a failure
    // that lasts is news. Every attempt in between says "saving" again.
    if (offline || state === "saved") failing.current = undefined;
    if (state === "retrying" && !offline && trouble.current === "offline") {
      failing.current ??= Date.now();
      const lasts = setTimeout(
        () => {
          trouble.current = "failed";
          setAnnouncement(words);
        },
        failing.current + 5000 - Date.now(),
      );
      return () => clearTimeout(lasts);
    }
    if (failed) {
      trouble.current = "failed";
      setAnnouncement(words);
    } else if (offline) {
      trouble.current = "offline";
      setAnnouncement("You're offline");
    } else if (state === "saved" && trouble.current) {
      setAnnouncement(trouble.current === "offline" ? `Back online. ${words}` : words);
      trouble.current = undefined;
    }
  }, [failed, offline, state, words]);
  const Icon = state === "saved" ? Check : state === "saving" ? LoaderCircle : TriangleAlert;
  return (
    <>
      <div
        className="docs-save"
        data-state={state}
        role="status"
        aria-live="off"
        title={detail ? `${status}. ${detail}` : status}
      >
        <Icon size={16} aria-hidden="true" />
        <span>{status}</span>
      </div>
      <span className="sr-only docs-save-news" aria-live="polite">
        {announcement}
      </span>
    </>
  );
}

/** A dropped live connection is the only collaboration state worth words in the header. */
export function CollabNotice({ mode = "poll" }: { mode?: CollabMode }) {
  if (mode !== "reconnecting") return null;
  return (
    <span className="docs-collab" role="status" title={collabHint(mode)}>
      Reconnecting…
    </span>
  );
}
