// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { gateRunProblems } from "../src/engine/gate-runs.js";
import { outlineOf, type TraceEvent, type TraceEventInput } from "../src/trace/types.js";
import { controlsFixture } from "./helpers/runtime-controls.js";

type Part = "inbound-gate" | "outbound-gate";
const verdict = (part: Part, given: string): TraceEventInput =>
  ({
    part,
    kind: "check",
    check: part === "inbound-gate" ? "source" : "mandate",
    verdict: given,
    reason: "approval-required",
    actionDigest: "sha-256:action",
    caption: "A check.",
  }) as TraceEventInput;
const decision = (part: Part, outcome: string): TraceEventInput =>
  ({
    part,
    kind: "decision",
    outcome,
    actionDigest: "sha-256:action",
    caption: "A decision.",
  }) as TraceEventInput;

async function sinkFixture() {
  const f = await controlsFixture();
  const runtime = await f.make();
  const gates = runtime["options"].gates;
  const sink = runtime["outbound"]["deps"].gate.sink ?? gates?.sink;
  if (!sink) throw new Error("The gates have no sink");
  return { ...f, runtime, sink };
}

describe("the runtime's own guard on a gate run (CORE-C-2)", () => {
  it.each([
    ["outbound-gate", "go", "ask-principal"],
    ["outbound-gate", "go", "fail"],
    ["outbound-gate", "go", "indeterminate"],
    ["outbound-gate", "go", "ask-more"],
    ["inbound-gate", "admit", "ask-principal"],
  ] as const)("the %s cannot record %s over %s", async (part, outcome, blocking) => {
    const { sink, trace, ledger } = await sinkFixture();
    const before = ledger.entries().length;
    sink.emit(verdict(part, blocking));
    const recorded = ledger.entries().length;
    expect(recorded).toBeGreaterThan(before);
    expect(() => sink.emit(decision(part, outcome))).toThrow(
      `A gate run cannot end in ${outcome} over a blocking verdict`,
    );
    // Nothing says it went ahead, in the record or in the trace.
    expect(ledger.entries()).toHaveLength(recorded);
    expect(trace.events().some((e) => e.kind === "decision")).toBe(false);
  });
  it("lets a new run go after the run that asked has ended", async () => {
    const { sink, trace } = await sinkFixture();
    sink.emit(verdict("outbound-gate", "ask-principal"));
    sink.emit(decision("outbound-gate", "ask-principal"));
    sink.emit(verdict("outbound-gate", "pass"));
    sink.emit(decision("outbound-gate", "go"));
    expect(trace.events().map((e) => e.gateRun)).toEqual([1, 1, 2, 2]);
    expect(gateRunProblems(trace.events())).toEqual([]);
  });
  it("gives an evaluation that starts again its own run, and an unused run no number", async () => {
    const { sink, trace } = await sinkFixture();
    sink.beginRun?.("outbound-gate");
    sink.emit(verdict("outbound-gate", "pass"));
    sink.beginRun?.("outbound-gate");
    sink.beginRun?.("outbound-gate");
    sink.emit(verdict("outbound-gate", "pass"));
    sink.emit(decision("outbound-gate", "go"));
    expect(trace.events().map((e) => e.gateRun)).toEqual([1, 2, 2]);
  });
});

it("evaluates statements that come outside a message in one run with one decision", async () => {
  const { runtime, trace } = await sinkFixture();
  const inbound = runtime["inbound"];
  const held = () => {
    inbound["verdictEvent"]("source", "pass", "A known signer.", { reason: "source-accepted" });
    return true;
  };
  expect(await inbound.evaluateStatements(async () => held())).toBe(true);
  expect(await inbound.evaluateStatements(async () => !held())).toBe(false);
  await expect(
    inbound.evaluateStatements(async () => {
      held();
      throw new Error("The lookup failed");
    }),
  ).rejects.toThrow("The lookup failed");
  const gate = trace.events().filter((e) => e.part === "inbound-gate");
  expect(gateRunProblems(gate)).toEqual([]);
  expect(gate.filter((e) => e.kind === "decision").map((e) => [e.gateRun, e.outcome])).toEqual([
    [1, "admit"],
    [2, "refuse"],
  ]);
});

it("names the configuration it accepted, never one read off the last carriage (sst-c24f)", async () => {
  const f = await controlsFixture();
  const { CONFIG_ED25519, CONFIG_PUBLIC } = await import("../src/profile/configurations.js");
  const named = async (accepted: string[]) => {
    const runtime = await f.make({ accepted });
    runtime["carriage"] = CONFIG_ED25519;
    const sink = runtime["outbound"]["deps"].gate.sink;
    const from = f.ledger.entries().length;
    sink?.emit(verdict("outbound-gate", "pass"));
    return JSON.stringify(f.ledger.entries().slice(from));
  };
  expect(await named([CONFIG_ED25519, CONFIG_PUBLIC])).not.toContain(CONFIG_ED25519);
  expect(await named([CONFIG_ED25519])).toContain(CONFIG_ED25519);
});

it("works out the context's reason from the event's own reason, not from a stored one", () => {
  const event = (reason: string, contextReason?: string) =>
    ({
      agent: "a",
      part: "outbound-gate",
      kind: "check",
      check: "P2",
      verdict: "fail",
      reason,
      contextReason,
    }) as unknown as TraceEvent;
  const reasons = (...events: TraceEvent[]) => outlineOf({ events }).map((e) => e.reason);
  expect(reasons(event("amount-differs"), event("amount-differs", "no-agreement"))).toEqual([
    "no-agreement",
    "no-agreement",
  ]);
  // An edited or stale field cannot make a trace match an outline it does not support.
  expect(reasons(event("not-authorised", "no-agreement"))).toEqual(["not-authorised"]);
  expect(reasons(event("amount-differs", "evidence-invalid"))).toEqual(["no-agreement"]);
});
