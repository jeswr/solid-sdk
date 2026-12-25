// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { runCommand } from "./helpers/run-command.mjs";

function report(name, data) {
  const cwd = mkdtempSync(join(tmpdir(), "delivery-"));
  try {
    if (data) writeFileSync(join(cwd, "results.json"), JSON.stringify(data));
    const script = fileURLToPath(new URL("../scripts/delivery-report.mjs", import.meta.url));
    const summary = join(cwd, "summary.md");
    const { status } = runCommand(process.execPath, [script, name, "results.json", summary], {
      cwd,
    });
    const json = readFileSync(join(cwd, `artifacts/delivery/${name}.json`), "utf8");
    expect(json).not.toContain("private-data");
    return { status, summary: readFileSync(summary, "utf8"), ...JSON.parse(json) };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

function browser(...tests) {
  return {
    suites: [
      {
        specs: [],
        suites: [
          {
            specs: tests.map((test, i) => ({
              title: `scenario ${i}`,
              file: "accounts.spec.ts",
              line: 20 + i,
              tests: [{ projectName: "1280-dark", ...test }],
            })),
          },
        ],
      },
    ],
    errors: [],
  };
}
const passed = { status: "expected", results: [{ status: "passed", stdout: ["private-data"] }] };
const skipped = {
  status: "skipped",
  results: [{ status: "skipped" }],
  annotations: [{ type: "fixme" }],
};

it("records nested Playwright cases, fixmes and dynamic skips without raw login material", () => {
  const data = browser(passed, skipped, {
    ...skipped,
    annotations: [{ type: "skip", description: "requires desktop" }],
  });
  const result = report("shell-css-1280-dark", data);
  expect(result).toMatchObject({ status: 0, executed: 1, failed: 0, skipped: 2 });
  expect(result.summary).toContain("1280-dark");
  expect(result.summary).toContain("accounts.spec.ts:21");
  expect(result.summary).toContain("fixme");
  expect(result.summary).toContain("requires desktop");
  expect(result.summary).not.toContain("private-data");
});

it("rejects a partially skipped PR smoke set", () => {
  for (const name of ["suite-live", "suite-live-phone", "suite-live-acp"])
    expect(report(name, browser(passed, skipped))).toMatchObject({
      status: 1,
      executed: 1,
      skipped: 1,
    });
});

it("lets an app's own spec skip a scenario for another size of screen", () => {
  const inFile = (file, type = "skip") => {
    const data = browser(passed, { ...skipped, annotations: [{ type }] });
    for (const spec of data.suites[0].suites[0].specs) spec.file = file;
    return report("suite-smoke", data);
  };
  expect(inFile("drive/drive.spec.ts")).toMatchObject({ status: 0, executed: 1, skipped: 1 });
  expect(inFile("groups.spec.ts").status).toBe(1);
  expect(inFile("drive/drive.spec.ts", "fixme").status).toBe(1);
});

it("records failed runs, interruptions and retries as failures", () => {
  const data = browser(
    passed,
    skipped,
    { status: "unexpected", results: [{ status: "timedOut" }] },
    { status: "unexpected", results: [{ status: "interrupted" }] },
    { status: "flaky", results: [{ status: "failed" }, { status: "passed" }] },
  );
  const result = report("suite-smoke", data);
  expect(result).toMatchObject({ status: 1, executed: 4, failed: 3, skipped: 1 });
  expect(result.summary).toContain("scenario 2");
  expect(result.summary).toContain("flaky");
});

it("lists a known gap apart from passes, and fails when the gap is gone", () => {
  const annotations = [{ type: "fail", description: "WAC only" }];
  const gap = { status: "expected", results: [{ status: "failed" }], annotations };
  const result = report("suite-live-acp", browser(passed, gap));
  expect(result).toMatchObject({ status: 0, executed: 2, failed: 0 });
  expect(result.summary).toContain("WAC only");
  const closed = { status: "unexpected", results: [{ status: "passed" }], annotations };
  expect(report("suite-live-acp", browser(passed, closed))).toMatchObject({ status: 1, failed: 1 });
});

it("rejects missing evidence, global setup errors and wholly skipped runs", () => {
  for (const data of [
    undefined,
    browser(),
    browser(skipped),
    { ...browser(passed), errors: [{ message: "private-data" }] },
  ])
    expect(report("suite-smoke", data).status).toBe(1);
});

function vitest(assertionResults) {
  return { success: true, testResults: [{ assertionResults, message: "private-data" }] };
}
it("requires the Redis prerequisite and live cases, failing even a successful but skipped report", () => {
  const prerequisite = { fullName: "redis-server is installed", status: "passed" };
  const live = Array.from({ length: 11 }, (_, i) => ({
    fullName: `real redis-server test ${i}`,
    status: "passed",
  }));
  const complete = [prerequisite, ...live];
  expect(report("relay-redis", vitest(complete))).toMatchObject({ status: 0, executed: 12 });
  for (const tests of [
    [prerequisite],
    live,
    [...complete, { fullName: "case", status: "skipped" }],
  ])
    expect(report("relay-redis", vitest(tests)).status).toBe(1);
});

it("preserves failed assertions and enforces the separate Tasks and push suites", () => {
  for (const [name, count] of [
    ["tasks-css", 2],
    ["relay-e2e", 10],
  ]) {
    const tests = Array.from({ length: count }, (_, i) => ({
      fullName: `case ${i}`,
      status: "passed",
    }));
    expect(report(name, vitest(tests))).toMatchObject({ status: 0, executed: count });
    tests[1].status = "failed";
    expect(report(name, vitest(tests))).toMatchObject({ status: 1, failed: 1 });
    tests[1].status = "skipped";
    expect(report(name, vitest(tests))).toMatchObject({ status: 1, skipped: 1 });
  }
});
