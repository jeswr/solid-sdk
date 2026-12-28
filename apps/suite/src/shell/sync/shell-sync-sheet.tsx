// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.1-Sol
"use client";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  toast,
} from "@jeswr/suite-ui";
/** The shell's SyncSheet and ConflictDialog, wired to the active account's outbox. */
import { ConflictDialog, SyncSheet } from "@jeswr/suite-ui/sync";
import { useState } from "react";
import { EditConflict, FailedEdit } from "./edit-conflict";
import { type EditSession, editConflictId, stalledEdit, useEditSession } from "./edit-context";
import { useDeferredDiscard, useOutbox } from "./offline-provider";
import { useSyncSnapshot } from "./online";

export function ShellSyncSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  // Records waiting out their discard Undo window are already left out (see useDeferredDiscard).
  const snapshot = useSyncSnapshot();
  const outbox = useOutbox();
  // The provider binds this callback to one outbox. A different account
  // or pod can have the same local record numbers, e.g. "invalid:1".
  const { schedule } = useDeferredDiscard();
  type Selection = { id: string; schedule: typeof schedule };
  const [selection, setSelection] = useState<Selection>();
  const conflict =
    selection?.schedule === schedule
      ? snapshot.conflicts.find((item) => item.id === selection.id)
      : undefined;
  const [deciding, setDeciding] = useState(false);
  const edits = useEditSession();
  // Permanent failures need a decision too. Never route one through the
  // ordinary conflict chooser, which can overwrite a pod document.
  const [failure, setFailure] = useState<{ id: string; edits: EditSession }>();
  const stalled = new Set(
    edits?.outbox
      .pending()
      .filter(stalledEdit)
      .map((row) => row.id),
  );
  const pending = snapshot.pending.filter((item) => !stalled.has(editConflictId(item.id)));
  const sheet =
    pending.length === snapshot.pending.length
      ? snapshot
      : {
          ...snapshot,
          pending,
          conflicts: [
            ...snapshot.conflicts,
            ...snapshot.pending
              .filter((item) => stalled.has(editConflictId(item.id)))
              .map(({ id, where, label, queuedAt, error }) => ({
                id,
                where,
                name: label,
                changedAt: queuedAt,
                summary: error || "This change couldn't sync. Review the saved change.",
              })),
          ],
        };
  const editId =
    conflict &&
    edits?.outbox.conflicts().find((entry) => entry.id === editConflictId(conflict.id))?.id;
  const [discarding, setDiscarding] = useState<(Selection & { conflict: boolean }) | null>(null);
  const failed = () => toast("Couldn't sync this change. It is still saved on this device.");
  return (
    <>
      <SyncSheet
        open={open}
        onOpenChange={onOpenChange}
        snapshot={sheet}
        onRetryAll={() => void outbox.retryAll().catch(failed)}
        onRetry={(id) => void outbox.retry(id).catch(failed)}
        onResolve={(id) => {
          const key = editConflictId(id);
          if (edits && stalled.has(key)) {
            setFailure({ id: key, edits });
            return;
          }
          const found = snapshot.conflicts.find((item) => item.id === id);
          if (!found) return;
          setSelection({ id, schedule });
          setDeciding(true);
        }}
        onDiscard={(id) => {
          const found = snapshot.unreadable?.find((record) => record.id === id);
          if (found) setDiscarding({ ...found, schedule });
        }}
      />
      {failure && failure.edits === edits && stalled.has(failure.id) && (
        <FailedEdit
          key={failure.id}
          edits={edits}
          id={failure.id}
          online={snapshot.online && !snapshot.reconnecting}
          close={() => setFailure(undefined)}
        />
      )}
      {deciding && editId && <EditConflict inSheet id={editId} close={() => setDeciding(false)} />}
      <ConflictDialog
        open={deciding && !!conflict && !editId}
        onOpenChange={setDeciding}
        conflict={conflict ?? null}
        onChoose={(strategy) => {
          setDeciding(false);
          if (conflict) void outbox.resolve(conflict.id, strategy).catch(failed);
        }}
      />
      {discarding?.schedule === schedule &&
        snapshot.unreadable?.some(
          (row) => row.id === discarding.id && row.conflict === discarding.conflict,
        ) && (
          // Controlled with no trigger: it only ever asks to close.
          <AlertDialog open onOpenChange={() => setDiscarding(null)}>
            <AlertDialogContent>
              <AlertDialogTitle>
                {discarding.conflict
                  ? "Discard this unreadable conflict?"
                  : "Discard this unreadable change?"}
              </AlertDialogTitle>
              <AlertDialogDescription>
                Its saved details can't be read, so it can't be sent to your storage. Discarding
                removes it from this device. Nothing in your storage changes.
              </AlertDialogDescription>
              <AlertDialogFooter>
                <AlertDialogCancel>Keep it</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() => {
                    schedule(discarding.id, discarding.conflict);
                    setDiscarding(null);
                  }}
                >
                  Discard
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
    </>
  );
}
