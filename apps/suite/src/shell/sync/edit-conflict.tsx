// AUTHORED-BY Codex GPT-6
"use client";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogTrigger,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@jeswr/suite-ui";
import { useEffect, useState } from "react";
import { strongVersion } from "@/lib/session/edit-scope";
import type { ConflictChoice } from "../lib/outbox";
import { useConnectionState } from "./connection-state";
import { type EditSession, type EditVersions, stalledEdit, useEditSession } from "./edit-context";

function DiscardChange({ discard, disabled }: { discard(): void; disabled: boolean }) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="outline" disabled={disabled}>
          Discard my change
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogTitle>Discard this change?</AlertDialogTitle>
        <AlertDialogDescription>
          This removes just this change from this device. It can't be undone. It won't reverse
          anything already saved in your pod. Later changes stay in the queue.
        </AlertDialogDescription>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep my change</AlertDialogCancel>
          <AlertDialogAction onClick={discard}>Discard change</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** A permanent refusal (or a missing guard) won't recover just by reconnecting. */
export function FailedEdit({
  edits,
  id,
  online,
  close,
}: {
  edits: EditSession;
  id: string;
  online: boolean;
  close(): void;
}) {
  const [words, setWords] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    void edits.review(id).then(
      ({ mine }) => {
        if (live) setWords(mine);
      },
      () => {
        if (live) setWords("Couldn't read the saved details.");
      },
    );
    return () => {
      live = false;
    };
  }, [edits, id]);
  const run = async (discard: boolean) => {
    setBusy(true);
    try {
      edits.signal.throwIfAborted();
      const current = edits.outbox.pending().find((row) => row.id === id);
      if (!current || !stalledEdit(current)) throw new Error("The change is no longer waiting.");
      if (discard) await edits.outbox.discard(id);
      else await edits.adapter.retry(id);
      close();
    } catch {
      setError(
        discard
          ? "Couldn't discard this change. Check Sync status."
          : "Couldn't retry this change. Check your connection.",
      );
      setBusy(false);
    }
  };
  const item = edits.outbox.pending().find((row) => row.id === id);
  if (!item) return null;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent className="suite-conflict-dialog max-h-[90dvh] overflow-y-auto [overflow-wrap:anywhere]">
        <DialogHeader>
          <DialogTitle>This change couldn't sync</DialogTitle>
          <DialogDescription>
            {item.blocked
              ? "This device can't send the saved change safely."
              : "You can retry it or discard the change on this device."}
          </DialogDescription>
        </DialogHeader>
        <p className="whitespace-pre-wrap">{words ?? "Reading your change…"}</p>
        {error && <p role="alert">{error}</p>}
        <div className="suite-conflict-actions">
          {!item.blocked && (
            <Button disabled={busy || !online} onClick={() => void run(false)}>
              Retry
            </Button>
          )}
          <DiscardChange disabled={busy || words === undefined} discard={() => void run(true)} />
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Show the two versions on request. The queue and its notifications only carry a label. */
export function EditConflict({
  id,
  close,
  inSheet = false,
}: {
  id: string;
  close(): void;
  inSheet?: boolean;
}) {
  const edits = useEditSession();
  const [attempt, setAttempt] = useState(0);
  if (!edits?.outbox.conflicts().some((conflict) => conflict.id === id)) return null;
  return (
    <Compare
      key={`${id}-${attempt}`}
      id={id}
      edits={edits}
      inSheet={inSheet}
      close={close}
      retry={() => setAttempt((n) => n + 1)}
    />
  );
}

