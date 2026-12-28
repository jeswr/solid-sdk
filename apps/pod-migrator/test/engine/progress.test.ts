// AUTHORED-BY GPT-6.3 Astra
import { expect, it } from "vitest";
import {
  executeMigration,
  finalizePlan,
  type Progress,
  planMigration,
} from "../../src/engine/index.js";
import { notCopied } from "../../src/engine/places.js";
import { selection } from "../../src/ui/leaving.js";
import { pods, resolve } from "./helpers.js";

it("reports destination checks, comparisons and preflight counts before the first file", async () => {
  const { source, target } = await pods("acp", "wac");
  for (let n = 0; n < 5; n++) {
    source.store(`${source.root}${n}`, "old");
    target.store(`${target.root}${n}`, "there");
  }
  const updates: Progress[] = [];
  const sides = {
    source: source.side(),
    target: target.side(),
    onProgress: (value: Progress) => updates.push(value),
  };
  const plan = await planMigration(sides);
  const planning = updates.splice(0);
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), sides);
  expect(result.verified).toBe(true);
  function counts(events: Progress[], phase: string) {
    const ticks = events.filter((e) => e.phase === phase);
    expect(ticks.length, phase).toBeGreaterThan(1);
    const last = ticks.at(-1) as Progress;
    expect(last.total).toBeGreaterThanOrEqual(5);
    expect(last.done).toBe(last.total);
    expect(ticks.some((p) => p.done > 0 && p.done < p.total)).toBe(true);
  }
  for (const phase of ["inventory", "check-target", "compare"]) counts(planning, phase);
  const firstRead = updates.findIndex((event) => event.phase === "read");
  expect(firstRead).toBeGreaterThan(0);
  counts(updates.slice(0, firstRead), "preflight");
});

it("does not scan all exclusions for every file when reviewing a large saved selection", async () => {
  const { source, target } = await pods("acp", "wac");
  const sides = { source: source.side(), target: target.side() };
  const plan = await planMigration(sides);
  for (let n = 0; n < 200; n++) {
    plan.resources.push({
      sourceUrl: `${source.root}album-${n}/photo`,
      targetUrl: `${target.root}album-${n}/photo`,
      kind: "resource",
    });
  }
  let visits = 0;
  const excluded = new Proxy(
    Array.from({ length: 100 }, (_, n) => `${source.root}album-${n}/`),
    {
      get(target, key, receiver) {
        if (typeof key === "string" && /^\d+$/.test(key)) visits++;
        return Reflect.get(target, key, receiver);
      },
    },
  );
  expect(notCopied(plan, {}, excluded, target.root).size).toBe(100);
  expect(selection(plan, excluded).files).toBe(100);
  expect(visits).toBeLessThan(1000);
});
