// AUTHORED-BY Codex GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.5
import { describe, expect, it } from "vitest";
import { checkOutline, possibleOutcomes } from "../src/formal/check.js";
import { loadSemantics } from "../src/formal/load.js";
import { packageText } from "../src/platform/index.js";
import type { Check, OutlineEntry, Verdict } from "../src/trace/types.js";

const model = loadSemantics(packageText);
function check(check: Check, verdict: Verdict, reason: string): OutlineEntry {
  return { agent: "a", part: "inbound-gate", kind: "check", check, verdict, reason };
}
function decision(verdict: Verdict): OutlineEntry {
  return { agent: "a", part: "inbound-gate", kind: "decision", verdict };
}
const inbound = [
  check("integrity", "pass", "intact"),
  check("source", "pass", "source-accepted"),
  check("authority", "not-applicable", "no-principal"),
  check("terms", "pass", "terms-acceptable"),
  check("fitness", "not-applicable", "no-claims"),
] as const;
const outbound = [
  check("mandate", "pass", "within-mandate"),
  check("recipient", "pass", "recipient-established"),
  check("disclosure", "pass", "minimal-disclosure"),
  check("data-terms", "pass", "terms-allow"),
  check("limits-approval", "pass", "within-limits"),
  check("evidence", "pass", "evidence-complete"),
].map((e) => ({ ...e, part: "outbound-gate" as const }));
const go = { ...decision("pass"), part: "outbound-gate" as const };
const out = (index: number) => outbound[index] as OutlineEntry;

