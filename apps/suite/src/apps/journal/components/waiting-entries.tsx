// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
"use client";
import { JournalPhotoLeftError } from "@jeswr/solid-journal";
import { useOutbox } from "@jeswr/suite-sdk/offline";
import { Button, toast } from "@jeswr/suite-ui";
import { useEffect, useRef, useState } from "react";
import { accessDenied, NO_ACCESS } from "@/lib/bin";
import { useConnectionState } from "@/shell/sync/connection-state";
import { EditConflict } from "@/shell/sync/edit-conflict";
import { useEditSession } from "@/shell/sync/edit-context";
import { JOURNAL_REPLAY } from "../offline/entry";

// The outbox retains the message, including the address for cleanup in Sync status.
// Don't put that address or other stored error text in a live region.
const photoLeft = new JournalPhotoLeftError("").message;

export function WaitingEntries({
  unverifiedPhotos = [],
  dismiss,
}: {
  unverifiedPhotos?: string[];
  dismiss?: () => void;
}) {
  const edits = useEditSession();
  const online = useConnectionState() === "online";
  const { pending, conflicts } = useOutbox(edits?.outbox ?? null);
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<string>();
  const items = pending.filter((item) => item.guard?.tag === JOURNAL_REPLAY);
  const conflict = conflicts.find((change) => items.some((item) => item.id === change.itemId));
  const failed = items.find((row) => row.status === "failed");
  // Retry clears the previous outbox error, even if the next attempt fails before
  // reaching the photo. Keep the addresses on this page until the person dismisses them.
  const seen = useRef(new Set<string>());
  const [held, setHeld] = useState<string[]>([]);
  const [show, setShow] = useState(false);
  useEffect(() => {
    const current = new Set<string>();
    for (const { guard, error } of pending) {
      if (guard?.tag !== JOURNAL_REPLAY || !error) continue;
      const detail = error.startsWith(`${NO_ACCESS} `) ? error.slice(NO_ACCESS.length + 1) : error;
      if (!detail.startsWith(photoLeft)) continue;
      const url = detail.slice(photoLeft.length);
      if (/^https?:\/\//.test(url) && URL.canParse(url)) current.add(url);
    }
    const added = [...current].filter((url) => !seen.current.has(url));
    seen.current = current;
    if (added.length) setHeld((existing) => [...new Set([...existing, ...added])]);
  }, [pending]);
  const photos = [...new Set([...unverifiedPhotos, ...held])];
  const warning = photos.length > 0 && (
    <section className="jn-notice" aria-label="Photos to check">
      <p role="alert">
        We couldn't check who can see these photos or remove them. Other people may be able to see
        them. Check each file before you delete it in Drive.
      </p>
      <p>The file may have changed or be in a saved entry now.</p>
      {show ? (
        <ul>
          {photos.map((url) => (
            <li key={url}>{url}</li>
          ))}
        </ul>
      ) : (
        <Button variant="outline" onClick={() => setShow(true)}>
          Show photo addresses
        </Button>
      )}
      <Button
        variant="outline"
        onClick={() => {
          setShow(false);
          setHeld([]);
          dismiss?.();
        }}
      >
        Dismiss photo warning
      </Button>
    </section>
  );
  const denied = items.some(
    ({ error }) => error?.startsWith(NO_ACCESS) || error?.endsWith(" failed: forbidden (403)"),
  );
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } catch (error) {
      toast.error(
        `${accessDenied(error) ? NO_ACCESS : "Couldn't sync this entry."} Your changes are still on this device.`,
      );
    } finally {
      setBusy(false);
    }
  };
  if (!edits)
    return online ? (
      warning
    ) : (
      <>
        {warning}
        <p className="jn-notice" role="status">
          Reconnect to save. Keep your draft open.
        </p>
      </>
    );
  if (online && !items.length) return warning;
  return (
    <>
      {warning}
      <div className="jn-notice">
        <p role="status">
          {denied && `${NO_ACCESS} `}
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
          <Button
            variant="outline"
            disabled={!online || busy}
            onClick={() => setReview(conflict.id)}
          >
            Review versions
          </Button>
        )}
        {review && review === conflict?.id && (
          <EditConflict id={review} close={() => setReview(undefined)} />
        )}
      </div>
    </>
  );
}
