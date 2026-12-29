// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate.
// AUTHORED-BY Claude Opus 5.5
"use client";
/**
 * Connectivity banner over `@jeswr/solid-offline`'s status surface. When offline,
 * it reassures the user their logs are safe on-device and will sync (UX invariant
 * #2/#3). Online, it shows writes still syncing, or (review M2) writes whose last
 * attempt failed: those are not retried by themselves, so the banner says so and
 * offers Retry instead of claiming they are syncing.
 */
import { useOfflineStatus } from "@jeswr/solid-offline/react";
import { useState } from "react";
import type { PendingWrites } from "@/lib/session/use-pending-writes";

const changes = (n: number) => `${n} change${n === 1 ? "" : "s"}`;

export function OfflineBanner({
  pendingWrites,
  onRetry,
}: {
  pendingWrites: PendingWrites;
  onRetry: () => Promise<void>;
}) {
  const { online } = useOfflineStatus();
  const [retrying, setRetrying] = useState(false);
  const { waiting, failed } = pendingWrites;
  if (online && waiting + failed === 0) return null;
  if (!online)
    return (
      <div className="offline-banner" role="status" aria-live="polite">
        {"You're offline — your logs are saved on this device and will sync when you reconnect."}
      </div>
    );
  if (failed === 0)
    return (
      <div className="offline-banner offline-banner--syncing" role="status" aria-live="polite">
        {`Syncing ${changes(waiting)}…`}
      </div>
    );
  const retry = async () => {
    setRetrying(true);
    try {
      await onRetry();
    } catch {
      // A failed retry leaves the records marked failed; the banner stays.
    } finally {
      setRetrying(false);
    }
  };
  return (
    <div className="offline-banner offline-banner--failed" role="status" aria-live="polite">
      {`${changes(failed)} couldn't be saved to your pod yet. ${failed === 1 ? "It's" : "They're"} safe on this device.`}{" "}
      <button
        type="button"
        className="offline-banner__retry"
        onClick={() => void retry()}
        disabled={retrying}
      >
        {retrying ? "Retrying…" : "Retry"}
      </button>
    </div>
  );
}
