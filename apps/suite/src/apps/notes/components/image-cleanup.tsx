// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  formatBytes,
} from "@jeswr/suite-ui";
import { useEffect, useId, useRef, useState } from "react";
import { useConnectionState } from "@/shell/sync/connection-state";
import { useOutboxSession } from "@/shell/sync/outbox-session";
import {
  IMAGE_GRACE_DAYS,
  ImageCleanupBlockedError,
  type NoteImageCleanupPlan,
  type NoteImageCleanupResult,
  outboxWaiting,
} from "../lib/image-cleanup";
import { isRecording } from "../lib/recordings";
import { getPendingDrafts } from "../state/draft-registry";
import { useNotesContext } from "../state/notes-context";

type Phase =
  | { kind: "scanning" }
  | { kind: "review"; plan: NoteImageCleanupPlan }
  | { kind: "deleting"; noun: string }
  | ({ kind: "done"; noun: string } & NoteImageCleanupResult)
  | { kind: "error"; deleting: boolean; reason?: string };

const fileCount = (count: number, noun = "image", unused = false) =>
  `${count} ${unused ? "unused " : ""}${noun}${count === 1 ? "" : "s"}`;

/** Opened from the sidebar's More menu; it scans as soon as it opens. */
export function ImageCleanup({
  close,
  onCloseAutoFocus,
}: {
  close: () => void;
  /** Where the keyboard goes afterwards: the menu item that opened this has gone. */
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const { store, session } = useNotesContext();
  const online = useConnectionState() === "online";
  const connection = useRef(online);
  connection.current = online;
  // Changes the shell outbox keeps on this device for this account (none in the demo).
  const outbox = useOutboxSession();
  const outboxRef = useRef(outbox);
  outboxRef.current = outbox;
  // Read only once the outbox has loaded; fails closed for a signed-in account without one.
  const waiting = outboxWaiting(() => outboxRef.current, session?.mode === "demo");
  const [phase, setPhase] = useState<Phase>(
    online ? { kind: "scanning" } : { kind: "error", deleting: false },
  );
  const [searched, setSearched] = useState(0);
  const warning = useId();
  const request = useRef(0);
  // In-memory drafts of this tab, including any whose durable copy could not be written.
  const unsaved = () =>
    getPendingDrafts(session.webId)
      .all()
      .flatMap(({ note, draft }) => [
        draft.body,
        note.body,
        ...note.revisions.map((revision) => revision.body),
      ]);
  const reasonOf = (error: unknown) =>
    (error as { status?: number } | undefined)?.status === 403
      ? "You don't have access."
      : error instanceof ImageCleanupBlockedError
        ? error.message
        : undefined;
  const files = phase.kind === "review" ? phase.plan.images : [];
  const recordings = files.filter(({ url }) => isRecording(url)).length;
  const noun = !recordings ? "image" : recordings === files.length ? "recording" : "file";
  const keptNoun = phase.kind === "review" && phase.plan.hasRecordings ? "file" : "image";
  const busy = phase.kind === "scanning" || phase.kind === "deleting";
  const scan = async () => {
    const current = ++request.current;
    const stillOpen = () => current === request.current && session.active?.() !== false;
    setPhase({ kind: "scanning" });
    setSearched(0);
    try {
      const plan = await store.imageCleanup.scan(unsaved, waiting, (files) => {
        // Often enough to show that it goes on, seldom enough to be listened to.
        if (stillOpen() && files % 100 === 0) setSearched(files);
      });
      if (stillOpen()) setPhase({ kind: "review", plan });
    } catch (error) {
      const reason = reasonOf(error);
      if (stillOpen())
        setPhase({ kind: "error", deleting: false, ...(reason && { reason }) });
    }
  };
  const remove = async (plan: NoteImageCleanupPlan) => {
    setPhase({ kind: "deleting", noun });
    try {
      const result = await store.imageCleanup.delete(
        plan,
        () => session.active?.() !== false && connection.current && navigator.onLine,
        unsaved,
        waiting,
      );
      if (session.active?.() !== false) setPhase({ kind: "done", noun, ...result });
    } catch (error) {
      if (session.active?.() === false) return;
      const reason = reasonOf(error);
      setPhase({ kind: "error", deleting: true, ...(reason && { reason }) });
    }
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: one scan for this opening; later ones are asked for
  useEffect(() => {
    if (online) void scan();
    return () => {
      request.current++;
    };
  }, []);
  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value && phase.kind !== "deleting") close();
      }}
    >
      <DialogContent
        className="notes-image-cleanup"
        showCloseButton={phase.kind !== "deleting"}
        {...(onCloseAutoFocus ? { onCloseAutoFocus } : {})}
      >
        <DialogTitle>Clean up unused images</DialogTitle>
        <DialogDescription>
          Checks for unused images and recordings in your storage, including Trash and earlier
          versions. Files added or changed in the last {IMAGE_GRACE_DAYS} days are kept. If another
          device has unsaved notes, open Notes there first.
        </DialogDescription>
        <div aria-live="polite" aria-busy={online && busy}>
          {phase.kind === "done" ? (
            <p role={phase.stopped || phase.denied ? "alert" : "status"}>
              {phase.denied && "You don't have access to some files. "}
              {phase.stopped === "offline"
                ? "Cleanup stopped after going offline. Scan again when you're connected to check what remains. "
                : phase.stopped
                  ? "Cleanup stopped because a file couldn't be deleted. Scan again to check what remains. "
                  : ""}
              Deleted {fileCount(phase.deleted, phase.noun)}. Kept{" "}
              {fileCount(phase.kept, phase.noun)}. Failed {fileCount(phase.failed, phase.noun)}.
            </p>
          ) : !online ? (
            <p role="status">You're offline. Reconnect, then scan again to check unused files.</p>
          ) : phase.kind === "scanning" ? (
            <p role="status">
              Checking every note and document in your pod…
              {searched > 0 && ` ${searched} files checked so far.`}
            </p>
          ) : phase.kind === "review" ? (
            <p role="status">
              {phase.plan.images.length === 0
                ? `No unused ${keptNoun}s found.`
                : `${fileCount(files.length, noun, true)} · ${formatBytes(phase.plan.totalBytes)}. Nothing has been deleted.`}
              {noun === "file" && ` This includes ${fileCount(recordings, "recording")}.`}
              {phase.plan.recent
                ? ` ${fileCount(phase.plan.recent, keptNoun)} added or changed in the last ${IMAGE_GRACE_DAYS} days ${phase.plan.recent === 1 ? "was" : "were"} kept.`
                : ""}
              {phase.plan.unversioned
                ? ` ${fileCount(phase.plan.unversioned, keptNoun, true)} ${phase.plan.unversioned === 1 ? "was" : "were"} kept because your storage gives ${phase.plan.unversioned === 1 ? "it" : "them"} no version tag, so deleting ${phase.plan.unversioned === 1 ? "it" : "them"} here isn't safe.`
                : ""}
            </p>
          ) : phase.kind === "deleting" ? (
            <p role="status">Rechecking notes and deleting unused {phase.noun}s…</p>
          ) : (
            <p role="alert">
              {phase.reason ? `${phase.reason} ` : ""}
              {phase.deleting
                ? "Couldn't safely recheck every note and document. Nothing was deleted. Try scanning again."
                : "Couldn't safely check every note and file. Nothing was deleted. Try scanning again."}
            </p>
          )}
        </div>
        {files.length > 0 && <p id={warning}>Deleting unused {noun}s can't be undone.</p>}
        <div className="notes-confirm-actions">
          <Button variant="outline" disabled={phase.kind === "deleting"} onClick={close}>
            Close
          </Button>
          {phase.kind !== "deleting" && (
            <Button variant="outline" disabled={!online || busy} onClick={() => void scan()}>
              Scan again
            </Button>
          )}
          {phase.kind === "review" && phase.plan.images.length > 0 && (
            <Button
              variant="destructive"
              aria-describedby={warning}
              disabled={!online}
              onClick={() => void remove(phase.plan)}
            >
              Delete unused {noun}s
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
