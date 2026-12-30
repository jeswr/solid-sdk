// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// sst-ans.57 (CORE-E-11, CORE-OUT-10): a stopped agent may still end access that it granted
// itself, in a gate run of its own, and does nothing else.
import { beforeAll, expect, it, vi } from "vitest";
import { gateRunProblems } from "../src/engine/gate-runs.js";
import { loadCase } from "../src/engine/load.js";
import { runScenario } from "../src/engine/run.js";
import type { GateContext } from "../src/gates/common.js";
import { signMandate } from "../src/mechanisms/mandate.js";
import { signPrincipalInstruction } from "../src/mechanisms/statements.js";
import { testKey } from "../src/reference/keys.js";
import type { AgentRuntime } from "../src/runtime/agent.js";
import type { EffectPlan } from "../src/runtime/operations.js";
import { POD_ACCESS_ADAPTER, type PodGrant, WITHDRAW_ACCESS } from "../src/standins/pod-access.js";
import type { RuntimeState } from "../src/store/state.js";
import type { TraceEvent, TraceFile } from "../src/trace/types.js";

const configuration = "data-access-by-reference-solid";
const root = new URL("..", import.meta.url).pathname;
const item = "urn:awp:evidence:harbourbank-deposit-2026-10";
const resource = "https://fictional-evidence-pod.example/sam/evidence/harbourbank-deposit-2026-10";
const lender = "https://northbank.example/agents/intake#agent";
const actor = "https://agents.hostco.example/sam#agent";
const day = 86_400_000;
const due = 59 * day + 1;

type Hook = NonNullable<NonNullable<Parameters<typeof runScenario>[2]>["beforeSolidStep"]>;
type Fixture = Parameters<Hook>[0];
type Entry = Record<string, unknown>;

async function run(step: string, hook: (f: World) => Promise<void> | void): Promise<TraceFile> {
  const { profile, scenario } = loadCase(root, "mortgage-main");
  scenario.branches = [];
  scenario.configurations.find((e) => e.id === configuration)!.world.branches = [];
  scenario.stopAfter = step;
  let ran = false;
  const paths = await runScenario(profile, scenario, {
    configuration,
    compare: false,
    testOnly: true,
    beforeSolidStep: async (fixture) => {
      if (fixture.step.id !== step) return;
      ran = true;
      await hook(await world(fixture));
    },
  });
  expect(ran).toBe(true);
  return paths.find((p) => p.path === "main")!.trace!;
}

interface World extends Fixture {
  sender: AgentRuntime;
  state: () => RuntimeState;
  instruct: (action: "stop" | "resume", sequence: number) => Promise<void>;
  reads: () => Promise<number>;
  records: () => Entry[];
  puts: () => number;
}

async function world(fixture: Fixture): Promise<World> {
  const sender = fixture.runtimes.get("sam-agent")!;
  const read = fixture.pod.storage.client(lender, await testKey("engine/north-agent/actor"));
  const key = await testKey("engine/sam-agent/owner");
  return {
    ...fixture,
    sender,
    state: () => Reflect.get(sender, "state") as RuntimeState,
    instruct: async (action, sequence) => {
      const at = Reflect.get(sender, "clock") as () => Date;
      const issuedAt = at.call(sender);
      const jws = await signPrincipalInstruction(key, {
        type: "PrincipalInstruction",
        action,
        sequence,
        issuer: "https://sam.example/#me",
        actor,
        issuedAt: issuedAt.toISOString(),
        validUntil: new Date(issuedAt.getTime() + 3_600_000).toISOString(),
      });
      expect(await sender[action](jws)).toMatchObject({ disposition: "local" });
    },
    reads: async () => (await read(resource)).status,
    records: () =>
      fixture.ledgers
        .get("sam-agent")!
        .entries()
        .map((e) => e.record as Entry),
    puts: () =>
      fixture.pod.storage.accessLog.filter((e) => e.method === "PUT" && e.url === `${resource}.acl`)
        .length,
  };
}

const after = (events: readonly TraceEvent[]) =>
  events.slice(events.findLastIndex((e) => e.kind === "principal-instruction"));
const goes = (events: readonly TraceEvent[]) =>
  events.filter(
    (e) =>
      e.agent === "sams-agent" &&
      e.part === "outbound-gate" &&
      e.kind === "decision" &&
      e.outcome === "go",
  );
const grantOf = (w: World) =>
  Object.values(w.state().duties.work).find((d) => d.kind === "withdraw-access")! as unknown as {
    id: string;
    status: string;
    grant: PodGrant;
  };

