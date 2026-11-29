// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10-c)

// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { readFileSync } from "fs";
import { expect, it } from "vitest";
import committedManifest from "../scenario-runs.json" with { type: "json" };
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import { verifyCompact } from "../src/mechanisms/jws.js";
import { TYP } from "../src/mechanisms/statements.js";
import {
  BASELINE_REQUIRED_SCENARIOS,
  baselineClaim,
  ConformanceClaimError,
  conformanceClaimSchema,
  type ScenarioRunManifest,
} from "../src/profile/description.js";
import { controlsFixture } from "./helpers/runtime-controls.js";

const scenarios = [
  "mortgage-core",
  "mortgage-main",
  "mortgage-over-ask",
  "mortgage-out-of-limit",
  "mortgage-injected-fee",
  "mortgage-stale-evidence",
  "mortgage-forged-source",
  "mortgage-withdrawn-mandate",
  "mortgage-replay",
];
const manifest = { paths: scenarios.map((scenario) => ({ scenario, status: "runs" })) };
const blocked = {
  paths: [{ scenario: scenarios[0] ?? "", status: "blocked" }, ...manifest.paths.slice(1)],
};
const claim = {
  configuration: "baseline/0.1",
  scenarios,
  level: 1,
  commit: "0123456789abcdef",
  evidence: "scenario-runs.json",
} as const;

it("requires every CF-10 field and accepts precisely levels 0 through 3", () => {
  for (const level of [0, 1, 2, 3])
    expect(conformanceClaimSchema.parse({ ...claim, level })).toEqual({ ...claim, level });
  for (const field of Object.keys(claim)) {
    const partial = Object.fromEntries(Object.entries(claim).filter(([key]) => key !== field));
    expect(conformanceClaimSchema.safeParse(partial).success, field).toBe(false);
  }
  for (const level of [-1, 4, 1.5, "1"])
    expect(conformanceClaimSchema.safeParse({ ...claim, level }).success).toBe(false);
});

