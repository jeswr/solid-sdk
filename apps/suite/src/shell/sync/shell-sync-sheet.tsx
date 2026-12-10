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
  toastDurations,
} from "@jeswr/suite-ui";
/** The shell's SyncSheet and ConflictDialog, wired to the active account's outbox. */
import {
  ConflictDialog,
  type SyncConflict,
  SyncSheet,
  type SyncSnapshot,
} from "@jeswr/suite-ui/sync";
import { useEffect, useMemo, useRef, useState } from "react";
import { useOutbox } from "./offline-provider";
import { useSyncSnapshot } from "./online";

/**
 * Discarding an unreadable record cannot be reversed once it reaches the outbox, so the sheet
 * hides the record and waits out the Undo window before deleting it. A page that closes inside
 * the window keeps the record: it fails towards keeping data.
 */
function useDeferredDiscard(discard: (id: string) => Promise<void>) {
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const latest = useRef(discard);
  latest.current = discard;
  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending.values()) clearTimeout(timer);
      pending.clear();
    };
  }, []);
  const show = (id: string, visible: boolean) =>
    setHidden((current) => {
      const next = new Set(current);
      if (visible) next.delete(id);
      else next.add(id);
      return next;
    });
  // A hidden record cannot be asked for again, so each ID has at most one timer.
  const schedule = (id: string, conflict: boolean) => {
    show(id, false);
    let toastId: string | number;
    const timer = setTimeout(() => {
      timers.current.delete(id);
      toast.dismiss(toastId);
      void latest
        .current(id)
        .catch(() => toast.error("Couldn't discard this record. It is still on this device."))
        .finally(() => show(id, true));
    }, toastDurations.undo);
    timers.current.set(id, timer);
    toastId = toast(conflict ? "Unreadable conflict discarded" : "Unreadable change discarded", {
      action: {
        label: "Undo",
        onClick: () => {
          clearTimeout(timer);
          timers.current.delete(id);
          show(id, true);
        },
      },
    });
  };
  return { hidden, schedule };
}

export function ShellSyncSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const synced = useSyncSnapshot();
  const outbox = useOutbox();
  const [conflict, setConflict] = useState<SyncConflict | null>(null);
  const [deciding, setDeciding] = useState(false);
  const [discarding, setDiscarding] = useState<{ id: string; conflict: boolean } | null>(null);
  const { hidden, schedule } = useDeferredDiscard(outbox.discard);
  const snapshot = useMemo((): SyncSnapshot => {
    const { unreadable, ...rest } = synced;
    const shown = unreadable?.filter((record) => !hidden.has(record.id)) ?? [];
    return shown.length ? { ...rest, unreadable: shown } : rest;
  }, [synced, hidden]);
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
      <ConflictDialog
        open={deciding}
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
