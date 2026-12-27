// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button } from "@jeswr/suite-ui";
import { Check, CloudOff, LoaderCircle, RotateCw, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { useConnectionState } from "@/shell/sync/connection-state";
import { whenChanged } from "../lib/when";
import { useSlides } from "../state/slides-context";

function SavedDetail({ modified, place }: { modified: Date; place: string }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return <span className="sld-save-detail">{` ${place} · ${whenChanged(modified, now)}`}</span>;
}

/** Whether the work is safe, in a word or two. `quiet` says nothing while all is well. */
export function SaveState({
  quiet = false,
  url,
  modified,
  place,
}: {
  quiet?: boolean;
  url?: string;
  modified?: Date;
  place?: string;
}) {
  const { store, pending: total, error, refused, deviceError } = useSlides();
  const pending = url ? store.hasEdits(url) : total;
  const denied = url ? refused.includes(url) : refused.length > 0;
  const online = useConnectionState() === "online";
  const failed = url ? store.failed(url) : error;
  const [state, text] = deviceError
    ? (["failed", "Not backed up. Keep this page open"] as const)
    : denied
      ? (["failed", "No permission to save"] as const)
      : !online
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
    <div className="sld-save" data-state={state} title={text}>
      <p role="status" className="sr-only">
        {(trouble || (troubled && state === "saved")) && text}
      </p>
      <p className="sld-save-message" aria-hidden={trouble || troubled || undefined}>
        {!(quiet && (state === "saved" || state === "saving")) && (
          <>
            <Icon aria-hidden="true" size={15} />
            <span>{text}</span>
            {state === "saved" && modified && place && (
              <SavedDetail modified={modified} place={place} />
            )}
          </>
        )}
      </p>
      {failed && online && (
        <Button
          size="sm"
          variant="outline"
          onClick={() => void store.flush(false, false, url ?? true)}
        >
          {url && <RotateCw aria-hidden="true" size={16} />}
          <span className={url ? "sld-action-label" : undefined}>Try again</span>
        </Button>
      )}
    </div>
  );
}
