// AUTHORED-BY Claude Opus 5.5
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { readFileSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { describe, expect, it } from "vitest";
import { BASELINE, BASELINE_SUITES, baselineRegistry } from "../src/suites/baseline.js";
import { LAYER_IDS, SuiteRegistry } from "../src/suites/registry.js";
import { scenarioRegistry } from "../src/suites/scenario.js";

const model = JSON.parse(
  readFileSync(join(import.meta.dirname, "fixtures/model.json"), "utf8"),
) as { layers: { id: string; suites: { id: string; baseline?: boolean }[] }[] };

describe("suite registry", () => {
  it("has exactly the model's layers, and the baseline is the model's baseline", () => {
    expect([...LAYER_IDS]).toEqual(model.layers.map((l) => l.id));
    for (const l of model.layers) {
      const baseline = l.suites.find((s) => s.baseline)?.id;
      expect(BASELINE.layers[l.id as (typeof LAYER_IDS)[number]]).toBe(baseline);
    }
  });

  it("accepts the baseline and reports every problem with an invalid configuration", () => {
    const r = baselineRegistry();
    expect(r.check(BASELINE)).toEqual([]);
    const { trust: _drop, ...rest } = BASELINE.layers;
    expect(r.check({ layers: { ...rest, extra: "x", transport: "a2a" } })).toEqual([
      { layer: "extra", problem: "unknown-layer" },
      { layer: "transport", problem: "unknown-suite", suite: "a2a" },
      { layer: "trust", problem: "missing" },
    ]);
    expect(r.check({ layers: { ...BASELINE.layers, identity: "jws" } })).toEqual([
      { layer: "identity", problem: "wrong-layer", suite: "jws" },
    ]);
  });

  it("by-reference without pod access control is still excluded", () => {
    const r = baselineRegistry();
    r.register({
      ...BASELINE_SUITES["data-access"],
      id: "by-reference-solid",
      mode: "by-reference",
    });
    expect(
      r.check({ layers: { ...BASELINE.layers, "data-access": "by-reference-solid" } }),
    ).toEqual([
      expect.objectContaining({
        layer: "data-access",
        problem: "constraint",
        detail:
          "by-reference-needs-access-control: sharing by reference needs access control enforced at the pod",
      }),
    ]);
  });

  it("by-reference on Solid meets the constraint through its own grant", () => {
    const r = scenarioRegistry();
    expect(r.suite("data-access", "by-reference-solid")?.accessControl).toBe("wac");
    expect(
      r.check({ layers: { ...BASELINE.layers, "data-access": "by-reference-solid" } }),
    ).toEqual([]);
  });

  it("registers and settles only complete configurations", () => {
    const r = baselineRegistry();
    expect(() => r.configure(BASELINE)).toThrow(/already registered/);
    expect(() => r.register(BASELINE_SUITES.transport)).toThrow(/already registered/);
    expect(() => new SuiteRegistry().configure(BASELINE)).toThrow(/invalid/);
    // The conversation check comes with its pass code (Decision Semantics 5.2).
    const vocab = "https://answerableagents.org/ns/vocab";
    const next = { ...BASELINE, id: "next", vocabularies: [`${vocab}/checks/0.2`] };
    expect(() => r.configure(next)).toThrow(/needs .*reason-codes\/0\.2/);
    expect(r.check(next)).toMatchObject([{ layer: "vocabularies", problem: "constraint" }]);
    next.vocabularies.push(`${vocab}/reason-codes/0.2`);
    // `capacity` is in the list of codes that profiles add, so that one is fixed too.
    expect(() => r.configure(next)).toThrow(/needs .*reason-codes\/reference\/0\.1/);
    const reference = `${vocab}/reason-codes/reference/0.1`;
    next.vocabularies.push(reference);
    // A version that this engine does not have would leave the check off without a word.
    for (const other of [
      "checks/0.2",
      "checks:0.2",
      "checks/0.3",
      `${vocab}/checks/0.3`,
      `${vocab}/checks/0.1`,
    ])
      expect(
        r.check({ ...next, vocabularies: [...next.vocabularies.slice(1), other] }),
        other,
      ).toHaveLength(other === `${vocab}/checks/0.1` ? 0 : 1);
    expect(
      r.check({ ...next, vocabularies: [...next.vocabularies, `${vocab}/checks/0.1`] }),
    ).toHaveLength(1);
    // The reason codes come in exactly one version too.
    for (const other of ["0.1", "0.3"])
      expect(
        r.check({
          ...next,
          vocabularies: [...next.vocabularies, `${vocab}/reason-codes/${other}`],
        }),
      ).toHaveLength(1);
    expect(r.check(next)).toEqual([]);
    for (const other of [reference, `${vocab}/reason-codes/reference/0.2`])
      expect(r.check({ ...next, vocabularies: [...next.vocabularies, other] })).toHaveLength(1);
    // One version of the core codes under the first list of checks too.
    const first = [`${vocab}/checks/0.1`, `${vocab}/reason-codes/0.1`, reference];
    expect(r.check({ ...next, vocabularies: first })).toEqual([]);
    expect(
      r.check({ ...next, vocabularies: [...first, `${vocab}/reason-codes/0.2`] }),
    ).toHaveLength(1);
    // Another vocabulary may have the same last name.
    const audit = "https://example.org/audit/checks/1.0";
    expect(r.check({ ...next, vocabularies: [...next.vocabularies, audit] })).toEqual([]);
    expect(r.configure(next).vocabularies).toEqual(next.vocabularies);
    expect(r.settle(["baseline"], ["other", "baseline"])?.id).toBe("baseline");
    expect(r.settle(["baseline"], ["other"])).toBeUndefined();
    expect(r.configurationOfMessage({ configuration: BASELINE.pilotConfiguration })?.id).toBe(
      "baseline",
    );
    expect(r.refs(BASELINE, ["trust"])).toEqual([{ layer: "trust", suite: "register-chain" }]);
    expect(r.suitesFor("transport").map((s) => s.id)).toEqual(["direct-http"]);
  });
});
