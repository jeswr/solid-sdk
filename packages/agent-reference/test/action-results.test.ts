// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import type { EffectResult } from "../src/runtime/operations.js";
import { controlsFixture, operation, required, sender } from "./helpers/runtime-controls.js";

const task = "urn:task:restart";
const plan = (command: string) => ({
  adapter: "urn:adapter:deploy",
  key: `urn:effect:${command}`,
  activityType: "urn:activity:restart",
  params: { command },
  intent: {
    action: "use" as const,
    operation: operation.id,
    target: operation.id,
    recipient: sender.party,
    conversation: task,
    parameters: { command },
  },
});

async function deployer(answer: () => Promise<EffectResult>) {
  const fixture = await controlsFixture(false, true);
  const runtime = await fixture.make({
    gates: { sink: fixture.trace.sink("receiver") },
    effects: [{ id: "urn:adapter:deploy", execute: answer, reconcile: answer }],
  });
  return { ...fixture, runtime };
}
const results = (trace: Awaited<ReturnType<typeof deployer>>["trace"]) =>
  trace.events().filter(({ part, kind }) => part === "record" && kind === "record");

it.each([
  ["not-executed", "execution-failed"],
  ["uncertain", "result-uncertain"],
] as const)("shows a %s result as the released action's result", async (conclusion, reason) => {
  const { runtime, trace, ledger } = await deployer(async () => ({
    conclusion,
    reason: "The deployment tool answered in its own words.",
  }));
  await runtime.runTask({ taskId: task, kind: "deploy", plan: plan("restart-worker") });

  const go = required(trace.events().find(({ outcome }) => outcome === "go"));
  const [result, ...more] = results(trace);
  expect(more).toEqual([]);
  expect(result).toMatchObject({ reason, actionDigest: go.actionDigest });
  expect(required(result).seq).toBeGreaterThan(go.seq);
  expect(result?.caption).not.toContain("in its own words");
  // The result is no gate decision: the run still ends in the go it gave.
  expect(trace.events().filter(({ kind }) => kind === "decision")).toHaveLength(1);
  expect(
    ledger.entries().flatMap(({ record }) => (record.type === "outcome" ? [record] : [])),
  ).toMatchObject([{ conclusion }]);
});

it("shows no result for a completed or a refused action", async () => {
  const done = await deployer(async () => ({ conclusion: "completed", observed: {} }));
  await done.runtime.runTask({ taskId: task, kind: "deploy", plan: plan("restart-worker") });
  expect(results(done.trace)).toEqual([]);

  const refused = await deployer(async () => ({ conclusion: "not-executed", reason: "unused" }));
  const foreign = plan("restart-worker");
  await refused.runtime.runTask({
    taskId: task,
    kind: "deploy",
    plan: { ...foreign, intent: { ...foreign.intent, target: "urn:op:other" } },
  });
  expect(refused.trace.events().some(({ outcome }) => outcome === "stop")).toBe(true);
  expect(results(refused.trace)).toEqual([]);
});