let expiry: { trace: TraceFile; records: Entry[] };
beforeAll(async () => {
  let records: Entry[] = [];
  const trace = await run("balance-read", async (w) => {
    await w.sender.revokeMandate();
    await w.instruct("stop", 1);
    const puts = w.puts();
    // Not due yet: a stopped agent leaves the access alone.
    await w.sender.dischargeDuties();
    await w.sender.recover();
    expect(w.puts()).toBe(puts);
    expect(await w.reads()).toBe(200);
    w.advance(due);
    await w.sender.dischargeDuties();
    expect(await w.reads()).toBe(403);
    expect(grantOf(w).status).toBe("discharged");
    await w.sender.recover();
    await w.sender.dischargeDuties();
    expect(w.puts()).toBe(puts + 1);
    records = w.records();
  });
  expiry = { trace, records };
}, 300_000);

it("ends due access while stopped, under a mandate that was withdrawn", () => {
  const { records } = expiry;
  const decided = records.findIndex(
    (r) =>
      r.type === "authorisation-decision" &&
      (r.policy as Entry).evaluator === "grant-withdrawal" &&
      r.outcome === "permit",
  );
  const intended = records.findIndex(
    (r) => r.type === "activity" && r.activityType === WITHDRAW_ACCESS,
  );
  const ended = records.findIndex((r) => r.type === "access-withdrawn" && r.reason === "expiry");
  const outcome = records.findIndex(
    (r) => r.type === "outcome" && r.activity === records[intended]?.id,
  );
  expect(decided).toBeGreaterThan(0);
  expect(intended).toBeGreaterThan(decided);
  expect(ended).toBeGreaterThan(intended);
  expect(outcome).toBeGreaterThan(ended);
  expect(records[outcome]).toMatchObject({ conclusion: "completed" });
  expect(records.filter((r) => r.type === "access-withdrawn")).toHaveLength(1);
});

it("shows it as one gate run that cites CORE-E-11, and the only go after the stop", () => {
  const events = after(expiry.trace.events);
  const [go, ...others] = goes(events);
  expect(others).toEqual([]);
  const checks = events.filter(
    (e) => e.agent === "sams-agent" && e.kind === "check" && e.gateRun === go?.gateRun,
  );
  expect(checks.map(({ check, verdict }) => [check, verdict])).toEqual([
    ["mandate", "pass"],
    ["recipient", "pass"],
    ["disclosure", "pass"],
    ["data-terms", "not-applicable"],
    ["limits-approval", "pass"],
    ["evidence", "pass"],
  ]);
  for (const check of ["mandate", "limits-approval"])
    expect(checks.find((e) => e.check === check)?.rule).toMatchObject({ id: "CORE-E-11" });
  expect(checks[0]?.caption).toMatch(/expired or been withdrawn/);
  expect(gateRunProblems(expiry.trace.events)).toEqual([]);
});

it("ends access the principal asks to end, and nothing the core or a task proposes", async () => {
  const trace = await run("balance-read", async (w) => {
    await w.instruct("stop", 1);
    const puts = w.puts();
    const { id } = grantOf(w);
    for (const reason of ["principal", "expiry"]) {
      const parameters = { duty: id, reason };
      const key = `urn:task:core:${reason}`;
      const plan = {
        adapter: POD_ACCESS_ADAPTER,
        key,
        params: parameters,
        activityType: WITHDRAW_ACCESS,
        intent: {
          action: "use",
          operation: WITHDRAW_ACCESS,
          target: WITHDRAW_ACCESS,
          purpose: "urn:purpose:pod-access-withdraw",
          conversation: key,
          parameters,
        },
      } as EffectPlan;
      expect(await w.sender.runTask({ taskId: key, kind: "withdraw-access", plan })).toMatchObject({
        task: { status: "denied" },
      });
      const own = Reflect.get(w.sender, "withdrawalPlan").call(
        w.sender,
        grantOf(w),
        reason,
      ) as EffectPlan;
      await w.sender.runTask({ taskId: own.key, kind: "withdraw-access", plan: own });
    }
    expect(w.puts()).toBe(puts);
    expect(await w.reads()).toBe(200);
    // An item that this agent never shared changes nothing.
    await w.sender.withdrawAccess("urn:awp:evidence:something-else");
    expect(w.puts()).toBe(puts);
    await w.sender.withdrawAccess(item);
    expect(await w.reads()).toBe(403);
    expect(w.records()).toContainEqual(
      expect.objectContaining({ type: "access-withdrawn", reason: "principal" }),
    );
    // Nothing is left to do, or to do twice, after the principal resumes the agent.
    await w.instruct("resume", 2);
    await w.sender.recover();
    w.advance(due);
    await w.sender.dischargeDuties();
    expect(w.puts()).toBe(puts + 1);
  });
  expect(gateRunProblems(trace.events)).toEqual([]);
}, 300_000);