it("matches the required scenario table in the conformance specification", () => {
  const spec = readFileSync(
    new URL("../../../docs/specs/agent/40-conformance.md", import.meta.url),
    "utf8",
  );
  const table = spec.split("### Required scenarios for `baseline/0.1`")[1]?.split("###")[0] ?? "";
  expect([...table.matchAll(/^\| `([^`]+)` \|/gm)].map((match) => match[1])).toEqual(
    BASELINE_REQUIRED_SCENARIOS,
  );
});

it("builds a level-1 claim only when all required scenarios ran", () => {
  expect(baselineClaim(manifest, claim.commit)).toEqual(claim);
  expect(() => baselineClaim({ paths: manifest.paths.slice(1) }, claim.commit)).toThrow(
    ConformanceClaimError,
  );
  expect(() => baselineClaim(blocked, claim.commit)).toThrow(ConformanceClaimError);
  expect(() =>
    baselineClaim(
      { paths: [...manifest.paths, { scenario: "mortgage-core", status: "disagrees" }] },
      claim.commit,
    ),
  ).toThrow(ConformanceClaimError);
  // The checked-in manifest may lag the spec. Missing evidence must be refused.
  const missing = scenarios.filter(
    (scenario) =>
      !committedManifest.paths.some(
        (row) =>
          row.scenario === scenario &&
          row.status === "runs" &&
          (!("configuration" in row) || row.configuration === "baseline"),
      ),
  );
  if (missing.length)
    expect(() => baselineClaim(committedManifest, claim.commit)).toThrow(ConformanceClaimError);
  else expect(baselineClaim(committedManifest, claim.commit)).toEqual(claim);
});

it("includes a complete host claim from either startup source", async () => {
  const f = await controlsFixture();
  const fromOptions = await f.make({ conformance: [claim], scenarioRuns: manifest });
  expect(fromOptions.description().conformance).toEqual([claim]);
  const g = await controlsFixture();
  const fromDescription = await g.make({
    description: fromOptions.description(),
    scenarioRuns: manifest,
  });
  expect(fromDescription.description().conformance).toEqual([claim]);
  const activation = g.ledger
    .entries()
    .find(({ record }) => record.type === "implementation-statement");
  const key = g.receiver.actorKey;
  const checked = await verifyCompact(String(activation?.record.jws), {
    typ: TYP.implementation,
    allowedAlgs: [key.alg],
    limits: DEFAULT_LIMITS,
    resolve: (kid) => (kid === key.kid ? key : undefined),
  });
  expect(checked).toMatchObject({
    outcome: "valid",
    payload: { description: { conformance: [claim] } },
  });
});

it.each([
  ["missing claimed scenario", { ...claim, scenarios: scenarios.slice(1) }, manifest],
  ["missing evidence row", claim, { paths: manifest.paths.slice(1) }],
  ["blocked scenario", claim, blocked],
  ["level 2 with single-implementation evidence", { ...claim, level: 2 }, manifest],
  ["level 3 with single-implementation evidence", { ...claim, level: 3 }, manifest],
  ["duplicate scenario", { ...claim, scenarios: [...scenarios, "mortgage-core"] }, manifest],
  ["missing extra scenario", { ...claim, scenarios: [...scenarios, "extra"] }, manifest],
  [
    "blocked extra scenario",
    { ...claim, scenarios: [...scenarios, "extra"] },
    {
      paths: [...manifest.paths, { scenario: "extra", status: "blocked" }],
    },
  ],
  [
    "conflicting extra scenario",
    { ...claim, scenarios: [...scenarios, "extra"] },
    {
      paths: [
        ...manifest.paths,
        { scenario: "extra", status: "runs" },
        { scenario: "extra", status: "disagrees" },
      ],
    },
  ],
  ["malformed claim", { configuration: 42 } as unknown as typeof claim, manifest],
  [
    "non-baseline claim without evidence for that configuration",
    { ...claim, configuration: "transport-email/0.1" },
    manifest,
  ],
  [
    "non-baseline claim overclaiming its evidence",
    { ...claim, configuration: "transport-email/0.1", scenarios: ["mortgage-main"], level: 3 },
    {
      paths: [{ scenario: "mortgage-main", configuration: "transport-email", status: "runs" }],
    },
  ],
  ...["baseline", "AWP baseline 0.1", "scheduling over signed-ed25519/0.1"].map(
    (text) =>
      [
        "legacy shape with " + text,
        { claim: text, level: "self-test-real-crypto", evidence: "scenario-runs.json" },
        manifest,
      ] as const,
  ),
  [
    "old-shape baseline claim",
    {
      claim: "baseline/0.1",
      level: "self-test-real-crypto",
      evidence: "scenario-runs.json",
    } as const,
    manifest,
  ],
] as const)("refuses startup with %s", async (_label, candidate, scenarioRuns) => {
  const f = await controlsFixture();
  await expect(f.make({ conformance: [candidate], scenarioRuns })).rejects.toBeInstanceOf(
    ConformanceClaimError,
  );
  await expect(
    f.make({ description: { conformance: [candidate] }, scenarioRuns }),
  ).rejects.toBeInstanceOf(ConformanceClaimError);
  expect(f.ledger.entries()).toEqual([]);
});

it.each([
  ["non-array paths", { paths: 5 }],
  ["missing paths", {}],
  ["non-string scenario", { paths: [...manifest.paths, { scenario: 5, status: "runs" }] }],
  ["non-string status", { paths: [...manifest.paths, { scenario: "other", status: 5 }] }],
  [
    "non-string configuration",
    { paths: [...manifest.paths, { scenario: "other", status: "runs", configuration: 5 }] },
  ],
] as const)("raises the typed manifest error for %s", async (_label, malformed) => {
  const f = await controlsFixture();
  const attempt = f.make({ conformance: [claim], scenarioRuns: malformed as ScenarioRunManifest });
  await expect(attempt).rejects.toBeInstanceOf(ConformanceClaimError);
  await expect(attempt).rejects.toThrow("expected a well-formed scenario manifest");
  expect(f.ledger.entries()).toEqual([]);
});

it("accepts level 1 for another configuration when that configuration's runs support it", async () => {
  const f = await controlsFixture();
  const email = { ...claim, configuration: "transport-email/0.1", scenarios: ["mortgage-main"] };
  const runtime = await f.make({
    conformance: [email],
    scenarioRuns: {
      paths: [{ scenario: "mortgage-main", configuration: "transport-email", status: "runs" }],
    },
  });
  expect(runtime.description().conformance).toEqual([email]);
});
