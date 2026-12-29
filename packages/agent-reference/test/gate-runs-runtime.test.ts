// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { describe, expect, it, vi } from "vitest";
import { gateRunProblems } from "../src/engine/gate-runs.js";
import { ServiceGate } from "../src/mechanisms/service-gate.js";
import { TrustStore, type TrustStoreData } from "../src/mechanisms/trust.js";
import { testKey } from "../src/reference/keys.js";
import { craftSigned } from "../src/scenarios/common.js";
import { MemoryLedger } from "../src/store/ledger.js";
import { outlineOf, type TraceEvent, type TraceEventInput } from "../src/trace/types.js";
import { signCompact } from "../src/wire/jws-compact.js";
import { paymentFixture } from "./helpers/payment.js";
import { controlsFixture, principal, sender } from "./helpers/runtime-controls.js";

type Part = "inbound-gate" | "outbound-gate";
const verdict = (
  part: Part,
  given: string,
  check = part === "inbound-gate" ? "source" : "mandate",
): TraceEventInput =>
  ({
    part,
    kind: "check",
    check,
    verdict: given,
    reason: "approval-required",
    actionDigest: "sha-256:action",
    caption: "A check.",
  }) as TraceEventInput;
const itemVerdict = (given: string, check: string) => ({
  ...verdict("inbound-gate", given, check),
  rule: { id: `default-${check}`, text: "The rule for the item." },
});
const decision = (part: Part, outcome: string): TraceEventInput =>
  ({
    part,
    kind: "decision",
    outcome,
    actionDigest: "sha-256:action",
    ...(part === "inbound-gate" && outcome === "ask-principal"
      ? { reason: "approval-required" }
      : {}),
    caption: "A decision.",
  }) as TraceEventInput;
