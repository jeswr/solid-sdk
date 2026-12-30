// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import type { JsonObject } from "../src/core/types.js";
import { gateRunProblems } from "../src/engine/gate-runs.js";
import { signApproval } from "../src/mechanisms/mandate.js";
import type { EffectResult } from "../src/runtime/operations.js";
import { verifyLedger } from "../src/store/ledger.js";
import type { RuntimeState } from "../src/store/state.js";
import { powerCut } from "./helpers/power-cut.js";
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
  expect(ledger.entries().at(-1)?.record).toMatchObject({
    type: "outcome",
    reason,
    detail: "The deployment tool answered in its own words.",
  });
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
  const { runtime, trace, cast, ledger } = await deployer(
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
  const rows = ledger.entries().map(({ record }) => record);
  expect(rows.filter((row) => row.type === "approval-requested")).toEqual([
    expect.objectContaining({
      issuer: principal.party,
      rule: expect.any(String),
      reason: "approval-required",
    }),
  ]);
  expect(rows.filter((row) => row.type === "approval-consumed")).toEqual([
    expect.objectContaining({
      actionDigest: required(pending).actionDigest,
      actionId: expect.any(String),
      configuration: expect.any(String),
      id: expect.any(String),
      at: expect.any(String),
    }),
  ]);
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

it.each([
  ["one write is lost", 1],
  ["the record takes no outcome before a restart", Number.POSITIVE_INFINITY],
])("keeps the refusal when %s (CORE-C-1d, CORE-R-1)", async (_, losses) => {
  const f = await controlsFixture(false, true);
  const calls: string[] = [];
  const effects = [
    {
      id: "urn:adapter:deploy",
      execute: async (): Promise<EffectResult> => {
        const rows = f.ledger.entries().map(({ record }) => record);
        const go = rows.findLast(
          ({ type, outcome }) => type === "gate-decision" && outcome === "go",
        );
        calls.push(`execute after run ${go?.gateRun}`);
        return calls.length === 1
          ? { conclusion: "not-executed", reason: "The tool was busy." }
          : { conclusion: "completed", observed: {} };
      },
      reconcile: async (): Promise<EffectResult> => {
        calls.push("reconcile");
        return { conclusion: "not-executed", reason: "The tool has no such request." };
      },
    },
  ];
  const make = () => f.make({ gates: { sink: f.trace.sink("receiver") }, effects });
  let runtime = await make();
  const append = f.ledger.append.bind(f.ledger);
  let lost = 0;
  f.ledger.append = (record, ...rest) => {
    if (record.type === "outcome" && lost < losses) {
      lost++;
      throw new Error("Fictional append failure");
    }
    return append(record, ...rest);
  };
  const run = runtime.runTask({ taskId: task, kind: "deploy", plan: plan("restart-worker") });
  if (losses === 1) {
    await run;
    expect(conclusions(f)).toEqual(["not-executed"]);
    expect(calls).toHaveLength(1);
    return;
  }
  await expect(run).rejects.toThrow("Fictional append failure");
  f.ledger.append = append;
  runtime.close();
  runtime = await make();
  await runtime.reconcile();
  expect(calls).toHaveLength(1);
  expect(conclusions(f)).toEqual(["not-executed"]);
  expect(gateRunProblems(f.trace.events())).toEqual([]);
});

/** Gives the one pending result the shape of a state saved before the ledger head was kept. */
function forgetHead(store: { load(): RuntimeState; save(state: RuntimeState): void }) {
  const state = store.load();
  const [pending, ...others] = Object.entries(state.effects).filter(([, e]) => e.unrecorded);
  expect(others).toEqual([]);
  const [key, effect] = required(pending);
  const { after: _after, ...unrecorded } = required(effect.unrecorded);
  state.effects[key] = { ...effect, unrecorded };
  store.save(state);
}

it.each([
  ["", false],
  [", in a state saved without the ledger head", true],
])("records the saved refusal once%s (CORE-R-1)", async (_, old) => {
  const f = await controlsFixture(false, true);
  const execute = vi
    .fn<() => Promise<EffectResult>>()
    .mockResolvedValueOnce({ conclusion: "not-executed", reason: "The tool was busy." })
    .mockResolvedValue({ conclusion: "completed", observed: {} });
  const reconcile = async (): Promise<EffectResult> => ({
    conclusion: "not-executed",
    reason: "The tool has no such request.",
  });
  const effects = [{ id: "urn:adapter:deploy", execute, reconcile }];
  const make = () => f.make({ gates: { sink: f.trace.sink("receiver") }, effects });
  const append = f.ledger.append.bind(f.ledger);
  const lose = (conclusion?: string) => {
    f.ledger.append = (record, ...rest) => {
      if (
        record.type === "outcome" &&
        (!conclusion || (record as JsonObject).conclusion === conclusion)
      )
        throw new Error("Fictional append failure");
      return append(record, ...rest);
    };
  };
  let runtime = await make();
  lose();
  const run = runtime.runTask({ taskId: task, kind: "deploy", plan: plan("restart-worker") });
  await expect(run).rejects.toThrow("Fictional append failure");
  runtime.close();
  if (old) forgetHead(f.store);
  runtime = await make();
  f.ledger.append = append;
  await runtime.reconcile();
  runtime.close();
  runtime = await make();
  await runtime.recover();
  expect(execute).toHaveBeenCalledTimes(1);
  expect(conclusions(f)).toEqual(["not-executed"]);
});

it("finalises a saved refusal without reconciling it again", async () => {
  const f = await controlsFixture();
  const execute = async (): Promise<EffectResult> => ({
    conclusion: "not-executed",
    reason: "declined",
  });
  const reconcile = vi.fn(
    async (): Promise<EffectResult> => ({ conclusion: "uncertain", reason: "offline" }),
  );
  const make = () => f.make({ effects: [{ id: "urn:adapter:deploy", execute, reconcile }] });
  const runtime = await make();
  const append = f.ledger.append.bind(f.ledger);
  f.ledger.append = (record, ...rest) => {
    if (record.type === "outcome") throw new Error("lost result row");
    return append(record, ...rest);
  };
  await expect(
    runtime.runTask({ taskId: task, kind: "deploy", plan: plan("restart-worker") }),
  ).rejects.toThrow("lost result row");
  runtime.close();
  f.ledger.append = append;
  const reopened = await make();
  await reopened.recover();
  expect(reconcile).not.toHaveBeenCalled();
  expect(conclusions(f)).toEqual(["not-executed"]);
  expect(Object.values(f.store.load().effects)[0]).toMatchObject({
    status: "concluded",
    conclusion: "not-executed",
  });
  reopened.close();
});

it("keeps the outcome that a file ledger holds past its saved head (CORE-R-1)", async () => {
  const f = await controlsFixture(false, true);
  const disk = await powerCut(f.now);
  const execute = vi.fn(
    async (): Promise<EffectResult> => ({ conclusion: "completed", observed: {} }),
  );
  const effects = [{ id: "urn:adapter:deploy", execute, reconcile: execute }];
  const make = () => {
    const { ledger, store } = disk.open();
    return f.make({ ledger, store, gates: { sink: f.trace.sink("receiver") }, effects });
  };
  const outcomes = () =>
    disk.rows().flatMap(({ record }) => (record.type === "outcome" ? [record.conclusion] : []));
  try {
    let runtime = await make();
    disk.cutBeforeSaving(() => outcomes().length > 0);
    await runtime
      .runTask({ taskId: task, kind: "deploy", plan: plan("restart-worker") })
      .catch(() => undefined);
    expect(disk.isCut()).toBe(true);
    runtime = await make();
    await runtime.recover();
    // The next write takes out what the saved head does not cover.
    const other = plan("restart-other");
    const conversation = "urn:task:other";
    await runtime.runTask({
      taskId: conversation,
      kind: "deploy",
      plan: { ...other, intent: { ...other.intent, conversation } },
    });
    expect(outcomes()).toEqual(["completed", "completed"]);
    expect(execute).toHaveBeenCalledTimes(2);
    expect(verifyLedger(disk.rows()).ok).toBe(true);
    runtime.close();
  } finally {
    disk.remove();
  }
});

it("records an outcome once when the ledger fails after it took the row (CORE-R-1)", async () => {
  const f = await controlsFixture(false, true);
  const execute = vi.fn(
    async (): Promise<EffectResult> => ({
      conclusion: "completed",
      observed: { restarted: true },
    }),
  );
  const effects = [{ id: "urn:adapter:deploy", execute, reconcile: execute }];
  const make = () => f.make({ gates: { sink: f.trace.sink("receiver") }, effects });
  let runtime = await make();
  const append = f.ledger.append.bind(f.ledger);
  let failures = 0;
  f.ledger.append = (record, ...rest) => {
    const entry = append(record, ...rest);
    if (record.type !== "outcome") return entry;
    failures++;
    throw new Error("Fictional failure after the append");
  };
  const result = await runtime.runTask({
    taskId: task,
    kind: "deploy",
    plan: plan("restart-worker"),
  });
  expect(result.effect?.conclusion).toBe("completed");
  expect(failures).toBe(1);
  expect(conclusions(f)).toEqual(["completed"]);
  f.ledger.append = append;
  runtime.close();
  runtime = await make();
  await runtime.recover();
  expect(conclusions(f)).toEqual(["completed"]);
  expect(execute).toHaveBeenCalledOnce();
});

it.each([
  ["before its row is written", false, false, { restarted: true }],
  ["after its row is written", true, false, { restarted: true }],
  [
    "before its row is written, in a state saved without the ledger head,",
    false,
    true,
    { restarted: true },
  ],
  [
    "after its row is written, in a state saved without the ledger head,",
    true,
    true,
    { restarted: true },
  ],
  // The record keeps only a digest of a part of a joint message.
  [
    "after its private row is written, in a state saved without the ledger head,",
    true,
    true,
    { partial: true },
  ],
])("concludes with a result that was observed %s and a restart (CORE-R-1)", async (_, written, old, observed) => {
  const f = await controlsFixture(false, true);
  const execute = vi.fn(async (): Promise<EffectResult> => ({ conclusion: "completed", observed }));
  const effects = [{ id: "urn:adapter:deploy", execute, reconcile: execute }];
  const make = () => f.make({ gates: { sink: f.trace.sink("receiver") }, effects });
  let runtime = await make();
  const append = f.ledger.append.bind(f.ledger);
  const save = f.store.save.bind(f.store);
  if (!written)
    f.ledger.append = (record, ...rest) => {
      if (record.type === "outcome") throw new Error("Fictional failure");
      return append(record, ...rest);
    };
  f.store.save = (state) => {
    if (conclusions(f).length) throw new Error("Fictional failure");
    save(state);
  };
  const run = runtime.runTask({ taskId: task, kind: "deploy", plan: plan("restart-worker") });
  await expect(run).rejects.toThrow("Fictional failure");
  f.ledger.append = append;
  f.store.save = save;
  if (old) forgetHead(f.store);
  runtime.close();
  runtime = await make();
  await runtime.recover();
  expect(conclusions(f)).toEqual(["completed"]);
  expect(execute).toHaveBeenCalledOnce();
  const [effect] = Object.values(runtime["state"].effects);
  expect(effect).toMatchObject({ status: "concluded", conclusion: "completed", attempts: 1 });
  expect(effect).not.toHaveProperty("unrecorded");
});

it.each([
  ["runs", "is still valid", 90_000],
  ["does not run", "has ended", 30_000],
])("%s an effect when its approval %s once the record is back (CORE-OUT-9a)", async (outcome, _, validFor) => {
  const f = await controlsFixture(true, false);
  let calls = 0;
  let writing = true;
  const execute = async (): Promise<EffectResult> => {
    calls++;
    return { conclusion: "completed", observed: {} };
  };
  const runtime = await f.make({
    gates: {
      sink: f.trace.sink("receiver"),
      recordMirror: {
        flush: async () => writing,
        recover: async () => {
          f.advance(60_000);
          writing = true;
        },
        maxWaitMs: 120_000,
      },
    },
    effects: [{ id: "urn:adapter:deploy", execute, reconcile: execute }],
  });
  await runtime.runTask({ taskId: task, kind: "deploy", plan: plan("restart-worker") });
  const [pending] = runtime.pendingApprovals();
  const issuedAt = f.now();
  const approval = await signApproval(f.cast.get(principal.name).ownerKey, {
    type: "OwnerApproval",
    id: "urn:approval:effect",
    issuer: principal.party,
    actor: principal.actor,
    conversation: task,
    actionDigest: required(pending).actionDigest,
    decision: "approve",
    issuedAt: issuedAt.toISOString(),
    validUntil: new Date(issuedAt.getTime() + validFor).toISOString(),
  });
  writing = false;
  const from = f.trace.events().length;
  await runtime.submitApproval(approval);
  const events = f.trace.events().slice(from);
  const decisions = events.filter(
    ({ part, kind }) => part === "outbound-gate" && kind === "decision",
  );
  expect(calls).toBe(outcome === "runs" ? 1 : 0);
  expect(decisions.filter(({ outcome }) => outcome === "go")).toHaveLength(calls);
  expect(decisions.map(({ outcome }) => outcome)).not.toContain("ask-more");
  expect(gateRunProblems(f.trace.events())).toEqual([]);
});

it.each([
  ["for an action that is not waiting", { actionDigest: `sha-256:${"0".repeat(64)}` }, 0, [1]],
  ["that names another conversation", { conversation: "urn:conversation:other" }, 0, []],
  ["that has ended", {}, 60_000, []],
  ["that was used already", undefined, 0, []],
])("records the refusal of a signed approval %s, saves it and then shows it (CORE-R-1, CORE-R-2)", async (_, change, wait, events) => {
  const f = await controlsFixture(true, false);
  const execute = async (): Promise<EffectResult> => ({ conclusion: "completed", observed: {} });
  const refusals = () =>
    f.ledger
      .entries()
      .map(({ record }) => record)
      .filter(({ type }) => type === "approval-refused");
  const shown: number[] = [];
  let saved = 0;
  const save = f.store.save.bind(f.store);
  f.store.save = (state) => {
    save(state);
    saved = refusals().length;
  };
  const runtime = await f.make({
    gates: {
      sink: {
        agent: "receiver",
        emit: (event) => {
          if (event.part === "principal" && event.outcome === "refuse") shown.push(saved);
        },
      },
    },
    effects: [{ id: "urn:adapter:deploy", execute, reconcile: execute }],
  });
  await runtime.runTask({ taskId: task, kind: "deploy", plan: plan("restart-worker") });
  const [pending] = runtime.pendingApprovals();
  const issuedAt = f.now();
  const signed = {
    type: "OwnerApproval" as const,
    id: "urn:approval:effect",
    issuer: principal.party,
    actor: principal.actor,
    conversation: task,
    actionDigest: required(pending).actionDigest,
    decision: "approve" as const,
    issuedAt: issuedAt.toISOString(),
    validUntil: new Date(issuedAt.getTime() + 30_000).toISOString(),
    ...change,
  };
  const approval = await signApproval(f.cast.get(principal.name).ownerKey, signed);
  if (!change) await runtime.submitApproval(approval);
  f.advance(wait);
  expect(await runtime.submitApproval(approval)).toMatchObject({ reason: "approval-denied" });
  expect(saved).toBe(1);
  expect(refusals()).toEqual([
    expect.objectContaining({
      id: signed.id,
      actionDigest: signed.actionDigest,
      reason: "approval-denied",
    }),
  ]);
  expect(shown).toEqual(events);
});
