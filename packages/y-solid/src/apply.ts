// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate.
import { applyUpdate, Doc, encodeStateAsUpdate, encodeStateVector } from "yjs";

/** Normalise an unknown throw value to an `Error`. */
export function toError(cause: unknown): Error {
  return cause instanceof Error ? cause : new Error(String(cause));
}

/** Outcome of {@link applyUntrusted}. */
export interface ApplyResult {
  /** Number of entries integrated into the live document. */
  applied: number;
  /** False when validated entries failed to integrate; the batch can then be retried. */
  complete: boolean;
  /** Per entry: whether one of its candidates decoded as a Yjs update. */
  valid: boolean[];
  /** Problems to report after the transaction committed. */
  errors: Error[];
}

/**
 * Apply a batch of untrusted binary updates to the live document without echo.
 *
 * Yjs transactions have no rollback: a malformed update that throws after partially
 * integrating structs would leave a document silently corrupted. So untrusted bytes never
 * touch the live document directly.
 *
 *   1. Each entry is decoded on a throwaway document. An entry may offer several candidate
 *      encodings (a v2 payload, then the whole resource in case a v1 update merely starts
 *      with the magic bytes); the first that decodes wins. An entry with none is skipped
 *      and reported.
 *   2. A scratch document is seeded from the live state, the validated updates are replayed
 *      on it, and the Yjs-generated diff against the live state vector is applied to the
 *      live document in one transaction with `origin`. That diff is well formed by
 *      construction, so the live document is only ever mutated by complete Yjs bytes.
 *
 * If the scratch work throws, nothing is applied and `complete` is false.
 */
export function applyUntrusted(
  doc: Doc,
  entries: readonly (readonly Uint8Array[])[],
  origin: unknown,
): ApplyResult {
  const errors: Error[] = [];
  const valid: boolean[] = [];
  const updates: Uint8Array[] = [];
  for (const candidates of entries) {
    let failure: unknown;
    let chosen: Uint8Array | undefined;
    for (const candidate of candidates) {
      const probe = new Doc();
      try {
        applyUpdate(probe, candidate);
        chosen = candidate;
      } catch (cause) {
        failure ??= cause;
      } finally {
        probe.destroy();
      }
      if (chosen) break;
    }
    valid.push(chosen !== undefined);
    if (chosen) updates.push(chosen);
    else errors.push(new Error(`[y-solid] skipped a corrupt update: ${toError(failure).message}`));
  }
  let applied = 0;
  if (updates.length > 0) {
    const scratch = new Doc();
    try {
      applyUpdate(scratch, encodeStateAsUpdate(doc));
      const liveVector = encodeStateVector(doc);
      for (const update of updates) applyUpdate(scratch, update);
      const diff = encodeStateAsUpdate(scratch, liveVector);
      doc.transact(() => {
        applyUpdate(doc, diff, origin);
      }, origin);
      applied = updates.length;
    } catch (cause) {
      errors.push(
        new Error(`[y-solid] failed to integrate validated updates: ${toError(cause).message}`),
      );
    } finally {
      scratch.destroy();
    }
  }
  return { applied, complete: applied === updates.length, valid, errors };
}
