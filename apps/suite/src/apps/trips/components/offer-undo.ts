// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { toast } from "@jeswr/suite-ui";
import type { Undo } from "../state/trips-state";

/** Says what was done, with a way back that stays on offer until it has worked. */
export function offerUndo(done: string, name: string, undo: Undo) {
  toast.success(done, {
    action: {
      label: "Undo",
      onClick: () =>
        undo(
          (local) =>
            toast.success(
              local
                ? `Undo for '${name}' is on this device. Trips will check your pod when online.`
                : `'${name}' is back`,
            ),
          () => offerUndo(done, name, undo),
        ),
    },
  });
}