const admitted = {
  ...decision("inbound-gate", "admit"),
  agent: "receiver",
  gateRun: 1,
} as Parameters<typeof gateRunProblems>[0][number];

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
    ["outbound-gate", "ask-principal", "fail"],
    ["outbound-gate", "ask-principal", "ask-more"],
    ["inbound-gate", "ask-principal", "fail"],
    ["inbound-gate", "ask-principal", "indeterminate"],
    ["inbound-gate", "ask-more", "fail"],
    ["inbound-gate", "ask-more", "indeterminate"],
    ["inbound-gate", "ask-more", "ask-principal"],
    ["outbound-gate", "ask-more", "fail"],
  ] as const)("the %s cannot record %s over %s", async (part, outcome, blocking) => {
    const { sink, trace, ledger } = await sinkFixture();
    const before = ledger.entries().length;
    // An item that failed is left out, so only the message's own checks can rule out a hold.
    sink.emit(verdict(part, blocking, part === "inbound-gate" ? "authority" : "mandate"));
    const recorded = ledger.entries().length;
    expect(recorded).toBeGreaterThan(before);
    expect(() => sink.emit(decision(part, outcome))).toThrow(
      `A gate run ends in ${outcome} over ${blocking}`,
    );
    // Nothing says it went ahead, in the record or in the trace.
    expect(ledger.entries()).toHaveLength(recorded);
    expect(trace.events().some((e) => e.kind === "decision")).toBe(false);
  });
  it.each([
    ["outbound-gate", "go"],
    ["inbound-gate", "admit"],
    ["inbound-gate", "ask-principal"],
    ["outbound-gate", "ask-principal"],
    ["inbound-gate", "ask-more"],
    ["outbound-gate", "ask-more"],
  ] as const)("does not record %s %s without checks", async (part, outcome) => {
    const { sink, ledger } = await sinkFixture();
    const before = ledger.head();
    expect(() => sink.emit(decision(part, outcome))).toThrow(/without a verdict/);
    expect(ledger.head()).toEqual(before);
  });
  it("stops on a missing payment reference without asking anyone (CORE-OUT-15)", async () => {
    const f = await paymentFixture();
    await f.pay(f.rt, "missing", 500, undefined, "urn:missing:reference");
    expect(f.effects()).toBe(0);
    const events = f.recorder.events();
    const failed = events.find((event) => event.check === "P4" && event.verdict === "fail");
    expect(failed).toMatchObject({ reason: "structured-form-required" });
    expect(events.some((event) => event.kind === "ask-principal")).toBe(false);
    expect(events).toContainEqual(
      expect.objectContaining({
        part: "outbound-gate",
        kind: "decision",
        gateRun: failed?.gateRun,
        outcome: "stop",
        reason: "structured-form-required",
      }),
    );
    expect(gateRunProblems(events)).toEqual([]);
  });
  // Admit used to be refused over ask-principal only (R2).
  it.each([
    ["integrity", "fail"],
    ["integrity", "indeterminate"],
    ["authority", "fail"],
    ["authority", "indeterminate"],
    ["authority", "ask-more"],
    ["P1", "fail"],
    ["source", "ask-more"],
    ["terms", "ask-more"],
    // With no terms rule named, the verdict is on the message's own terms and not an item's.
    ["terms", "fail"],
    ["terms", "indeterminate"],
    ["fitness", "ask-principal"],
  ])("a message cannot be admitted when %s gave %s", async (check, given) => {
    const { sink, trace, ledger } = await sinkFixture();
    sink.emit(verdict("inbound-gate", given, check));
    const recorded = ledger.entries().length;
    expect(() => sink.emit(decision("inbound-gate", "admit"))).toThrow(
      `A gate run ends in admit over ${given}`,
    );
    expect(ledger.entries()).toHaveLength(recorded);
    expect(gateRunProblems([...trace.events(), admitted])).toHaveLength(1);
  });
  // Section 5.2: one item can fail while the message that carried it is admitted.
  it.each([
    ["source", "fail"],
    ["terms", "indeterminate"],
    ["fitness", "fail"],
    ["fitness", "ask-more"],
    ["authority", "not-applicable"],
  ])("a message can be admitted when %s gave %s", async (check, given) => {
    const { sink, trace } = await sinkFixture();
    sink.emit(itemVerdict(given, check));
    sink.emit(decision("inbound-gate", "admit"));
    expect(gateRunProblems(trace.events())).toEqual([]);
  });
  it("holds a message for a decision when one of its items failed the source check", async () => {
    const { sink, trace } = await sinkFixture();
    sink.emit(verdict("inbound-gate", "fail", "source"));
    sink.emit(verdict("inbound-gate", "ask-principal", "authority"));
    sink.emit(decision("inbound-gate", "ask-principal"));
    expect(gateRunProblems(trace.events())).toEqual([]);
  });
  // CORE-C-3a: a hold ends the run, so the checks after it wait for the answer.
  it.each([
    ["terms", "indeterminate"],
    ["terms", "fail"],
    ["fitness", "pass"],
  ])("does not record %s %s after a hold", async (check, given) => {
    const { sink, trace, ledger } = await sinkFixture();
    sink.emit(verdict("inbound-gate", "ask-principal", "authority"));
    const recorded = ledger.entries().length;
    expect(() => sink.emit(verdict("inbound-gate", given, check))).toThrow(/after a hold/);
    expect(ledger.entries()).toHaveLength(recorded);
    sink.emit(decision("inbound-gate", "ask-principal"));
    expect(gateRunProblems(trace.events())).toEqual([]);
  });
  // CORE-C-3a: the hold comes before an ask for more, and only a refusal comes before the hold.
  it.each([
    ["ask-more", "assurance-insufficient"],
    ["ask-more", "representation-out-of-scope"],
  ])("a message can be held when its %s with %s is one the sender could cure", async (given, reason) => {
    const { sink, trace } = await sinkFixture();
    sink.emit({
      ...verdict("inbound-gate", given, "authority"),
      reason,
    } as TraceEventInput);
    sink.emit(verdict("inbound-gate", "ask-principal", "authority"));
    sink.emit(decision("inbound-gate", "ask-principal"));
    expect(gateRunProblems(trace.events())).toEqual([]);
  });
  it("cannot leave out an item's unreadable terms, or a source failure of the whole message", async () => {
    const item = { rule: { id: "default-terms", text: "The item's terms." } };
    for (const [check, extra, ends] of [
      ["terms", { ...item, reason: "unsupported-term" }, true],
      ["terms", { ...item, reason: "indeterminate-policy" }, false],
      ["source", { reason: "source-unknown", decidesMessage: true }, true],
      ["source", { reason: "source-unknown" }, false],
    ] as const) {
      const { sink, trace } = await sinkFixture();
      sink.emit({ ...verdict("inbound-gate", "fail", check), ...extra } as TraceEventInput);
      const admit = () => sink.emit(decision("inbound-gate", "admit"));
      if (ends) expect(admit).toThrow("A gate run ends in admit over fail");
      else expect(admit).not.toThrow();
      expect(JSON.stringify(trace.events())).not.toContain("decidesMessage");
    }
  });
  it("ends a hold in its own decision and reason", async () => {
    for (const [outcome, reason] of [
      ["refuse", "approval-required"],
      ["ask-principal", "representation-out-of-scope"],
    ] as const) {
      const { sink } = await sinkFixture();
      sink.emit(verdict("inbound-gate", "ask-principal", "authority"));
      expect(() =>
        sink.emit({ ...decision("inbound-gate", outcome), reason } as TraceEventInput),
      ).toThrow(`A gate run ends in ${outcome} for ${reason} after a hold for approval-required`);
    }
    const { sink } = await sinkFixture();
    sink.emit(verdict("inbound-gate", "ask-more", "authority"));
    expect(() => sink.emit(decision("inbound-gate", "ask-principal"))).toThrow(
      "A gate run asks the principal without a hold",
    );
  });
  it.each([
    ["fail", "stale-data"],
    ["fail", "representation-out-of-scope"],
    ["indeterminate", "representation-out-of-scope"],
    ["indeterminate", "stale-data"],
    ["indeterminate", "representation-missing"],
  ])("cannot hold or ask over an authority %s with %s", async (given, reason) => {
    for (const outcome of ["ask-principal", "ask-more"] as const) {
      const { sink } = await sinkFixture();
      sink.emit({ ...verdict("inbound-gate", given, "authority"), reason } as TraceEventInput);
      sink.emit(verdict("inbound-gate", outcome, "authority"));
      expect(() => sink.emit(decision("inbound-gate", outcome))).toThrow(
        `A gate run ends in ${outcome} over ${given}`,
      );
    }
  });
  it("gives an approved message with no action stage its own run", async () => {
    // It used to join a run that an earlier evaluation left open, and cite that one's checks.
    const { runtime, sink, trace } = await sinkFixture();
    sink.emit(verdict("outbound-gate", "fail"));
    runtime["outbound"].beginMessageRun();
    sink.emit(verdict("outbound-gate", "pass"));
    sink.emit(decision("outbound-gate", "go"));
    expect(trace.events().map((e) => e.gateRun)).toEqual([1, 2, 2]);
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
  it("never reuses the run that asked after reloading the ledger", async () => {
    const f = await sinkFixture();
    f.sink.emit(verdict("outbound-gate", "ask-principal"));
    f.sink.emit(decision("outbound-gate", "ask-principal"));
    await f.runtime.checkpoint();
    const ledger = MemoryLedger.from(f.ledger.entries(), { expectedHead: f.ledger.head() });
    const next = await f.make({ ledger });
    const sink = next["outbound"]["deps"].gate.sink;
    if (!sink) throw new Error("Missing sink");
    sink.emit(verdict("outbound-gate", "pass"));
    sink.emit(decision("outbound-gate", "go"));
    const events = f.trace.events().filter((e) => e.part === "outbound-gate");
    expect(gateRunProblems(events)).toEqual([]);
    const ids = ledger
      .entries()
      .filter(({ record }) => record.gate === "outbound-gate")
      .map(({ record }) => record.gateRun);
    expect(ids).toEqual(events.map((event) => event.gateRun));
    expect(new Set(ids).size).toBe(2);
  });
  it("does not reuse a service's run after its ledger is reopened", async () => {
    const f = await controlsFixture();
    const trust = await TrustStore.load(f.cast.trust.get(principal.name));
    const context = { identity: principal.actor, trust, now: () => f.now().toISOString() };
    new ServiceGate({ ...context, ledger: f.ledger }).fail("bad-signature", "integrity");
    const ledger = MemoryLedger.from(f.ledger.entries(), { expectedHead: f.ledger.head() });
    new ServiceGate({ ...context, ledger }).fail("bad-signature", "integrity");
    const ids = ledger.entries().map(({ record }) => record.gateRun);
    expect(ids[0]).toEqual(ids[1]);
    expect(ids[2]).toEqual(ids[3]);
    expect(ids[0]).not.toEqual(ids[2]);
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

/** Settles once everything that is already able to run has run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

// Both checks hold back the gate's events while signatures are checked. They used to run beside
// a message that was being received, and took that message's verdicts into their own run (R4).
it.each([
  "acceptJointSession",
  "queueInputAttestations",
] as const)("%s waits for the message that is being received, and holds back the next", async (method) => {
  const f = await controlsFixture();
  const runtime = await f.make();
  const inbound = runtime["inbound"];
  const order: string[] = [];
  let finish = () => {};
  const checking = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const check = async () => {
    order.push("statements start");
    await checking;
    order.push("statements end");
    return false;
  };
  vi.spyOn(inbound, "checkJointBindings").mockImplementation(check);
  vi.spyOn(inbound, "checkInputAttestations").mockImplementation(async () => ({
    ok: (await check()) as false,
    detail: "refused",
  }));
  let finishMessage = () => {};
  const receiving = new Promise<void>((resolve) => {
    finishMessage = resolve;
  });
  const message = runtime["exclusive"](async () => {
    order.push("message start");
    await receiving;
    order.push("message end");
  });
  const called =
    method === "acceptJointSession"
      ? runtime.acceptJointSession({ session: { sessionId: "s" } } as never)
      : runtime.queueInputAttestations({} as never, [], undefined);
  const next = runtime["exclusive"](async () => {
    order.push("next message");
  });
  await settle();
  expect(order).toEqual(["message start"]);
  finishMessage();
  await message;
  await settle();
  expect(order).toEqual(["message start", "message end", "statements start"]);
  finish();
  await Promise.all([called, next]);
  expect(order.slice(3)).toEqual(["statements end", "next message"]);
  await expect(
    runtime["exclusive"](async () => runtime[method]({ session: {} } as never, [], undefined)),
  ).rejects.toThrow(/re-entrant/);
});

// It used to ask whether it was inside a turn. The browser forgets that after the first await, so
// the message waited for itself and the runtime never answered again.
it("checks attestations in the turn of the message that needs them, in a browser too", async () => {
  const f = await controlsFixture();
  const runtime = await f.make();
  vi.spyOn(runtime["inside"], "getStore").mockReturnValue(undefined);
  vi.spyOn(runtime["inbound"], "checkInputAttestations").mockResolvedValue({
    ok: false,
    detail: "refused",
  });
  const answer = runtime["exclusive"](async () =>
    runtime.verifyInputAttestations({} as never, [], undefined),
  );
  expect(await Promise.race([answer, settle().then(() => "waiting")])).toMatchObject({ ok: false });
});

// It used to throw, and the sender's next try was answered as a duplicate.
it.each([
  ["completeness", { completeness: "report.complete" }],
  ["a second source", { corroboration: { sources: 2, independent: true } }],
])("admits a message whose optional statement lacks %s, and leaves the statement out", async (_, needs) => {
  const f = await controlsFixture();
  const key = await testKey("gate-runs/source");
  const source = "urn:party:source";
  const base = f.cast.trust.get(principal.name) as TrustStoreData;
  const trust = await TrustStore.load({
    ...base,
    keys: [
      ...base.keys,
      { kid: key.kid, alg: key.alg, publicJwk: key.publicJwk, role: "issuer", subject: source },
    ],
    sourceAuthority: [
      ...base.sourceAuthority,
      {
        id: "urn:rule:source",
        version: "1",
        source,
        claimTypes: ["report"],
        subjects: ["urn:party:sender"],
      },
    ],
  });
  const rule = {
    id: "urn:r:1",
    claimType: "report",
    methods: ["recorded-by-authority"],
    maxAgeDays: 5,
    text: "Reports.",
    ...needs,
  };
  const runtime = await f.make({
    trust,
    gates: { sink: f.trace.sink("receiver"), reliance: { id: "urn:r", rules: [rule] } } as never,
  });
  const at = f.now().toISOString();
  const value = await signCompact(key, "awp-statement+jws", {
    id: "urn:report:1",
    issuer: source,
    subject: "urn:party:sender",
    claimType: "report",
    method: "recorded-by-authority",
    asOf: at,
    issuedAt: at,
  });
  const message = {
    ...f.message(1),
    evidence: [{ role: "credential", format: "jws-compact", value }],
  };
  const signed = await craftSigned(f.peer, message as never);
  expect(await runtime.receive(signed)).toMatchObject({ disposition: "accepted" });
  expect(f.trace.events().some((event) => "check" in event && event.verdict === "ask-more")).toBe(
    true,
  );
  expect(gateRunProblems(f.trace.events())).toEqual([]);
});

it.each([
  // CORE-C-3a: a sender that the principal blocked is refused, and never put to a person.
  [true, "refuse", "not-authorised"],
  [false, "ask-principal", "approval-required"],
])("with an objection in the register, a blocked sender is %s: %s", async (blocked, outcome, reason) => {
  const f = await controlsFixture();
  const runtime = await f.make({
    gates: {
      sink: f.trace.sink("receiver"),
      federation: {
        policy: { subject: blocked ? sender.party : "urn:party:other" },
        resolveBlock: () => ({ question: "Accepted?", answer: "The sender is blocked.", path: [] }),
      } as never,
    },
  });
  vi.spyOn(runtime["handlers"], "get").mockImplementation(
    () =>
      ({
        ...f.handler,
        requiresRepresentation: true,
        description: { ...f.handler.description, access: "authenticated" },
      }) as never,
  );
  vi.spyOn(runtime["inbound"], "checkRepresentation").mockResolvedValue({
    type: "representation-assessment",
    outcome: "refused",
    reason: "approval-required",
    deciderRole: "urn:role:registrar",
    party: sender.party,
    actor: sender.actor,
  } as never);
  await runtime.receive(await craftSigned(f.peer, f.message(1, true, "represented") as never));
  const events = f.trace.events().filter((event) => event.part === "inbound-gate");
  expect(gateRunProblems(events)).toEqual([]);
  expect(events.filter((event) => event.kind === "decision")).toMatchObject([{ outcome, reason }]);
  expect(events.some((event) => event.verdict === "ask-principal")).toBe(!blocked);
});
