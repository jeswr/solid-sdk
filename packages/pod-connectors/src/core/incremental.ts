// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import type { DatasetCore, Quad } from "@rdfjs/types";
import { Store } from "n3";

/** Copy without mutating adapter input or a host-owned read cache. */
export function copyDataset(dataset?: DatasetCore): Store {
  const result = new Store();
  if (dataset) for (const quad of dataset) result.add(quad);
  return result;
}

/** An incoming subject replaces its old description; absent subjects survive incremental pages.
 * Adapters must use deterministic subjects and linked-node identifiers (no anonymous item IDs).
 * schema:identifier is descriptive metadata and need not uniquely identify a subject.
 */
export function mergeItems(existing: DatasetCore | undefined, incoming: DatasetCore): Store {
  const described = new Map<string, Quad[]>();
  for (const quad of incoming)
    if (quad.subject.termType === "NamedNode") {
      const known = described.get(quad.subject.value);
      if (known) known.push(quad);
      else described.set(quad.subject.value, [quad]);
    }
  // Build a new store in the stored order: deleting from a large one costs time in proportion
  // to its size, each time.
  const result = new Store();
  for (const quad of existing ?? []) {
    // The first statement about a replaced subject makes way for all of its new ones.
    const replacement =
      quad.subject.termType === "NamedNode" ? described.get(quad.subject.value) : undefined;
    for (const kept of replacement?.splice(0) ?? [quad]) result.add(kept);
  }
  for (const quad of incoming) result.add(quad);
  return result;
}
