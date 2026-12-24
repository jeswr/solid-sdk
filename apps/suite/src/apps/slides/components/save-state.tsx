// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button } from "@jeswr/suite-ui";
import { Check, CloudOff, LoaderCircle, TriangleAlert } from "lucide-react";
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
  const Icon = { offline: CloudOff, failed: TriangleAlert, saving: LoaderCircle, saved: Check }[
    state
  ];
  return (
    <div className="sld-save" data-state={state}>
      <p role="status">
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
