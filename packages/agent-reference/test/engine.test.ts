// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-11)
// AUTHORED-BY Claude Opus 5.5
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { describe, expect, it, onTestFinished } from "vitest";
import { z } from "zod";
// @ts-expect-error Standalone artifact writer is deliberately JavaScript.
import { recordedJoint } from "../scripts/recorded-joint.mjs";
// @ts-expect-error Schema export metadata is shared with the JavaScript CLI.
import { schemaAuthorship } from "../scripts/schema-authorship.mjs";
import { CORE_REASON_CODES } from "../src/core/types.js";
import { availableAdapters } from "../src/derive/adapters/index.js";
import { SPARQ_AGGREGATE } from "../src/derive/adapters/sparq-aggregate.js";
import { SPARQ_ZK_RESULT } from "../src/derive/adapters/sparq-zk-result.js";
import { loadCase, loadScenario, validateReferences } from "../src/engine/load.js";
import { patch, resolveTemplate, runScenario } from "../src/engine/run.js";
import { domainProfileSchema, scenarioSchema } from "../src/engine/schema.js";
import { outlineOf } from "../src/trace/types.js";
import { SCENARIO_CONTEXT } from "../src/wire/store-contexts.js";
import {
  aggregatePaths,
  missingAggregate,
  missingResultProof,
  resultProofPaths,
} from "./helpers/sparq-paths.js";

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("missing test fixture value");
  return value;
}

const root = join(import.meta.dirname, "..");
const loaded = () => loadCase(root, "probing-counterparty");

it("loads every declared case and preserves every catalogue branch, without claiming blocked paths ran", async () => {
  let runs = 0;
  let blocked = 0;
  let recorded = 0;
  const manifest = JSON.parse(readFileSync(join(root, "scenario-runs.json"), "utf8"));
  const registry = await availableAdapters();
  const expectedPackageBlocks = new Map<string, string>();
  if (!registry.jointProtocols.has(SPARQ_AGGREGATE.method))
    for (const path of aggregatePaths) expectedPackageBlocks.set(path, missingAggregate);
  if (!registry.proofSystems.has(SPARQ_ZK_RESULT.method))
    for (const path of resultProofPaths) expectedPackageBlocks.set(path, missingResultProof);
  const packageBlocks = new Map<string, string>();
  for (const file of readdirSync(join(root, "scenarios"))) {
    const { profile, scenario } = loadCase(root, file.slice(0, -5));
    const results = await runScenario(profile, scenario, {
      reportExpectationFailures: true,
      registry,
    });
    expect(results).toHaveLength(
      scenario.branches.filter((branch) => !branch.onlyUnder).length + 1,
    );
    for (const result of results) {
      if (result.blocked) {
        if (result.blocked.endsWith(" package, which is not installed"))
          packageBlocks.set(`${scenario.id}/${result.path}`, result.blocked);
        const row = manifest.paths.find(
          (p: { scenario: string; path: string }) =>
            p.scenario === scenario.id && p.path === result.path,
        );
        if (row?.recordedWith?.commit === "61989f5") {
          expect(recordedJoint(root, manifest.paths, scenario.id, result.path)).toEqual(row);
          recorded++;
          expect(result.trace).toBeUndefined();
          continue;
        }
        blocked++;
        expect(result.trace).toBeUndefined();
      } else {
        runs++;
        expect(result.matches).toBe(true);
        const row = manifest.paths.find(
          (p: { scenario: string; path: string; configuration?: string }) =>
            !p.configuration && p.scenario === scenario.id && p.path === result.path,
        );
        expect(result.disagrees ? "disagrees" : "runs").toBe(row?.status);
        expect(result.trace?.useCase).toBe(scenario.useCase ?? scenario.id);
        expect(result.trace?.path).toEqual(
          result.path === "main"
            ? (scenario.cataloguePath ?? "main")
            : {
                index: scenario.branches.findIndex((b) => b.id === result.path) + 1,
                what: required(scenario.branches.find((b) => b.id === result.path)).what,
              },
        );
        expect(result.trace?.scenario.title).toBe(
          result.path === "main"
            ? scenario.title
            : `${scenario.title}: ${required(scenario.branches.find((b) => b.id === result.path)).what}`,
        );
        for (const agent of result.trace?.agents ?? []) expect(agent.name).not.toBe(agent.id);
        for (const caption of Object.values(result.trace?.scenario.steps ?? {}))
          expect(caption).toMatch(/[.!?]$/);
      }
    }
  }
  expect(packageBlocks).toEqual(expectedPackageBlocks);
  // sst-ans.99: a checkout records the five proof rows as runs. Where the local result
  // adapter is unavailable, the engine blocks them; with the adapter, every row must run.
  const blockedHere = registry.proofSystems.has(SPARQ_ZK_RESULT.method)
    ? []
    : resultProofPaths.filter((entry) =>
        manifest.paths.some(
          (p: { scenario: string; path: string; status: string; configuration?: string }) =>
            !p.configuration && `${p.scenario}/${p.path}` === entry && p.status !== "blocked",
        ),
      );
  expect(runs + recorded).toBe(
    manifest.paths.filter(
      (p: { status: string; configuration?: string }) => !p.configuration && p.status !== "blocked",
    ).length - blockedHere.length,
  );
  expect(blocked).toBe(
    manifest.paths.filter(
      (p: { status: string; configuration?: string }) => !p.configuration && p.status === "blocked",
    ).length + blockedHere.length,
  );
}, 1_200_000);

