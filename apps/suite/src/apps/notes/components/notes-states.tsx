// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { classifyError } from "@jeswr/suite-sdk/errors";
import { Button, EmptyState, ErrorState } from "@jeswr/suite-ui";
import { StickyNote } from "lucide-react";
import Link from "next/link";
import { dateLocale } from "@/lib/dates";
import { useConnectionState } from "@/shell/sync/connection-state";
import { isCopyReview, NO_ACCESS } from "../lib/model/errors";

export type NotesView = "active" | "archived" | "trashed" | "label" | "search" | "reminders";

const emptyCopy = {
  active: ["Notes you add appear here", "Capture an idea, a reminder or a checklist."],
  archived: [
    "Your archived notes appear here",
    "Archive notes to keep them out of your main list.",
  ],
  trashed: ["No notes in Trash", "Notes you delete stay here for 30 days."],
  label: ["No notes with this label", "Add this label to a note or return to all your notes."],
  search: ["No matching notes", "Try another search or remove a filter."],
  reminders: ["Notes with reminders appear here", "Set a reminder on a note to find it here."],
} as const;

export function NotesEmptyState({ view, onCreate }: { view: NotesView; onCreate: () => void }) {
  const [title, body] = emptyCopy[view];
  const canCreate = view === "active" || view === "label";
  return (
    <EmptyState
      variant={view === "search" ? "no-results" : view === "label" ? "filtered-empty" : "first-use"}
      title={title}
      body={body}
      {...(view === "search" ? {} : { icon: <StickyNote size={24} aria-hidden="true" /> })}
      primaryAction={
        canCreate ? (
          <Button onClick={onCreate}>Create a note</Button>
        ) : (
          <Button asChild>
            <Link href="/notes">Back to Notes</Link>
          </Button>
        )
      }
      secondaryAction={
        view === "label" ? (
          <Button asChild variant="outline">
            <Link href="/notes">Back to Notes</Link>
          </Button>
        ) : undefined
      }
    />
  );
}

/** What the storage answered, where it did. */
const answerOf = (error: unknown) => (error as { status?: number } | null | undefined)?.status ?? 0;

/**
 * Why the notes didn't load. Only a storage that gave no answer "can't be reached": one that
 * refused, or that has a problem of its own, says so, because each needs something else done.
 */
