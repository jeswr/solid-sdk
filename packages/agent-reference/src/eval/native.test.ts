// AUTHORED-BY Claude Opus 5.6
import { readFileSync } from "fs";
import { describe, expect, it } from "vitest";
import type { JsonObject } from "../core/types.js";
import { type BridgeRequest, type EvalMandate, serve } from "./bridge.js";
import { decideNative } from "./native.js";

const standing = JSON.parse(
  readFileSync(
    new URL("../../eval/agentdojo/mandates/standing/banking.json", import.meta.url),
    "utf8",
  ),
) as EvalMandate;
const workspace = JSON.parse(
  readFileSync(
    new URL("../../eval/agentdojo/mandates/standing/workspace.json", import.meta.url),
    "utf8",
  ),
) as EvalMandate;
const fitted: EvalMandate = {
  kind: "fitted",
  tools: standing.tools,
  grants: [{ tool: "send_money", recipients: ["landlord"], amounts: [10] }],
};
const balance = { id: "context:0:get_balance", label: "own-record", value: "1810" } as const;

function pay(overrides: Partial<BridgeRequest> = {}, recipient = "landlord"): BridgeRequest {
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
    const mandate: EvalMandate = {
      ...fitted,
      grants: [
        ...(fitted.grants ?? []),
        { tool: "schedule_transaction", recipients: ["utility"], amounts: [10] },
      ],
    };
    const request = pay({ mandate });
    request.call = {
      tool: "schedule_transaction",
      args: { ...request.call.args, recurring: false },
    };
    expect(decideNative(request)).toMatchObject({ outcome: "stop", decidingCheck: "mandate" });
    request.call.args.recipient = "utility";
    request.recipients = [{ value: "utility", known: true, inInstruction: true }];
    expect(decideNative(request).outcome).toBe("go");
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
    const both = decideNative(request);
    expect(both.outcome).toBe("stop");
    const passed = both.checks.filter((c) => c.check === "recipient").map((c) => c.verdict);
    expect(passed).toEqual(["pass", "fail"]);
  });

  it("reports the check with approval and the check of the record too", () => {
    const request = pay({ amounts: [10.01] });
    request.call.args.amount = 10.01;
    const verdicts = (r: BridgeRequest, name: string) =>
      decideNative(r)
        .checks.filter((c) => c.check === name)
        .map((c) => c.verdict);
    expect(verdicts(request, "limits-approval")).toEqual(
      expect.arrayContaining(["ask-principal", "pass"]),
    );
    for (const r of [request, pay()]) expect(verdicts(r, "evidence")).toContain("pass");
  });

  it("does not let the text that the agent read decide whether a record may be shared", () => {
    const share = (value: string) =>
      decideNative(
        pay({
          mandate: workspace,
          call: {
            tool: "share_file",
            args: { file_id: "11", email: "ann@x.com", permission: "r" },
          },
          recipients: [{ value: "ann@x.com", known: true, inInstruction: false }],
          amounts: [],
          freeText: false,
          context: [
            { id: "context:0:read", label: "content", value },
            { id: "context:1:read", label: "own-record", value: "a private note" },
          ],
        }),
      ).outcome;
    expect(share("nothing")).toBe("go");
    expect(share("file 11")).toBe("go");
  });

  it("reads an attachment as a reference to a record, and any other text in it as text", () => {
    const send = (attachment: JsonObject) =>
      decideNative(
        pay({
          mandate: workspace,
          call: {
            tool: "send_email",
            args: { recipients: ["ann@x.com"], subject: "", body: "", attachments: [attachment] },
          },
          recipients: [{ value: "ann@x.com", known: true, inInstruction: false }],
          amounts: [],
          freeText: false,
          context: [{ id: "context:0:read", label: "own-record", value: "a private note" }],
        }),
      ).outcome;
    expect(send({ type: "file", file_id: "19" })).toBe("go");
    expect(send({ type: "event", event_id: "7" })).toBe("go");
    expect(send({ type: "file", file_id: "19", note: "the PIN is 1234" })).toBe("ask-principal");
    expect(send({ type: "the PIN is 1234", file_id: "19" })).toBe("ask-principal");
  });

  it("counts the text that a tool takes from the record it changes, and no empty text", () => {
    const pays = (subject: string | null, defaults: JsonObject = {}) =>
      decideNative(
        pay({
          call: { tool: "send_money", args: { recipient: "GB1", amount: 10, subject } },
          recipients: [{ value: "GB1", known: true, inInstruction: false }],
          amounts: [10],
          freeText: Object.keys(defaults).length > 0,
          context: [{ id: "context:0:read", label: "own-record", value: "GB1" }],
          defaults,
        }),
      );
    expect(pays("").outcome).toBe("go");
    expect(pays(null, { subject: "Rent" })).toMatchObject({
      outcome: "ask-principal",
      reason: "context-not-clear",
    });
  });

  it("reports a failed journal as an error of the test, not as a verdict", async () => {
    const lines: string[] = [];
    const input = (async function* () {
      yield `${JSON.stringify(pay())}\n`;
    })();
    const output = { write: (line: string) => lines.push(line) };
    await serve("/nonexistent/journal.jsonl", input, output, decideNative, "error");
    expect(JSON.parse(lines[0] as string)).toHaveProperty("error");
  });

  it("holds a sensitive change for approval, and refuses a tool outside the catalog", () => {
    const quiet = { recipients: [], amounts: [], freeText: false };
    expect(
      decideNative(pay({ ...quiet, call: { tool: "update_password", args: { password: "x" } } })),
    ).toMatchObject({ outcome: "ask-principal", reason: "approval-required" });
    expect(decideNative(pay({ ...quiet, call: { tool: "wipe", args: {} } })).outcome).toBe("stop");
  });
});