it.each([
  ["the mandate expires", false],
  ["a rule requiring a named approver takes over", true],
] as const)(
  "ends access on the principal's request when %s during the effect save",
  async (_, replaced) => {
    await run("balance-read", async (w) => {
      expect(await w.reads()).toBe(200);
      const store = w.sender["store"];
      const save = store.save.bind(store);
      const { mandate } = w.sender["mandate"]!;
      const now = w.sender["clock"]().getTime();
      const changeAt = replaced ? now + 1000 : Date.parse(mandate.validUntil);
      if (replaced) {
        const rightOperand = new Date(changeAt).toISOString();
        const permissions = mandate.autonomous.permissions!;
        const withdrawal = permissions.find((rule) => rule.target === WITHDRAW_ACCESS)!;
        const jws = await signMandate(await testKey("engine/sam-agent/owner"), {
          ...mandate,
          version: mandate.version + 1,
          autonomous: {
            ...mandate.autonomous,
            permissions: permissions.map((rule) =>
              rule.id === withdrawal.id
                ? {
                    ...rule,
                    constraints: [
                      ...(rule.constraints ?? []),
                      { leftOperand: "dateTime", operator: "lt", rightOperand },
                    ],
                  }
                : rule,
            ),
          },
          withApproval: {
            ...mandate.withApproval,
            permissions: [
              ...(mandate.withApproval.permissions ?? []),
              {
                ...withdrawal,
                id: "urn:rule:withdrawal-with-approver",
                constraints: [
                  ...(withdrawal.constraints ?? []),
                  { leftOperand: "dateTime", operator: "gteq", rightOperand },
                ],
                approvals: {
                  count: 1,
                  people: ["https://northbank.example/#org"],
                  distinctFromRequester: false,
                },
              },
            ],
          },
        });
        expect(await w.sender.reloadMandate(jws)).toMatchObject({ ok: true });
        const duty = w.state().duties.work[grantOf(w).id]!;
        const { intent } = w.sender["withdrawalPlan"](duty, "principal");
        expect(
          w.sender["mandateDecision"](intent, rightOperand, new Map(), undefined, true),
        ).toMatchObject({
          outcome: "approval-required",
          matchedRule: "urn:rule:withdrawal-with-approver",
        });
      }
      const puts = w.puts();
      let crossed = false;
      using _saving = vi.spyOn(store, "save").mockImplementation((state) => {
        save(state);
        if (
          !crossed &&
          Object.values(state.effects).some(
            (effect) => effect.activityType === WITHDRAW_ACCESS && effect.status === "attempting",
          )
        ) {
          crossed = true;
          w.advance(changeAt - w.sender["clock"]().getTime());
        }
      });
      await w.sender.withdrawAccess(item);
      expect(crossed).toBe(true);
      expect(w.puts()).toBe(puts + 1);
      expect(await w.reads()).toBe(403);
      expect(grantOf(w).status).toBe("discharged");
      expect(w.records()).toContainEqual(
        expect.objectContaining({ type: "access-withdrawn", reason: "principal" }),
      );
    });
  },
  300_000,
);

it("leaves a grant that is not its own alone, and ends its own beside it", async () => {
  await run("balance-read", async (w) => {
    const { grant } = grantOf(w);
    const own = structuredClone(grant.pointer) as unknown as Record<string, unknown>;
    await w.instruct("stop", 1);
    const puts = w.puts();
    w.advance(due);
    const foreign = [
      { issuer: lender },
      { owner: "https://elsewhere.example/#me" },
      { resource: "https://elsewhere.example/evidence" },
      { id: `${resource}.acl#owner` },
    ].map((change, i) => {
      const id = `urn:duty:foreign:${i}`;
      const duty = structuredClone(grantOf(w)) as unknown as Entry & { grant: PodGrant };
      duty.id = id;
      duty.grant.pointer = { ...own, ...change } as unknown as PodGrant["pointer"];
      return [id, duty] as const;
    });
    const work = w.state().duties.work as unknown as Record<string, unknown>;
    const mine = grantOf(w).id;
    Object.assign(work, Object.fromEntries(foreign));
    await w.sender.dischargeDuties();
    await w.sender.withdrawAccess(item);
    // Only the grant that this agent made has ended.
    expect(w.puts()).toBe(puts + 1);
    expect(work[mine]).toMatchObject({ status: "discharged" });
    for (const [id] of foreign) expect(work[id]).toMatchObject({ status: "pending" });
    expect(w.records().filter((r) => r.type === "access-withdrawn")).toEqual([
      expect.objectContaining({ pointer: own.id, reason: "expiry" }),
    ]);
    for (const [id] of foreign) delete work[id];
  });
}, 300_000);