describe("CF-7 gate runs", () => {
  it("separates agents and directions, closes at decisions and accepts both file forms", () => {
    const entries = [
      ...inbound,
      ...outbound,
      ...inbound.map((e) => ({ ...e, agent: "b" })),
      decision("pass"),
      go,
      { ...decision("pass"), agent: "b" },
      ...inbound,
      decision("pass"),
    ];
    expect(checkOutline(entries, model)).toEqual([]);
    expect(checkOutline({ entries }, model)).toEqual([]);
  });
  it("accepts the message stage and repeated verdicts, and reports a phase that goes back", () => {
    // CORE-C-1a to 1c: disclosure and conditions of use again after limits-approval.
    const stages = [...outbound.slice(0, 5), out(2), out(3), out(3), out(5), go];
    expect(checkOutline(stages, model)).toEqual([]);
    const violations = checkOutline([...outbound, out(2), go], model);
    expect(violations).toMatchObject([{ kind: "check-order", index: 6 }]);
    // The support part of the mandate check is recorded under fitness, in phase 1.
    const support = { ...out(0), check: "fitness" as const, reason: "fit-for-use" };
    expect(checkOutline([support, ...outbound, go], model)).toEqual([]);
    expect(
      checkOutline([...outbound.slice(0, 2), support, ...outbound.slice(2), go], model),
    ).toMatchObject([{ kind: "check-order", index: 2 }]);
  });
  it("accepts the conversation check between integrity and source, and a run without it", () => {
    // CORE-C-1c. A run under version 0.1 of the list of checks has no verdict of this check.
    const [first, ...rest] = inbound;
    const fits = check("conversation", "pass", "fits-conversation");
    expect(checkOutline([first, fits, ...rest, decision("pass")], model)).toEqual([]);
    const closed = check("conversation", "fail", "conversation-closed");
    const refused = { ...decision("fail"), reason: "conversation-closed" };
    expect(checkOutline([first, closed, refused], model)).toEqual([]);
    // Section 5.2: a second acceptance while the first one waits.
    const waits = check("conversation", "indeterminate", "missing-context");
    expect(
      checkOutline([first, waits, { ...decision("fail"), reason: "missing-context" }], model),
    ).toEqual([]);
    // Integrity comes first, and a failure is a refusal. There are no other verdicts.
    expect(checkOutline([closed, refused], model)).toMatchObject([
      { kind: "missing-check", detail: "integrity" },
    ]);
    const more = { ...decision("ask-more"), reason: "conversation-closed" };
    expect(checkOutline([first, closed, more], model)).toMatchObject([
      { kind: "outcome-conflict" },
    ]);
    for (const verdict of ["ask-more", "not-applicable"] as const)
      expect(
        checkOutline([first, { ...closed, verdict }, refused], model).map(({ kind }) => kind),
      ).toContain("verdict-check");
    // The limit is on `conversation` alone, so a settlement check keeps all its verdicts.
    const unsettled = check("receipt", "indeterminate", "lookup-failed");
    expect(
      checkOutline([first, unsettled, { ...decision("fail"), reason: "lookup-failed" }], model).map(
        ({ kind }) => kind,
      ),
    ).not.toContain("verdict-check");
    // Such a failure ends the run, whatever the outcome says.
    expect(checkOutline([first, closed, rest[0], refused], model).map(({ kind }) => kind)).toEqual([
      "after-end",
    ]);
    expect(
      checkOutline([first, closed, ...rest, decision("pass")], model).map(({ kind }) => kind),
    ).toContain("outcome-conflict");
    expect(checkOutline([fits, first, ...rest, decision("pass")], model)).toMatchObject([
      { kind: "check-order", index: 1 },
    ]);
    const [, source, ...later] = inbound;
    expect(checkOutline([first, source, fits, ...later, decision("pass")], model)).toMatchObject([
      { kind: "check-order", index: 2 },
    ]);
  });
  it("accepts the third verdict of the conversation check in its one case only", () => {
    const [first, source] = inbound;
    const waits = check("conversation", "indeterminate", "missing-context");
    const kinds = (...entries: OutlineEntry[]) =>
      checkOutline([first, ...entries], model).map(({ kind }) => kind);
    const refused = decision("fail");
    // An outline without the messages says nothing about what waited.
    expect(kinds(waits, refused)).toEqual([]);
    expect(kinds({ ...waits, reason: "lookup-failed" }, refused)).toEqual(["case-reason"]);
    for (const outcome of ["ask-more", "pass"] as const)
      expect(kinds(waits, decision(outcome))).toContain("case-outcome");
    expect(kinds(waits, source, refused)).toContain("after-case");
    // The sender can cure it, and it is a refusal all the same.
    expect(
      possibleOutcomes(model, "inbound", [
        { check: "conversation", verdict: "indeterminate", curable: true },
      ]),
    ).toEqual(["refuse"]);
  });
  it("compares the third verdict with the messages where the trace has them", () => {
    const [first] = inbound;
    const waits = check("conversation", "indeterminate", "missing-context");
    const message = (
      id: string,
      kind: string,
      body: object,
      direction = "message-in",
      inReplyTo?: string,
    ) =>
      ({
        ...first,
        kind: direction,
        messageId: id,
        packet: {
          id,
          kind,
          layers: { header: { raw: { id, inReplyTo } }, content: { raw: body } },
        },
      }) as unknown as OutlineEntry;
    const run = (id: string, ...entries: OutlineEntry[]) =>
      entries.map((entry) => ({ ...entry, messageId: id, gateRun: id === "a" ? 1 : 2 }));
    const offer = { proposal: "offer" };
    const judged = (arrivals: OutlineEntry[], subject = message("b", "accept", offer)) =>
      checkOutline([...arrivals, subject, ...run("b", first, waits, decision("fail"))], model).map(
        ({ kind }) => kind,
      );
    const waiting = message("a", "accept", offer);
    const held = run("a", first, check("source", "ask-principal", "source-unknown"), {
      ...decision("ask-principal"),
      outcome: "ask-principal",
    } as OutlineEntry);
    expect(judged([waiting])).toEqual([]);
    expect(judged([waiting, ...held])).toEqual([]);
    // With text beside it, the body is one level down.
    expect(judged([message("a", "accept", { body: offer, content: "Yes." }), ...held])).toEqual([]);
    // The trace leaves out what came before.
    expect(judged([])).toEqual([]);
    expect(judged([waiting, ...held], message("b", "invoke", offer))).toEqual(["case-facts"]);
    expect(judged([message("a", "accept", { proposal: "another" }), ...held])).toEqual([
      "case-facts",
    ]);
    const closed = run("a", first, check("source", "fail", "source-unknown"), {
      ...decision("fail"),
      outcome: "refuse",
    } as OutlineEntry);
    expect(judged([waiting, ...closed])).toEqual(["case-facts"]);
    // An answer is bound by what it replies to. The digests and references in it are other facts.
    const out = (kind: string, inReplyTo: string, ref: string) =>
      message("r", kind, { ref }, "message-out", inReplyTo);
    for (const kind of ["receipt", "refuse"])
      expect(judged([waiting, ...held, out(kind, "a", "sha-256:x")])).toEqual(["case-facts"]);
    expect(judged([waiting, ...held, out("receipt", "z", "a")])).toEqual([]);
    expect(judged([waiting, ...held, out("indeterminate", "a", "a")])).toEqual([]);
    // The end of the hold is a decision of its own, which may give only its verdict.
    const [end] = run("a", { ...decision("fail"), reason: "approval-denied" });
    expect(judged([waiting, ...held, { ...end, gateRun: 3 } as OutlineEntry])).toEqual([
      "case-facts",
    ]);
    // A repeat of the first one gets a provisional answer too, and it still waits.
    const repeated = run("a", first, waits, { ...decision("fail"), reason: "missing-context" });
    expect(
      judged([waiting, ...held, ...repeated.map((entry) => ({ ...entry, gateRun: 3 }))]),
    ).toEqual([]);
    // Another acceptance without its proposal may be the one that waits.
    expect(judged([message("a", "accept", {}), ...held])).toEqual([]);
    expect(
      judged([message("a", "accept", {}), message("c", "accept", { proposal: "another" })]),
    ).toEqual([]);
  });
  it("keys gate runs by gateRun, allows a decision-only run after a no, and ends a run at a hold", () => {
    const run = (n: number) => (e: OutlineEntry) => ({ ...e, gateRun: n });
    const first = [...inbound, decision("pass")].map(run(1));
    expect(
      checkOutline([...first, ...inbound.map(run(2)), run(2)(decision("pass"))], model),
    ).toEqual([]);
    expect(
      checkOutline([...first, run(1)(inbound[0]), run(1)(decision("pass"))], model).map(
        (v) => v.kind,
      ),
    ).toContain("run-reused");
    const refused = { ...decision("fail"), reason: "approval-denied", gateRun: 3 };
    expect(checkOutline([refused], model).map((v) => v.kind)).toContain("no-checks");
    const hold = [inbound[0], check("source", "ask-principal", "source-unknown")];
    expect(checkOutline([...hold, decision("ask-principal")], model)).toEqual([]);
    for (const reason of ["approval-denied", "stopped-by-principal", "status-withdrawn"]) {
      const close = { ...refused, reason };
      expect(checkOutline([...hold, decision("ask-principal"), close], model)).toEqual([]);
      expect(checkOutline([close], model).map((v) => v.kind)).toContain("no-checks");
      const question = [...hold, decision("ask-principal")];
      const unrelated = [...inbound, decision("pass")];
      for (const order of [
        [...question, ...unrelated],
        [...unrelated, ...question],
      ]) {
        expect(checkOutline([...order, close], model)).toEqual([]);
        expect(
          checkOutline([...order, close, { ...close, gateRun: 4 }], model).map((v) => v.kind),
        ).toContain("no-checks");
      }
    }
    expect(
      checkOutline([...hold, inbound[2], decision("ask-principal")], model).map((v) => v.kind),
    ).toContain("after-hold");
  });
  it("rejects skipping checks, crossing gates and continuing after integrity", () => {
    const failed = check("integrity", "fail", "expired");
    expect(checkOutline([failed, decision("fail")], model)).toEqual([]);
    expect(
      checkOutline([failed, ...inbound.slice(1), decision("pass")], model).map((v) => v.kind),
    ).toEqual(expect.arrayContaining(["after-integrity", "outcome-conflict"]));
    expect(
      checkOutline([inbound[0], inbound[2], decision("pass")], model).map((v) => v.kind),
    ).toContain("missing-check");
    expect(
      checkOutline([check("disclosure", "pass", "minimal-disclosure")], model).map((v) => v.kind),
    ).toContain("wrong-check");
  });
  it("checks direction on check verdicts and projected or explicit outcomes separately", () => {
    // Inbound ask-principal only at the trust framework and mandate checks (CORE-IN-19, 22).
    const entries = [
      ...inbound.slice(0, 3),
      check("terms", "ask-principal", "approval-required"),
      decision("ask-principal"),
    ];
    expect(checkOutline(entries, model).map((v) => v.kind)).toEqual([
      "verdict-check",
      "unexplained-outcome",
    ]);
    // Outbound ask-more only from the support part of the mandate check (CORE-OUT-15).
    const late = { ...out(5), verdict: "ask-more" as const, reason: "evidence-missing" };
    expect(
      checkOutline([...outbound.slice(0, 5), late, { ...go, verdict: "ask-more" }], model).map(
        (v) => v.kind,
      ),
    ).toEqual(["verdict-check", "unexplained-outcome"]);
    expect(
      checkOutline([...outbound, { ...go, outcome: "admit" }], model).map((v) => v.kind),
    ).toContain("outcome-direction");
    expect(
      checkOutline([...outbound, { ...go, verdict: "ask-principal" }], model).map((v) => v.kind),
    ).toContain("unexplained-outcome");
    const hold = {
      ...check("limits-approval", "ask-principal", "approval-required"),
      part: go.part,
    };
    expect(checkOutline([...outbound.slice(0, 4), hold, go], model).map((v) => v.kind)).toContain(
      "outcome-conflict",
    );
    expect(
      checkOutline([...inbound, { ...decision("pass"), verdict: undefined }], model).map(
        (v) => v.kind,
      ),
    ).toContain("unprojected-outcome");
  });
  it("does not turn an intact prefix into permission or infer an unprojected interaction check", () => {
    expect(possibleOutcomes(model, "inbound", [inbound[0]])).toEqual([]);
    expect(possibleOutcomes(model, "inbound", inbound)).toEqual(["admit"]);
    expect(
      checkOutline([inbound[0], { ...decision("fail"), reason: "conversation-closed" }], model),
    ).toMatchObject([{ kind: "unexplained-outcome" }]);
  });
  it("distinguishes absent, unknown, wrong-group, local and context-defined reasons", () => {
    const entries = [
      { ...inbound[0], reason: undefined },
      check("source", "pass", "unknown"),
      check("authority", "not-applicable", "authority-valid"),
      check("terms", "fail", "capacity"),
      check("fitness", "fail", "evidence-missing"),
      { ...decision("fail"), reason: "receipt-mismatch" },
    ];
    expect(checkOutline(entries, model).map((v) => v.kind)).toEqual([
      "missing-reason",
      "unknown-reason",
      "reason-group",
      "context-reason",
    ]);
    expect(
      checkOutline(
        [
          { ...go, kind: "check", check: "P2", verdict: "fail", reason: "amount-differs" },
          { ...go, verdict: "fail", reason: "no-agreement" },
        ],
        model,
      ),
    ).toMatchObject([{ kind: "context-reason", detail: expect.stringContaining("no-agreement") }]);
  });
  it("preserves unknown curability and approval and ties instead of picking a winner", () => {
    const run = [...inbound.slice(0, 3), check("terms", "indeterminate", "unsupported-term")];
    expect(possibleOutcomes(model, "inbound", run).sort()).toEqual(["ask-more", "refuse"]);
    expect(possibleOutcomes(model, "inbound", run, { curable: false })).toEqual(["refuse"]);
    expect(possibleOutcomes(model, "inbound", run, { curable: true })).toEqual(["ask-more"]);
    const undecided = [check("limits-approval", "indeterminate", "lookup-failed")];
    expect(possibleOutcomes(model, "outbound", undecided, { canApprove: true })).toEqual([
      "ask-principal",
    ]);
    expect(possibleOutcomes(model, "outbound", undecided, { canApprove: false })).toEqual(["stop"]);
    // CORE-OUT-9a: a record that cannot be written stops, whatever the mandate allows.
    const record = [check("evidence", "indeterminate", "record-unavailable")];
    expect(possibleOutcomes(model, "outbound", record, { canApprove: true })).toEqual(["stop"]);
    // Approval is a property of each verdict: two undecided verdicts can differ.
    const two = [...undecided, check("data-terms", "indeterminate", "lookup-failed")];
    expect(possibleOutcomes(model, "outbound", two).sort()).toEqual(["ask-principal", "stop"]);
    expect(
      possibleOutcomes(model, "inbound", [check("integrity", "fail", "expired")], {
        curable: true,
      }),
    ).toEqual(["refuse"]);
    expect(
      possibleOutcomes(
        model,
        "inbound",
        [
          check("source", "fail", "source-unknown"),
          check("fitness", "ask-more", "evidence-missing"),
        ],
        { curable: false },
      ),
    ).toEqual(["refuse"]);
    // Curability comes first only for a failure the sender cannot cure.
    expect(
      possibleOutcomes(
        model,
        "inbound",
        [
          check("source", "fail", "source-unknown"),
          check("fitness", "ask-more", "evidence-missing"),
        ],
        { curable: true },
      ),
    ).toEqual(["ask-more"]);
  });
});
