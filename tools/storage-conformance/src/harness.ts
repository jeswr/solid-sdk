// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { isDeepStrictEqual } from "node:util";
import { CapabilitiesError, capabilities, type Features } from "@jeswr/storage-capabilities";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import { facilityPresent } from "./facilities.js";
import type {
  ConformanceCase,
  ConformanceTarget,
  FeatureName,
  ReportRow,
  RunningTarget,
  TargetFacility,
  TargetReport,
} from "./types.js";

/**
 * A known, named gap (for example an SDK surface a sparq ask needs that does not exist yet).
 * The harness reports its stable reason instead of the generic `assertion-failed`.
 */
export class ConformanceGap extends Error {
  readonly reason: string;
  constructor(reason: string) {
    if (!/^[a-z][a-z0-9-]*:[a-z0-9-]+$/.test(reason)) throw new TypeError("Invalid gap reason");
    super(reason);
    this.reason = reason;
  }
}

/** Compare independent target claims with discovery; evidence strings are diagnostics only. */
export function compareClaims(claims: Partial<Features>, features: Features): ReportRow[] {
  return (Object.keys(claims) as (keyof Features)[]).sort().map((key) => {
    const expected = claims[key];
    const actual = features[key];
    const matches =
      typeof expected === "string" || typeof actual === "string"
        ? expected === actual
        : expected !== undefined &&
          expected.state === actual.state &&
          isDeepStrictEqual(expected.detail, actual.detail);
    return {
      test: `claims:${key}`,
      status: matches ? "pass" : "fail",
      feature: key === "protocol" ? null : key,
      reason: matches ? null : `claims-mismatch:${key}`,
    };
  });
}

/** Apply ADR-009 D3. Absence checks fail closed on missing probes and unexpected errors. */
export async function evaluateCase(
  scenario: ConformanceCase,
  target: RunningTarget,
  features: Features,
): Promise<ReportRow[]> {
  const protocol = target.storage.protocol;
  if (scenario.appliesTo && !scenario.appliesTo.includes(protocol)) {
    // An ask defined for another protocol: never a failure, and never run.
    return [
      {
        test: scenario.id,
        status: "skip",
        feature: scenario.requires[0] ?? null,
        reason: `not-applicable:${protocol}`,
      },
    ];
  }
  const rows: ReportRow[] = [];
  const absentFacilities: TargetFacility[] = [];
  for (const facility of new Set(scenario.needs ?? [])) {
    let reason: string | null = null;
    try {
      if (await facilityPresent(facility, target)) {
        // A declared facility is used by the scenario; an undeclared one is a hidden facility.
        if (!isDeclared(facility, target)) reason = `facility-undeclared:${facility}`;
        else continue;
      }
    } catch {
      reason = `absence-check-failed:${facility}`;
    }
    absentFacilities.push(facility);
    rows.push({
      test: `${scenario.id}:absence:${facility}`,
      status: reason ? "fail" : "pass",
      feature: facility,
      reason,
    });
  }
  const missing = [...new Set(scenario.requires)].filter(
    (key) => features[key].state !== "available",
  );
  if (missing.length || absentFacilities.length) {
    for (const feature of missing) {
      const check = scenario.checks?.[feature];
      const evidence: NonNullable<ReportRow["evidence"]> = { state: features[feature].state };
      let reason: string | null = null;
      if (!check) reason = `absence-check-missing:${feature}`;
      else {
        try {
          const supported = await check(target, (status) => {
            if (Number.isInteger(status) && status >= 100 && status <= 599)
              evidence.httpStatus = status;
          });
          if (supported !== false) reason = `advertisement-missing:${feature}`;
          else if (
            (feature === "liveUpdates" || feature === "realtimeCollab") &&
            target.storage.features[feature].state === "available"
          )
            reason = `claims-mismatch:${feature}`;
        } catch {
          reason = `absence-check-failed:${feature}`;
        }
      }
      rows.push({
        test: `${scenario.id}:absence:${feature}`,
        status: reason ? "fail" : "pass",
        feature,
        reason,
        evidence,
      });
    }
    const lacking = [...absentFacilities, ...missing];
    const failed = rows.find((row) => row.status === "fail");
    rows.push({
      test: scenario.id,
      status: failed ? "fail" : "skip",
      feature: failed?.feature ?? (lacking[0] as FeatureName | TargetFacility),
      reason: failed?.reason ?? `target-lacks:${lacking.join(",")}`,
    });
    return rows;
  }
  // Transport-specific cases apply only to the advertised channel. Both independent
  // discovery and the actual client must agree. Missing liveUpdates still uses the wire probe.
  if (scenario.channel) {
    const advertised = features.liveUpdates.detail.channels;
    const configured = target.storage.features.liveUpdates.detail.channels;
    const mismatch =
      !advertised.length ||
      target.storage.features.liveUpdates.state !== "available" ||
      !isDeepStrictEqual(advertised, configured);
    if (mismatch || !advertised.includes(scenario.channel)) {
      return [
        {
          test: scenario.id,
          status: mismatch ? "fail" : "skip",
          feature: "liveUpdates",
          reason: mismatch
            ? "claims-mismatch:liveUpdates"
            : `not-applicable:${scenario.channel}:offered-${advertised.join(",")}`,
        },
      ];
    }
  }
  try {
    // No skip return value is accepted for an advertised capability.
    const result: unknown = await scenario.run(target);
    if (result !== undefined) throw new Error("Invalid scenario result");
    return [
      { test: scenario.id, status: "pass", feature: scenario.requires[0] ?? null, reason: null },
    ];
  } catch (error) {
    return [
      {
        test: scenario.id,
        status: "fail",
        feature: scenario.requires[0] ?? null,
        reason: error instanceof ConformanceGap ? error.reason : "assertion-failed",
      },
    ];
  }
}

function isDeclared(facility: TargetFacility, target: RunningTarget): boolean {
  switch (facility) {
    case "authentication":
      return target.auth !== undefined;
    case "secondIdentity":
      return target.secondIdentity !== undefined;
    default:
      return true;
  }
}

/** Start, discover, execute all scenarios, and stop even after discovery/assertion failures. */
export async function runTarget(
  target: ConformanceTarget,
  scenarios: readonly ConformanceCase[],
): Promise<TargetReport> {
  const report: TargetReport = { target: target.name, results: [] };
  const unavailable = target.unavailable?.() ?? null;
  if (unavailable) {
    // A target this environment cannot provide is a clean, visible skip, never a pass.
    report.results.push({ test: "start", status: "skip", feature: null, reason: unavailable });
    return report;
  }
  let running: RunningTarget;
  try {
    running = await target.start();
  } catch (error) {
    report.results.push({
      test: "start",
      status: "fail",
      feature: null,
      reason: error instanceof CapabilitiesError ? `start-failed:${error.code}` : "start-failed",
    });
    return report;
  }
  try {
    running.recordScenario?.("discovery");
    const features = running.resolveFeatures
      ? await running.resolveFeatures()
      : await capabilities(running.root, { fetch: running.fetch, cache: createMemoryCache() });
    report.results.push(...compareClaims(running.claims, features));
    for (const scenario of scenarios) {
      running.recordScenario?.(scenario.id);
      report.results.push(...(await evaluateCase(scenario, running, features)));
    }
  } catch {
    report.results.push({
      test: "discovery",
      status: "fail",
      feature: null,
      reason: "discovery-failed",
    });
  } finally {
    try {
      await running.stop();
    } catch {
      report.results.push({ test: "stop", status: "fail", feature: null, reason: "stop-failed" });
    }
  }
  return report;
}
