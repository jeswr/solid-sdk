// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  formatBytes,
} from "@jeswr/suite-ui";
import { useEffect, useRef, useState } from "react";
import { useConnectionState } from "@/shell/sync/connection-state";
import { useOutboxSession } from "@/shell/sync/outbox-session";
import {
  IMAGE_GRACE_DAYS,
  ImageCleanupBlockedError,
  type NoteImageCleanupPlan,
  type NoteImageCleanupResult,
  outboxWaiting,
} from "../lib/image-cleanup";
import { getPendingDrafts } from "../state/draft-registry";
import { useNotesContext } from "../state/notes-context";

type Phase =
  | { kind: "scanning" }
  | { kind: "review"; plan: NoteImageCleanupPlan }
  | { kind: "deleting" }
  | ({ kind: "done" } & NoteImageCleanupResult)
  | { kind: "error"; deleting: boolean; reason?: string };

const imageCount = (count: number, unused = false) =>
  `${count} ${unused ? "unused " : ""}${count === 1 ? "image" : "images"}`;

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
    error instanceof ImageCleanupBlockedError ? error.message : undefined;
  const busy = phase.kind === "scanning" || phase.kind === "deleting";
  const scan = async () => {
    const current = ++request.current;
    setPhase({ kind: "scanning" });
    setSearched(0);
    try {
      const plan = await store.imageCleanup.scan(unsaved, waiting, (files) => {
        // Often enough to show that it goes on, seldom enough to be listened to.
        if (current === request.current && files % 100 === 0) setSearched(files);
      });
      if (current === request.current) setPhase({ kind: "review", plan });
    } catch (error) {
      const reason = reasonOf(error);
      if (current === request.current)
        setPhase({ kind: "error", deleting: false, ...(reason && { reason }) });
    }
  };
  const remove = async (plan: NoteImageCleanupPlan) => {
    setPhase({ kind: "deleting" });
    try {
      const result = await store.imageCleanup.delete(
        plan,
        () => connection.current && navigator.onLine,
        unsaved,
        waiting,
      );
      setPhase({ kind: "done", ...result });
    } catch (error) {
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
          Looks for images that no note or document in your pod shows, in any folder, in Trash or in
          an earlier version. Images added in the last {IMAGE_GRACE_DAYS} days are always kept. A
          note that is still waiting to be saved on another device can't be seen from here: open
          Notes there first.
        </DialogDescription>
        <div aria-live="polite" aria-busy={online && busy}>
          {phase.kind === "done" ? (
            <p role={phase.stopped ? "alert" : "status"}>
              {phase.stopped === "offline"
                ? "Cleanup stopped after going offline. Scan again when you're connected to check what remains. "
                : phase.stopped
                  ? "Cleanup stopped because an image couldn't be deleted. Scan again to check what remains. "
                  : ""}
              Deleted {imageCount(phase.deleted)}. Kept {imageCount(phase.kept)}. Failed{" "}
              {imageCount(phase.failed)}.
            </p>
          ) : !online ? (
            <p role="status">You're offline. Reconnect, then scan again to check unused images.</p>
          ) : phase.kind === "scanning" ? (
            <p role="status">
              Checking every note and document in your pod…
              {searched > 0 && ` ${searched} files checked so far.`}
            </p>
          ) : phase.kind === "review" ? (
            <p role="status">
              {phase.plan.images.length === 0
                ? "No unused images found."
                : `${imageCount(phase.plan.images.length, true)} · ${formatBytes(phase.plan.totalBytes)}. Nothing has been deleted.`}
              {phase.plan.recent
                ? ` ${imageCount(phase.plan.recent)} added or changed in the last ${IMAGE_GRACE_DAYS} days ${phase.plan.recent === 1 ? "was" : "were"} kept.`
                : ""}
              {phase.plan.unversioned
                ? ` ${imageCount(phase.plan.unversioned, true)} ${phase.plan.unversioned === 1 ? "was" : "were"} kept because your storage gives ${phase.plan.unversioned === 1 ? "it" : "them"} no version tag, so deleting ${phase.plan.unversioned === 1 ? "it" : "them"} here isn't safe.`
                : ""}
            </p>
          ) : phase.kind === "deleting" ? (
            <p role="status">Rechecking notes and deleting unused images…</p>
          ) : (
            <p role="alert">
              {phase.reason ? `${phase.reason} ` : ""}
              {phase.deleting
                ? "Couldn't safely recheck every note and document. Nothing was deleted. Deleted 0 images. Kept 0 images. Failed 0 images. Try scanning again."
                : "Couldn't safely check every note and image. Nothing was deleted. Try scanning again."}
            </p>
          )}
        </div>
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
              disabled={!online}
              onClick={() => void remove(phase.plan)}
            >
              Delete unused images
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