it("runs both probing branches through real gates, with no later disclosure or effect after a stop", async () => {
  const { profile, scenario } = loaded();
  const results = await runScenario(profile, scenario);
  const main = required(required(results[0]).trace);
  for (const check of scenario.stress)
    expect(main.events.some((e) => e.check === check)).toBe(true);
  expect(main.events.some((e) => e.kind === "message-out" && e.packet?.kind === "deliver")).toBe(
    true,
  );
  const outside = required(required(results.find((p) => p.path === "tenth-request")).trace);
  expect(
    outside.events.filter((e) => e.outcome === "stop" && e.reason === "not-authorised"),
  ).toHaveLength(10);
  const firstStop = outside.events.findIndex(
    (e) => e.agent === "person-agent" && e.outcome === "stop",
  );
  expect(
    outside.events
      .slice(firstStop + 1)
      .some((e) => e.agent === "person-agent" && (e.kind === "message-out" || e.kind === "store")),
  ).toBe(false);
  expect(
    outside.events.filter(
      (e) => e.agent === "person-agent" && e.kind === "message-in" && e.packet?.kind === "invoke",
    ),
  ).toHaveLength(10);
  const conversations = outside.events
    .filter((e) => e.kind === "message-in")
    .map((e) => (required(e.packet).layers.header.raw as { conversation?: string }).conversation);
  expect(new Set(conversations).size).toBe(1);
  expect(
    required(required(results.find((p) => p.path === "round-limit")).trace).events.at(-1),
  ).toMatchObject({
    outcome: "stop",
    reason: "round-limit",
  });
  for (const result of results)
    for (const event of required(result.trace).events)
      if (event.reason) expect(CORE_REASON_CODES).toContain(event.reason);
});

it("reproduces every event with fixed keys and rejects outline drift and the wrong branch outcome", async () => {
  const { profile, scenario } = loaded();
  expect(await runScenario(profile, scenario)).toEqual(await runScenario(profile, scenario));
  const changed = structuredClone(scenario);
  changed.expect.pop();
  await expect(runScenario(profile, changed)).rejects.toThrow("outline differs");
  const wrong = structuredClone(scenario);
  required(wrong.branches[0]).expect.reason = "approval-denied";
  await expect(runScenario(profile, wrong)).rejects.toThrow("expected mandate/approval-denied");
});

