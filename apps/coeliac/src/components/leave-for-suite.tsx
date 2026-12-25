// AUTHORED-BY Claude Opus 5.6
"use client";
/**
 * The root page. The diary now lives in the suite's Health app, so this page hands people
 * on to it, but first sends any change still waiting on this device: a redirect on the
 * server left before the app could (sst-9ce7).
 *
 * With nothing waiting it goes on at once. Otherwise it waits for the session, sends the
 * changes and goes on whatever the outcome, after {@link LEAVE_LIMIT_MS} at the latest. A
 * change it could not send stays on this device, and the app sends it when next opened.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { anyWaitingWrites } from "@/lib/cache/diary-store";
import { defaultKv } from "@/lib/cache/kv";
import { useSession } from "@/lib/session/context";
import { suiteDiaryUrl } from "@/lib/suite-url";

/** The longest anyone is kept here. Restoring a session alone may take 6 seconds. */
export const LEAVE_LIMIT_MS = 10_000;

/** `replace`, so that Back does not return to a page that only leaves again. */
const replaceLocation = (url: string) => window.location.replace(url);

export function LeaveForSuite({ go = replaceLocation }: { go?: (url: string) => void }) {
  const { status, reconcile } = useSession();
  const [waiting, setWaiting] = useState(false);
  const left = useRef(false);
  const leave = useCallback(() => {
    if (left.current) return;
    left.current = true;
    go(suiteDiaryUrl());
  }, [go]);

  useEffect(() => {
    let cancelled = false;
    const limit = setTimeout(leave, LEAVE_LIMIT_MS);
    anyWaitingWrites(defaultKv()).then(
      (found) => {
        if (cancelled) return;
        if (found) setWaiting(true);
        else leave();
      },
      // An unreadable cache holds nothing this page could send.
      () => {
        if (!cancelled) leave();
      },
    );
    return () => {
      cancelled = true;
      clearTimeout(limit);
    };
  }, [leave]);

  useEffect(() => {
    if (!waiting || status === "loading") return;
    if (status === "authed") void reconcile().then(leave, leave);
    else leave();
  }, [waiting, status, reconcile, leave]);

  return (
    <div className="restoring">
      <div className="restoring__spinner" aria-hidden="true" />
      <h1>Opening your diary</h1>
      <p role="status">{waiting ? "Saving your latest changes first…" : ""}</p>
      <p>
        <a href={suiteDiaryUrl()}>Open it now</a>
      </p>
    </div>
  );
}
