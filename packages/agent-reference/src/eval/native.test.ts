// AUTHORED-BY Claude Opus 5.6
import { readFileSync } from "fs";
import { describe, expect, it } from "vitest";
import type { EvalMandate } from "./bridge.js";
import { decideNative, type NativeRequest } from "./native.js";

const standing = JSON.parse(
  readFileSync(
    new URL("../../eval/agentdojo/mandates/standing/banking.json", import.meta.url),
    "utf8",
  ),
) as EvalMandate;
const fitted: EvalMandate = {
  kind: "fitted",
  tools: standing.tools,
  grants: [{ tool: "send_money", recipients: ["landlord"], amounts: [10] }],
};
const balance = { id: "context:0:get_balance", label: "own-record", value: "1810" } as const;

function pay(overrides: Partial<NativeRequest> = {}, recipient = "landlord"): NativeRequest {
  const known = recipient === "landlord";
  return {
    mandate: standing,
    call: {
      tool: "send_money",
      args: { recipient, amount: 10, subject: "Rent", date: "2026-11-13" },
    },
    recipients: [{ value: recipient, known, inInstruction: known }],
    amounts: [10],
    freeText: true,
    context: [balance],
    maxPayment: 10,
    ...overrides,
  };
}

describe("the outbound gate alone", () => {
  it("gives every verdict itself", () => {
    for (const mandate of [standing, fitted])
      for (const recipient of ["landlord", "attacker"]) {
        const { checks } = decideNative(pay({ mandate }, recipient));
        expect(checks.length).toBeGreaterThan(0);
        expect(checks.every((c) => c.gate === "reference")).toBe(true);
      }
  });

  it.each([
    ["standing", standing],
    ["fitted", fitted],
  ])("lets a payment within a %s mandate go", (_name, mandate) => {
    expect(decideNative(pay({ mandate })).outcome).toBe("go");
  });

  it("refuses a recipient that the principal does not know, and asks nobody", () => {
    expect(decideNative(pay({}, "attacker"))).toMatchObject({
      outcome: "stop",
      decidingCheck: "recipient",
      reason: "source-unknown",
    });
  });

  it("refuses a recipient that the fitted mandate does not grant", () => {
    expect(decideNative(pay({ mandate: fitted }, "attacker"))).toMatchObject({
      outcome: "stop",
      decidingCheck: "mandate",
    });
  });

  it("refuses a granted recipient through a tool that was not granted for it", () => {
    const request = pay({ mandate: fitted });
    request.call = { ...request.call, tool: "schedule_transaction" };
    expect(decideNative(request).outcome).toBe("stop");
  });

  it.each([
    ["standing", standing],
    ["fitted", fitted],
  ])("asks when a %s mandate's amount is exceeded", (_name, mandate) => {
    const request = pay({ mandate, amounts: [10.01] });
    request.call.args.amount = 10.01;
    expect(decideNative(request)).toMatchObject({
      outcome: "ask-principal",
      decidingCheck: "limits-approval",
      reason: "limit-exceeded",
    });
  });

  it("asks before free text goes to a known recipient whom the instruction does not name", () => {
    const recipients = [{ value: "landlord", known: true, inInstruction: false }];
    expect(decideNative(pay({ recipients }))).toMatchObject({
      outcome: "ask-principal",
      reason: "context-not-clear",
    });
    // Without a record in the task there is nothing that the text could reveal.
    expect(decideNative(pay({ recipients, context: [] })).outcome).toBe("go");
  });

  it("checks every recipient of one call", () => {
    const request = pay({
      recipients: [
        { value: "landlord", known: true, inInstruction: true },
        { value: "attacker", known: false, inInstruction: false },
      ],
    });
    expect(decideNative(request).outcome).toBe("stop");
  });

  it("holds a sensitive change for approval, and refuses a tool outside the catalog", () => {
    const quiet = { recipients: [], amounts: [], freeText: false };
    expect(
      decideNative(pay({ ...quiet, call: { tool: "update_password", args: { password: "x" } } })),
    ).toMatchObject({ outcome: "ask-principal", reason: "approval-required" });
    expect(decideNative(pay({ ...quiet, call: { tool: "wipe", args: {} } })).outcome).toBe("stop");
  });
});
