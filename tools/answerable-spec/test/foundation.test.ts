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
const DECISIONS = `${SPECS}/06-decision-semantics.md`;
const SEMANTICS = `${FORMAL}/answerable-decision-semantics.ttl`;
const KINDS = `${FORMAL}/overview/message-kinds.ttl`;
const OUTCOMES = `${FORMAL}/overview/outcomes.ttl`;
const LAYERS = `${FORMAL}/overview/checks-and-layers.ttl`;
const RULES = `${FORMAL}/rules/06-decision-semantics.ttl`;

async function faults(part: typeof rules, path?: string, before = "", after = "") {
  const changes: Record<string, string> = {};
  if (path) {
    const text = openContext().read(path);
    expect(text).toContain(before);
    changes[path] = text.replace(before, after);
  }
  const { findings } = await inspect([part], openContext(undefined, changes));
  return findings.map(({ where, what }) => `${where} ${what}`);
}

describe("the tables of documents 00, 01 and 06", () => {
  const tables = (changed: Record<string, string> = {}) =>
    inspect([foundation], openContext(undefined, changed));

  it("are what the graphs give", async () => {
    const { findings, drift } = await tables();
    expect(findings).toEqual([]);
    expect([...drift.keys()]).toEqual([]);
  });

  const Registry = `${VOCAB}/answerable-registries.ttl`;
  const row = "| Inbound 2. Trust framework | Authenticity, trust framework |";
  const agreed = "| Commitments | `commitments` | What was agreed, and is it binding? |";
  it.each([
    ["a row of the overview", OVERVIEW, row, "| Inbound 2. Trust framework | Authenticity |"],
    ["a row of Core", CORE, agreed, "| Commitments | `commitments` | What was agreed? |"],
    ["a row of Decision Semantics", DECISIONS, "| Final for this action. ", "| Final. "],
  ])("a change of %s is found and undone", async (_, path, before, after) => {
    const text = openContext().read(path);
    expect(text).toContain(before);
    const { drift } = await tables({ [path]: text.replace(before, after) });
    expect(drift.get(path)).toBe(text);
  });

  it.each([
    [
      "the layers of a check",
      LAYERS,
      "layer:meaning layer:reliance",
      "layer:reliance",
      OVERVIEW,
      "| Inbound 5. Reliance | Reliance |",
    ],
    [
      "a code in the registry",
      Registry,
      'skos:notation "receipt"',
      'skos:notation "receipts"',
      CORE,
      "| `receipts` | State what was received or done |",
    ],
    [
      "the question of a check",
      SEMANTICS,
      "Is this the least data that does the job?",
      "Is this the least data?",
      DECISIONS,
      "| 3 | Disclosure | Is this the least data? |",
    ],
    [
      "a clause that allows an outcome",
      SEMANTICS,
      "ans:allowedBy c:CORE-IN-19, c:CORE-IN-22 ; ans:only true",
      "ans:allowedBy c:CORE-IN-19 ; ans:only true",
      DECISIONS,
      "| Hold for the principal | `ask-principal` | `ask-principal` | A hold (CORE-C-7) | CORE-IN-19 only |",
    ],
  ])("a change of %s reaches the document", async (_, path, before, after, file, printed) => {
    const text = openContext().read(path);
    expect(text).toContain(before);
    const { drift } = await tables({ [path]: text.replace(before, after) });
    expect(drift.get(file)).toContain(printed);
  });

  it.each([
    [
      "two kinds have one position",
      KINDS,
      "kind:propose ans:position 3",
      "kind:propose ans:position 4",
    ],
    ["a printed meaning differs from the definition", KINDS, "The answer to `d", "An answer to `d"],
    ["an outcome has no place in the table", OUTCOMES, "[ ans:outcome o:refuse ]", ""],
  ])("no table is given when %s", async (_, path, before, after) => {
    const text = openContext().read(path);
    expect(text).toContain(before);
    await expect(tables({ [path]: text.replace(before, after) })).rejects.toThrow();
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
