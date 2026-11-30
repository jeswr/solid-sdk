// AUTHORED-BY Claude Opus 5.5 (Brief 60-80e)
// Test-only helper shared by the package tests; excluded from the build (tsconfig.build.json).
import { inject } from "vitest";
import {
  type Capability,
  type CapabilityProbe,
  describeMissing,
  isPermissionDenial,
  probeCapabilities,
  SANDBOX_ENV,
  sandboxedRun,
} from "./capabilities.js";

let fallback: Promise<CapabilityProbe> | undefined;

/**
 * The run's probe result from the global setup. A config without that setup (an ad hoc
 * `--config`) probes once in this worker instead, so the guard never assumes a capability.
 */
async function currentProbe(): Promise<CapabilityProbe> {
  const provided = inject("awpCapabilities");
  if (provided) return provided;
  fallback ??= probeCapabilities();
  return fallback;
}

/**
 * Whether every listed capability is available. For a `beforeAll` that would otherwise start
 * a listener or a child: it returns early instead, and the tests' `needs()` reports why.
 * It never decides a test outcome on its own.
 */
export async function available(...capabilities: Capability[]): Promise<boolean> {
  const probe = await currentProbe();
  return capabilities.every((c) => probe[c].available);
}

interface SkippableContext {
  skip(note?: string): never;
}

const WHAT: Record<Capability, string> = {
  listen: "a listening socket on 127.0.0.1",
  spawn: "a child process",
};

/**
 * Declare the capabilities a test needs: `beforeEach(needs("listen"))`, or
 * `await needs("spawn")(ctx)` at the top of a single test.
 *
 * A missing capability fails the test with the probe's reason. Only when the operator sets
 * `AWP_TEST_SANDBOXED=1` and every missing capability was refused with EPERM or EACCES is the
 * test recorded as not run instead; the capability reporter then lists it in the run summary.
 * Any other probe failure (a timeout, a child that exits nonzero) still fails. It is never
 * skipped silently.
 */
export function needs(...capabilities: Capability[]): (ctx: SkippableContext) => Promise<void> {
  return async (ctx) => {
    const probe = await currentProbe();
    const missing = capabilities.filter((c) => !probe[c].available);
    if (missing.length === 0) return;
    const reason = missing.map((c) => describeMissing(c, probe[c])).join("; ");
    const denied = missing.every((c) => isPermissionDenial(probe[c]));
    const sandboxed = sandboxedRun();
    if (sandboxed && denied) ctx.skip(`${reason} [${SANDBOX_ENV}=1: not run]`);
    const err = new Error(
      `${reason}. This test needs ${missing.map((c) => WHAT[c]).join(" and ")}. ` +
        (denied
          ? `Run it where that is allowed, or set ${SANDBOX_ENV}=1 to record it as not run ` +
            "(the run summary lists every test that did not run)."
          : `The probe failure is not a permission denial (EPERM or EACCES), so it fails even with ${SANDBOX_ENV}=1${sandboxed ? " (set for this run)" : ""}.`),
    );
    err.stack = `${err.name}: ${err.message}`;
    throw err;
  };
}