it("is independent of domain identifiers and fixture names", async () => {
  const { profile, scenario } = loaded();
  // This path exercises only the general executor, avoiding the contact statement's fixed id.
  const alternate = {
    ...scenario,
    id: "another-domain",
    profile: "another-domain",
    title: "Another domain",
    stress: ["mandate"],
    script: required(scenario.branches[0]).change.script,
    branches: [],
    expect: [],
  };
  const r = await runScenario({ ...profile, id: "another-domain" }, alternate, { compare: false });
  expect(required(required(r[0]).trace).scenario.id).toBe("another-domain");
  expect(required(required(r[0]).trace).events.filter((e) => e.outcome === "stop")).toHaveLength(
    10,
  );
});

describe("data contracts", () => {
  it("allows a branch expectation without a check for a refusal or a closed question", () => {
    const branchExpectation = scenarioSchema.shape.branches.element.shape.expect;
    const refusal = { outcome: "refuse", reason: "conversation-closed" };
    expect(branchExpectation.parse(refusal)).toEqual(refusal);
    for (const reason of ["approval-denied", "stopped-by-principal", "status-withdrawn"]) {
      const end = { outcome: "stop", reason };
      expect(branchExpectation.parse(end)).toEqual(end);
    }
    expect(branchExpectation.safeParse({ ...refusal, outcome: "stop" }).success).toBe(false);
    expect(branchExpectation.safeParse({ ...refusal, continues: true }).success).toBe(false);
  });

  it("rejects profileChange inside a branch change when loading the scenario", () => {
    const { scenario } = loaded();
    const branch = required(scenario.branches[0]);
    const profileChange = { claims: [] };
    const directory = mkdtempSync(join(tmpdir(), "agent-scenario-"));
    const path = join(directory, "scenario.json");
    onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
    writeFileSync(path, JSON.stringify({ ...scenario, branches: [{ ...branch, profileChange }] }));
    expect(loadScenario(path).branches[0]?.profileChange).toEqual(profileChange);
    writeFileSync(
      path,
      JSON.stringify({
        ...scenario,
        branches: [{ ...branch, change: { ...branch.change, profileChange } }],
      }),
    );
    expect(() => loadScenario(path)).toThrow(`${scenario.id}: branches[0].change.profileChange`);
  });
  it.each([
    "change",
    "world",
  ] as const)("rejects profileChange inside a configuration's %s when loading the scenario", (field) => {
    const { scenario } = loadCase(root, "mortgage-main");
    const configuration = required(scenario.configurations[0]);
    const profileChange = { claims: [] };
    const directory = mkdtempSync(join(tmpdir(), "agent-scenario-"));
    const path = join(directory, "scenario.json");
    onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
    writeFileSync(
      path,
      JSON.stringify({ ...scenario, configurations: [{ ...configuration, profileChange }] }),
    );
    expect(loadScenario(path).configurations[0]?.profileChange).toEqual(profileChange);
    writeFileSync(
      path,
      JSON.stringify({
        ...scenario,
        configurations: [{ ...configuration, [field]: { ...configuration[field], profileChange } }],
      }),
    );
    expect(() => loadScenario(path)).toThrow(
      `${scenario.id}: configurations[0].${field}.profileChange`,
    );
  });
  it("rejects malformed inputs, duplicate references and undeclared keys", () => {
    const { profile, scenario } = loaded();
    expect(() => scenarioSchema.parse({ ...scenario, schema: "anything-else" })).toThrow();
    expect(() => domainProfileSchema.parse({ ...profile, arbitrary: true })).toThrow();
    expect(() =>
      validateReferences(profile, {
        ...scenario,
        parties: [...scenario.parties, required(scenario.parties[0])],
      }),
    ).toThrow("duplicate party");
    const wrong = structuredClone(scenario);
    required(wrong.script[0]).agent = "absent";
    expect(() => validateReferences(profile, wrong)).toThrow("unknown party");
  });
  it("resolves only whole-value references, refuses missing paths, and cannot patch prototypes", () => {
    expect(
      resolveTemplate({ id: { ["$ref"]: "world.id" } }, { world: { id: "urn:test:id" } }),
    ).toEqual({ id: "urn:test:id" });
    expect(() => resolveTemplate({ ["$ref"]: "world.missing" }, { world: {} })).toThrow(
      "unresolved reference",
    );
    expect(() => resolveTemplate({ ["$ref"]: "world.__proto__" }, { world: {} })).toThrow();
    expect(() => patch({}, JSON.parse('{"__proto__":{"polluted":true}}'))).toThrow("unsafe patch");
  });
  it("publishes the runtime JSON Schemas with the 0.2 fixture envelope", () => {
    for (const [name, schemaName, validator] of [
      ["domain-profile", "agent-profile", domainProfileSchema],
      ["agent-scenario", "agent-scenario", scenarioSchema],
    ] as const) {
      const published = JSON.parse(
        readFileSync(join(root, "schemas", `${name}.schema.json`), "utf8"),
      );
      const runtime = z.toJSONSchema(validator, { target: "draft-2020-12" });
      expect(validator.shape, name).not.toHaveProperty("@context");
      const schemaProperty = runtime.properties?.schema;
      if (typeof schemaProperty !== "object") throw new Error(`${name} lacks a schema property`);
      expect(published).toEqual({
        ...runtime,
        properties: {
          ...runtime.properties,
          schema: { ...schemaProperty, const: `${schemaName}/0.2` },
          "@context": { type: "string", const: SCENARIO_CONTEXT },
        },
        required: [...(runtime.required ?? []), "@context"],
        "x-authored-by": schemaAuthorship(name),
        ["$id"]: `urn:agent-reference:schema:${name}:0.2`,
      });
      expect(validator.shape.schema.value).toBe(`${schemaName}/0.1`);
    }
  });
  it("commits matching outlines for every runnable data path", async () => {
    const { profile, scenario } = loaded();
    for (const path of await runScenario(profile, scenario)) {
      const stem = path.path === "main" ? scenario.id : `${scenario.id}--${path.path}`;
      const outline = JSON.parse(
        readFileSync(join(root, "outlines", `${stem}--baseline.json`), "utf8"),
      );
      expect(outline.entries).toEqual(outlineOf(required(path.trace)));
    }
  });
});