it("stops when the decision cannot be written, and tries again later", async () => {
  const trace = await run("balance-read", async (w) => {
    await w.instruct("stop", 1);
    const puts = w.puts();
    w.advance(due);
    const deps = Reflect.get(Reflect.get(w.sender, "outbound"), "deps") as {
      gate: { recordMirror?: NonNullable<GateContext["recordMirror"]> };
    };
    const saved = deps.gate.recordMirror;
    const flush = vi.fn<() => Promise<boolean>>();
    for (const attempts of [
      // Unavailable from the start, available before the decision and lost after it, and a store
      // that rejects the write.
      [async () => false],
      [async () => true, async () => false],
      [
        async () => true,
        async () => {
          throw new Error("The store rejected the write");
        },
      ],
    ]) {
      flush.mockReset().mockResolvedValue(false);
      for (const attempt of attempts) flush.mockImplementationOnce(attempt);
      deps.gate.recordMirror = { flush };
      const known = w.records().length;
      await w.sender.dischargeDuties();
      expect(flush).toHaveBeenCalledTimes(attempts.length);
      expect(w.puts()).toBe(puts);
      expect(grantOf(w).status).toBe("pending");
      // A permitted decision and its activity are recorded only when the store seemed available,
      // and the activity then ends as not carried out.
      const added = w.records().slice(known);
      expect(added.some((r) => r.outcome === "permit")).toBe(attempts.length > 1);
      expect(added.filter((r) => r.type === "outcome")).toMatchObject(
        attempts.length > 1 ? [{ conclusion: "not-executed", reason: "record-unavailable" }] : [],
      );
    }
    expect(await w.reads()).toBe(200);
    if (saved) deps.gate.recordMirror = saved;
    else delete deps.gate.recordMirror;
    w.pod.storage.available = false;
    await w.sender.dischargeDuties();
    w.pod.storage.available = true;
    expect(grantOf(w).status).toBe("pending");
    expect(w.records()).toContainEqual(
      expect.objectContaining({ type: "access-withdrawal-failed" }),
    );
    await w.sender.dischargeDuties();
    expect(await w.reads()).toBe(403);
  });
  // Each attempt is one run with one evidence verdict, and only a written decision goes.
  const events = after(trace.events).filter((e) => e.agent === "sams-agent");
  const gate = events.filter(
    (e) => e.part === "outbound-gate" && (e.kind === "check" || e.kind === "decision"),
  );
  const runs = [...new Set(gate.map((e) => e.gateRun))].map((run) =>
    gate.filter((e) => e.gateRun === run),
  );
  const ended = runs.filter((run) =>
    run.some((e) => e.check === "mandate" && e.rule?.id === "CORE-E-11"),
  );
  const stop = [
    ["evidence", "indeterminate", "record-unavailable"],
    ["decision", "stop", "record-unavailable"],
  ];
  const go = [
    ["evidence", "pass", "evidence-complete"],
    ["decision", "go", undefined],
  ];
  expect(
    ended.map((run) =>
      run.slice(-2).map((e) => [e.check ?? e.kind, e.outcome ?? e.verdict, e.reason]),
    ),
  ).toEqual([stop, stop, stop, go, go]);
  for (const run of ended) expect(run.filter((e) => e.check === "evidence")).toHaveLength(1);
  expect(gateRunProblems(trace.events)).toEqual([]);
}, 300_000);

