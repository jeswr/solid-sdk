// AUTHORED-BY Claude Opus 5.5 (Brief 60-80e)
// AUTHORED-BY Codex GPT-6 (review fixes, round 2)
// Vitest reporter: one summary of what the environment did not allow and which tests it stopped.
import type { Reporter, SerializedError, TestModule, Vitest } from "vitest/node";
import {
  CAPABILITIES,
  type CapabilityProbe,
  describeMissing,
  environmentErrorIn,
  isPermissionDenial,
  MISSING_MARKER,
  SANDBOX_ENV,
} from "./capabilities.js";

export interface TestOutcome {
  readonly name: string;
  readonly state: "passed" | "failed" | "skipped" | "pending";
  readonly note?: string;
  readonly errors: readonly string[];
}

/**
 * The summary lines, or none when every capability was available and no failure looks like a
 * sandbox refusal. Tests are listed in three groups: not run in a sandboxed run, failed because
 * a declared capability is missing, and other failures that hit a listen/spawn refusal during
 * execution (an undeclared need, or a refusal the probe did not see, such as one executable).
 */
export function summarise(
  probe: CapabilityProbe | undefined,
  sandboxed: boolean,
  tests: readonly TestOutcome[],
  unhandled: readonly string[],
): string[] {
  const notRun = tests.filter((t) => t.state === "skipped" && t.note?.startsWith(MISSING_MARKER));
  const declared = tests.filter(
    (t) => t.state === "failed" && t.errors.some((e) => e.startsWith(MISSING_MARKER)),
  );
  const undeclared = tests.filter(
    (t) =>
      t.state === "failed" &&
      !declared.includes(t) &&
      t.errors.some((e) => environmentErrorIn(e) !== undefined),
  );
  const strayErrors = unhandled.filter((e) => environmentErrorIn(e) !== undefined);
  const missing = probe
    ? CAPABILITIES.map((c) => probe[c]).filter((status) => !status.available)
    : [];
  if (
    missing.length === 0 &&
    notRun.length + declared.length + undeclared.length + strayErrors.length === 0
  )
    return [];

  const lines = ["", "Environment capabilities (probed once for this run):"];
  if (!probe) lines.push("  not probed: the capability global setup did not run");
  else
    for (const c of CAPABILITIES)
      lines.push(`  ${c}: ${probe[c].available ? "available" : describeMissing(c, probe[c])}`);
  const nonPermissionFailure = missing.some((status) => !isPermissionDenial(status));
  if (nonPermissionFailure) lines.push("The capability probe failed for a non-permission reason.");
  const sandboxHint =
    !sandboxed && missing.length > 0 && !nonPermissionFailure
      ? ` (set ${SANDBOX_ENV}=1 to record them as not run)`
      : "";
  const list = (title: string, group: readonly TestOutcome[]) => {
    if (group.length === 0) return;
    lines.push(title);
    for (const t of group) lines.push(`  - ${t.name}`);
  };
  list(`${SANDBOX_ENV}=1: ${notRun.length} test(s) did NOT run:`, notRun);
  list(
    `${declared.length} test(s) FAILED because a capability they need is missing${sandboxHint}:`,
    declared,
  );
  list(
    `${undeclared.length} other failing test(s) hit a listen/spawn refusal during execution:`,
    undeclared,
  );
  if (strayErrors.length > 0) {
    lines.push(`${strayErrors.length} unhandled error(s) show a listen/spawn refusal:`);
    for (const e of strayErrors) lines.push(`  - ${e.split("\n")[0]}`);
  }
  if (sandboxed && notRun.length > 0)
    lines.push(
      "This run is marked sandboxed: the tests above are not verified here and must run elsewhere.",
    );
  return lines;
}

function outcomes(modules: ReadonlyArray<TestModule>): TestOutcome[] {
  const out: TestOutcome[] = [];
  for (const m of modules)
    for (const t of m.children.allTests()) {
      const r = t.result();
      out.push({
        name: `${m.moduleId.replace(`${m.project.config.root}/`, "")} > ${t.fullName}`,
        state: r.state,
        note: r.state === "skipped" ? r.note : undefined,
        errors: r.state === "failed" ? r.errors.map((e) => e.message ?? "") : [],
      });
    }
  return out;
}

export default class CapabilityReporter implements Reporter {
  private vitest: Vitest | undefined;

  onInit(vitest: Vitest): void {
    this.vitest = vitest;
  }

  onTestRunEnd(
    modules: ReadonlyArray<TestModule>,
    unhandledErrors: ReadonlyArray<SerializedError>,
  ): void {
    const vitest = this.vitest;
    if (!vitest) return;
    const probe = vitest.getRootProject().getProvidedContext().awpCapabilities as
      | CapabilityProbe
      | undefined;
    // The global setup already refused a malformed value; only the exact "1" marks the run.
    const sandboxed = process.env[SANDBOX_ENV] === "1";
    const lines = summarise(
      probe,
      sandboxed,
      outcomes(modules),
      unhandledErrors.map((e) => `${e.message ?? ""}`),
    );
    if (lines.length > 0) vitest.logger.log(lines.join("\n"));
  }
}