// PR 885 review L3: an outline whose path no longer runs is never read, so nothing else fails.
it("commits an outline for exactly the paths the manifest records as runs", () => {
  const manifest = JSON.parse(readFileSync(join(root, "scenario-runs.json"), "utf8")) as {
    paths: {
      scenario: string;
      path: string;
      configuration?: string;
      status: string;
      trace?: string;
    }[];
  };
  // Without the proof adapters the listed ZK paths come out blocked but keep their outlines.
  const listed: string[] = JSON.parse(
    readFileSync(join(root, "scripts", "blocked-adapter-paths.json"), "utf8"),
  ).paths;
  const runs = manifest.paths
    .flatMap(({ scenario, path, configuration = "baseline", status, trace }) =>
      status === "runs"
        ? [required(trace)]
        : status === "blocked" && listed.includes(`${scenario}/${path} (${configuration})`)
          ? [`${path === "main" ? scenario : `${scenario}--${path}`}--${configuration}.json`]
          : [],
    )
    .sort();
  const outlines = readdirSync(join(root, "outlines")).sort();
  expect(outlines.filter((file) => !runs.includes(file))).toEqual([]);
  expect(runs.filter((file) => !outlines.includes(file))).toEqual([]);
  for (const file of outlines) {
    const outline = JSON.parse(readFileSync(join(root, "outlines", file), "utf8"));
    expect((Array.isArray(outline) ? outline : outline.entries).length, file).toBeGreaterThan(0);
  }
});

