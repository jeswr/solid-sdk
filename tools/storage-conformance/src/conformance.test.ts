// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { expect, test } from "vitest";
import { storageCases } from "./cases.js";
import { runTarget } from "./harness.js";
import { casesFor } from "./sparq-cases.js";
import { selectTargets } from "./targets/index.js";

// Pinned sparq 0.1.8 (like 0.1.6) cannot complete discovery. Explicit TARGET runs still fail closed.
for (const target of selectTargets(process.env.TARGET ?? "memory")) {
  // sparq-lws needs $SPARQ_LWS_BIN; without it the test is visibly skipped, never passed.
  test.skipIf(Boolean(target.unavailable?.()))(
    `storage conformance: ${target.name}`,
    async () => {
      const report = await runTarget(target, casesFor(target.name));
      expect(report.results.filter((row) => row.status === "fail")).toEqual([]);
      expect(
        report.results.filter(
          (row) => row.test.startsWith("SC-") && !row.test.includes(":absence:"),
        ).length,
      ).toBe(storageCases.length);
    },
    target.name === "css" ? 600_000 : 120_000,
  );
}
