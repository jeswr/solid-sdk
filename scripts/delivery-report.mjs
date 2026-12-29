// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// The raw reporters can include login exchanges, payloads and stdout. Keep only test
// locations, titles, outcomes and skip annotations in the public summary and artifact.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { SMOKE } from "./gate-plan.mjs";

const [name, file, summaryFile] = process.argv.slice(2);
const cases = [];
const errors = [];
let requiredSkips = 0;

function collectBrowser(suites) {
  for (const suite of suites) {
    for (const spec of suite.specs) {
      for (const test of spec.tests) {
        const title = `[${test.projectName}] ${spec.file}:${spec.line} ${spec.title}`;
        const result = test.results.at(-1);
        const skip = test.annotations?.find(({ type }) => type === "skip" || type === "fixme");
        const gap = test.annotations?.find(({ type }) => type === "fail");
        if (test.status === "skipped" && !test.results.some((r) => r.status !== "skipped")) {
          // The app specs beside the smoke files hold scenarios for one size of screen only,
          // which say so with test.skip. A scenario parked with test.fixme never runs.
          if (
            name !== "suite-smoke" ||
            SMOKE.includes(`e2e/${spec.file}`) ||
            skip?.type === "fixme"
          )
            requiredSkips++;
          cases.push({
            title,
            status: "skipped",
            reason: skip?.description || skip?.type || "not run",
          });
        } else if (
          test.status === "expected" &&
          test.results.length === 1 &&
          result.status === "passed"
        ) {
          cases.push({ title, status: "passed" });
        } else if (
          // Playwright expects these to fail, and reports one that passes as unexpected.
          test.status === "expected" &&
          test.results.length === 1 &&
          gap
        ) {
          cases.push({ title, status: "known gap", reason: gap.description });
        } else {
          cases.push({
            title,
            status: "failed",
            reason: test.results.length > 1 ? "flaky or retried" : result?.status,
          });
        }
      }
    }
    collectBrowser(suite.suites ?? []);
  }
}

// Minimum case counts guard against filtering the required live cases away.
// The Redis prerequisite alone is insufficient even when the binary exists.
const required = new Map([
  ["relay-redis", 12],
  ["relay-e2e", 10],
  ["tasks-css", 2],
]);
function collectVitest(report) {
  for (const suite of report.testResults) {
    for (const { fullName, status } of suite.assertionResults) {
      cases.push({
        title: fullName,
        status: ["skipped", "pending", "todo"].includes(status) ? "skipped" : status,
      });
    }
  }
  if (!report.success) errors.push("Vitest reported failure");
  if (cases.length < required.get(name) || cases.some((test) => test.status !== "passed"))
    errors.push(`Expected at least ${required.get(name)} cases and no skipped or failed tests`);
  if (
    name === "relay-redis" &&
    (!cases.some(({ title }) => title === "redis-server is installed") ||
      cases.filter(({ title }) => title.startsWith("real redis-server ")).length < 11)
  )
    errors.push("Missing required Redis prerequisite or live contract");
}

try {
  const report = JSON.parse(readFileSync(file, "utf8"));
  if (required.has(name)) collectVitest(report);
  else {
    collectBrowser(report.suites);
    if (report.errors.length) errors.push(`${report.errors.length} Playwright runner errors`);
  }
} catch {
  errors.push("Missing or unreadable test report");
}

const skipped = cases.filter(({ status }) => status === "skipped").length;
const executed = cases.length - skipped;
const gaps = cases.filter(({ status }) => status === "known gap").length;
const failed = executed - gaps - cases.filter(({ status }) => status === "passed").length;
if (!executed) errors.push("No tests executed");
if (requiredSkips && /-(smoke|live.*)$/.test(name)) errors.push("These scenarios must all run");
const output = { name, executed, failed, skipped, errors, cases };
mkdirSync("artifacts/delivery", { recursive: true });
writeFileSync(`artifacts/delivery/${name}.json`, `${JSON.stringify(output, null, 2)}\n`);
const summary = [
  `### ${name}`,
  `${executed} executed, ${failed} failed, ${skipped} skipped${gaps ? `, ${gaps} known gaps` : ""}`,
  ...errors,
  "",
  ...cases
    .filter(({ status }) => status !== "passed")
    .map(({ title, status, reason }) =>
      `    ${status} ${title} ${reason ?? ""}`.replace(/[\r\n]/g, " "),
    ),
  "",
].join("\n");
if (summaryFile) appendFileSync(summaryFile, summary);
console.log(summary);
if (failed || errors.length) process.exitCode = 1;
