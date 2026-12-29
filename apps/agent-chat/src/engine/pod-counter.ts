// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-wire)

/** A local ledger checkpoint. Only its ordinal and digests cross the worker boundary. */
export interface CounterCheckpoint {
  readonly value: number;
  readonly commitment: string;
  readonly previous: string | null;
}

export interface SealedCounterCheckpoint extends CounterCheckpoint {
  readonly binding: string;
  readonly pendingIntent?: string;
}

export type CounterStatus = "in-sync" | "missing" | "local-behind" | "unverifiable";
export type CounterOperation = "check" | "advance";
export type CounterRequest = (
  operation: CounterOperation,
  checkpoint: CounterCheckpoint,
) => Promise<CounterStatus>;

/**
 * Retire the pod's session for a browser that has none of its own: advance the pod record
 * one step past the session it holds, to a checkpoint that commits to that session. Resolves
 * the new checkpoint, or undefined if the record is missing, changed, or this browser was not
 * just found fresh and behind. Every copy of the retired session is behind afterwards.
 */
export type CounterRetire = () => Promise<CounterCheckpoint | undefined>;

export interface BoundCounter {
  readonly binding: string;
  readonly request: CounterRequest;
  readonly retire: CounterRetire;
}

/** A retired-session checkpoint as it crosses the worker boundary. */
export function isRetiredCheckpoint(value: unknown): value is CounterCheckpoint {
  if (typeof value !== "object" || value === null) return false;
  const { value: ordinal, commitment, previous } = value as Record<string, unknown>;
  return (
    typeof ordinal === "number" &&
    Number.isSafeInteger(ordinal) &&
    ordinal >= 2 &&
    isLedgerCommitment(commitment) &&
    isLedgerCommitment(previous)
  );
}

export const POD_DISCARD_EXPLANATION =
  "Your pod has a test-mode session that this browser does not have. This happens after " +
  "clearing site data or on another browser or device.";

export const POD_ROLLBACK = "This device's saved session is older than your pod's record";
export const POD_UNVERIFIED = "Spending is paused until Errand can verify your pod’s record.";

export function isLedgerCommitment(value: unknown): value is string {
  return typeof value === "string" && /^sha-256:[0-9a-f]{64}$/.test(value);
}
