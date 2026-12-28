// AUTHORED-BY Codex GPT-6
"use client";
import { JournalPhotoLeftError } from "@jeswr/solid-journal";
import { useOutbox } from "@jeswr/suite-sdk/offline";
import { Button, toast } from "@jeswr/suite-ui";
import { useState } from "react";
import { useConnectionState } from "@/shell/sync/connection-state";
import { EditConflict } from "@/shell/sync/edit-conflict";
import { useEditSession } from "@/shell/sync/edit-context";
import { JOURNAL_REPLAY } from "../offline/entry";

// The outbox retains the message, including the address for cleanup in Sync status.
// Don't put that address or other stored error text in a live region.
const photoLeft = new JournalPhotoLeftError("").message;

export function WaitingEntries() {
  const edits = useEditSession();
  const online = useConnectionState() === "online";
  const { pending, conflicts } = useOutbox(edits?.outbox ?? null);
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<string>();
  const items = pending.filter((item) => item.guard?.tag === JOURNAL_REPLAY);
  const conflict = conflicts.find((change) => items.some((item) => item.id === change.itemId));
  const failed = items.find((row) => row.status === "failed");
  const checkPhoto = items.some(({ error }) => error?.startsWith(photoLeft));
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } catch {
      toast.error("Couldn't sync this entry. Your changes are still on this device.");
    } finally {
      setBusy(false);
    }
  };
  if (!edits)
    return online ? null : (
      <p className="jn-notice" role="status">
        Reconnect to save. Keep your draft open.
      </p>
    );
  if (online && !items.length) return null;
  return (
    <div className="jn-notice">
      {checkPhoto && (
        <p role="alert">
          A photo is still in your pod. We couldn't check that only you can see it or remove it.
          Find its address in Sync status and delete it in Drive.
        </p>
      )}
      <p role="status">
        {conflict
          ? "An entry changed elsewhere. Review both versions before choosing one."
          : failed
            ? "An entry couldn't sync. Your changes are still on this device."
            : items.length
              ? `${items.length === 1 ? "1 change is" : `${items.length} changes are`} waiting to sync.`
              : "Only entries on this device are available. New entries will sync when you reconnect."}
      </p>
      {failed && (
        <Button
          variant="outline"
          disabled={!online || busy}
          onClick={() => void run(() => edits.adapter.retry(failed.id))}
        >
          Retry saving
        </Button>
      )}
      {conflict && (
        <Button variant="outline" disabled={!online || busy} onClick={() => setReview(conflict.id)}>
          Review versions
        </Button>
      )}
      {review && review === conflict?.id && (
        <EditConflict id={review} close={() => setReview(undefined)} />
      )}
    </div>
  );
}
