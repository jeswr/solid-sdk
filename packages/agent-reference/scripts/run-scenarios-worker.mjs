#!/usr/bin/env node
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { readFileSync } from "fs";
// AUTHORED-BY Claude Opus 5.5
// A child process for scripts/run-scenarios.mjs: runs one scenario configuration per
// request and sends the paths back. Each child has its own adapter registry and proof
// cache handle, exactly as the single-process run builds them.
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { fileURLToPath } from "url";
import { availableAdapters } from "../dist/derive/adapters/index.js";
import { ProofCache } from "../dist/derive/cache.js";
import { loadCase } from "../dist/engine/load.js";
import { readExpectedOutline } from "../dist/engine/outline.js";
import { runScenario } from "../dist/engine/run.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const registry = await availableAdapters();
const cases = new Map();
process.on("message", async ({ job, scenario: id, configuration, options }) => {
  try {
    if (!cases.has(id)) cases.set(id, loadCase(root, id));
    const { profile, scenario } = cases.get(id);
    const paths = await runScenario(profile, scenario, {
      ...options,
      configuration,
      expectedOutline: (scenario, path, configuration) =>
        readExpectedOutline(scenario, path, configuration, (file) =>
          readFileSync(join(root, file), "utf8"),
        ),
      registry,
      proofCache: new ProofCache(join(root, "proofs")),
    });
    process.send({ job, paths });
  } catch (error) {
    process.send({
      job,
      error: error instanceof Error ? (error.stack ?? error.message) : String(error),
    });
  }
});
process.send({ ready: true });
