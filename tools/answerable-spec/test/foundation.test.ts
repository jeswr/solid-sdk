// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { openContext } from "../src/context.ts";
import { FORMAL, SPECS, VOCAB } from "../src/names.ts";
import foundation from "../src/parts/foundation.ts";
import rules from "../src/parts/rules.ts";
import terms from "../src/parts/terms.ts";
import { inspect } from "../src/run.ts";

const OVERVIEW = `${SPECS}/00-overview.md`;
const CORE = `${SPECS}/01-core.md`;
const SEMANTICS = `${SPECS}/06-decision-semantics.md`;
const LAYERS = `${FORMAL}/overview/checks-and-layers.ttl`;
const RULES = `${FORMAL}/rules/06-decision-semantics.ttl`;

async function faults(part: typeof rules, path?: string, before = "", after = "") {
  const changes: Record<string, string> = {};
  if (path) {
    const text = openContext().read(path);
    expect(text).toContain(before);
    changes[path] = text.replace(before, after);
  }
  const { findings, drift } = await inspect([part], openContext(undefined, changes));
  return [
    ...findings.map(({ where, what }) => `${where} ${what}`),
    ...[...drift.keys()].map((file) => `${file} is out of date`),
  ];
}

describe("the tables of the overview and of Answerable Core", () => {
  it("say what the graphs say", async () => {
    expect(await faults(foundation)).toEqual([]);
  });

  const second = "| Inbound 2. Trust framework | Authenticity, trust framework |\n";
  it.each([
    ["a layer of a check in the text", OVERVIEW, "Identity, authenticity, transport", "Identity"],
    ["a layer of a check in the RDF", LAYERS, "layer:meaning layer:reliance", "layer:reliance"],
    ["the order of the checks", OVERVIEW, second, ""],
    ["the question of a check", SEMANTICS, "Is this the least data that does the job?", "Is it?"],
    ["the question of a layer", CORE, "What was agreed, and is it binding?", "What was agreed?"],
    ["the name of a layer", CORE, "| `usage-control` |", "| `usage` |"],
    ["the meaning of a kind", CORE, "| Decline, with a reason code |", "| Decline |"],
    [
      "a row twice",
      CORE,
      "| `accept` | Accept identified terms |",
      "| `accept` | Accept identified terms |\n| `accept` | Accept identified terms |",
    ],
    [
      "a kind in the registry",
      `${VOCAB}/answerable-registries.ttl`,
      'skos:notation "receipt"',
      'skos:notation "receipts"',
    ],
  ])("a change of %s is noticed", async (_, path, before, after) => {
    expect((await faults(foundation, path, before, after)).length).toBeGreaterThan(0);
  });

  it("rows of a written table in another order are out of date", async () => {
    const third = "| Inbound 3. Mandate | Identity, delegated authority, trust framework |\n";
    expect(await faults(foundation, OVERVIEW, second + third, third + second)).toEqual([
      `${OVERVIEW} is out of date`,
    ]);
  });
});

describe("a rule that names its clause itself", () => {
  it("is refused for a code that the clause doesn't print", async () => {
    expect(await faults(rules, RULES, "r:stopped-by-principal", "r:stale-data")).toEqual([
      expect.stringContaining("held-message-stopped gives stale-data"),
    ]);
  });

  it("is refused without the clause", async () => {
    expect(await faults(rules, RULES, "ans:clause c:CORE-IN-19;", "")).toEqual([
      expect.stringContaining("unknown-sender-asked no clause is linked to this rule"),
    ]);
  });

  it("is refused when the sentence it quotes has changed", async () => {
    const found = await faults(rules, CORE, "It does not fall back to", "It never falls back to");
    expect(found).toEqual([expect.stringContaining("unsupported-kind quotes")]);
  });

  it("is refused with an outcome that no list has", async () => {
    expect(await faults(terms, RULES, "ans:outcome o:refuse", "ans:outcome o:step-up")).toEqual([
      expect.stringContaining("gate-outcome/step-up, which no graph describes"),
    ]);
  });

  it("is refused for a code in one of its unnamed cases", async () => {
    expect(await faults(rules, RULES, "r:conversation-closed;", "r:stale-data;")).toEqual([
      expect.stringContaining("conversation-misfit gives stale-data"),
    ]);
  });
});
