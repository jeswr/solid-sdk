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
          () => toast.success(`'${name}' is back`),
          () => offerUndo(done, name, undo),
        ),
    },
  });
}
