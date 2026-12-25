// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button } from "@jeswr/suite-ui";
import { Check, CloudOff, LoaderCircle, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { useConnectionState } from "@/shell/sync/connection-state";
import { useSlides } from "../state/slides-context";

/** Whether the work is safe, in a word or two. `quiet` says nothing while all is well. */
export function SaveState({ quiet = false }: { quiet?: boolean }) {
  const { store, pending, error, refused } = useSlides();
  const online = useConnectionState() === "online";
  const failed = error && refused.length === 0;
  const [state, text] = !online
    ? (["offline", "Offline. Saved on this device"] as const)
    : failed
      ? (["failed", "Not saved. Kept on this device"] as const)
      : pending
        ? (["saving", "Saving…"] as const)
        : (["saved", "Saved"] as const);
  // Trouble is spoken, and so is being safe again after it; ordinary saving is only shown, or a
  // screen reader would say it at every pause in typing.
  const trouble = state === "offline" || state === "failed";
  const [before, setBefore] = useState(state);
  const [troubled, setTroubled] = useState(trouble);
  if (state !== before) {
    setBefore(state);
    if (trouble) setTroubled(true);
    else if (before === "saved") setTroubled(false);
  }
  const Icon = { offline: CloudOff, failed: TriangleAlert, saving: LoaderCircle, saved: Check }[
    state
  ];
  return (
    <div className="sld-save" data-state={state}>
      <p role="status" className="sr-only">
        {(trouble || (troubled && state === "saved")) && text}
      </p>
      <p aria-hidden={trouble || troubled || undefined}>
        {!(quiet && (state === "saved" || state === "saving")) && (
          <>
            <Icon aria-hidden="true" size={15} />
            <span>{text}</span>
          </>
        )}
      </p>
      {failed && online && (
        <Button size="sm" variant="outline" onClick={() => void store.flush()}>
          Try again
        </Button>
      )}
    </div>
  );
}
