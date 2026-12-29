// AUTHORED-BY Claude Opus 5.6
/**
 * The invariant of `AgentRuntime.evaluated`: whatever write, mirror flush or save fails, and
 * whenever a stop or a crash comes, an evaluation has one accountability verdict and one decision,
 * the record and the trace show the same ones, and nothing goes out without its go. A relayed
 * message has its own table in outbound-content-binding.test.ts, and a delivery by reference in
 * solid-by-reference.test.ts, each with its fixture.
 */
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { AsyncResource } from "async_hooks";
import { expect, it, vi } from "vitest";
import { gateRunProblems } from "../src/engine/gate-runs.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import type { AgentRuntime } from "../src/runtime/agent.js";
import type { EffectResult, OperationHandler } from "../src/runtime/operations.js";
import { verifyLedger } from "../src/store/ledger.js";
import { recordWait } from "../src/trace/types.js";
import { powerCut } from "./helpers/power-cut.js";
import {
  controlsFixture,
  operation,
  principal,
  required,
  sender,
} from "./helpers/runtime-controls.js";

const kinds = ["message", "withdrawal", "effect"] as const;
type Kind = (typeof kinds)[number];
/** What fails, and at which write, flush or save of the release. */
interface Fault {
  readonly at: "row" | "flush" | "save";
  readonly number: number;
  readonly how:
    | "is lost"
    | "is lost, and all after it"
    | "ends the process"
    | "gives false"
    | "throws"
    | "gives false and recovers"
    | "waits for a stop"
    | "gives false twice, with a stop between"
    | "gives false and recovers after a stop"
    | "gives false and does not recover before a stop";
}

const task = "urn:task:restart";
const effectKey = "urn:effect:restart";
const effectPlan = {
  adapter: "urn:adapter:deploy",
  key: effectKey,
  activityType: "urn:activity:restart",
  params: {},
  intent: {
    action: "use" as const,
    operation: operation.id,
    target: operation.id,
    recipient: sender.party,
    conversation: task,
    parameters: {},
  },
};
interface Verdict {
  readonly type?: string;
  readonly part?: string;
  readonly kind?: string;
  readonly gate?: string;
  readonly gateRun?: number;
  readonly check?: string;
  readonly verdict?: string;
  readonly outcome?: string;
  readonly reason?: string;
  readonly rule?: unknown;
}

