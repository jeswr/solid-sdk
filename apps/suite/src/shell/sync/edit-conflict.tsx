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
import { type EditSession, type EditVersions, useEditSession } from "./edit-context";

/** Show the two versions on request. The queue and its notifications only carry a label. */
export function EditConflict({ id, close }: { id: string; close(): void }) {
  const edits = useEditSession();
  const [attempt, setAttempt] = useState(0);
  if (!edits?.outbox.conflicts().some((conflict) => conflict.id === id)) return null;
  return (
    <Compare
      key={`${id}-${attempt}`}
      id={id}
      edits={edits}
      close={close}
      retry={() => setAttempt((n) => n + 1)}
    />
  );
}

function Compare({
  id,
  edits,
  close,
  retry,
}: {
  id: string;
  edits: EditSession;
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
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="outline" disabled={saving}>
                  Discard my change
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogTitle>Discard this change?</AlertDialogTitle>
                <AlertDialogDescription>
                  This removes the change from this device. It can't be undone. Nothing in your pod
                  changes.
                </AlertDialogDescription>
                <AlertDialogFooter>
                  <AlertDialogCancel>Keep my change</AlertDialogCancel>
                  <AlertDialogAction onClick={() => void choose("theirs")}>
                    Discard change
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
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
        {saving && <p role="status">Saving…</p>}
      </DialogContent>
    </Dialog>
  );
}
