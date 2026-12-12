// AUTHORED-BY Codex
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
"use client";
import { Badge, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@jeswr/suite-ui";
import { Check, LoaderCircle, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { CollabMode } from "../editor/collaboration";
import type { SaveState } from "../lib/editor/logic";
import { COLLAB_CHIP_HINT, COLLAB_CHIP_TEXT } from "../lib/editor/poll-merge";
/** Visual feedback follows every write; saved announcements are capped at once per 30 seconds. */
export function SaveIndicator({ status, state }: { status: string; state: SaveState }) {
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
    <div className="docs-save" data-state={state} role="status" aria-live="polite" title={status}>
      <Icon size={16} aria-hidden="true" />
      <span aria-hidden="true">{status}</span>
      <span className="sr-only">{announcement}</span>
    </div>
  );
}

/**
 * The provider's actual status, including fallback after a dropped socket.
 */
export function CollabChip({ mode = "poll" }: { mode?: CollabMode }) {
  const [label, hint] = {
    live: ["Live", "People you share with can edit at the same time."],
    reconnecting: [
      "Reconnecting…",
      "Live editing was interrupted. Changes continue to sync through the log.",
    ],
    updates: [
      "Updates from others appear within a few seconds",
      "This storage sends updates without live cursors.",
    ],
    poll: [COLLAB_CHIP_TEXT, COLLAB_CHIP_HINT],
  }[mode];
  // A link, so the explanation's "Settings › Storage" destination is one keyboard stop.
  // The tooltip opens on hover and on keyboard focus (spec 6.1: a Badge with a tooltip);
  // aria-description keeps the sentence available to screen readers while it is closed.
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Badge asChild variant="outline" className="docs-collab">
            <Link href="/settings/storage" aria-description={hint}>
              {label}
            </Link>
          </Badge>
        </TooltipTrigger>
        <TooltipContent>{hint}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
