// AUTHORED-BY Codex GPT-6.1-Sol
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
    maxWorkers: 2,
    // The integrated agent-reference engine verifies and materialises RDF on every hop;
    // CI runners under the parallel Turbo gate run these flows about twice as slowly as a
    // workstation. A hang still fails, at this budget instead of the 5 s default.
    // Gate runners also vary by about 1.5 times between runs (30 Nov 2026: every app, engine or
    // not, ran 1.4 to 1.5 times slower than the previous main gate), so the default and the
    // pilot tests' own limits keep about three times the slowest observed duration.
    testTimeout: 90_000,
    hookTimeout: 90_000,
    // Probes once whether this process may listen on 127.0.0.1 and spawn a child. Tests that
    // need either declare it with `needs()` (src/test-support/requires.ts) and fail with the
    // probe's reason when it is missing; AWP_TEST_SANDBOXED=1 records them as not run instead.
    // The capability reporter prints one summary of what the environment did not allow.
    globalSetup: ["./src/test-support/capability-setup.ts"],
    reporters: ["default", "./src/test-support/capability-reporter.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/**/*.test.ts", "src/**/test-support/**"],
      reporter: ["text-summary", "json-summary"],
    },
  },
});
