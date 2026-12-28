// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { gateRunProblems } from "../src/engine/gate-runs.js";
import type { EffectResult } from "../src/runtime/operations.js";
import { verifyLedger } from "../src/store/ledger.js";
import {
  controlsFixture,
  operation,
  principal,
  required,
  sender,
} from "./helpers/runtime-controls.js";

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

async function deployer(answer: () => Promise<EffectResult>, withApproval = false) {
  const fixture = await controlsFixture(withApproval, !withApproval);
  const runtime = await fixture.make({
    gates: { sink: fixture.trace.sink("receiver") },
    effects: [{ id: "urn:adapter:deploy", execute: answer, reconcile: answer }],
  });
  return { ...fixture, runtime };
}
const results = (trace: Awaited<ReturnType<typeof deployer>>["trace"]) =>
  trace.events().filter(({ part, kind }) => part === "record" && kind === "record");
const conclusions = ({ ledger }: Pick<Awaited<ReturnType<typeof deployer>>, "ledger">) =>
  ledger.entries().flatMap(({ record }) => (record.type === "outcome" ? [record.conclusion] : []));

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
  expect(conclusions({ ledger })).toEqual([conclusion]);
});

it("keeps a completed and a refused action's result in the record only", async () => {
  // The same tool shows a result once it fails, so an empty list below is not a missing sink.
  const failed = await deployer(async () => ({ conclusion: "not-executed", reason: "unused" }));
  await failed.runtime.runTask({ taskId: task, kind: "deploy", plan: plan("restart-worker") });
  expect(results(failed.trace)).toHaveLength(1);

  const done = await deployer(async () => ({ conclusion: "completed", observed: {} }));
  await done.runtime.runTask({ taskId: task, kind: "deploy", plan: plan("restart-worker") });
  expect(results(done.trace)).toEqual([]);
  expect(conclusions(done)).toEqual(["completed"]);

  const refused = await deployer(async () => ({ conclusion: "not-executed", reason: "unused" }));
  const foreign = plan("restart-worker");
  await refused.runtime.runTask({
    taskId: task,
    kind: "deploy",
    plan: { ...foreign, intent: { ...foreign.intent, target: "urn:op:other" } },
  });
  expect(refused.trace.events().some(({ outcome }) => outcome === "stop")).toBe(true);
  expect(results(refused.trace)).toEqual([]);
  expect(conclusions(refused)).toEqual(["not-executed"]);
});

it("tells the approver which command an effect would run", async () => {
  const { runtime, trace, cast } = await deployer(
    async () => ({ conclusion: "completed", observed: {} }),
    true,
  );
  await runtime.runTask({ taskId: task, kind: "deploy", plan: plan("restart-worker") });
  const asked = required(trace.events().find(({ kind }) => kind === "ask-principal"));
  expect(asked.chat?.text).toContain('Parameters: {"command":"restart-worker"}');
  const [pending] = runtime.pendingApprovals();
  const answer = await cast.approval(principal.name, required(pending).actionDigest, task);
  await runtime.submitApproval(answer);
  expect(trace.events().at(-1)).toMatchObject({ kind: "decision", outcome: "go" });
});

it.each([
  ["the go", 1],
  ["the accountability check", 0],
])("gives one accountability verdict and stops when %s of an effect cannot be written (CORE-OUT-9a)", async (_, passes) => {
  let calls = 0;
  const { runtime, trace, ledger } = await deployer(async () => {
    calls++;
    return { conclusion: "completed", observed: {} };
  });
  const failure = new Error("Fictional append failure");
  const append = ledger.append.bind(ledger);
  let lost = 0;
  let accountability = 0;
  ledger.append = (record, ...rest) => {
    const row = record as { type: string; check?: string; verdict?: string; outcome?: string };
    const go = row.type === "gate-decision" && row.outcome === "go";
    const pass = row.type === "gate-check" && row.check === "evidence" && row.verdict === "pass";
    if (pass) accountability++;
    if (!lost && (passes ? go : pass)) {
      lost++;
      throw failure;
    }
    return append(record, ...rest);
  };
  await expect(
    runtime.runTask({ taskId: task, kind: "deploy", plan: plan("restart-worker") }),
  ).rejects.toBe(failure);
  expect([lost, accountability, calls]).toEqual([1, 1, 0]);
  const reason = "record-unavailable";
  const rows = ledger.entries().map(({ record }) => record);
  expect(
    rows.filter(({ type, check }) => type === "gate-check" && check === "evidence"),
  ).toMatchObject([{ verdict: "indeterminate", reason }]);
  expect(
    rows.filter(({ type, gate }) => type === "gate-decision" && gate === "outbound-gate"),
  ).toMatchObject([{ outcome: "stop", reason }]);
  expect(verifyLedger(ledger.entries()).ok).toBe(true);
  const events = trace.events().filter(({ part }) => part === "outbound-gate");
  expect(events.filter(({ check }) => check === "evidence")).toMatchObject([
    { verdict: "indeterminate", reason },
  ]);
  expect(events.filter(({ kind }) => kind === "decision")).toMatchObject([
    { outcome: "stop", reason },
  ]);
  expect(gateRunProblems(trace.events())).toEqual([]);
});
