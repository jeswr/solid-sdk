// AUTHORED-BY Claude Opus 5.5 (moved unchanged from confinement.test.ts)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-03-c)
// The whole-matrix confinement check (brief 31 C1 to C5). It runs every scenario
// configuration end to end, so the scenarios are split across several test files
// (confinement-part-*.test.ts) that Vitest runs in parallel and CI can shard.
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { readdirSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { expect } from "vitest";
import {
  addedRules,
  addedSegmentDifferences,
  confinementDifferences,
  patchDifferences,
} from "../../src/engine/confinement.js";
import { loadCase } from "../../src/engine/load.js";
import { matrixExtended, matrixPrerequisite, matrixWorld } from "../../src/engine/matrix.js";
import { runScenario } from "../../src/engine/run.js";
import type { Scenario } from "../../src/engine/schema.js";
import { alternativeWireId, configurationById } from "../../src/profile/configurations.js";
import type { LayerId } from "../../src/suites/registry.js";
import type { TraceFile } from "../../src/trace/types.js";

const root = join(import.meta.dirname, "../..");
type Entry = Scenario["configurations"][number];

export const CONFINEMENT_PARTS = 8;

/** Every scenario file, sorted. */
export function scenarioFiles(): string[] {
  return readdirSync(join(root, "scenarios"))
    .filter((file) => file.endsWith(".json"))
    .sort();
}

/** Every (scenario file, configuration) cell of the matrix, in file then declaration order. */
export function matrixCells(): { file: string; configuration: string }[] {
  return scenarioFiles().flatMap((file) =>
    loadCase(root, file.slice(0, -5)).scenario.configurations.map(({ id }) => ({
      file,
      configuration: id,
    })),
  );
}

/** Part `part` (0-based) of `parts`: every `parts`-th cell, so one scenario's many
 * configurations (mortgage-main has most) spread across the parts. */
export function confinementPart(part: number, parts = CONFINEMENT_PARTS) {
  return matrixCells().filter((_, index) => index % parts === part);
}

/** Confine the given matrix cells; returns how many were tested. */
export async function confineCells(
  cells: readonly { file: string; configuration: string }[],
): Promise<number> {
  let tested = 0;
  for (const file of [...new Set(cells.map((cell) => cell.file))]) {
    const selected = new Set(
      cells.filter((cell) => cell.file === file).map((cell) => cell.configuration),
    );
    const { profile, scenario } = loadCase(root, file.slice(0, -5));
    const baseline = (await runScenario(profile, scenario))[0]?.trace;
    expect(baseline, `${scenario.title}: the baseline must run`).toBeDefined();
    const mains = new Map<string, TraceFile | undefined>();
    const main = async (entry: Entry) => {
      if (!mains.has(entry.id))
        mains.set(
          entry.id,
          (await runScenario(profile, scenario, { configuration: entry.id })).find(
            (result) => result.path === "main",
          )?.trace,
        );
      return mains.get(entry.id);
    };
    for (const entry of scenario.configurations) {
      if (!selected.has(entry.id)) continue;
      // Design 26 §2 requires honest not-run cells when a mechanism is unresolved.
      if (configurationById(alternativeWireId(entry.id))?.status === "unresolved") {
        const changed = (await runScenario(profile, scenario, { configuration: entry.id })).find(
          (result) => result.path === "main",
        );
        expect(changed?.trace).toBeUndefined();
        expect(changed?.blocked).toMatch(
          /no executable runtime configuration|registered suite constraint/,
        );
        continue;
      }
      const patched = patchDifferences(scenario, entry, profile);
      expect(patched, `${scenario.title}, ${entry.id} (C3):\n${patched.join("\n")}`).toEqual([]);
      const trace = await main(entry);
      if (!baseline || !trace) throw new Error(`${entry.id}: missing real configuration trace`);
      // With a prerequisite the comparison is that configuration's own main run; with
      // `extends`, the extended configuration's main run (brief 31 §2.9).
      const prerequisite = matrixExtended(scenario, entry) ?? matrixPrerequisite(scenario, entry);
      const reference = prerequisite ? await main(prerequisite) : baseline;
      if (!reference) throw new Error(`${entry.id}: the prerequisite must run`);
      const layer = Object.keys(entry.change)[0] as LayerId;
      const differences = confinementDifferences(
        reference,
        trace,
        layer,
        addedRules(scenario, entry),
      );
      expect(differences, `${scenario.title}, ${layer}:\n${differences.join("\n")}`).toEqual([]);
      const added = addedSegmentDifferences(trace, entry, matrixWorld(scenario, entry).parties);
      expect(added, `${scenario.title}, ${entry.id} (C2, C5):\n${added.join("\n")}`).toEqual([]);
      tested++;
    }
  }
  return tested;
}