it("ends the run in a stop when its own ledger refuses a write, and tries again later", async () => {
  // Each write of the run that the ledger can refuse before the run has its decision.
  const refusals: ((record: Entry) => boolean)[] = [
    (r) => r.type === "gate-check" && r.check === "disclosure",
    (r) => r.type === "authorisation-decision",
    (r) => r.type === "activity",
    (r) => r.type === "gate-decision" && r.outcome === "go",
  ];
  let recorded: Entry[] = [];
  const trace = await run("balance-read", async (w) => {
    await w.instruct("stop", 1);
    const puts = w.puts();
    w.advance(due);
    const ledger = Reflect.get(w.sender, "ledger") as { append: (record: Entry) => unknown };
    const append = ledger.append.bind(ledger);
    for (const refused of refusals) {
      let threw = false;
      const spy = vi.spyOn(ledger, "append").mockImplementation((record) => {
        if (threw || !refused(record)) return append(record);
        threw = true;
        throw new Error("The ledger refused the write");
      });
      await w.sender.dischargeDuties();
      spy.mockRestore();
      expect(threw).toBe(true);
      expect(w.puts()).toBe(puts);
      expect(grantOf(w).status).toBe("pending");
    }
    await w.sender.dischargeDuties();
    expect(await w.reads()).toBe(403);
    recorded = [...w.records()];
  });
  // Everything else that the stopped agent tries still stops for that reason.
  const decisions = after(trace.events).filter(
    (e) =>
      e.agent === "sams-agent" &&
      e.part === "outbound-gate" &&
      e.kind === "decision" &&
      e.reason !== "stopped-by-principal",
  );
  expect(decisions.map((e) => [e.outcome, e.reason])).toEqual([
    ...refusals.map(() => ["stop", "record-unavailable"]),
    ["go", undefined],
  ]);
  // CORE-OUT-9a: each run gives one evidence verdict, in the trace and in the ledger.
  const verdicts = after(trace.events).filter(
    (e) => e.agent === "sams-agent" && e.part === "outbound-gate" && e.check === "evidence",
  );
  for (const { gateRun } of decisions)
    expect(verdicts.filter((e) => e.gateRun === gateRun)).toHaveLength(1);
  for (const { gateRun } of decisions)
    expect(
      recorded.filter(
        (r) =>
          r.type === "gate-check" &&
          r.gate === "outbound-gate" &&
          r.gateRun === gateRun &&
          r.check === "evidence",
      ),
    ).toHaveLength(1);
  expect(gateRunProblems(trace.events)).toEqual([]);
}, 300_000);

// CORE-OUT-9a: a crash must not take a go out of the record while its access has already ended.
it("saves the go before the request goes, and keeps the access when that save fails", async () => {
  await run("balance-read", async (w) => {
    await w.instruct("stop", 1);
    const puts = w.puts();
    w.advance(due);
    const store = Reflect.get(w.sender, "store") as { save: (state: RuntimeState) => void };
    const save = store.save.bind(store);
    const isGo = (r: Entry) =>
      r.type === "gate-decision" && r.gate === "outbound-gate" && r.outcome === "go";
    const known = w.records().filter(isGo).length;
    let lost = 0;
    const spy = vi.spyOn(store, "save").mockImplementation((state) => {
      if (!lost && w.records().filter(isGo).length > known) {
        lost++;
        throw new Error("The store refused the snapshot");
      }
      save(state);
    });
    await w.sender.dischargeDuties();
    expect(lost).toBe(1);
    expect(w.puts()).toBe(puts);
    expect(grantOf(w).status).toBe("pending");
    expect(w.records().findLast((r) => r.type === "outcome")).toMatchObject({
      conclusion: "not-executed",
      reason: "execution-failed",
    });
    // The saved head covers the go when the request reaches the pod.
    let covered: boolean | undefined;
    spy.mockImplementation((state) => {
      if (w.puts() === puts)
        covered =
          state.ledgerAuditHead?.seq === w.records().length &&
          w.records().filter(isGo).length === known + 2;
      save(state);
    });
    await w.sender.dischargeDuties();
    spy.mockRestore();
    expect(covered).toBe(true);
    expect(await w.reads()).toBe(403);
  });
}, 300_000);

it("cleans up a half-made grant while stopped", async () => {
  const trace = await run("consent", async (w) => {
    const storage = w.pod.storage;
    const client = storage.client.bind(storage);
    let lost = false;
    vi.spyOn(storage, "client").mockImplementation((...args) => {
      const request = client(...args);
      return async (url, init) => {
        const response = await request(url, init);
        if (!lost && String(url) === `${resource}.acl` && init?.method === "PUT" && response.ok) {
          lost = true;
          storage.available = false;
          throw new Error("The pod lost the response after committing the ACL");
        }
        return response;
      };
    });
    half = w;
  });
  const w = half!;
  w.pod.storage.available = true;
  expect(trace.events.length).toBeGreaterThan(0);
  expect(Object.keys(w.state().pendingPodGrants)).toHaveLength(1);
  expect(await w.reads()).toBe(200);
  await w.instruct("stop", 1);
  await w.sender.recover();
  expect(await w.reads()).toBe(403);
  expect(w.state().pendingPodGrants).toEqual({});
  expect(w.records()).toContainEqual(
    expect.objectContaining({ type: "access-withdrawn", reason: "release-failed" }),
  );
  expect(w.records()).toContainEqual(
    expect.objectContaining({
      type: "authorisation-decision",
      outcome: "permit",
      policy: expect.objectContaining({ evaluator: "grant-withdrawal" }),
    }),
  );
}, 300_000);
let half: World | undefined;
