// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
import { toast } from "@jeswr/suite-ui";
import {
  aboutOf,
  type KeptChanges,
  type Replayed,
  restoring,
  send,
  type Target,
} from "../lib/data/offline-changes";

/** Tells what became of changes made with no connection, where they can't just be saved. */
export function tellReplayed(
  { both, gone, failed, wider = [] }: Replayed,
  changes: KeptChanges,
  state: Target,
  signal: AbortSignal,
  report: () => void,
  retry: () => void,
) {
  if (signal.aborted) return;
  const names = (ops: Replayed["gone"]) => [
    ...new Set(ops.map((op) => aboutOf(op, state.getSnapshot()))),
  ];
  if (gone.length)
    toast.error(
      `Some changes you made offline couldn't be saved, because what they were about was deleted somewhere else: ${names(gone).join(", ")}.`,
      { duration: Number.POSITIVE_INFINITY },
    );
  if (failed.length) {
    const id = toast.error(
      `Some changes you made offline aren't in your pod yet: ${names(failed).join(", ")}. They're still on this device.`,
      { duration: Number.POSITIVE_INFINITY, action: { label: "Try again", onClick: retry } },
    );
    signal.addEventListener("abort", () => toast.dismiss(id), { once: true });
  }
  for (const op of [...both, ...wider]) {
    const what = aboutOf(op, state.getSnapshot());
    const settle = (decision: "sent" | "declined") => {
      if (decision === "declined") changes.settle(op, decision);
      report();
      // After the destination accepts a move, finish it against the latest trips.
      if (decision === "sent" && op.kind === "put" && changes.read()) retry();
    };
    const id = toast.error(
      wider.includes(op)
        ? `More people can now open the file for ${what}. Check who can see it before sending your change. The version in your pod is shown.`
        : `While you were offline, ${what} changed somewhere else too. That version is shown now.`,
      {
        // The change stays on this device until the person has chosen.
        duration: Number.POSITIVE_INFINITY,
        action: {
          label: restoring(op)
            ? "Restore"
            : op.kind === "delete trip" || op.kind === "take off"
              ? "Delete anyway"
              : "Use mine",
          onClick: () =>
            void send([op], state, signal, true, changes).then((saved) => {
              if (saved) settle("sent");
              else if (!signal.aborted) retry();
            }),
        },
        cancel: { label: "Keep theirs", onClick: () => settle("declined") },
      },
    );
    signal.addEventListener("abort", () => toast.dismiss(id), { once: true });
  }
}
