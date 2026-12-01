// AUTHORED-BY Codex
// AUTHORED-BY Claude Fable 5.2
"use client";
import { Badge } from "@jeswr/suite-ui";
import { Check, LoaderCircle, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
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
 * Collaboration status beside the save status (DOC-06 §6.1). This storage offers
 * neither live co-editing nor live updates, so changes merge by polling.
 */
export function CollabChip() {
  // A link, so the explanation's "Settings › Storage" destination is one keyboard stop.
  return (
    <Badge asChild variant="outline" className="docs-collab">
      <Link href="/settings/storage" title={COLLAB_CHIP_HINT} aria-description={COLLAB_CHIP_HINT}>
        {COLLAB_CHIP_TEXT}
      </Link>
    </Badge>
  );
}
