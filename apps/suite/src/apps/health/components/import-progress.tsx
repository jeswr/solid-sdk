// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { Button } from "@jeswr/suite-ui";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";

const MEGABYTE = 1_000_000;
/** Between two announcements to a screen reader: often enough to know that it goes on. */
const ANNOUNCE_EVERY = 10_000;
const megabytes = (bytes: number, total: number) => {
  const digits = total < 10 * MEGABYTE ? 1 : 0;
  const text = (value: number) =>
    (value / MEGABYTE).toLocaleString(undefined, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
  return `${text(bytes)} of ${text(total)} MB read`;
};
export interface FileProgress {
  bytes: number;
  /** Of what is read of the file; 0 until that is known. */
  size: number;
  /** Measurements saved, known or left out so far, of all that are to be. */
  done?: number;
  total?: number;
  /** The first reference for each workout, including missing or unreadable files. */
  routesDone?: number;
  routeCount?: number;
}
/** Between two drawings of the bar, which would otherwise change for every piece of the file. */
const DRAW_EVERY = 200;
export function useFileProgress() {
  const [shown, setShown] = useState<FileProgress>({ bytes: 0, size: 0 });
  const latest = useRef(shown);
  const drawn = useRef(0);
  const start = useCallback((progress: FileProgress) => {
    latest.current = progress;
    drawn.current = 0;
    setShown(progress);
  }, []);
  const update = useCallback((change: Partial<FileProgress>) => {
    const next = { ...latest.current, ...change };
    // What was saved, and the end of the file, are followed by a long wait: never leave them out.
    const matters =
      next.done !== latest.current.done ||
      (next.size > 0 && next.bytes >= next.size) ||
      (next.routeCount && next.routesDone === next.routeCount);
    latest.current = next;
    const now = Date.now();
    if (!matters && now - drawn.current < DRAW_EVERY) return;
    drawn.current = now;
    setShown(next);
  }, []);
  return { shown, start, update };
}
/** Takes the focus when it was on a button that is gone, and never from anything else. */
function useLostFocus<T extends HTMLElement>() {
  const element = useRef<T>(null);
  useEffect(() => {
    if (document.activeElement === document.body) element.current?.focus();
  }, []);
  return element;
}
/** What became of something whose button is gone: the focus that was on it moves here. */
export function Outcome({
  role = "status",
  children,
}: {
  role?: "status" | "alert";
  children: ReactNode;
}) {
  const note = useLostFocus<HTMLDivElement>();
  return (
    <div role={role} tabIndex={-1} ref={note}>
      {children}
    </div>
  );
}
/** How far a long preview or import is, with a way out. */
export function ImportProgressBar({
  label,
  progress: { bytes, size, done = 0, total, routesDone = 0, routeCount = 0 },
  cancelling,
  onCancel,
}: {
  label: string;
  progress: FileProgress;
  cancelling: boolean;
  onCancel(): void;
}) {
  const parts = total
    ? [`${done.toLocaleString()} of ${total.toLocaleString()} measurements done`]
    : [];
  if (routeCount)
    parts.unshift(
      `${routesDone.toLocaleString()} of ${routeCount.toLocaleString()} ${routeCount === 1 ? "route" : "routes"} checked`,
    );
  // A small file is read before anybody could see how far it is.
  if (size >= MEGABYTE) parts.push(megabytes(Math.min(bytes, size), size));
  const text = parts.join(" · ");
  const cancel = useLostFocus<HTMLButtonElement>();
  const latest = useRef(text);
  latest.current = text;
  // The text changes all the time, so it isn't announced itself: only what it says now and then.
  const [announced, setAnnounced] = useState("");
  useEffect(() => {
    const timer = setInterval(() => setAnnounced(latest.current), ANNOUNCE_EVERY);
    return () => clearInterval(timer);
  }, []);
  // Reading comes first and saving after it, though a large file takes turns.
  const read = Math.min(bytes / Math.max(size, 1), 1);
  // A ZIP's workouts (with optional routes) are saved before its measurements.
  const measurements = total ? (read + done / total) / 2 : read;
  const value = routeCount
    ? (routesDone / routeCount + measurements) / (total ? 2 : 1)
    : measurements;
  return (
    <div className="hlt-import-progress">
      <progress aria-label={label} value={value === 0 ? undefined : value} max={1} />
      {text && <p className="hlt-muted hlt-small">{text}</p>}
      <p role="status" aria-label="Import progress" className="sr-only">
        {cancelling ? "Cancelling…" : announced}
      </p>
      <Button
        ref={cancel}
        size="sm"
        variant="outline"
        onClick={onCancel}
        // It takes the focus from Import: Enter held a moment too long there is no Cancel.
        onKeyDown={(event) => {
          if (event.repeat) event.preventDefault();
        }}
      >
        {cancelling ? "Cancelling…" : "Cancel"}
      </Button>
    </div>
  );
}
