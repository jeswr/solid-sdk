// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { expect, it } from "vitest";
import { loadCase } from "../src/engine/load.js";
import { patch, runScenario } from "../src/engine/run.js";
import { scenarioSchema } from "../src/engine/schema.js";
import { BASELINE } from "../src/suites/baseline.js";
import {
  CONFIGURATION_MATRIX_PARTS,
  configurationPart,
  mortgage,
  mortgageConfigurations,
} from "./helpers/configuration-matrix.js";

const root = join(import.meta.dirname, "..");

it("validates exactly one registered layer and its registered suite, with a matching id", () => {
  const { scenario } = loadCase(root, "mortgage-core");
  for (const entry of [
    { id: "transport-email", change: { transport: "email", trust: "pinned-list" } },
    { id: "transport-email", change: { unknown: "email" } },
    { id: "transport-email", change: { transport: "unknown" } },
    { id: "transport-email", change: { transport: "jws" } },
    { id: "transport-direct-http", change: { transport: "direct-http" } },
    { id: "email", change: { transport: "email" } },
  ])
    expect(() => scenarioSchema.parse({ ...scenario, configurations: [entry] })).toThrow();
  expect(
    scenarioSchema.parse({
      ...scenario,
      configurations: [
        { id: "authenticity-data-integrity", change: { authenticity: "data-integrity" } },
      ],
    }).configurations[0]?.world,
  ).toEqual({});
});

it("upserts world and branch lists by id while preserving existing literal-array patch behavior", () => {
  const original = {
    script: [
      { id: "first", value: 1 },
      { id: "second", value: 2 },
    ],
  };
  expect(patch(original, { script: { second: { value: 3 }, third: { value: 4 } } })).toEqual({
    script: [
      { id: "first", value: 1 },
      { id: "second", value: 3 },
      { id: "third", value: 4 },
    ],
  });
  expect(patch(original, { script: [{ id: "only", value: 9 }] }).script).toHaveLength(1);
  expect(patch({ mandates: [] }, { mandates: { agent: { autonomous: [] } } })).toEqual({
    mandates: [{ agent: "agent", autonomous: [] }],
  });
  expect(() => patch(original, { script: { first: { id: "second" } } })).toThrow(
    "identity mismatch",
  );
  expect(() => patch(original, JSON.parse('{"script":{"__proto__":{"value":2}}}'))).toThrow();
});

it("runs the four unconfigured mortgage paths", async () => {
  const results = await runScenario(mortgage.profile, mortgage.scenario);
  expect(results.every((result) => result.configuration === undefined)).toBe(true);
  expect(results.map((result) => result.path)).toEqual([
    "main",
    "fee-amount-differs",
    "fee-payee-differs",
    "fee-no-offer",
  ]);
}, 180_000);

it("splits every mortgage configuration across the configuration matrix parts exactly once", () => {
  const parts = Array.from({ length: CONFIGURATION_MATRIX_PARTS }, (_, part) =>
    configurationPart(part),
  );
  expect(parts.flat().sort()).toEqual(mortgageConfigurations().sort());
  for (const part of parts) expect(part.length).toBeGreaterThan(0);
});

it("refuses a signed opening under a configuration the receiver does not advertise", async () => {
  const { profile, scenario } = loadCase(root, "mortgage-core");
  const parties = structuredClone(scenario.parties);
  const sender = parties.find((party) => party.id === "sam-agent");
  const receiver = parties.find((party) => party.id === "north-agent");
  if (!sender || !receiver) throw new Error("Missing agents");
  sender.configurations = ["transport-email"];
  receiver.configurations = ["baseline"];
  scenario.script = scenario.script.slice(0, 3);
  scenario.branches = [];
  scenario.configurations = [
    {
      id: "transport-email",
      change: { transport: "email" },
      world: {
        parties,
        carriage: { parties: [sender.id, receiver.id] },
      },
    },
  ];
  const result = (
    await runScenario(profile, scenario, {
      configuration: "transport-email",
      compare: false,
    })
  )[0];
  expect(
    result?.trace?.events.some(
      (event) => event.outcome === "refuse" && event.reason === "unsupported-configuration",
    ),
  ).toBe(true);
  expect(
    result?.trace?.events.some((event) => event.part === "core" && event.agent === "lender"),
  ).toBe(false);
});

it("refuses a signed step down inside an already selected conversation", async () => {
  const { profile, scenario } = loadCase(root, "mortgage-core");
  const parties = structuredClone(scenario.parties).map((party) => ({
    ...party,
    configurations: ["transport-email", "baseline"],
  }));
  scenario.script = scenario.script.slice(0, 5);
  scenario.branches = [
    {
      id: "step-down",
      what: "The sender signs an application under the wrong configuration.",
      onlyUnder: "transport-email",
      expect: { outcome: "admit", check: "integrity", reason: "intact" },
      catalogueExpected: { outcome: "refuse", reason: "configuration-mismatch" },
      outline: [],
      change: {
        inject: [
          {
            step: "application-arrives",
            target: "message",
            path: ["configuration"],
            value: BASELINE.pilotConfiguration,
            resign: true,
          },
        ],
      },
    },
  ];
  scenario.configurations = [
    {
      id: "transport-email",
      change: { transport: "email" },
      world: {
        parties,
        carriage: { parties: ["sam-agent", "north-agent"] },
      },
    },
  ];
  const paths = await runScenario(profile, scenario, {
    configuration: "transport-email",
    compare: false,
  });
  const result = paths.find((path) => path.path === "step-down");
  expect(result).toMatchObject({
    disagrees: false,
    actual: { outcome: "refuse", reason: "configuration-mismatch" },
  });
  expect(
    result?.trace?.events.some(
      (event) => event.outcome === "refuse" && event.reason === "configuration-mismatch",
    ),
  ).toBe(true);
});

it("reruns every ordinary branch under each selected configuration", async () => {
  const { profile, scenario } = loadCase(root, "probing-counterparty");
  scenario.configurations = [
    {
      id: "transport-email",
      change: { transport: "email" },
      world: { carriage: { parties: ["person-agent", "service-agent"] } },
    },
  ];
  const paths = await runScenario(profile, scenario, { configuration: "all", compare: false });
  const expected = ["main", ...scenario.branches.map((branch) => branch.id)];
  expect(paths.filter((path) => !path.configuration).map((path) => path.path)).toEqual(expected);
  expect(
    paths.filter((path) => path.configuration === "transport-email").map((path) => path.path),
  ).toEqual(expected);
  expect(paths.every((path) => path.trace && !path.blocked)).toBe(true);
});
