// AUTHORED-BY GPT-6.3 Astra
import { expect, it } from "vitest";
import { executeMigration, finalizePlan, planMigration } from "../../src/engine/index.js";
import { pods, resolve } from "./helpers.js";

it("makes and executes a nested plan without Map.groupBy or AbortSignal.any", async () => {
  const { source, target } = await pods("acp", "wac");
  source.store(`${source.root}docs/`, "", "text/turtle");
  source.store(`${source.root}docs/a`, "one");
  source.store(`${source.root}docs/b`, "two");
  const sides = {
    source: source.side(),
    target: target.side(),
    signal: new AbortController().signal,
  };
  const group = Map.groupBy,
    any = AbortSignal.any;
  try {
    Object.defineProperty(Map, "groupBy", { value: undefined, configurable: true });
    Object.defineProperty(AbortSignal, "any", { value: undefined, configurable: true });
    const plan = await planMigration(sides);
    const result = await executeMigration(finalizePlan(plan, resolve(plan)), sides);
    expect(result).toMatchObject({
      verified: true,
      copied: [`${target.root}docs/a`, `${target.root}docs/b`],
    });
  } finally {
    Object.defineProperty(Map, "groupBy", { value: group, configurable: true });
    Object.defineProperty(AbortSignal, "any", { value: any, configurable: true });
  }
});