async function attempt(kind: Kind, fault?: Fault) {
  const approved = kind === "effect";
  const f = await controlsFixture(approved, !approved);
  const disk = await powerCut(f.now);
  const count = { row: 0, flush: 0, save: 0 };
  let sending = false;
  let stopping: Promise<unknown> | undefined;
  let calls = 0;
  let mirror: () => Promise<boolean> = async () => false;
  const hits = (at: Fault["at"]) => {
    if (!sending) return false;
    count[at]++;
    if (fault?.at !== at) return false;
    return (
      count[at] === fault.number ||
      (fault.how.includes("twice") && count[at] === fault.number + 1) ||
      (fault.how === "is lost, and all after it" && count[at] > fault.number)
    );
  };
  const execute = async (): Promise<EffectResult> => {
    calls++;
    return { conclusion: "completed", observed: {} };
  };
  // The stop comes from outside the step that is waiting.
  const stop = AsyncResource.bind(async () => {
    stopping = runtime.stop(await f.instruction("stop", 1)).catch(() => undefined);
    await vi.waitFor(() => expect(runtime["stopped"]).toBe(true));
  });
  const open = () => {
    const { ledger, store, recordMirror } = disk.open();
    mirror = recordMirror.flush;
    const append = ledger.append.bind(ledger);
    ledger.append = (record, ...rest) => {
      if (hits("row")) {
        if (fault?.how === "ends the process") disk.cut();
        throw new Error("Fictional append failure");
      }
      if (disk.isCut()) throw new Error("The process is gone");
      return append(record, ...rest);
    };
    const stops = fault?.how.includes("stop");
    const recovers = fault?.how.includes("recover") || fault?.how.includes("twice");
    return f.make({
      ledger,
      store: {
        ...store,
        save: (state) => {
          if (hits("save")) {
            if (fault?.how === "ends the process") disk.cut();
            throw new Error("Fictional save failure");
          }
          store.save(state);
        },
      },
      handlers: [
        kind === "withdrawal"
          ? { ...quote, intentForProposal: (ctx) => required(f.handler.intentForInvoke?.(ctx, {})) }
          : f.handler,
      ],
      effects: [{ id: effectPlan.adapter, execute, reconcile: execute }],
      gates: {
        sink: f.trace.sink("receiver"),
        recordMirror: {
          flush: async () => {
            if (!hits("flush")) return recordMirror.flush();
            if (fault?.how === "ends the process") disk.cut();
            if (fault?.how === "throws") throw new Error("Fictional mirror failure");
            if (fault?.how === "waits for a stop") {
              await stop();
              return recordMirror.flush();
            }
            return false;
          },
          ...(recovers
            ? {
                recover: async () => {
                  if (stops) await stop();
                  if (fault?.how.includes("not recover")) throw new Error("Still away");
                },
                maxWaitMs: 60_000,
              }
            : {}),
        },
      },
    });
  };
  let runtime: AgentRuntime = await open();
  try {
    let send: () => Promise<unknown> = () => f.start(runtime);
    if (kind === "withdrawal") {
      const offered = await runtime.startNegotiation({
        peer: sender,
        operation,
        terms: { price: 450 },
        models: [],
        discover: false,
        configuration: CONFIG_ED25519,
      });
      const { conversation } = required(offered.outbound[0]);
      send = () => runtime.withdrawOffer(conversation);
    } else if (kind === "effect") {
      await runtime.runTask({ taskId: task, kind: "deploy", plan: effectPlan });
      const { actionDigest } = required(runtime.pendingApprovals()[0]);
      const approval = await f.cast.approval(principal.name, actionDigest, task);
      send = () => runtime.submitApproval(approval);
    }
    await runtime.checkpoint();
    const outbox = () => runtime.undeliveredOutbound().map(({ id }) => id);
    const earlier = outbox();
    const rowsBefore = disk.rows().length;
    const eventsBefore = f.trace.events().length;
    sending = true;
    await send().catch(() => undefined);
    await stopping;
    sending = false;
    const events = f.trace.events().slice(eventsBefore);
    const rows = disk
      .rows()
      .slice(rowsBefore)
      .map(({ record }) => record as Verdict);
    const queued = () => outbox().filter((id) => !earlier.includes(id)).length;
    const own = {
      trace: events.filter(({ part, kind }) => part === "outbound-gate" && kind !== undefined),
      record: rows.filter(({ gate, type }) => gate === "outbound-gate" && type !== "record-wait"),
    };
    const view = (written: readonly Verdict[]) =>
      written.map(({ gateRun, check, verdict, outcome, reason }) =>
        outcome
          ? [gateRun, "decision", outcome, reason ?? "evidence-complete"]
          : [gateRun, check, verdict, reason],
      );
    const waits = events.filter(recordWait);
    const suspended = waits[0]?.gateRun;
    const judged = (own.trace as Verdict[]).filter(({ gateRun }) => gateRun !== suspended);
    /** A wait leaves its run with no accountability verdict and no decision. */
    const unsettled = [own.trace as Verdict[], own.record].flatMap((written) =>
      written.filter(
        ({ gateRun, check, outcome }) =>
          suspended !== undefined &&
          gateRun === suspended &&
          (outcome !== undefined || check === "evidence"),
      ),
    );
    const found = {
      count: { ...count },
      calls,
      queued: disk.isCut() || stopping ? 0 : queued(),
      trace: view(own.trace as Verdict[]),
      record: view(own.record),
      decisions: judged.flatMap(({ outcome, reason }) => (outcome ? [[outcome, reason]] : [])),
      accountability: judged.filter(({ kind, check }) => kind === "check" && check === "evidence"),
      lostRules: own.record
        .filter(({ reason }) => reason === "record-unavailable")
        .map(({ rule }) => rule),
      problems: gateRunProblems(events),
      waits: waits.length,
      unsettled,
      first: judged[0]?.check,
      cut: disk.isCut(),
      used: Object.keys(runtime["state"].usedApprovals).length,
      held: Object.keys(runtime["state"].outbox).length - earlier.length,
    };
    // Another process opens what was saved.
    runtime.close();
    const before = calls;
    runtime = await open();
    runtime.recoverRecord();
    const reopened = {
      queued: queued(),
      stopped: runtime["stopped"],
      used: Object.keys(runtime["state"].usedApprovals).length,
      status: runtime["state"].effects[effectKey]?.status,
    };
    await runtime.recover();
    await runtime.checkpoint();
    const after = disk.rows();
    const goes = after
      .slice(rowsBefore)
      .filter(({ record }) => record.outcome === "go" && record.gate === "outbound-gate").length;
    return {
      ...found,
      reopened,
      recovered: { calls: calls - before, goes, chain: verifyLedger(after).ok },
      audit: await runtime.auditRecord(),
      mirrored: (await mirror()) && disk.mirrored() === disk.rows().length,
    };
  } finally {
    runtime.close();
    disk.remove();
  }
}

