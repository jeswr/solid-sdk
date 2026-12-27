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
import { ConflictDialog, type SyncConflict, SyncSheet } from "@jeswr/suite-ui/sync";
import { useState } from "react";
import { EditConflict } from "./edit-conflict";
import { editConflictId, useEditSession } from "./edit-context";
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
  const [conflict, setConflict] = useState<SyncConflict | null>(null);
  const [deciding, setDeciding] = useState(false);
  const edits = useEditSession();
  const editId =
    conflict &&
    edits?.outbox.conflicts().find((entry) => entry.id === editConflictId(conflict.id))?.id;
  const [discarding, setDiscarding] = useState<{ id: string; conflict: boolean } | null>(null);
  const { schedule } = useDeferredDiscard();
  const failed = () => toast("Couldn't sync this change. It is still saved on this device.");
  return (
    <>
      <SyncSheet
        open={open}
        onOpenChange={onOpenChange}
        snapshot={snapshot}
        onRetryAll={() => void outbox.retryAll().catch(failed)}
        onRetry={(id) => void outbox.retry(id).catch(failed)}
        onResolve={(id) => {
          const found = snapshot.conflicts.find((item) => item.id === id);
          if (!found) return;
          setConflict(found);
          setDeciding(true);
        }}
        onDiscard={(id) => {
          const found = snapshot.unreadable?.find((record) => record.id === id);
          if (found) setDiscarding(found);
        }}
      />
      {deciding && editId && <EditConflict id={editId} close={() => setDeciding(false)} />}
      <ConflictDialog
        open={deciding && !editId}
        onOpenChange={setDeciding}
        conflict={snapshot.conflicts.find((item) => item.id === conflict?.id) ?? null}
        onChoose={(strategy) => {
          setDeciding(false);
          if (conflict) void outbox.resolve(conflict.id, strategy).catch(failed);
        }}
      />
      {discarding && (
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