function Compare({
  id,
  edits,
  inSheet,
  close,
  retry,
}: {
  id: string;
  edits: EditSession;
  inSheet: boolean;
  close(): void;
  retry(): void;
}) {
  const [versions, setVersions] = useState<EditVersions>();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const online = useConnectionState() === "online";
  useEffect(() => {
    let live = true;
    if (online) {
      setVersions(undefined);
      setError("");
      void edits.review(id).then(
        (review) => {
          if (live) setVersions(review);
        },
        () => {
          if (live)
            setError("Couldn't read the two versions. Your change is still on this device.");
        },
      );
    }
    return () => {
      live = false;
    };
  }, [online, edits, id]);
  const choose = async (choice: ConflictChoice) => {
    if (!versions || !online || saving) return;
    setSaving(true);
    try {
      await edits.choose(id, choice, versions);
      close();
    } catch {
      setError("Couldn't save your choice. Check the latest versions and try again.");
      setSaving(false);
    }
  };
  const checked = !!versions && strongVersion(versions.etag);
  // When no trustworthy pod version exists, don't offer "Keep theirs".
  // A separate, explicit discard only removes the local intent.
  const discard = async () => {
    setSaving(true);
    try {
      edits.signal.throwIfAborted();
      await edits.outbox.resolve(id, "theirs");
      close();
      void edits.adapter.reconnected().catch(() => {});
    } catch {
      setSaving(false);
      setError("Couldn't discard this change. Check Sync status.");
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) close();
      }}
    >
      <DialogContent className="suite-conflict-dialog max-h-[90dvh] overflow-y-auto [overflow-wrap:anywhere]">
        <DialogHeader>
          <DialogTitle>This item changed somewhere else</DialogTitle>
          <DialogDescription>Compare the versions before choosing which to keep.</DialogDescription>
        </DialogHeader>
        {versions && (
          <>
            <section>
              <h3 className="font-semibold">On this device</h3>
              <p className="whitespace-pre-wrap">{versions.mine}</p>
            </section>
            <section>
              <h3 className="font-semibold">In your pod</h3>
              <p className="whitespace-pre-wrap">
                {versions.missing
                  ? "No item was found here. It may have moved or been deleted."
                  : (versions.theirs ?? "Couldn't read this version.")}
              </p>
            </section>
          </>
        )}
        {!online ? (
          <p role="status">Reconnect to compare and save your changes.</p>
        ) : error || (versions && !checked && !versions.missing) ? (
          <>
            <p role="alert">
              {error || "Couldn't check the version in your pod. It won't be replaced."}
            </p>
            <Button variant="outline" disabled={saving} onClick={retry}>
              Check again
            </Button>
          </>
        ) : !versions ? (
          <p role="status">Reading both versions…</p>
        ) : null}
        {online && versions?.move && !error ? (
          <Button
            disabled={saving || (!checked && !versions.missing)}
            onClick={() => void choose("theirs")}
          >
            {versions.missing ? "Dismiss" : "Keep original"}
          </Button>
        ) : online && versions?.missing && !error ? (
          <div className="suite-conflict-actions">
            {versions.canCopy && (
              <Button disabled={saving} onClick={() => void choose("both")}>
                Save a copy
              </Button>
            )}
            <Button variant="outline" disabled={saving} onClick={retry}>
              Check again
            </Button>
            <DiscardChange disabled={saving} discard={() => void choose("theirs")} />
          </div>
        ) : online && versions && !error ? (
          <>
            <p className="suite-sync-note">
              {versions.canCopy && "Keep both saves your version as a copy. "}
              {checked && "Keeping just one version replaces the other."}
            </p>
            <div className="suite-conflict-actions">
              {versions.canCopy && (
                <Button disabled={saving} onClick={() => void choose("both")}>
                  Keep both
                </Button>
              )}
              <Button
                variant="outline"
                disabled={!checked || saving}
                onClick={() => void choose("mine")}
              >
                Keep mine
              </Button>
              <Button
                variant="outline"
                disabled={!checked || saving}
                onClick={() => void choose("theirs")}
              >
                Keep theirs
              </Button>
            </div>
          </>
        ) : null}
        {online &&
          !checked &&
          !versions?.missing &&
          (versions?.theirs !== undefined || (inSheet && (versions || error))) && (
            <DiscardChange disabled={saving} discard={() => void discard()} />
          )}
        {saving && <p role="status">Saving…</p>}
      </DialogContent>
    </Dialog>
  );
}