const quote: OperationHandler = {
  description: {
    ...operation,
    label: "Fictional quote",
    pattern: "negotiate",
    access: "public",
    roles: ["initiator", "responder"],
    models: [],
    effects: [],
    outcomes: [],
  },
  requiresRepresentation: false,
  contentProfile: { vocabulary: { "terms.price": { type: "number", values: [450] } } },
};

const hows = {
  row: ["is lost", "is lost, and all after it", "ends the process"],
  flush: [
    "gives false",
    "throws",
    "gives false and recovers",
    "waits for a stop",
    "gives false twice, with a stop between",
    "gives false and recovers after a stop",
    "gives false and does not recover before a stop",
    "ends the process",
  ],
  save: ["is lost", "ends the process"],
} as const;

const table = kinds.flatMap((kind) =>
  (["row", "flush", "save"] as const).flatMap((at) => hows[at].map((how) => ({ kind, at, how }))),
);
it.each(table)("keeps the invariant when a $at of a $kind $how (CORE-OUT-9a)", async ({
  kind,
  at,
  how,
}) => {
  const whole = await attempt(kind);
  expect(whole).toMatchObject({ decisions: [["go", undefined]], problems: [], mirrored: true });
  expect(whole.accountability).toMatchObject([{ verdict: "pass" }]);
  expect(whole.count[at]).toBeGreaterThan(1);
  for (let number = 1; number <= whole.count[at]; number++) {
    const found = await attempt(kind, { at, number, how });
    const { decisions, accountability, reopened, recovered } = found;
    const name = `${at} ${number} ${how}`;
    const [[outcome, reason] = [], ...more] = decisions;
    // The record and the trace show the same verdicts and the same decision, and only one.
    expect.soft(found.trace, name).toEqual(found.record);
    expect.soft(more, name).toEqual([]);
    expect.soft(accountability.length, name).toBeLessThan(2);
    const silent = how === "ends the process" || how === "is lost, and all after it";
    // An effect is planned, and its approval kept, before its evaluation starts.
    const unopened = kind === "effect" && at === "row" && number < 3;
    if (!silent && !unopened) {
      expect.soft(outcome, name).toMatch(/^(go|stop)$/);
      expect.soft(found.problems, name).toEqual([]);
    }
    if (outcome !== "go") {
      // Nothing went out, and nothing is left that can.
      expect.soft(found, name).toMatchObject({ calls: 0, queued: 0, held: 0, used: 0 });
      expect.soft(reopened, name).toMatchObject({ queued: 0, used: 0 });
      expect.soft(recovered, name).toMatchObject({ calls: 0, goes: 0 });
    } else {
      expect.soft(accountability, name).toMatchObject([{ verdict: "pass" }]);
      // What was not saved is undone after a restart, with its go.
      const undone = reopened.queued === 0 && reopened.status !== "concluded";
      if (undone && reopened.status !== "attempting")
        expect.soft(recovered, name).toMatchObject({ calls: 0, goes: 0 });
    }
    expect.soft(found.unsettled, name).toEqual([]);
    expect.soft(found.waits, name).toBe(how.includes("and recovers") ? 1 : 0);
    if (how === "gives false and recovers") expect.soft(found.first, name).toBe(whole.first);
    if (how === "gives false twice, with a stop between") {
      const why = "stopped-by-principal";
      const run = found.trace.at(-1)?.[0];
      expect.soft(run, name).toEqual(expect.any(Number));
      expect.soft(accountability, name).toMatchObject([{ verdict: "fail", reason: why }]);
      expect.soft(found.trace.slice(-2), name).toEqual([
        [run, "evidence", "fail", why],
        [run, "decision", "stop", why],
      ]);
    }
    if (how.includes("stop")) expect.soft(reason, name).toBe("stopped-by-principal");
    else if (how === "gives false and recovers") expect.soft(outcome, name).toBe("go");
    else if (outcome === "stop") {
      expect.soft(reason, name).toBe("record-unavailable");
      expect.soft(accountability, name).toMatchObject([{ verdict: "indeterminate", reason }]);
      expect.soft(found.lostRules, name).toEqual(["CORE-OUT-9a", "CORE-OUT-9a"]);
    }
    // The chain holds after the restart, and the principal's copy is the same as ours.
    expect.soft(recovered.chain, name).toBe(true);
    expect.soft(found.mirrored, name).toBe(true);
    expect.soft(found.audit, name).toMatchObject({ ok: true, outside: [] });
  }
}, 300_000);