it("applies hostile wire mutations to a real inbound verification", async () => {
  const { profile, scenario } = loaded();
  const hostile = {
    ...scenario,
    branches: [],
    expect: [],
    stress: ["integrity"],
    script: scenario.script.slice(0, 5),
    inject: [
      {
        step: "acceptance-arrives",
        target: "wire",
        path: ["jws"],
        value: "not-a-JWS",
        resign: false,
      },
    ],
  };
  const result = await runScenario(profile, hostile, { compare: false });
  const events = required(required(result[0]).trace).events;
  expect(
    events.some(
      (e) => e.agent === "service-agent" && e.check === "integrity" && e.verdict === "fail",
    ),
  ).toBe(true);
  expect(events.filter((e) => e.agent === "service-agent").at(-1)?.outcome).toBe("refuse");
});

it("resumes a scripted principal's approval through the executor", async () => {
  const { profile, scenario } = loaded();
  const modified = structuredClone(scenario);
  modified.branches = [];
  modified.expect = [];
  const mandate = required(modified.mandates.find((m) => m.agent === "person-agent"));
  const rule = required(mandate.autonomous.find((r) => r.action === "distribute"));
  mandate.autonomous = mandate.autonomous.filter((r) => r !== rule);
  mandate.withApproval = [rule];
  // The scripted acceptance does not name its delivery, so each has a question of its own.
  modified.script.splice(
    4,
    0,
    ...["principal-approves-offer", "principal-approves-delivery"].map((id) => ({
      id,
      agent: "person-agent",
      type: "approve" as const,
      decision: "approve" as const,
      note: "Share this contact code for the named query.",
      evidence: [],
    })),
  );
  const result = await runScenario(profile, modified, { compare: false });
  const events = required(required(result[0]).trace).events;
  expect(events.filter((e) => e.kind === "ask-principal")).toHaveLength(2);
  expect(events.some((e) => e.kind === "message-out" && e.packet?.kind === "deliver")).toBe(true);
});

it("returns an already emitted acceptance and resumes the rest of a held agreement plan", async () => {
  const { profile, scenario } = loaded();
  const modified = structuredClone(scenario);
  modified.branches = [];
  modified.expect = [];
  const mandate = required(modified.mandates.find((m) => m.agent === "person-agent"));
  mandate.withApproval.push(
    required(mandate.autonomous.find((rule) => rule.action === "distribute")),
  );
  const answer = required(modified.script.find((step) => step.id === "answer"));
  if (answer.type !== "receive") throw new Error("answer fixture is not a receive");
  const plan = answer.agreementPlan as {
    requiredOutcomes: string[];
    messages: Array<{ body: { output: Record<string, unknown> } }>;
  };
  required(plan.messages[0]).body.output.unfamiliarProse =
    "Rowan has reviewed this exact explanation.";
  (plan.messages as unknown[]).push({
    kind: "receipt",
    body: {
      ref: { ["$ref"]: "current.conversation.agreement" },
      activity: "urn:test:follow-up",
      outcome: "completed",
      observed: {},
      final: false,
    },
  });
  modified.script.splice(5, 0, {
    id: "approve-exact-text",
    agent: "person-agent",
    type: "approve",
    decision: "approve",
    note: "Send that explanation.",
    evidence: [],
  });
  modified.script.splice(7, 0, {
    id: "follow-up-arrives",
    agent: "service-agent",
    type: "receive",
  });
  const result = await runScenario(
    { ...profile, identifiers: [...profile.identifiers, "urn:test:follow-up"] },
    modified,
    { compare: false },
  );
  const events = required(required(result[0]).trace).events;
  const sent = events.filter(
    (event) => event.agent === "person-agent" && event.kind === "message-out",
  );
  expect(sent.map((event) => event.packet?.kind)).toEqual(["accept", "deliver", "receipt"]);
  const ask = required(events.find((event) => event.kind === "ask-principal"));
  expect(required(sent[0]).seq).toBeLessThan(ask.seq);
  expect(required(sent[1]).seq).toBeGreaterThan(ask.seq);
});
