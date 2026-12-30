// AUTHORED-BY Claude Opus 5.5 (moved unchanged from configuration-matrix.test.ts)
// AUTHORED-BY Codex GPT-6
// Running mortgage-main under each of its configurations takes many minutes in all, so the
// configurations are split across several test files (configuration-matrix-part-*.test.ts)
// that Vitest runs in parallel and CI can shard.
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { expect } from "vitest";
import { loadCase } from "../../src/engine/load.js";
import { matrixPrerequisite, matrixWorld } from "../../src/engine/matrix.js";
import { runScenario } from "../../src/engine/run.js";
import { scenarioSchema } from "../../src/engine/schema.js";
import { alternativeWireId, configurationById } from "../../src/profile/configurations.js";
import { BASELINE } from "../../src/suites/baseline.js";
import { withoutExactTerms } from "./chat.js";

const root = join(import.meta.dirname, "../..");

export const CONFIGURATION_MATRIX_PARTS = 4;

export const mortgage = loadCase(root, "mortgage-main");

/** Every mortgage-main configuration id, in declaration order. */
export function mortgageConfigurations(): string[] {
  return mortgage.scenario.configurations.map(({ id }) => id);
}

/** Part `part` (0-based) of `parts`: every `parts`-th configuration. */
export function configurationPart(part: number, parts = CONFIGURATION_MATRIX_PARTS): string[] {
  return mortgageConfigurations().filter((_, index) => index % parts === part);
}

/** Runs scoped branches and the declared layer change in one configuration. */
export async function checkConfiguration(configuration: string): Promise<void> {
  const { profile, scenario } = mortgage;
  const entry = scenario.configurations.find(({ id }) => id === configuration);
  if (!entry) throw new Error("Missing matrix entry");
  const paths = await runScenario(profile, scenario, { configuration });
  expect(paths.every((path) => path.configuration === entry.id)).toBe(true);
  expect(paths.map((result) => result.path)).toEqual([
    "main",
    ...scenarioSchema
      .parse(matrixWorld(scenario, entry))
      .branches.filter(
        (branch) => !("onlyUnder" in branch) || !branch.onlyUnder || branch.onlyUnder === entry.id,
      )
      .map((branch) => branch.id),
  ]);
  if (configurationById(alternativeWireId(entry.id))?.status === "unresolved") {
    for (const path of paths) {
      expect(path.trace).toBeUndefined();
      expect(path.blocked).toMatch(
        /no executable runtime configuration|registered suite constraint/,
      );
    }
    return;
  }
  const header = paths[0]?.trace?.configuration;
  expect(header?.id).toBe(entry.id);
  for (const event of paths[0]?.trace?.events ?? []) {
    expect(event.caption).not.toMatch(/https?:\/\/|urn:/);
    expect(event.rule?.text ?? "").not.toMatch(/https?:\/\/|urn:/);
    // Exact text under principal review keeps its bytes (brief 31 §2.4): the drafted email
    // and the exact action parameters an approval binds to are shown as they are.
    const reviewed =
      event.part === "core" &&
      event.caption === "Agent-written plain text for exact principal review.";
    const chat = reviewed ? "" : withoutExactTerms(event.chat?.text).split(" Parameters: ")[0];
    expect(chat).not.toMatch(/https?:\/\/|urn:/);
  }
  expect(Object.keys(header?.layers ?? {})).toEqual(Object.keys(BASELINE.layers));
  expect(
    Object.keys(BASELINE.layers).filter(
      (layer) =>
        header?.layers[layer as keyof typeof BASELINE.layers] !==
        BASELINE.layers[layer as keyof typeof BASELINE.layers],
    ),
  ).toEqual(
    // With `requires`, the prerequisite's layer change is part of the cell (brief 31 item 4).
    Object.keys(BASELINE.layers).filter(
      (layer) =>
        layer in entry.change || layer in (matrixPrerequisite(scenario, entry)?.change ?? {}),
    ),
  );
}
