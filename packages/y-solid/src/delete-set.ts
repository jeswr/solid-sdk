// AUTHORED-BY Claude Opus 5.5
/**
 * Delete-set bookkeeping for live-mode log writes. `encodeStateAsUpdate(doc, vector)` always
 * carries the document's whole delete set, so a client that flushes repeatedly while live would
 * write it again and again. These helpers rebuild such an update with only the deletions this
 * session has not written yet. Every rebuilt update is self-checked; on any mismatch the caller
 * gets the full update back, so the optimisation can only save bytes, never lose a deletion.
 */

import * as encoding from "lib0/encoding";
import { createDeleteSetFromStructStore, type Doc, encodeStateAsUpdate } from "yjs";
import { isDecodableUpdate } from "./apply.js";

/** Deleted ranges per client: sorted, merged `[clock, len]` pairs. */
export type Deletions = Map<number, [number, number][]>;

/** The document's current deletions, as Yjs would encode them. */
export function currentDeletions(doc: Doc): Deletions {
  const ds = createDeleteSetFromStructStore(doc.store) as unknown as {
    clients: Map<number, { clock: number; len: number }[]>;
  };
  const out: Deletions = new Map();
  for (const [client, items] of ds.clients) {
    out.set(
      client,
      items.map((item) => [item.clock, item.len]),
    );
  }
  return out;
}

/** `ranges` minus `written`, both sorted and non-overlapping. */
function subtract(ranges: [number, number][], written: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  let w = 0;
  for (const [clock, len] of ranges) {
    let start = clock;
    const end = clock + len;
    while (
      w < written.length &&
      (written[w] as [number, number])[0] + (written[w] as [number, number])[1] <= start
    )
      w++;
    let k = w;
    while (start < end && k < written.length) {
      const [wc, wl] = written[k] as [number, number];
      if (wc >= end) break;
      if (wc > start) out.push([start, wc - start]);
      start = Math.max(start, wc + wl);
      k++;
    }
    if (start < end) out.push([start, end - start]);
  }
  return out;
}

/** Deletions in `current` that are not in `written`. */
export function newDeletions(current: Deletions, written: Deletions): Deletions {
  const out: Deletions = new Map();
  for (const [client, ranges] of current) {
    const rest = subtract(ranges, written.get(client) ?? []);
    if (rest.length > 0) out.set(client, rest);
  }
  return out;
}

/** Encode deletions as a Yjs v1 delete-set section (clients in descending order, as Yjs does). */
function encodeDeletions(deletions: Deletions): Uint8Array {
  const encoder = encoding.createEncoder();
  const clients = [...deletions.entries()].sort((a, b) => b[0] - a[0]);
  encoding.writeVarUint(encoder, clients.length);
  for (const [client, ranges] of clients) {
    encoding.writeVarUint(encoder, client);
    encoding.writeVarUint(encoder, ranges.length);
    for (const [clock, len] of ranges) {
      encoding.writeVarUint(encoder, clock);
      encoding.writeVarUint(encoder, len);
    }
  }
  return encoding.toUint8Array(encoder);
}

function endsWith(bytes: Uint8Array, suffix: Uint8Array): boolean {
  if (suffix.byteLength > bytes.byteLength) return false;
  const offset = bytes.byteLength - suffix.byteLength;
  return suffix.every((byte, index) => bytes[offset + index] === byte);
}

/**
 * The update from `vector` to the current state, carrying only deletions not in `written`.
 * Returns `undefined` when there is nothing new (no structs beyond `vector`, no new deletions).
 */
export function diffSince(
  doc: Doc,
  vector: Uint8Array,
  written: Deletions,
  hasNewStructs: boolean,
): { update: Uint8Array; deletions: Deletions } | undefined {
  const deletions = currentDeletions(doc);
  const fresh = newDeletions(deletions, written);
  if (!hasNewStructs && fresh.size === 0) return undefined;
  const full = encodeStateAsUpdate(doc, vector);
  // Pending structs or deletions are merged into the encoded update, so its delete-set section
  // is no longer the store's: never trim then, whatever the bytes look like.
  if (doc.store.pendingStructs !== null || doc.store.pendingDs !== null) {
    return { update: full, deletions };
  }
  const fullSection = encodeDeletions(deletions);
  // A v1 update is the struct section followed by the delete-set section. Swap in the trimmed
  // section only when the full update ends with exactly the section Yjs would have written
  // (pending structs or a format change make it differ), and the result still decodes.
  if (endsWith(full, fullSection)) {
    const structs = full.subarray(0, full.byteLength - fullSection.byteLength);
    const section = encodeDeletions(fresh);
    const trimmed = new Uint8Array(structs.byteLength + section.byteLength);
    trimmed.set(structs, 0);
    trimmed.set(section, structs.byteLength);
    if (isDecodableUpdate(trimmed)) return { update: trimmed, deletions };
  }
  return { update: full, deletions };
}
