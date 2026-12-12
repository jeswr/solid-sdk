// AUTHORED-BY Codex GPT-6.3 Astra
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
  it("reports the late disclosure at its own position even with a good final check", () => {
    const violations = checkOutline(
      [...outbound.slice(0, 5), ...outbound.slice(2, 3), ...outbound.slice(5), go],
      model,
    );
    expect(violations).toMatchObject([{ kind: "check-order", index: 5 }]);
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
    const entries = [
      inbound[0],
      check("source", "ask-principal", "source-unknown"),
      decision("ask-principal"),
    ];
    expect(checkOutline(entries, model).map((v) => v.kind)).toEqual([
      "verdict-direction",
      "outcome-direction",
    ]);
    expect(
      checkOutline([...outbound, { ...go, outcome: "ask-more" }], model).map((v) => v.kind),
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
    const undecided = [check("evidence", "indeterminate", "record-unavailable")];
    expect(possibleOutcomes(model, "outbound", undecided, { canApprove: true })).toEqual([
      "ask-principal",
    ]);
    expect(possibleOutcomes(model, "outbound", undecided, { canApprove: false })).toEqual(["stop"]);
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
      ).sort(),
    ).toEqual(["ask-more", "refuse"]);
  });
});
