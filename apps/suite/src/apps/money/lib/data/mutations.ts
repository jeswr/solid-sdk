// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { MoneyIoError } from "../model";

/** Return a receipt only for our own write. Someone else may have fulfilled the same intent. */
export async function reconcileMutation<T>(
  current: T,
  satisfied: (value: T) => boolean,
  write: () => Promise<unknown>,
  read: () => Promise<T>,
  checkBefore = true,
): Promise<"written" | undefined> {
  if (checkBefore && satisfied(current)) return;
  try {
    await write();
    return "written";
  } catch (error) {
    // Never retry a stale write. Confirm its result without overwriting concurrent edits.
    if (error instanceof MoneyIoError && error.status === 412 && satisfied(await read())) return;
    throw error;
  }
}

export type WriteOutcome =
  | { readonly state: "done" }
  /** `undone`: the pod still holds what was there. `unknown`: it couldn't be asked either. */
  | { readonly state: "undone" | "unknown"; readonly cause: unknown };
/**
 * What became of a write. When its answer never came, the write may have landed all the same, so
 * the pod is asked. A clear refusal is taken at its word.
 */
export async function outcomeOf<T>(
  write: () => Promise<unknown>,
  read: () => Promise<T>,
  satisfied: (value: T) => boolean,
): Promise<WriteOutcome> {
  try {
    await write();
    return { state: "done" };
  } catch (cause) {
    if (cause instanceof MoneyIoError && cause.status < 500) return { state: "undone", cause };
    try {
      return satisfied(await read()) ? { state: "done" } : { state: "undone", cause };
    } catch {
      return { state: "unknown", cause };
    }
  }
}
