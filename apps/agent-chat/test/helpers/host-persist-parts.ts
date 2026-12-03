// AUTHORED-BY Claude Fable 5.2
import { readdirSync } from "node:fs";
import { basename, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { partitionCounts, selectPart } from "./partition.js";

export const HOST_PERSIST_PARTS = 4;
/**
 * `it` and `it.each` registrations in host-persist-suite.ts, counting one per `describe.each`
 * case. Update it when a test is added or removed there: every part checks it, which proves
 * that all parts numbered the same registrations.
 */
export const HOST_PERSIST_REGISTRATIONS = 71;

const PART_FILE = /^host-persist-part-(\d+)\.test\.ts$/;

/**
 * Registers one part of the engine host persistence tests; see host-persist-suite.ts.
 * The part number comes from the calling file's name, host-persist-part-<n>.test.ts.
 */
export async function hostPersistPart(url: string): Promise<void> {
  const file = fileURLToPath(url);
  const number = Number(PART_FILE.exec(basename(file))?.[1]);
  selectPart(number - 1, HOST_PERSIST_PARTS);
  await import("./host-persist-suite.js");
  // Registered outside the partition, so every part runs these checks.
  it("is one of exactly the expected part files", () => {
    const found = readdirSync(dirname(file))
      .filter((name) => name.startsWith("host-persist-part-"))
      .sort();
    const expected = Array.from(
      { length: HOST_PERSIST_PARTS },
      (_, index) => `host-persist-part-${index + 1}.test.ts`,
    );
    expect(found).toEqual(expected);
  });
  // The count is read when the test runs: `describe` bodies register after this import.
  it("numbers every host persistence test", () => {
    expect(partitionCounts().seen).toBe(HOST_PERSIST_REGISTRATIONS);
  });
}
