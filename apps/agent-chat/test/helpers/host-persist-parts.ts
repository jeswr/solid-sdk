// AUTHORED-BY Claude Fable 5.2
import { expect, it } from "vitest";
import { partitionCounts, selectPart } from "./partition.js";

export const HOST_PERSIST_PARTS = 4;

/** Registers part `index` of the engine host persistence tests; see host-persist-suite.ts. */
export async function hostPersistPart(index: number): Promise<void> {
  selectPart(index, HOST_PERSIST_PARTS);
  await import("./host-persist-suite.js");
  // Registered outside the partition, so every part reports that its share is not empty.
  // The counts are read when the test runs: `describe` bodies register after this import.
  it("keeps its share of the host persistence tests", () => {
    const { seen, kept } = partitionCounts();
    expect(seen).toBeGreaterThanOrEqual(HOST_PERSIST_PARTS);
    expect(kept).toBe(Math.floor((seen - index + HOST_PERSIST_PARTS - 1) / HOST_PERSIST_PARTS));
  });
}