export function NotesLoadError({ error, retry }: { error?: unknown; retry: () => void }) {
  const connection = useConnectionState();
  const answer = answerOf(error);
  const again = <Button onClick={retry}>Retry</Button>;
  // A sign-in that ran out is asked for again by the shell, so a 401 that stays is a refusal too.
  if (answer === 401 || answer === 403)
    return (
      <ErrorState
        error="forbidden"
        body={
          <p>
            Your storage doesn't let this account open your notes. See who can open the notes folder
            in Permissions, or switch to the account that owns it.
          </p>
        }
      >
        {again}
        <Button asChild variant="outline">
          <Link href="/permissions">Open Permissions</Link>
        </Button>
      </ErrorState>
    );
  if (answer === 429 || answer >= 500)
    return (
      <ErrorState
        error="unknown"
        body={
          <p>
            Your storage has a problem and couldn't send your notes. Try again in a few minutes.
          </p>
        }
      >
        {again}
      </ErrorState>
    );
  const category = error === undefined ? "unreachable" : classifyError(error);
  if (connection === "online" && category !== "unreachable" && category !== "offline")
    return (
      <ErrorState error={category} body={<p>Your notes couldn't be loaded.</p>}>
        {again}
      </ErrorState>
    );
  return (
    <ErrorState error={connection === "online" ? "unreachable" : "offline"} actions={{ retry }}>
      <p>Your notes couldn't be loaded. Try again when your storage is available.</p>
    </ErrorState>
  );
}

/** A list without these notes would look as if they were gone. */
export function NotesUnread({ count, retry }: { count: number; retry: () => void }) {
  if (!count) return null;
  return (
    <div className="notes-availability notes-unread" role="status">
      <p>
        {count === 1 ? "One note" : `${count} notes`} couldn't be read, so{" "}
        {count === 1 ? "it isn't" : "they aren't"} shown here. Nothing was deleted.
      </p>
      <Button size="sm" variant="outline" onClick={retry}>
        Try again
      </Button>
    </div>
  );
}

export function NotesMissingState({
  detail = "This note may have been moved or deleted.",
}: {
  detail?: string;
}) {
  return (
    <div className="notes-workspace">
      <h1>Note not found</h1>
      <ErrorState error="not-found">
        <p>{detail}</p>
        <Button asChild>
          <Link href="/notes">Back to Notes</Link>
        </Button>
      </ErrorState>
    </div>
  );
}

export function NotesAvailability({ trashed = false }: { trashed?: boolean }) {
  const connection = useConnectionState();
  if (!trashed && connection === "online") return null;
  return (
    <div className="notes-availability" role="status">
      {connection !== "online" && <p>You're offline. Reconnect to save changes to your pod.</p>}
      {trashed && <p>This note is read-only in Trash. Restore it to make changes.</p>}
    </div>
  );
}

/** A capture waiting on this device; a failed one can be retried or discarded. */
export interface DeviceCapture {
  id: string;
  input: { title: string };
  error?: string | undefined;
}

/** Changes made offline to a note already in the pod (moves and labels). */
export interface DeviceChange {
  id: string;
  title: string;
  error?: string | undefined;
}

/**
 * What Notes is showing or keeping on this device while the pod can't be reached. Waiting and
 * failed captures and changes can be sent again; nothing can be retried or discarded while
 * sending.
 */
export function NotesDeviceStatus({
  savedAt,
  missing = 0,
  queued,
  changes = [],
  sending = false,
  onRetry,
  onDiscard,
  onDiscardChange,
}: {
  savedAt?: string | undefined;
  /** Notes in the pod that this device has no copy of. */
  missing?: number;
  queued: readonly DeviceCapture[];
  changes?: readonly DeviceChange[];
  sending?: boolean;
  onRetry: () => void;
  onDiscard: (capture: DeviceCapture) => void;
  onDiscardChange?: (change: DeviceChange) => void;
}) {
  const connection = useConnectionState();
  const waiting = queued.filter((capture) => capture.error === undefined).length;
  const failed = queued.filter((capture) => capture.error !== undefined);
  const changing = changes.filter((change) => change.error === undefined).length;
  const unchanged = changes.filter((change) => change.error !== undefined);
  if (!savedAt && !queued.length && !changes.length) return null;
  return (
    <div className="notes-availability notes-device-status" role="status">
      {savedAt && (
        <p>
          Your notes can't be reached right now. Showing the copy saved on this device on{" "}
          {new Date(savedAt).toLocaleString(dateLocale())}.
          {missing > 0 &&
            ` ${missing} older ${missing === 1 ? "note isn't" : "notes aren't"} on this device. ${missing === 1 ? "It shows" : "They show"} again once your storage can be reached.`}
        </p>
      )}
      {waiting > 0 && (
        <p>
          {waiting === 1 ? "1 note is" : `${waiting} notes are`} saved on this device and will be
          added to your notes when you're back online.
        </p>
      )}
      {failed.length > 0 && (
        <>
          <p>
            {failed.length === 1 ? "A note" : `${failed.length} notes`} saved on this device
            couldn't be added to your notes.
          </p>
          <ul>
            {failed.map((capture) => (
              <li key={capture.id}>
                <span dir="auto">{capture.input.title || "Untitled note"}</span>{" "}
                {capture.error === NO_ACCESS && <span>{NO_ACCESS}</span>}
                {isCopyReview(capture.error) && <span>{capture.error}</span>}
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={sending}
                  onClick={() => onDiscard(capture)}
                  aria-label={`Discard ${capture.input.title || "Untitled note"}`}
                >
                  Discard
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
      {changing > 0 && (
        <p>
          Changes to {changing === 1 ? "1 note are" : `${changing} notes are`} saved on this device
          and will be made in your notes when you're back online.
        </p>
      )}
      {unchanged.length > 0 && (
        <>
          <p>
            Changes to {unchanged.length === 1 ? "a note" : `${unchanged.length} notes`} couldn't be
            made in your notes.
          </p>
          <ul>
            {unchanged.map((change) => (
              <li key={change.id}>
                <span dir="auto">{change.title || "Untitled note"}</span>{" "}
                {change.error === NO_ACCESS && <span>{NO_ACCESS}</span>}
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={sending}
                  onClick={() => onDiscardChange?.(change)}
                  aria-label={`Discard changes to ${change.title || "Untitled note"}`}
                >
                  Discard
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
      {queued.length + changes.length > 0 && (
        <Button
          size="sm"
          variant="outline"
          disabled={connection !== "online" || sending}
          onClick={onRetry}
        >
          {sending ? "Adding…" : "Try again"}
        </Button>
      )}
    </div>
  );
}
