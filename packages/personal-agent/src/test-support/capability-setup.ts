// AUTHORED-BY Claude Opus 5.5 (Brief 60-80e)
// Vitest global setup: probes listen and spawn once per run and provides the result to workers.
import type { TestProject } from "vitest/node";
import { probeCapabilities, sandboxedRun } from "./capabilities.js";

export default async function setup(project: TestProject): Promise<void> {
  sandboxedRun(); // refuses a malformed AWP_TEST_SANDBOXED before any test runs
  project.provide("awpCapabilities", await probeCapabilities());
}
