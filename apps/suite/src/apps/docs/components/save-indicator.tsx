// AUTHORED-BY Codex
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
"use client";
import { Check, LoaderCircle, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { CollabMode } from "../editor/collaboration";
import type { SaveState } from "../lib/editor/logic";
import { collabHint } from "../lib/editor/poll-merge";
/** Visual feedback follows every write; saved announcements are capped at once per 30 seconds. */
export function SaveIndicator({
  status,
  state,
  detail,
}: {
  status: string;
  state: SaveState;
  /** How other people's changes arrive, shown with the full status on hover. */
  detail?: string | undefined;
}) {
  const [announcement, setAnnouncement] = useState("");
  const lastSaved = useRef(0);
  useEffect(() => {
    if (status.startsWith("Saved to your pod")) {
      const now = Date.now();
      if (now - lastSaved.current < 30_000) {
        setAnnouncement("");
        return;
      }
      lastSaved.current = now;
    }
    setAnnouncement(status);
  }, [status]);
  const Icon = state === "saved" ? Check : state === "saving" ? LoaderCircle : TriangleAlert;
  return (
    <div
      className="docs-save"
      data-state={state}
      role="status"
      aria-live="polite"
      title={detail ? `${status}. ${detail}` : status}
    >
      <Icon size={16} aria-hidden="true" />
      <span aria-hidden="true">{status}</span>
      <span className="sr-only">{announcement}</span>
    </div>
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
