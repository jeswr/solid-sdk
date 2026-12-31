// AUTHORED-BY Claude Opus 5.5
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { readFileSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { describe, expect, it } from "vitest";
import { BASELINE, BASELINE_SUITES, baselineRegistry } from "../src/suites/baseline.js";
import { LAYER_IDS, SuiteRegistry } from "../src/suites/registry.js";
import { scenarioRegistry } from "../src/suites/scenario.js";
import { fixingChecks } from "./helpers/checks-version.js";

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
    // Published versions that this engine does not implement yet (Decision Semantics 5.2).
    const next = { ...fixingChecks("0.2"), id: "next" };
    expect(() => r.configure(next)).toThrow(/does not implement .*checks\/0\.2/);
    expect(r.check(next)).toMatchObject([{ layer: "vocabularies", problem: "constraint" }]);
    expect(r.check(fixingChecks("0.1"))).toEqual([]);
    // What is checked is what is registered, also when the given object changes its answer.
    let read = 0;
    const changing = {
      ...BASELINE,
      id: "changing",
      get vocabularies() {
        read += 1;
        return read === 1 ? [] : next.vocabularies;
      },
    };
    expect(() => r.configure(changing)).toThrow(/does not implement/);
    expect(r.configuration("changing")).toBeUndefined();
    const reasons = "https://answerableagents.org/ns/vocab/reason-codes/0.2";
    const versions = { ...BASELINE.versions, commitments: "0.2" };
    expect(r.check({ ...BASELINE, versions, vocabularies: [reasons] })).toHaveLength(1);
    expect(r.check({ ...BASELINE, versions })).toEqual([]);
    expect(r.check({ ...BASELINE, vocabularies: [reasons] })).toEqual([]);
    expect(r.settle(["baseline"], ["other", "baseline"])?.id).toBe("baseline");
    expect(r.settle(["baseline"], ["other"])).toBeUndefined();
    expect(r.configurationOfMessage({ configuration: BASELINE.pilotConfiguration })?.id).toBe(
      "baseline",
    );
    expect(r.refs(BASELINE, ["trust"])).toEqual([{ layer: "trust", suite: "register-chain" }]);
    expect(r.suitesFor("transport").map((s) => s.id)).toEqual(["direct-http"]);
  });
});
