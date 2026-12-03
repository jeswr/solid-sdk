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

export interface BoundCounter {
  readonly binding: string;
  readonly request: CounterRequest;
}

export const POD_ROLLBACK = "This device's saved session is older than your pod's record";
export const POD_UNVERIFIED = "Spending is paused until Errand can verify your pod’s record.";

export function isLedgerCommitment(value: unknown): value is string {
  return typeof value === "string" && /^sha-256:[0-9a-f]{64}$/.test(value);
}
