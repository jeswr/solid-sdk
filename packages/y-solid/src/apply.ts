// AUTHORED-BY Claude Opus 5.5
/**
 * Applying untrusted Yjs bytes. Yjs transactions have no rollback, so bytes read from a pod or a
 * socket never touch a live document until they have decoded cleanly on a throwaway document.
 * Shared by the v1 {@link ../provider.js | SolidPersistence} and the v2 {@link ./y-solid-provider.js | YSolidProvider}.
 *
 * {@link applyUntrusted} goes further: the live document only ever receives a Yjs-generated
 * diff, so it can never be left partly mutated. That stronger guarantee covers log members and
 * relay sync step 2 payloads. Incremental relay updates (one per remote keystroke) are an
 * exception: they are decoded on a throwaway document and then applied directly, because the
 * scratch path costs O(document) per message. If such an update ever threw against live state,
 * the transaction would not be rolled back; the provider then reconnects and sync step 2
 * resynchronises. `review-delta2.test.ts` pins that known decodable-but-mismatched updates do
 * not throw on the pinned Yjs version and give the same result as the scratch path.
 */

import { applyUpdate, Doc, encodeStateAsUpdate, encodeStateVector, mergeUpdates } from "yjs";
import { CorruptUpdateError } from "./errors.js";
import { decodeLogBody } from "./header.js";

/** Normalise an unknown throw value to an `Error`. */
export function toError(cause: unknown): Error {
  return cause instanceof Error ? cause : new Error(String(cause));
}

/** Whether a document holds nothing at all, not even changes that wait for others. */
function isEmpty(doc: Doc): boolean {
  const { clients, pendingDs, pendingStructs } = doc.store;
  return clients.size === 0 && pendingStructs === null && pendingDs === null;
}

/**
 * The same updates as one. A log is listed in no particular order, and Yjs writes everything that
 * still waits out again for each update that comes before one it needs: seconds, for a long
 * document with a few dozen updates. Merging puts them in order first.
 */
function joined(updates: Uint8Array[]): Uint8Array[] {
  try {
    return [mergeUpdates(updates)];
  } catch {
    // Merging reads the bytes in its own way. One that only it refuses must not hold up the rest.
    return updates;
  }
}

/** Why `update` does not decode and integrate into an empty throwaway document, if it does not. */
function refusal(update: Uint8Array): Error | undefined {
  const probe = new Doc();
  try {
    applyUpdate(probe, update);
    return undefined;
  } catch (cause) {
    return toError(cause);
  } finally {
    probe.destroy();
  }
}

/** True when `update` decodes and integrates into an empty throwaway document. */
export function isDecodableUpdate(update: Uint8Array): boolean {
  return refusal(update) === undefined;
}

/**
 * What to apply to an empty document, in order, for it to hold all of `updates`: the very bytes a
 * throwaway document has just taken in that order. Undefined if any update is refused, so that the
 * caller finds out which.
 *
 * The longest update is most of a log: the seed, or the member that replaced what came before.
 * It goes first, so the empty throwaway document is also its check, and it is not written out
 * again to be merged with the short ones. Which goes first makes no difference to the result.
 */
function rehearse(updates: readonly Uint8Array[]): Uint8Array[] | undefined {
  const longest = updates.reduce((a, b) => (b.length > a.length ? b : a));
  const rest = updates.filter((update) => update !== longest);
  const scratch = new Doc();
  try {
    applyUpdate(scratch, longest);
    if (!rest.every(isDecodableUpdate)) return undefined;
    const steps = rest.length ? [longest, ...joined(rest)] : [longest];
    for (const update of steps.slice(1)) applyUpdate(scratch, update);
    return steps;
  } catch {
    return undefined;
  } finally {
    scratch.destroy();
  }
}

/**
 * The Yjs bytes of a log resource body: the payload after a v2 header when that decodes,
 * otherwise the whole body (a v1 update, or bytes the caller will reject as corrupt).
 */
export function logPayload(body: Uint8Array): Uint8Array {
  const [first] = decodeLogBody(body);
  return first && first.kind !== "legacy" && isDecodableUpdate(first.update) ? first.update : body;
}

/** Result of {@link applyUntrusted}. */
export interface ApplyResult {
  /** Number of decodable updates folded into the document. */
  applied: number;
  /** False when the decodable batch failed to integrate (the document is then untouched). */
  complete: boolean;
  /** One error per skipped update, plus one if integration failed. */
  errors: Error[];
}

/**
 * Fold untrusted updates into `doc` with `origin` as the transaction origin.
 *
 * 1. Each update is decoded on a throwaway document; a malformed one is skipped and reported.
 * 2. A scratch document seeded from the live state replays the decodable updates; the live
 *    document then receives only the Yjs-generated diff against its state vector, in one
 *    transaction. That diff is well-formed by construction, so the live document is never left
 *    partially mutated by untrusted bytes. If any scratch step throws, the live document is not
 *    touched and the batch is reported as incomplete.
 *
 * An empty document, as at the first load, needs less: see {@link rehearse}.
 */
export function applyUntrusted(
  doc: Doc,
  updates: readonly Uint8Array[],
  origin: unknown,
): ApplyResult {
  const errors: Error[] = [];
  if (updates.length === 0) return { applied: 0, complete: true, errors };
  const steps = isEmpty(doc) ? rehearse(updates) : undefined;
  const valid = steps
    ? [...updates]
    : updates.filter((update) => {
        const cause = refusal(update);
        if (cause) errors.push(new CorruptUpdateError(cause));
        return !cause;
      });
  let applied = 0;
  if (valid.length > 0) {
    const scratch = new Doc();
    try {
      const replay = () => {
        applyUpdate(scratch, encodeStateAsUpdate(doc));
        const liveVector = encodeStateVector(doc);
        for (const update of joined(valid)) applyUpdate(scratch, update);
        return encodeStateAsUpdate(scratch, liveVector);
      };
      const clean = steps ?? [replay()];
      doc.transact(() => {
        for (const update of clean) applyUpdate(doc, update, origin);
      }, origin);
      applied = valid.length;
    } catch (cause) {
      errors.push(
        new Error(`[y-solid] failed to integrate validated updates: ${toError(cause).message}`),
      );
    } finally {
      scratch.destroy();
    }
  }
  return { applied, complete: applied === valid.length, errors };
}
