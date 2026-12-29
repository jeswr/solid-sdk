// AUTHORED-BY Codex GPT-6.1-Sol
import { applyUpdate, Doc, encodeStateAsUpdate, equalSnapshots, snapshot } from "yjs";

/** Whether two updates are the same bytes, which is much quicker to see than what they do. */
export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return false;
  return true;
}

/** Acknowledgement must cover clocks, deletions and still-unintegrated structs. */
export function coversUpdates(confirmed: Uint8Array, updates: readonly Uint8Array[]) {
  const probe = new Doc();
  try {
    applyUpdate(probe, confirmed);
    const settled = () => probe.store.pendingStructs === null && probe.store.pendingDs === null;
    if (settled()) {
      // Yjs reports exactly the updates that add or delete something, so there is no need to
      // write a long document out twice and compare.
      let changed = false;
      probe.on("update", () => {
        changed = true;
      });
      for (const update of updates) applyUpdate(probe, update);
      return !changed && settled();
    }
    const durable = snapshot(probe);
    const baseline = encodeStateAsUpdate(probe);
    for (const update of updates) applyUpdate(probe, update);
    if (!equalSnapshots(durable, snapshot(probe))) return false;
    const merged = encodeStateAsUpdate(probe);
    return (
      merged.length === baseline.length && merged.every((byte, index) => byte === baseline[index])
    );
  } finally {
    probe.destroy();
  }
}
