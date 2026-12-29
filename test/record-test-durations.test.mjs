// AUTHORED-BY Claude Opus 5.5
import { describe, expect, it } from "vitest";
import { measure, record } from "../scripts/record-test-durations.mjs";

describe("record-test-durations", () => {
  it("reads a Vitest JSON report relative to the package", () => {
    const report = JSON.stringify({
      testResults: [{ name: "/repo/apps/suite/test/a.test.ts", startTime: 1000, endTime: 3500 }],
    });
    expect([...measure(report, "/repo/apps/suite")]).toEqual([["test/a.test.ts", 2.5]]);
  });

  it("reads the default reporter's per-file lines from a job log", () => {
    const log = [
      "2026-12-09T21:48:24.8869812Z \u001b[32m✓\u001b[39m test/agent-collections.test.ts \u001b[2m(\u001b[22m\u001b[2m19 tests\u001b[22m\u001b[2m)\u001b[22m\u001b[33m 11870\u001b[2mms\u001b[22m\u001b[39m",
      "2026-12-09T21:48:24.8870265Z    ✓ applies the collection policy for accounts 1211ms",
      "2026-12-09T21:48:24.8870265Z  ✓ test/drive/b.test.tsx (3 tests | 1 skipped) 40ms",
      "2026-12-09T21:48:24.8870265Z  ↓ test/c.test.ts (2 tests | 2 skipped)",
    ].join("\n");
    expect([...measure(log, "/repo")]).toEqual([
      ["test/agent-collections.test.ts", 11.87],
      ["test/drive/b.test.tsx", 0.04],
    ]);
  });

  it("takes the median, keeps unmeasured files and drops missing ones", () => {
    const current = { note: "n", files: { "test/kept.test.ts": 4, "test/gone.test.ts": 9 } };
    const runs = [
      new Map([["test/new.test.ts", 1]]),
      new Map([["test/new.test.ts", 5]]),
      new Map([["test/new.test.ts", 2.04]]),
    ];
    expect(record(current, runs, (path) => path !== "test/gone.test.ts")).toEqual({
      note: "n",
      files: { "test/kept.test.ts": 4, "test/new.test.ts": 2 },
    });
    expect(
      record({ files: {} }, [new Map([["t", 1]]), new Map([["t", 2]])], () => true).files,
    ).toEqual({ t: 1.5 });
  });
});
