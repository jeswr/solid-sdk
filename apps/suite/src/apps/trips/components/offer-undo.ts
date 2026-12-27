// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { toast } from "@jeswr/suite-ui";
import type { Removal } from "../state/trips-state";

/** Offer Undo during a slow request. Only its own result can confirm the removal. */
export function offerUndo(done: string, name: string, undo: Removal) {
  let closed = false;
  const action = {
    label: "Undo",
    onClick: () => {
      closed = true;
      return undo(
        (local) =>
          toast.success(
            local
              ? `Undo for '${name}' is on this device. Trips will check your pod when online.`
              : `'${name}' is back`,
          ),
        () => toast(`Try Undo again for '${name}'.`, { action }),
      );
    },
  };
  const id = toast(`Removing '${name}'…`, {
    action,
    duration: Number.POSITIVE_INFINITY,
    onDismiss: () => {
      closed = true;
    },
  });
  void undo.saved.then((saved) => {
    if (closed) return;
    if (saved) toast.success(done, { id, action });
    // A lost reply can still mean that the removal reached the pod.
    else toast(`Couldn't confirm removal of '${name}'.`, { id, action });
  });
}
