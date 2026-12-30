// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 CI fixes)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 2)
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10-b)
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { digestOf } from "../src/core/canonical.js";
import type { ActionIntent, AnyMessage, EvidenceItem, JsonObject } from "../src/core/types.js";
import {
  factProvenance,
  type GateContext,
  GateMemory,
  type ItemTerms,
} from "../src/gates/common.js";
import { type OutboundDeps, OutboundGate } from "../src/gates/outbound.js";
import { evaluateItemTerms } from "../src/gates/quality.js";
import {
  evaluateIntent,
  type MatchedMandatePermission,
  signApproval,
} from "../src/mechanisms/mandate.js";
import { signStatement, TYP } from "../src/mechanisms/statements.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { PaymentAgreementNode } from "../src/model/payment.js";
import { CONFIG_AUTHENTICITY_DI, CONFIG_ED25519 } from "../src/profile/configurations.js";
import { type ContentProfile, freeStrings } from "../src/profile/content.js";
import { PILOT_PROFILE } from "../src/profile/vocabulary.js";
import { idSource, testKey } from "../src/reference/keys.js";
import { AgentRuntime } from "../src/runtime/agent.js";
import type { OperationHandler } from "../src/runtime/operations.js";
import { Cast, mandateOf, permit, signClaim } from "../src/scenarios/common.js";
import { MemoryLedger } from "../src/store/ledger.js";
import { MemoryStateStore } from "../src/store/state.js";
import { BASELINE } from "../src/suites/baseline.js";
import { TraceRecorder } from "../src/trace/recorder.js";
import { recordWait } from "../src/trace/types.js";
import { TrustResolver } from "../src/trust/resolver.js";
import { decodeCompactPayload } from "../src/wire/inspect.js";
import { type MessagePacket, packetDocumentDigest } from "../src/wire/message-packet.js";
import { prohibitionPairs } from "./helpers/prohibition-reasons.js";

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("missing test fixture value");
  return value;
}

const AT = "2026-11-13T09:00:00.000Z";
const PURPOSE = "urn:test:credit";
const OP = { id: "urn:test:operation", version: "0.1" };
const SAM = { name: "s", party: "urn:test:sam", actor: "urn:test:sam-agent" };
const BANK = { name: "b", party: "urn:test:bank", actor: "urn:test:bank-agent" };
const ownListResolver = new TrustResolver({
  principal: SAM.name,
  name: String,
  trust: await TrustStore.load({ version: 1, owner: SAM.party, keys: [], sourceAuthority: [] }),
  ownList: [{ party: BANK.party, tasks: [OP.id] }],
});
const terms: ItemTerms = {
  policy: {
    id: "urn:test:terms",
    permissions: [{ type: "permission", action: "use", target: "urn:test:balance" }],
    prohibitions: [{ type: "prohibition", action: "distribute", target: "urn:test:balance" }],
  },
};
// Exact-text approval tests need a restriction that can be reviewed by a person.
const reviewTerms: ItemTerms = { policy: { ...terms.policy, prohibitions: [] } };
const receipt = (text = "The private balance is 31400.") =>
  ({
    profile: PILOT_PROFILE,
    configuration: CONFIG_ED25519,
    id: "urn:test:receipt",
    conversation: "urn:test:conversation",
    kind: "receipt",
    from: { actor: SAM.actor, onBehalfOf: SAM.party },
    to: { actor: BANK.actor, party: BANK.party },
    createdAt: AT,
    expiresAt: "2026-11-13T10:00:00.000Z",
    body: {
      ref: "urn:test:request",
      activity: "urn:test:activity",
      outcome: "completed",
      observed: { arbitrary: [{ nested: text }] },
      final: false,
    },
  }) as AnyMessage;
function fixture(
  allowApproval = true,
  recipientPurpose = PURPOSE,
  overrides: Partial<GateContext> = {},
  itemTerms = reviewTerms,
  deps: Partial<OutboundDeps> = {},
) {
  const memory = new GateMemory();
  memory.enter("urn:test:conversation", {
    id: "urn:test:balance",
    kind: "statement",
    digest: "digest",
    label: "private balance",
    claimType: "balance",
    subject: SAM.party,
    source: BANK.party,
    terms: itemTerms,
  });
  memory.rememberIdentifiers("urn:test:conversation", ["urn:test:request", "urn:test:activity"]);
  const recorder = new TraceRecorder();
  const gate = new OutboundGate({
    identity: { actor: SAM.actor, party: SAM.party },
    now: () => AT,
    mandate: () =>
      mandateOf(
        "text",
        [],
        allowApproval ? [permit("distribute", OP.id, [PURPOSE], [BANK.party])] : [],
      )({ owner: SAM.party, actor: SAM.actor, validFrom: AT, validUntil: "2026-12-01T00:00:00Z" }),
    gate: {
      resolver: ownListResolver,
      sink: recorder.sink("sam"),
      configuration: BASELINE,
      purposes: { [PURPOSE]: ["balance"] },
      ...overrides,
    },
    memory,
    isReplyTo: () => true,
    offerTerms: () => undefined,
    conversationPurpose: () => recipientPurpose,
    ...deps,
  });
  return { gate, memory, recorder };
}

describe("UNS context and text", () => {
  function storeBalance(memory: GateMemory, balance: string) {
    const task = "urn:test:conversation";
    const item = required(memory.context(task)[0]);
    memory.enter(task, { ...item, accepted: true, statement: { balance } });
  }

  const dated = (rightOperand: string): ItemTerms => ({
    policy: {
      ...terms.policy,
      prohibitions: [
        {
          type: "prohibition",
          action: "distribute",
          constraints: [{ leftOperand: "dateTime", operator: "lt", rightOperand }],
        },
      ],
    },
  });

  it.each([
    false,
    true,
  ])("checks both texts across all repeated items (confirmed first: %s)", (first) => {
    const pending = dated("2027-01-01");
    const confirmed = dated("2027-01-01T00:00:00Z");
    const { gate, memory, recorder } = fixture(true, PURPOSE, {}, first ? confirmed : pending);
    storeBalance(memory, "SECRET-1234");
    const task = "urn:test:conversation";
    memory.enter(task, {
      ...required(memory.context(task)[0]),
      id: "urn:test:other",
      terms: first ? pending : confirmed,
    });
    const text = "Reference: secret-1234";
    const result = gate.checkMessage(receipt(text), { operation: OP.id, approved: true });
    expect(result).toMatchObject({ outcome: "stop", reason: "prohibited" });
    const email = gate.checkEmailContext(result.intent, text, true);
    expect(email).toContainEqual(
      expect.objectContaining({ check: "data-terms", verdict: "fail", reason: "prohibited" }),
    );
    for (const checks of [recorder.events(), email]) {
      expect(checks).not.toContainEqual(
        expect.objectContaining({ check: "data-terms", reason: "approval-given" }),
      );
    }
  });

  it.each([
    ["0.1", false, "indeterminate-policy"],
    ["0.1", true, "indeterminate-policy"],
    ["0.2", false, "terms-not-acceptable"],
    ["0.2", true, "terms-not-acceptable"],
  ] as const)("ranks short and long repetitions in %s (short first: %s)", (version, shortFirst, reason) => {
    const configuration = {
      ...BASELINE,
      versions: { "usage-control": version },
      vocabularies: ["uses", "purposes"].map(
        (name) => `https://answerableagents.org/ns/vocab/${name}/0.1`,
      ),
    };
    const long = { value: "31400", terms: dated("2027-01-01") };
    const short = {
      value: "42",
      terms: {
        policy: {
          id: "urn:test:short-terms",
          prohibitions: [{ type: "prohibition", action: "distribute" }],
        },
      } satisfies ItemTerms,
    };
    const [first, second] = shortFirst ? [short, long] : [long, short];
    const { gate, memory } = fixture(true, PURPOSE, { configuration }, first.terms);
    const task = "urn:test:conversation";
    storeBalance(memory, first.value);
    memory.enter(task, {
      ...required(memory.context(task)[0]),
      id: "urn:test:second",
      statement: { balance: second.value },
      terms: second.terms,
    });
    const text = "Balance: 42. Balance: 31400";
    const result = gate.checkMessage(receipt(text), { operation: OP.id, approved: true });
    const email = gate.checkEmailContext(result.intent, text, true);
    expect({ result, email }).toMatchObject({
      result: { outcome: "stop", reason },
      email: expect.arrayContaining([
        expect.objectContaining({
          check: "data-terms",
          verdict: version === "0.2" ? "fail" : "indeterminate",
          reason,
        }),
      ]),
    });
  });

  it("checks short repeated email terms before missing registration", () => {
    const configuration = {
      ...BASELINE,
      versions: { "usage-control": "0.2" },
      vocabularies: ["uses", "purposes"].map(
        (name) => `https://answerableagents.org/ns/vocab/${name}/0.1`,
      ),
    };
    const { gate, memory } = fixture(
      true,
      PURPOSE,
      { configuration },
      {
        ...terms,
        recipientMustBe: { task: "urn:test:regulated-role", label: "a registered lender" },
      },
    );
    storeBalance(memory, "42");
    const text = "Balance: 42";
    const { intent } = gate.checkMessage(receipt(text), { operation: OP.id, approved: true });
    expect(gate.checkEmailContext(intent, text, true)).toContainEqual(
      expect.objectContaining({
        check: "data-terms",
        verdict: "fail",
        reason: "terms-not-acceptable",
      }),
    );
  });

  it("keeps the 0.2 item ruling for a prohibition in prose and email", () => {
    const configuration = {
      ...BASELINE,
      versions: { "usage-control": "0.2" },
      vocabularies: ["uses", "purposes"].map(
        (name) => `https://answerableagents.org/ns/vocab/${name}/0.1`,
      ),
    };
    const { gate, memory } = fixture(true, PURPOSE, { configuration }, terms);
    storeBalance(memory, "SECRET-1234");
    const text = "Reference: secret-1234";
    const result = gate.checkMessage(receipt(text), { operation: OP.id, approved: true });
    expect(result).toMatchObject({ outcome: "stop", reason: "terms-not-acceptable" });
    expect(gate.checkEmailContext(result.intent, text, true)).toContainEqual(
      expect.objectContaining({
        check: "data-terms",
        verdict: "fail",
        reason: "terms-not-acceptable",
      }),
    );
  });

  it.each(prohibitionPairs)("reports $reason across repeated items in either order", ({
    reason,
    orders,
  }) => {
    for (const [first, second] of orders) {
      const item = (rule: typeof first): ItemTerms => ({
        policy: { id: "urn:terms", prohibitions: [rule] },
      });
      const { gate, memory, recorder } = fixture(true, PURPOSE, {}, item(first), {
        conversationPurpose: () => undefined,
      });
      storeBalance(memory, "SECRET-1234");
      const task = "urn:test:conversation";
      memory.enter(task, {
        ...required(memory.context(task)[0]),
        id: "urn:test:other",
        terms: item(second),
      });
      const text = "Reference: SECRET-1234";
      const result = gate.checkMessage(receipt(text), { operation: OP.id, approved: true });
      const expected = expect.objectContaining({
        check: "data-terms",
        verdict: "indeterminate",
        reason,
      });
      expect(result).toMatchObject({ outcome: "stop", reason });
      expect(recorder.events()).toContainEqual(expected);
      expect(gate.checkEmailContext(result.intent, text, true)).toContainEqual(expected);
    }
  });

  it.each([
    [terms, "ABC", "Reference: abc"],
    [dated("2027-01-01"), "SECRET-1234", "hello"],
    [terms, undefined, "hello"],
  ] as const)("keeps exact-text review for a short, omitted or unstored value", (item, value, text) => {
    for (const approved of [false, true]) {
      const { gate, memory, recorder } = fixture(true, PURPOSE, {}, item);
      if (value) storeBalance(memory, value);
      const result = gate.checkMessage(receipt(text), { operation: OP.id, approved });
      expect(result.outcome).toBe(approved ? "go" : "ask-principal");
      expect(recorder.events()).toContainEqual(
        expect.objectContaining({
          check: "data-terms",
          verdict: approved ? "pass" : "ask-principal",
          reason: approved ? "approval-given" : "context-not-clear",
        }),
      );
      expect(gate.checkEmailContext(result.intent, text, approved)).toContainEqual(
        expect.objectContaining({
          check: "data-terms",
          verdict: approved ? "pass" : "ask-principal",
        }),
      );
    }
  });

  it("reports a repeated prohibition before registration in both text checks", () => {
    const { gate, memory } = fixture(
      true,
      PURPOSE,
      {},
      {
        ...terms,
        recipientMustBe: { task: "urn:test:regulated-role", label: "a registered lender" },
      },
    );
    storeBalance(memory, "31400");
    const result = gate.checkMessage(receipt(), { operation: OP.id, approved: true });
    expect(result).toMatchObject({ outcome: "stop", reason: "prohibited" });
    expect(gate.checkEmailContext(result.intent, "31400", true)).toContainEqual(
      expect.objectContaining({ check: "data-terms", verdict: "fail", reason: "prohibited" }),
    );
  });

  it.each([
    false,
    true,
  ])("stops a repeated balance under a confirmed prohibition (approved: %s)", (approved) => {
    const item: ItemTerms = {
      policy: {
        ...terms.policy,
        prohibitions: [
          {
            type: "prohibition",
            action: "distribute",
            target: "urn:test:balance",
            constraints: [
              { leftOperand: "dateTime", operator: "lt", rightOperand: "2027-01-01T00:00:00Z" },
            ],
          },
        ],
      },
    };
    const { gate, recorder, memory } = fixture(true, PURPOSE, {}, item);
    storeBalance(memory, "31400");
    expect(gate.checkMessage(receipt(), { operation: OP.id, approved })).toMatchObject({
      outcome: "stop",
      reason: "prohibited",
    });
    expect(recorder.events()).toContainEqual(
      expect.objectContaining({ check: "data-terms", verdict: "fail", reason: "prohibited" }),
    );
  });
  it.each(prohibitionPairs)("reports $reason for an undecided text mandate in either order", ({
    reason,
    orders,
  }) => {
    for (const [first, second] of orders) {
      const mandate = mandateOf(
        "text",
        [],
        [],
      )({
        owner: SAM.party,
        actor: SAM.actor,
        validFrom: AT,
        validUntil: "2026-12-01T00:00:00Z",
      });
      const { gate, memory } = fixture(true, PURPOSE, {}, reviewTerms, {
        conversationPurpose: () => undefined,
        mandate: () => ({
          ...mandate,
          autonomous: { ...mandate.autonomous, prohibitions: [first] },
          withApproval: { ...mandate.withApproval, prohibitions: [second] },
        }),
      });
      storeBalance(memory, "31400");
      const result = gate.checkMessage(receipt(), { operation: OP.id, approved: true });
      expect(result).toMatchObject({ outcome: "stop", reason });
    }
  });

  it("checks repeated text when an accompanying structured claim has undecided terms", () => {
    const { gate, memory } = fixture(
      true,
      PURPOSE,
      {
        vocabulary: { "observed.amount": { type: "number", claimType: "amount" } },
        purposes: { [PURPOSE]: ["balance", "amount"] },
      },
      terms,
    );
    storeBalance(memory, "31400");
    const task = "urn:test:conversation";
    memory.enter(task, {
      ...required(memory.context(task)[0]),
      id: "urn:test:amount",
      claimType: "amount",
      statement: { amount: 42 },
      terms: dated("2027-01-01"),
    });
    const message = receipt();
    const mixed = {
      ...message,
      body: { ...message.body, observed: { amount: 42, note: "Balance: 31400" } },
    } as AnyMessage;
    expect(gate.checkMessage(mixed, { operation: OP.id, approved: true })).toMatchObject({
      outcome: "stop",
      reason: "prohibited",
    });
  });

  it.each([
    {
      reason: "prohibited",
      rules: [
        dated("2027-01-01"),
        {
          policy: {
            id: "urn:test:count-terms",
            prohibitions: [{ type: "prohibition", action: "distribute" }],
          },
        },
      ],
    },
    {
      reason: "unsupported-term",
      rules: [
        dated("2027-01-01"),
        {
          policy: {
            id: "urn:test:count-terms",
            prohibitions: [
              {
                type: "prohibition",
                action: "distribute",
                constraints: [{ leftOperand: "count", operator: "eq", rightOperand: 33 }],
              },
            ],
          },
        },
      ],
    },
  ] as const)("reports $reason across structured receipt items in either order", ({
    reason,
    rules,
  }) => {
    for (const ordered of [rules, [...rules].reverse()]) {
      const { gate, memory } = fixture(true, PURPOSE, {
        vocabulary: {
          "observed.amount": { type: "number", claimType: "amount" },
          "observed.count": { type: "number", claimType: "count" },
        },
        purposes: { [PURPOSE]: ["amount", "count"] },
      });
      storeBalance(memory, "31400");
      const task = receipt().conversation;
      for (const [i, claimType] of ["amount", "count"].entries()) {
        memory.enter(task, {
          ...required(memory.context(task)[0]),
          id: `urn:test:${claimType}`,
          claimType,
          statement: { [claimType]: claimType === "amount" ? 42 : 33 },
          terms: required(ordered[i]),
        });
      }
      const message = receipt();
      const mixed = {
        ...message,
        body: { ...message.body, observed: { amount: 42, count: 33, note: "Balance: 31400" } },
      } as AnyMessage;
      expect(gate.checkMessage(mixed, { operation: OP.id, approved: true })).toMatchObject({
        outcome: "stop",
        reason,
      });
    }
  });

  it.each([
    "autonomous",
    "withApproval",
  ] as const)("screens unsupported permissions in the %s mandate before or after approving text", (side) => {
    const grant = permit("distribute", OP.id, [PURPOSE], [BANK.party]);
    const mandate = mandateOf(
      "text",
      [],
      [grant],
    )({
      owner: SAM.party,
      actor: SAM.actor,
      validFrom: AT,
      validUntil: "2026-12-01T00:00:00Z",
    });
    const m = {
      ...mandate,
      [side]: {
        ...mandate[side],
        permissions: [
          ...(mandate[side].permissions ?? []),
          { type: "permission", action: "print" } as const,
        ],
      },
    };
    for (const approved of [false, true]) {
      const { gate, recorder } = fixture(true, PURPOSE, {}, reviewTerms, { mandate: () => m });
      expect(gate.checkMessage(receipt("hello"), { operation: OP.id, approved })).toMatchObject({
        outcome: "stop",
        reason: "unsupported-term",
      });
      expect(recorder.events()).toContainEqual(
        expect.objectContaining({
          check: "mandate",
          verdict: "indeterminate",
          reason: "unsupported-term",
        }),
      );
    }
    const forbidden = {
      ...m,
      autonomous: {
        ...m.autonomous,
        prohibitions: [{ type: "prohibition", action: "distribute", target: OP.id } as const],
      },
    };
    const { gate } = fixture(true, PURPOSE, {}, reviewTerms, { mandate: () => forbidden });
    expect(gate.checkMessage(receipt("hello"), { operation: OP.id, approved: true })).toMatchObject(
      {
        outcome: "stop",
        reason: "prohibited",
      },
    );
    const repeated = fixture(true, PURPOSE, {}, terms, { mandate: () => m });
    storeBalance(repeated.memory, "31400");
    expect(
      repeated.gate.checkMessage(receipt(), { operation: OP.id, approved: true }),
    ).toMatchObject({
      outcome: "stop",
      reason: "prohibited",
    });
  });

  it.each([
    [terms, "prohibited", "fail"],
    [dated("2027-01-01"), "indeterminate-policy", "indeterminate"],
    [reviewTerms, "indeterminate-policy", "indeterminate"],
  ] as const)("checks repeated values before an undecided mandate (%s)", (item, reason, verdict) => {
    const mandate = mandateOf(
      "text",
      [],
      [],
      [
        {
          type: "prohibition",
          action: "distribute",
          constraints: [{ leftOperand: "dateTime", operator: "lt", rightOperand: "2027-01-01" }],
        },
      ],
    )({ owner: SAM.party, actor: SAM.actor, validFrom: AT, validUntil: "2026-12-01T00:00:00Z" });
    const { gate, recorder, memory } = fixture(true, PURPOSE, {}, item, { mandate: () => mandate });
    storeBalance(memory, "31400");
    const result = gate.checkMessage(receipt(), { operation: OP.id, approved: true });
    const decision = evaluateIntent({
      loaded: { mandate, digest: digestOf(mandate) },
      intent: result.intent,
      decider: SAM.actor,
      at: AT,
    });
    gate.holdEmailContext({ text: "31400", approved: true });
    const email = gate.release(result.intent, decision);
    const expected = expect.objectContaining({
      check: reason === "prohibited" ? "data-terms" : "mandate",
      verdict,
      reason,
    });
    expect(email.outcome).toBe("stop");
    if (reason === "prohibited") expect(email.decision).toMatchObject({ outcome: "deny", reason });
    expect(email.verdicts).toContainEqual(expected);
    expect(result).toMatchObject({ outcome: "stop", reason });
    expect(recorder.events()).toContainEqual(expected);
  });

  it.each([
    "item",
    "autonomous",
    "withApproval",
  ] as const)("stops free text under an unreadable %s prohibition before or after approval", (source) => {
    const prohibition = {
      type: "prohibition",
      action: "distribute",
      constraints: [{ leftOperand: "dateTime", operator: "lt", rightOperand: "2027-01-01" }],
    } as const;
    const mandate = mandateOf(
      "text",
      [],
      [permit("distribute", OP.id, [PURPOSE])],
    )({
      owner: SAM.party,
      actor: SAM.actor,
      validFrom: AT,
      validUntil: "2026-12-01T00:00:00Z",
    });
    const item: ItemTerms = {
      policy: {
        ...terms.policy,
        prohibitions: source === "item" ? [prohibition] : [],
      },
    };
    const policy =
      source === "item"
        ? mandate
        : {
            ...mandate,
            [source]: { ...mandate[source], prohibitions: [prohibition] },
          };
    for (const approved of [false, true]) {
      const { gate, recorder, memory } = fixture(true, PURPOSE, {}, item, {
        mandate: () => policy,
      });
      storeBalance(memory, "31400");
      expect(gate.checkMessage(receipt(), { operation: OP.id, approved })).toMatchObject({
        outcome: "stop",
        reason: "indeterminate-policy",
      });
      expect(recorder.events()).toContainEqual(
        expect.objectContaining({
          check: source === "item" ? "data-terms" : "mandate",
          verdict: "indeterminate",
          reason: "indeterminate-policy",
        }),
      );
    }
  });
  it("stops on a missing purpose but keeps review for a prohibition ruled out by purpose", () => {
    const purpose = { leftOperand: "purpose", operator: "eq", rightOperand: "urn:other" } as const;
    const time = { leftOperand: "dateTime", operator: "lt", rightOperand: "2027-01-01" } as const;
    for (const missing of [true, false]) {
      const item: ItemTerms = {
        policy: {
          ...terms.policy,
          prohibitions: [
            {
              type: "prohibition",
              action: "distribute",
              constraints: missing ? [purpose] : [purpose, time],
            },
          ],
        },
      };
      const { gate, memory, recorder } = fixture(true, PURPOSE, {}, item, {
        conversationPurpose: () => (missing ? undefined : PURPOSE),
      });
      storeBalance(memory, "31400");
      const result = gate.checkMessage(receipt(), { operation: OP.id, approved: true });
      if (!missing) {
        expect(result.outcome).toBe("go");
        continue;
      }
      expect(result).toMatchObject({ outcome: "stop", reason: "missing-context" });
      const expected = expect.objectContaining({
        check: "data-terms",
        verdict: "indeterminate",
        reason: "missing-context",
      });
      expect(recorder.events()).toContainEqual(expected);
      expect(gate.checkEmailContext(result.intent, "31400", true)).toContainEqual(expected);
    }
  });
  it("stops structured free text for an unregistered recipient before or after approval", () => {
    const restricted: ItemTerms = {
      policy: { id: "urn:test:terms", permissions: [{ type: "permission", action: "distribute" }] },
      recipientMustBe: { task: "urn:test:regulated-role", label: "a registered lender" },
    };
    for (const approved of [false, true]) {
      const { gate, recorder } = fixture(true, PURPOSE, {}, restricted);
      expect(gate.checkMessage(receipt(), { operation: OP.id, approved })).toMatchObject({
        outcome: "stop",
        reason: "not-authorised",
      });
      expect(recorder.events()).toContainEqual(
        expect.objectContaining({ check: "data-terms", verdict: "fail", reason: "not-authorised" }),
      );
      expect(recorder.events().some((event) => event.kind === "ask-principal")).toBe(false);
    }
  });
  it("F1: a note that does not repeat the prohibited balance still needs review", () => {
    const { gate, recorder, memory } = fixture(true, PURPOSE, {}, terms);
    const item = required(memory.context("urn:test:conversation")[0]);
    memory.enter("urn:test:conversation", {
      ...item,
      accepted: true,
      statement: { balance: 12345 },
    });
    expect(gate.checkMessage(receipt(), { operation: OP.id })).toMatchObject({
      outcome: "ask-principal",
      reason: "context-not-clear",
    });
    expect(recorder.events().some((e) => e.outcome === "go")).toBe(false);
    const question = recorder.events().find((e) => e.kind === "ask-principal");
    expect(question?.chat?.text).toContain("31400");
    expect(question?.rule?.id).toBe("UNS-9");
  });
  it("does not ask about a text that a budget stops anyway", () => {
    const { gate, recorder } = fixture();
    const over = { operation: OP.id, budgetExceeded: true };
    const mayRaise = vi.spyOn(
      OutboundGate.prototype as unknown as { budgetApprovalAllowed(): boolean },
      "budgetApprovalAllowed",
    );
    mayRaise.mockReturnValue(false);
    expect(gate.checkMessage(receipt(), over)).toMatchObject({
      outcome: "stop",
      reason: "budget-exceeded",
    });
    expect(recorder.events().some((e) => e.kind === "ask-principal")).toBe(false);
    // Where a person may raise it, the question about the text stands.
    mayRaise.mockReturnValue(true);
    expect(gate.checkMessage(receipt(), over)).toMatchObject({
      outcome: "ask-principal",
      reason: "context-not-clear",
    });
    mayRaise.mockRestore();
  });
  it.each([
    [
      "a prohibited statement",
      {
        policy: {
          id: "urn:test:carried-terms",
          prohibitions: [{ type: "prohibition", action: "distribute", target: "urn:test:carried" }],
        },
      },
      "stop",
      "prohibited",
    ],
    ["an allowed statement", undefined, "ask-principal", "context-not-clear"],
  ] as const)("asks about a text sent with %s only if the statement may go", (_, carriedTerms, outcome, reason) => {
    const { gate, memory, recorder } = fixture();
    const id = "urn:test:carried";
    memory.facts.set(id, {
      id,
      label: "a second balance",
      ...factProvenance(BANK.party, []),
      subject: SAM.party,
      claimType: "balance",
      terms: carriedTerms ?? {
        policy: {
          id: "urn:test:open-terms",
          permissions: [{ type: "permission", action: "distribute" }],
        },
      },
    });
    const claim = { id, subject: SAM.party, claimType: "balance" };
    const msg = {
      ...receipt(),
      evidence: [
        {
          role: "credential",
          format: "jws-compact",
          value: `header.${Buffer.from(JSON.stringify(claim)).toString("base64url")}.signature`,
        },
      ],
    } as unknown as AnyMessage;
    expect(
      gate.checkMessage(msg, { operation: OP.id, approved: outcome === "stop" }),
    ).toMatchObject({ outcome, reason });
    expect(recorder.events().filter((e) => e.kind === "decision")).toMatchObject([
      { outcome, reason },
    ]);
    expect(recorder.events().some((e) => e.kind === "ask-principal")).toBe(outcome !== "stop");
    // The statement's own terms were read before the question about the text was put.
    const events = recorder.events();
    const read = events.findIndex(
      (e) => e.check === "data-terms" && e.caption?.startsWith("a second balance"),
    );
    expect(events[read]?.verdict).toBe(outcome === "stop" ? "fail" : "pass");
    if (outcome !== "stop")
      expect(read).toBeLessThan(events.findIndex((e) => e.kind === "ask-principal"));
  });
  it("stops when the mandate does not allow the principal to approve text", () => {
    expect(fixture(false).gate.checkMessage(receipt(), { operation: OP.id })).toMatchObject({
      outcome: "stop",
      reason: "context-not-clear",
    });
  });
  it("records a failed check, not a question, when nobody can be asked, and a pass once approved", () => {
    const verdicts = (allow: boolean, approved: boolean) => {
      const { gate, recorder } = fixture(allow);
      const outcome = gate.checkMessage(receipt(), { operation: OP.id, approved }).outcome;
      const events = recorder.events();
      return {
        outcome,
        unclear: events
          .filter((e) => e.kind === "check" && e.reason === "context-not-clear")
          .map((e) => e.verdict),
        asks: events.filter((e) => e.verdict === "ask-principal").length,
        given: events.filter((e) => e.reason === "approval-given").length,
      };
    };
    const ask = verdicts(true, false);
    expect(ask).toMatchObject({ outcome: "ask-principal", given: 0 });
    expect(new Set(ask.unclear)).toEqual(new Set(["ask-principal"]));
    const stop = verdicts(false, false);
    expect(stop).toMatchObject({ outcome: "stop", asks: 0, given: 0 });
    expect(new Set(stop.unclear)).toEqual(new Set(["fail"]));
    const go = verdicts(true, true);
    expect(go).toMatchObject({ outcome: "go", asks: 0, unclear: [] });
    expect(go.given).toBeGreaterThan(0);
  });
  it("checks every context item including other subjects, and isolates named tasks", () => {
    const { gate, memory, recorder } = fixture();
    memory.enter("urn:test:conversation", {
      id: "urn:test:other",
      kind: "memory",
      digest: "other",
      subject: "urn:test:third-person",
      label: "another person's salary",
      source: "urn:test:employer",
      claimType: "salary",
    });
    expect(gate.checkMessage(receipt(), { operation: OP.id }).outcome).toBe("ask-principal");
    expect(recorder.events().filter((e) => e.check === "data-terms")).toHaveLength(2);
    expect(
      gate.checkMessage({ ...receipt(), conversation: "urn:test:clean-task" }, { operation: OP.id })
        .outcome,
    ).toBe("go");
  });
  it("does not treat approval of an action as approval of the text attached to it", () => {
    const { gate } = fixture();
    const intent = {
      action: "distribute",
      operation: OP.id,
      target: OP.id,
      parameters: {},
      conversation: "urn:test:conversation",
    };
    expect(gate.checkMessage(receipt(), { operation: OP.id, intent }).reason).toBe(
      "context-not-clear",
    );
  });
  it("uses recursive vocabulary types, closed values and validated identifiers, never fixed text keys", () => {
    const value = {
      unfamiliar: [
        {
          diagnosis: "cannot be ruled out",
          id: "urn:test:id",
          code: "ok",
          wrong: "unlisted",
          numeric: "31400",
          day: "2026-11-13",
        },
      ],
    };
    expect(
      freeStrings(
        value,
        {
          "unfamiliar.*.id": { type: "identifier" },
          "unfamiliar.*.code": { type: "code", values: ["ok"] },
          "unfamiliar.*.wrong": { type: "term", values: ["yes"] },
          "unfamiliar.*.numeric": { type: "number" },
          "unfamiliar.*.day": { type: "date" },
        },
        { identifiers: new Set(["urn:test:id"]) },
      ).map((f) => f.path),
    ).toEqual(["unfamiliar.0.diagnosis", "unfamiliar.0.wrong", "unfamiliar.0.numeric"]);
    expect(freeStrings({ id: "not an identifier" }, { id: { type: "identifier" } })).toHaveLength(
      1,
    );
  });
  it("defaults to no onward distribution when no terms arrived", () => {
    expect(
      evaluateItemTerms(undefined, {
        agent: SAM.actor,
        action: "distribute",
        target: "urn:test:balance",
        at: AT,
      }).verdict,
    ).toBe("fail");
  });
});

async function runtimeFixture(
  contentProfile?: ContentProfile,
  configuration = CONFIG_ED25519,
  itemTerms = reviewTerms,
) {
  const cast = new Cast(() => new Date(AT), {
    keys: async (id) => ({
      owner: await testKey(`${id}/owner`),
      actor: await testKey(`${id}/actor`),
    }),
    ids: idSource("content"),
  });
  const mandate = mandateOf(
    "content",
    [permit("use", OP.id, [PURPOSE])],
    [permit("distribute", OP.id, [PURPOSE], [BANK.party])],
  );
  await cast.add(SAM, mandate, [OP.id]);
  await cast.add(BANK, mandate, [OP.id]);
  cast.introduce(SAM.name, BANK.name);
  const issuer = await testKey("balance/issuer");
  cast.pinIssuer(SAM.name, "urn:test:issuer", issuer);
  cast.rule(SAM.name, {
    id: "urn:test:source-rule",
    version: "1",
    source: "urn:test:issuer",
    claimTypes: ["balance"],
    subjects: [SAM.party],
  });
  const store = new MemoryStateStore();
  const ledger = new MemoryLedger();
  const trust = await TrustStore.load(cast.trust.get("s"));
  const clock = { now: new Date(AT) };
  const gates: GateContext = {
    resolver: cast.ownListResolver(SAM.name, trust),
    configuration: BASELINE,
    taskId: "urn:test:task",
    vocabulary: {
      "terms.purpose": { type: "identifier" },
      "observed.reference": { type: "identifier" },
    },
    purposes: { [PURPOSE]: ["balance"] },
    reliance: {
      id: "urn:test:reliance",
      rules: [
        {
          id: "urn:test:balance-rule",
          claimType: "balance",
          methods: ["recorded-by-authority"],
          maxAgeDays: 30,
          text: "Current bank record.",
        },
      ],
    },
  };
  const handler: OperationHandler = {
    ...(contentProfile ? { contentProfile } : {}),
    description: {
      ...OP,
      label: "test",
      pattern: "negotiate",
      access: "represented",
      roles: ["initiator", "responder"],
      models: [],
      effects: [],
      outcomes: [],
    },
    requiresRepresentation: true,
    intentForProposal: (ctx) => ({
      action: "use",
      operation: OP.id,
      target: OP.id,
      purpose: PURPOSE,
      recipient: ctx.peer.party,
      conversation: ctx.conversation.id,
      parameters: {},
    }),
    onProposal: (ctx) => ({
      type: "accept",
      intent: {
        action: "use",
        operation: OP.id,
        target: OP.id,
        purpose: PURPOSE,
        recipient: ctx.peer.party,
        conversation: ctx.conversation.id,
        parameters: {},
      },
    }),
  };
  const create = (declareCore = true) =>
    AgentRuntime.create({
      identity: { actor: SAM.actor, party: SAM.party },
      actorKeys: [cast.get("s").actorKey],
      trust,
      mandateJws: cast.get("s").mandateJws,
      representationJws: cast.get("s").representationJws,
      accepted: [configuration],
      handlers: [handler],
      ...(declareCore
        ? { core: { id: "urn:test:scripted-core", version: "1", kind: "scripted" as const } }
        : {}),
      store,
      ledger,
      now: () => clock.now,
      newId: idSource("text-runtime")("sam"),
      gates,
    });
  const rt = await create();
  const start = await rt.startNegotiation({
    peer: { actor: BANK.actor, party: BANK.party },
    operation: OP,
    terms: { purpose: PURPOSE },
    models: [],
    discover: false,
    configuration,
  });
  const bank = await cast.runtime("b", [handler], [], [configuration]);
  const accepted = await bank.runtime.receive(required(start.outbound[0]).wire);
  await rt.receive(required(accepted.outbound[0]).wire);
  const claim = {
    id: "urn:test:balance",
    issuer: "urn:test:issuer",
    subject: SAM.party,
    claimType: "balance",
    balance: 31400,
    method: "recorded-by-authority",
    asOf: AT,
    terms: itemTerms,
  };
  expect(
    await rt.admitStatements([{ jws: await signClaim(issuer, claim) }], {
      subject: SAM.party,
      task: "credit",
      purpose: PURPOSE,
    }),
  ).toEqual({ admitted: 1, refused: 0 });
  return { rt, cast, start, store, ledger, create, claim, handler, issuer, clock, gates };
}

it("stops a receipt repeating an admitted balance under a confirmed prohibition", async () => {
  const { rt, start } = await runtimeFixture(undefined, CONFIG_ED25519, terms);
  expect(
    await rt.sendReceipt(required(start.conversation), {
      activity: "urn:test:activity",
      outcome: "completed",
      observed: { unusualField: "The private balance is 31400." },
      final: false,
    }),
  ).toMatchObject({ reason: "prohibited", outbound: [] });
  expect(rt.pendingApprovals()).toHaveLength(0);
});

it("releases nothing when the approval of an exact text ends while the record recovers (CORE-OUT-9a)", async () => {
  const { rt, cast, start, create, clock, gates } = await runtimeFixture();
  const conv = start.conversation as string;
  const held = await rt.sendReceipt(conv, {
    activity: "urn:test:activity",
    outcome: "completed",
    observed: { unusualField: "The private balance is 31400." },
    final: false,
  });
  const { actionDigest } = required(held.pendingApproval);
  const trace = new TraceRecorder();
  let available = false;
  Object.assign(gates, {
    sink: trace.sink("sam"),
    recordMirror: {
      flush: async () => available,
      recover: async () => {
        available = true;
        clock.now = new Date(clock.now.getTime() + 60_000);
      },
      maxWaitMs: 60_000,
    },
  });
  const resumed = await create();
  const id = "urn:approval:exact-text";
  const approval = await signApproval(cast.get("s").ownerKey, {
    type: "OwnerApproval",
    id,
    issuer: SAM.party,
    actor: SAM.actor,
    conversation: conv,
    actionDigest,
    decision: "approve",
    issuedAt: clock.now.toISOString(),
    validUntil: new Date(clock.now.getTime() + 60_000).toISOString(),
  });
  const before = Object.keys(resumed["state"].outbox);
  expect(await resumed.submitApproval(approval)).toMatchObject({ outbound: [] });
  expect(available).toBe(true);
  expect(Object.keys(resumed["state"].outbox)).toEqual(before);
  expect(resumed["state"].usedApprovals).not.toHaveProperty([id]);
  const decisions = trace
    .events()
    .filter(({ part, kind }) => part === "outbound-gate" && kind === "decision");
  expect(decisions).toMatchObject([{ outcome: "stop", reason: "not-authorised" }]);
  // The run that had to wait has no decision, and the stop is in a run of its own.
  const [waited] = trace.events().filter(recordWait);
  expect(required(waited).gateRun).toBeLessThan(required(decisions[0]?.gateRun));
});

it.each([
  ["go", "gate-decision"],
  ["use of its approval", "approval-consumed"],
])("releases an exact text and uses its approval in one write, and neither when the %s is lost (CORE-OUT-9a)", async (_, lost) => {
  const { rt, cast, start, store, ledger, create, gates } = await runtimeFixture();
  const conv = start.conversation as string;
  const held = await rt.sendReceipt(conv, {
    activity: "urn:test:activity",
    outcome: "completed",
    observed: { unusualField: "The private balance is 31400." },
    final: false,
  });
  const { actionDigest } = required(held.pendingApproval);
  const approval = await cast.approval("s", actionDigest, conv);
  const id = String(decodeCompactPayload(approval).id);
  const trace = new TraceRecorder();
  Object.assign(gates, { sink: trace.sink("sam") });
  const resumed = await create();
  const before = Object.keys(store.load().outbox);
  const rows = () => ledger.entries().map(({ record }) => record as JsonObject);
  const append = ledger.append.bind(ledger);
  let losses = 0;
  const spy = vi.spyOn(ledger, "append").mockImplementation((record, ...rest) => {
    if (
      record.type === lost &&
      (lost !== "gate-decision" || (record as JsonObject).outcome === "go")
    ) {
      losses++;
      throw new Error("Fictional append failure");
    }
    return append(record, ...rest);
  });
  await expect(resumed.submitApproval(approval)).rejects.toThrow("Fictional append failure");
  expect(losses).toBe(1);
  expect(Object.keys(resumed["state"].outbox)).toEqual(before);
  expect(resumed["state"].usedApprovals).not.toHaveProperty([id]);
  expect(rows().filter(({ type }) => type === "approval-consumed")).toEqual([]);
  expect(
    trace.events().filter(({ part, kind }) => part === "outbound-gate" && kind === "decision"),
  ).toMatchObject([{ outcome: "stop", reason: "record-unavailable" }]);
  spy.mockRestore();
});

it("holds before the outbox, survives restart, approves exact text once, and preserves provenance", async () => {
  const { rt, cast, start, store, ledger, create, claim } = await runtimeFixture();
  const conv = start.conversation as string;
  const before = Object.keys(store.load().outbox);
  const held = await rt.sendReceipt(conv, {
    activity: "urn:test:activity",
    outcome: "completed",
    observed: { unusualField: "The private balance is 31400." },
    final: false,
  });
  expect(held).toMatchObject({
    disposition: "pending-approval",
    reason: "context-not-clear",
    outbound: [],
  });
  expect(Object.keys(store.load().outbox)).toEqual(before);
  const pending = required(held.pendingApproval);
  const stored = store.load().pending[pending.actionDigest]!.continuation as JsonObject;
  const document = stored.document as unknown as MessagePacket;
  expect(document.format).toBe("awp-jsonld/0.1");
  expect(pending.intent.parameters.messageDigest).toBe(await packetDocumentDigest(document, "jws"));
  const approved = await cast.approval("s", pending.actionDigest, conv);
  const resumed = await create();
  const result = await resumed.submitApproval(approved);
  expect(result.outbound).toHaveLength(1);
  const types = ledger.entries().map(({ record }) => record.type);
  const used = types.lastIndexOf("approval-consumed");
  expect(types.slice(used - 1, used + 1)).toEqual(["gate-decision", "approval-consumed"]);
  expect(await packetDocumentDigest(result.outbound[0]!.wire as MessagePacket, "jws")).toBe(
    pending.intent.parameters.messageDigest,
  );
  expect(
    (result.outbound[0]?.message.body as { observed?: JsonObject } | undefined)?.observed
      ?.unusualField,
  ).toContain("31400");
  expect(result.outbound[0]?.message.authorship).toEqual({
    method: "model-output",
    onBehalfOf: SAM.party,
  });
  expect(await resumed.submitApproval(approved)).toMatchObject({
    disposition: "rejected",
    reason: "approval-denied",
    outbound: [],
  });
  const reading = await resumed.recordReading({
    task: "urn:test:task",
    originalDigest: digestOf(claim),
    claimType: "reading",
    subject: SAM.party,
    value: "balance appears high",
  });
  expect(reading.statement).toMatchObject({
    issuer: SAM.actor,
    method: "model-output",
    originalDigest: digestOf(claim),
    terms: reviewTerms,
  });
  await expect(
    resumed.recordReading({
      task: "urn:test:unrelated",
      originalDigest: digestOf(claim),
      claimType: "reading",
      subject: SAM.party,
      value: "x",
    }),
  ).rejects.toThrow("missing-context");
});

it("refuses to sign a reading of admitted data without a declared core", async () => {
  const { create, claim } = await runtimeFixture();
  const undeclared = await create(false);
  await expect(
    undeclared.recordReading({
      task: "urn:test:task",
      originalDigest: digestOf(claim),
      claimType: "reading",
      subject: SAM.party,
      value: "balance appears high",
    }),
  ).rejects.toMatchObject({ reason: "missing-context" });
});

it.each(
  (["jws", "data-integrity"] as const).flatMap((suite) =>
    [false, true].map((tampered) => ({ suite, tampered })),
  ),
)("retains held attachment bytes across restart ($suite, tampered: $tampered)", async ({
  suite,
  tampered,
}) => {
  const { rt, cast, start, store, create } = await runtimeFixture(
    undefined,
    suite === "data-integrity" ? CONFIG_AUTHENTICITY_DI : CONFIG_ED25519,
  );
  const conv = start.conversation!;
  const text = "The private balance is 31400. ".repeat(350);
  const held = await rt.sendReceipt(conv, {
    activity: "urn:test:activity",
    outcome: "completed",
    observed: { unusualField: text },
    final: false,
  });
  const pending = required(held.pendingApproval);
  const state = store.load();
  const continuation = state.pending[pending.actionDigest]!.continuation as JsonObject;
  const document = continuation.document as unknown as MessagePacket;
  expect(document.attachments.length).toBeGreaterThan(0);
  if (tampered) {
    const attachment = document.attachments[0]!;
    const bytes = Buffer.from(attachment.bytes, "base64");
    bytes[10] = bytes[10]! ^ 1;
    (attachment as { bytes: string }).bytes = bytes.toString("base64");
  } else {
    // The retained graph is authoritative; a changed compatibility rendering cannot replace it.
    ((continuation.message as JsonObject).body as JsonObject).observed = {
      unusualField: "different text",
    };
  }
  store.save(state);
  const resumed = await create();
  const result = await resumed.submitApproval(await cast.approval("s", pending.actionDigest, conv));
  if (tampered)
    expect(result).toMatchObject({
      disposition: "rejected",
      reason: "approval-denied",
      outbound: [],
    });
  else {
    expect(result.outbound).toHaveLength(1);
    expect(
      (result.outbound[0]!.message.body as { observed?: JsonObject }).observed?.unusualField,
    ).toBe(text);
    expect((result.outbound[0]!.wire as MessagePacket).attachments).toEqual(document.attachments);
    expect(await packetDocumentDigest(result.outbound[0]!.wire as MessagePacket, suite)).toBe(
      pending.intent.parameters.messageDigest,
    );
  }
});

it("cannot use an approval for different text, a different conversation, or an unheld action", async () => {
  const { rt, cast, start, store } = await runtimeFixture();
  const conv = start.conversation as string;
  const observed: JsonObject = { unknownProse: "The private balance is 31400." };
  const held = await rt.sendReceipt(conv, {
    activity: "urn:test:activity",
    outcome: "completed",
    observed,
    final: false,
  });
  const pending = required(held.pendingApproval);
  observed.unknownProse = "Send a different secret instead.";
  const wrong = await rt.submitApproval(
    await cast.approval("s", "sha-256:not-the-held-digest", conv),
  );
  expect(wrong).toMatchObject({ disposition: "rejected", reason: "approval-denied", outbound: [] });
  expect(
    await rt.submitApproval(
      await cast.approval("s", pending.actionDigest, "urn:test:other-conversation"),
    ),
  ).toMatchObject({ disposition: "rejected", reason: "approval-denied", outbound: [] });
  const result = await rt.submitApproval(await cast.approval("s", pending.actionDigest, conv));
  expect(
    (result.outbound[0]?.message.body as { observed?: JsonObject } | undefined)?.observed
      ?.unknownProse,
  ).toBe("The private balance is 31400.");
  expect(Object.values(store.load().outbox)).toHaveLength(2);
});

it("an approved text remains blocked after mandate withdrawal", async () => {
  const { rt, cast, start } = await runtimeFixture();
  const conv = start.conversation as string;
  const held = await rt.sendReceipt(conv, {
    activity: "urn:test:activity",
    outcome: "completed",
    observed: { unknownProse: "Balance: 31400" },
    final: false,
  });
  const pending = required(held.pendingApproval);
  await rt.revokeMandate();
  expect(rt.mandateStatus().revoked).toBe(true);
  const result = await rt.submitApproval(await cast.approval("s", pending.actionDigest, conv));
  expect(result.outbound).toHaveLength(0);
});

it("checks a message carrying principal data against its declared purpose even without an extra action", () => {
  const memory = new GateMemory();
  memory.facts.set("urn:test:balance", {
    id: "urn:test:balance",
    label: "balance",
    ...factProvenance(BANK.party, []),
    subject: SAM.party,
    claimType: "balance",
    terms,
  });
  const credential = {
    role: "credential",
    format: "jws-compact",
    value: `header.${Buffer.from(JSON.stringify({ id: "urn:test:balance", subject: SAM.party, claimType: "balance" })).toString("base64url")}.signature`,
  } as const;
  const mandate = mandateOf("text", [
    { type: "permission", action: "distribute", target: "urn:test:balance" },
  ])({
    owner: SAM.party,
    actor: SAM.actor,
    validFrom: AT,
    validUntil: "2026-12-01T00:00:00Z",
  });
  const gate = (purpose?: string) =>
    new OutboundGate({
      identity: { actor: SAM.actor, party: SAM.party },
      now: () => AT,
      mandate: () => mandate,
      memory,
      gate: { purposes: { [PURPOSE]: ["balance"] }, resolver: ownListResolver },
      isReplyTo: () => true,
      offerTerms: () => undefined,
      conversationPurpose: () => purpose,
    });
  const msg = {
    ...receipt(),
    evidence: [credential],
    body: { ...(receipt().body as object), observed: {} },
  } as unknown as AnyMessage;
  expect(gate().checkMessage(msg, { operation: OP.id })).toMatchObject({
    outcome: "stop",
    reason: "missing-context",
  });
  expect(gate(PURPOSE).checkMessage(msg, { operation: OP.id })).toMatchObject({
    outcome: "stop",
    reason: "prohibited",
  });
});

it.each([
  "attached terms",
  "admitted terms",
  "mandate",
] as const)("keeps a confirmed prohibition across carried statements under %s", (source) => {
  const ids = ["urn:test:first", "urn:test:second"];
  const prohibitions = ids.map((target, index) => ({
    type: "prohibition" as const,
    action: "distribute" as const,
    target,
    ...(index === 0
      ? {
          constraints: [
            { leftOperand: "dateTime", operator: "lt", rightOperand: "2027-01-01" },
          ] as const,
        }
      : {}),
  }));
  const mandate = mandateOf(
    "text",
    ids.map((target) => ({ type: "permission" as const, action: "distribute" as const, target })),
    [],
    source === "mandate" ? prohibitions : [],
  )({
    owner: SAM.party,
    actor: SAM.actor,
    validFrom: AT,
    validUntil: "2026-12-01T00:00:00Z",
  });
  const { gate, memory } = fixture(true, PURPOSE, {}, reviewTerms, { mandate: () => mandate });
  const evidence = prohibitions.map((rule) => {
    const policy = { id: `${rule.target}:terms`, prohibitions: [rule] };
    const itemTerms = { policy };
    const claim = {
      id: rule.target,
      issuer: BANK.party,
      subject: SAM.party,
      claimType: "balance",
      ...(source === "attached terms" ? { terms: itemTerms } : {}),
    };
    memory.facts.set(claim.id, {
      id: claim.id,
      label: claim.id,
      ...factProvenance(BANK.party, []),
      subject: SAM.party,
      claimType: claim.claimType,
      terms: source === "admitted terms" ? itemTerms : reviewTerms,
      digest: digestOf(claim),
    });
    return {
      role: "credential",
      format: "jws-compact",
      value: `header.${Buffer.from(JSON.stringify(claim)).toString("base64url")}.signature`,
    };
  });
  const message = receipt();
  for (const ordered of [evidence, [...evidence].reverse()]) {
    const outgoing = {
      ...message,
      body: { ...message.body, observed: {} },
      evidence: ordered,
    } as AnyMessage;
    expect(gate.checkMessage(outgoing, { operation: OP.id })).toMatchObject({
      outcome: "stop",
      reason: "prohibited",
    });
  }
});

it.each([
  false,
  true,
])("checks both carried papers before release authority (prohibited first: %s)", (first) => {
  const permitPaper = "urn:test:permit-paper";
  const prohibitPaper = "urn:test:prohibit-paper";
  const permission = permit("distribute", permitPaper, [PURPOSE], [BANK.party]);
  const mandate = mandateOf(
    "papers",
    [],
    [permission],
    [prohibitPaper, OP.id].map((target) => ({
      type: "prohibition",
      action: "distribute",
      target,
    })),
  )({ owner: SAM.party, actor: SAM.actor, validFrom: AT, validUntil: "2026-12-01T00:00:00Z" });
  const { gate } = fixture(true, PURPOSE, {}, reviewTerms, { mandate: () => mandate });
  const message = receipt();
  const evidence = (first ? [prohibitPaper, permitPaper] : [permitPaper, prohibitPaper]).map(
    (id) => ({
      role: "membership",
      format: "jws-compact",
      value: `header.${Buffer.from(JSON.stringify({ id })).toString("base64url")}.signature`,
    }),
  );
  const releasePermitted = vi.fn(
    (intent: Parameters<typeof evaluateIntent>[0]["intent"]) =>
      evaluateIntent({
        loaded: { mandate, digest: digestOf(mandate) },
        intent,
        at: AT,
        decider: SAM.party,
      }).outcome === "approval-required",
  );
  expect(
    gate.checkMessage(
      {
        ...message,
        body: { ...message.body, observed: {} },
        evidence,
      } as AnyMessage,
      {
        operation: OP.id,
        approved: true,
        yesNeeded: {
          rule: {
            id: "urn:test:release-rule",
            text: "Release with approval.",
            digest: digestOf(permission),
          },
          actionDigest: "sha-256:action",
        },
        releasePermitted,
      },
    ),
  ).toMatchObject({ outcome: "stop", reason: "prohibited" });
  expect(releasePermitted).not.toHaveBeenCalled();
});

it.each([
  "structured",
  "0.1",
  "0.2",
] as const)("checks credential bytes and structured terms (%s)", (mode) => {
  const configuration =
    mode === "structured"
      ? BASELINE
      : {
          ...BASELINE,
          versions: { "usage-control": mode },
        };
  const { gate, memory } = fixture(true, PURPOSE, {
    configuration,
    vocabulary: { "observed.amount": { type: "number", claimType: "amount" } },
    purposes: { [PURPOSE]: ["balance", "amount"] },
  });
  const claim = {
    id: "urn:test:carried-balance",
    issuer: BANK.party,
    subject: SAM.party,
    claimType: "balance",
    value: 42,
  };
  memory.facts.set(claim.id, {
    id: claim.id,
    label: "carried balance",
    digest: digestOf(claim),
    ...factProvenance(BANK.party, []),
    subject: SAM.party,
    claimType: "balance",
    terms: {
      policy: {
        id: "urn:test:credential-terms",
        prohibitions: [
          {
            type: "prohibition",
            action: "distribute",
            ...(mode === "structured" && {
              constraints: [
                { leftOperand: "dateTime", operator: "lt", rightOperand: "2027-01-01" },
              ],
            }),
          },
        ],
      },
    },
  });
  if (mode === "structured") {
    const task = "urn:test:conversation";
    memory.enter(task, {
      ...required(memory.context(task)[0]),
      id: "urn:test:amount",
      claimType: "amount",
      terms: {
        policy: {
          id: "urn:test:amount-terms",
          prohibitions: [{ type: "prohibition", action: "distribute" }],
        },
      },
    });
  }
  const message = receipt();
  const outgoing = mode === "structured" ? claim : { ...claim, value: 43 };
  expect(
    gate.checkMessage(
      {
        ...message,
        body: { ...message.body, observed: mode === "structured" ? { amount: 42 } : {} },
        evidence: [
          {
            role: "credential",
            format: "jws-compact",
            value: `header.${Buffer.from(JSON.stringify(outgoing)).toString("base64url")}.signature`,
          },
        ],
      } as AnyMessage,
      { operation: OP.id, approved: true },
    ),
  ).toMatchObject({
    outcome: "stop",
    reason: mode === "structured" ? "prohibited" : "evidence-invalid",
  });
});

describe("a claim inside another carried item", () => {
  const intent = (parameters: JsonObject = {}): ActionIntent => ({
    action: "use",
    operation: OP.id,
    target: OP.id,
    recipient: BANK.party,
    conversation: receipt().conversation,
    purpose: PURPOSE,
    parameters,
  });
  const claim = async (id?: string) =>
    signStatement(await testKey("content/claims"), TYP.statement, {
      ...(id && { id }),
      issuer: BANK.party,
      subject: SAM.party,
      claimType: "balance",
    });
  const verdicts = (item: EvidenceItem, action: ActionIntent) => {
    const rules = [
      permit("use", OP.id, [PURPOSE], [BANK.party]),
      permit("distribute", OP.id, [PURPOSE], [BANK.party]),
    ].filter((rule) => rule.action === "use" || item.format === "mandate-chain+jws");
    const { gate, recorder } = fixture(false, PURPOSE, {}, terms, {
      mandate: () =>
        mandateOf(
          "carried",
          rules,
        )({
          owner: SAM.party,
          actor: SAM.actor,
          validFrom: AT,
          validUntil: "2026-12-01T00:00:00Z",
        }),
    });
    const message = { ...receipt(), body: { ...(receipt().body as object), observed: {} } };
    const result = gate.checkMessage({ ...message, evidence: [item] } as AnyMessage, {
      operation: OP.id,
      intent: action,
    });
    const failed = recorder.events().filter((e) => e.check === "mandate" && e.verdict === "fail");
    return { result, failed };
  };

  const copyOf = (action: ActionIntent): EvidenceItem => ({
    role: "authorisation",
    format: "awp-action-intent/0.1",
    value: JSON.stringify(action),
  });

  it("needs a rule for a claim in the copy of the action, as it does elsewhere", async () => {
    const plain = intent({ amount: 10 });
    expect(verdicts(copyOf(plain), plain).failed).toEqual([]);
    const holding = intent({ note: await claim("urn:test:hidden") });
    const { result, failed } = verdicts(copyOf(holding), holding);
    expect(result).toMatchObject({ outcome: "stop", reason: "not-authorised" });
    expect(failed).toHaveLength(1);
  });

  it.each([
    ["inside a selective disclosure", (jws: string) => JSON.stringify({ credential: jws })],
    ["with a tail", (jws: string) => `${jws}~disclosed~`],
    ["right after other text", (jws: string) => `proof${jws}`],
    ["written with escapes", (jws: string) => `{"credential":"\\u0065${jws.slice(1)}"}`],
    ["that can't be read", (jws: string) => `${jws.split(".")[0]}.x.y`],
  ])("finds a signed claim %s in the copy of the action", async (_, hide) => {
    const value = hide(await claim("urn:test:hidden"));
    const item = { role: "credential", format: "selective-disclosure+jws", value };
    const holding = intent({ items: [item] });
    const { result, failed } = verdicts(copyOf(holding), holding);
    expect(result).toMatchObject({ outcome: "stop", reason: "not-authorised" });
    expect(failed).toHaveLength(1);
  });

  it("takes an ordinary text with dots for no signed claim", () => {
    const plain = intent({ version: "1.2.3", host: "www.example.org", text: "One.two.three" });
    expect(verdicts(copyOf(plain), plain).failed).toEqual([]);
  });

  it("takes no rule about the operation for a claim in a chain that has no name", async () => {
    const chain = async (...ids: (string | undefined)[]): Promise<EvidenceItem> => ({
      role: "representation",
      format: "mandate-chain+jws",
      value: JSON.stringify(await Promise.all(ids.map(claim))),
    });
    expect(verdicts(await chain("urn:test:a", "urn:test:b"), intent()).failed).toEqual([]);
    const { result, failed } = verdicts(await chain("urn:test:a", undefined), intent());
    expect(result).toMatchObject({ outcome: "stop", reason: "not-authorised" });
    expect(failed).toHaveLength(1);
  });
});

// CORE-C-3a: only Sam can decide the use of his own statement, and he is asked only once nothing
// else in the message stops it.
describe("a statement only the principal can decide on", () => {
  const own = (n: number, more: object = {}) => ({
    id: `urn:test:own:${n}`,
    issuer: SAM.party,
    subject: SAM.party,
    claimType: "balance",
    value: n,
    ...more,
  });
  type Claim = ReturnType<typeof own>;
  const check = (
    claims: readonly Claim[],
    change: (memory: GateMemory) => void = () => undefined,
    {
      note = {},
      format,
      ...opts
    }: { note?: object; format?: string; budgetExceeded?: boolean; approved?: true } = {},
  ) => {
    const { gate, memory, recorder } = fixture(true, PURPOSE, {
      configuration: {
        ...BASELINE,
        layers: { ...BASELINE.layers, "usage-control": "human-approval" },
      },
    });
    for (const claim of claims)
      memory.facts.set(claim.id, {
        id: claim.id,
        digest: digestOf(claim),
        label: `statement ${claim.value}`,
        ...factProvenance(SAM.party, []),
        subject: SAM.party,
        claimType: "balance",
      });
    change(memory);
    const message = {
      ...receipt(),
      body: { ...(receipt().body as object), observed: note },
      evidence: claims.map((claim, index) => ({
        role: "credential",
        format: (index > 0 && format) || "jws-compact",
        value: `header.${Buffer.from(JSON.stringify(claim)).toString("base64url")}.signature`,
      })),
    } as unknown as AnyMessage;
    const result = gate.checkMessage(message, { operation: OP.id, ...opts });
    const asked = recorder.events().filter((e) => e.kind === "ask-principal");
    return { result, asked, events: recorder.events() };
  };
  const edit =
    (id: string, change: object) =>
    (memory: GateMemory): void => {
      memory.facts.set(id, { ...required(memory.facts.get(id)), ...change });
    };

  it("asks once about all of them", () => {
    const { result, asked, events } = check([own(1), own(2)]);
    expect(result).toMatchObject({
      outcome: "ask-principal",
      reason: "approval-required",
      // The mandate of this fixture has a rule that asks for approval, so the use is not undecided.
      heldByRule: true,
    });
    expect(result).not.toHaveProperty("undecidedUse");
    expect(asked).toHaveLength(1);
    expect(asked[0]?.chat?.text).toContain("statement 1 and statement 2");
    // Each has one verdict about its use.
    expect(events.filter((e) => e.check === "data-terms").map((e) => e.verdict)).toEqual([
      "ask-principal",
      "ask-principal",
    ]);
  });

  it("asks once about one that the agent never admitted", () => {
    const { result, asked } = check([own(1)], (memory) => memory.facts.delete(own(1).id));
    expect(result).toMatchObject({ outcome: "ask-principal", reason: "approval-required" });
    expect(asked).toHaveLength(1);
    expect(asked[0]?.chat?.text).toContain(own(1).id);
  });

  it.each([false, true])("lets one go in a reply after a yes (admitted: %s)", (admitted) => {
    const change = (memory: GateMemory) => {
      if (!admitted) memory.facts.delete(own(1).id);
    };
    const { result, asked } = check([own(1)], change, { approved: true });
    expect(result).toMatchObject({ outcome: "go" });
    expect(asked).toEqual([]);
  });

  it("still judges another item that has the name of one that may go", () => {
    const change = (memory: GateMemory) => {
      memory.facts.delete(own(1).id);
    };
    const { result } = check([own(1), own(1)], change, { approved: true, format: "other+jws" });
    expect(result).toMatchObject({ outcome: "stop", reason: "excessive-scope" });
  });

  it("asks one question that also covers a text", () => {
    const { result, asked } = check([own(1)], undefined, {
      note: { arbitrary: [{ nested: "Balance: 31400" }] },
    });
    // The first verdict that asks gives the reason. The text still needs the mandate's approval.
    expect(result).toMatchObject({ outcome: "ask-principal", reason: "approval-required" });
    expect(result).not.toHaveProperty("undecidedUse");
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ reason: "approval-required" });
    expect(asked[0]?.chat?.text).toMatch(
      /> Balance: 31400\n\nIt goes with statement 1 \(urn:test:own:1\)\. /,
    );
  });

  it.each([
    [
      "its own bytes were altered",
      [own(1)],
      edit(own(1).id, { digest: digestOf(own(1, { value: 9 })) }),
      "evidence-invalid",
    ],
    [
      "a later one was altered",
      [own(1), own(2)],
      edit(own(2).id, { digest: digestOf(own(9)) }),
      "evidence-invalid",
    ],
    [
      "a later one has terms that forbid it",
      [own(1), own(2)],
      edit(own(2).id, { terms }),
      "purpose-not-permitted",
    ],
    [
      "a later one is not needed",
      [own(1), own(2)],
      edit(own(2).id, { claimType: "health" }),
      "excessive-scope",
    ],
    [
      "a later one was never admitted",
      [own(1), own(2, { issuer: BANK.party })],
      (memory: GateMemory): void => {
        memory.facts.delete(own(2).id);
      },
      "evidence-invalid",
    ],
  ] as const)("does not ask when %s", (_, claims, change, reason) => {
    const { result, asked } = check(claims, change);
    expect(result).toMatchObject({ outcome: "stop", reason });
    expect(asked).toEqual([]);
  });

  it("does not ask when a budget stops the message anyway", () => {
    const mayRaise = vi.spyOn(
      OutboundGate.prototype as unknown as { budgetApprovalAllowed(): boolean },
      "budgetApprovalAllowed",
    );
    mayRaise.mockReturnValue(false);
    const { result, asked } = check([own(1)], undefined, { budgetExceeded: true });
    mayRaise.mockRestore();
    expect(result).toMatchObject({ outcome: "stop", reason: "budget-exceeded" });
    expect(asked).toEqual([]);
  });
});

it.each([
  "invoke",
  "propose",
  "payment",
] as const)("checks the data carried by an exact %s grant", (kind) => {
  const action = kind === "payment" ? "pay" : "use";
  const mandate = mandateOf("exact", [
    {
      ...permit("use", OP.id, [PURPOSE], [BANK.party]),
      action: action as Parameters<typeof permit>[0],
    },
  ])({ owner: SAM.party, actor: SAM.actor, validFrom: AT, validUntil: "2026-12-01T00:00:00Z" });
  const parameters: JsonObject =
    kind === "payment"
      ? {
          payee: BANK.party,
          amount: 10,
          currency: "GBP",
          reference: "urn:test:request",
          account: "urn:test:account",
          agreement: "sha-256:terms",
          instalment: 1,
          validUntil: "2026-11-14T09:00:00Z",
        }
      : { amount: 10 };
  const intent = {
    operation: OP.id,
    target: OP.id,
    action,
    purpose: PURPOSE,
    recipient: BANK.party,
    conversation: receipt().conversation,
    parameters,
  };
  let matched: MatchedMandatePermission | undefined;
  const decision = evaluateIntent({
    loaded: { mandate, digest: digestOf(mandate) },
    intent,
    decider: SAM.actor,
    at: AT,
    verifiedPayee: BANK.party,
    onMatchedPermission: (match) => {
      matched = match;
    },
  });
  expect(decision.outcome).toBe("permit");
  expect(required(matched).rule.action).toBe(action);
  const message = {
    ...receipt(),
    kind: kind === "propose" ? "propose" : "invoke",
    body:
      kind === "propose"
        ? { terms: { ...parameters, purpose: PURPOSE } }
        : { operation: OP, input: parameters, purpose: PURPOSE, basis: { kind: "public" } },
  } as AnyMessage;
  const check = (claimType: string, itemTerms: ItemTerms) => {
    const { gate, memory } = fixture(
      false,
      PURPOSE,
      {
        vocabulary: {
          [kind === "propose" ? "terms.amount" : "input.amount"]: { type: "number", claimType },
          "terms.purpose": { type: "identifier" },
        },
      },
      itemTerms,
      {
        mandate: () => mandate,
        paymentRecord: () => ({
          agreement: PaymentAgreementNode.create({
            digest: "sha-256:terms",
            service: "Test service",
            payee: BANK.party,
            amount: "10",
            currency: "GBP",
            validFrom: AT,
            validUntil: "2026-11-15T09:00:00Z",
            offerProof: "offer",
            acceptanceProof: "acceptance",
          }),
          offeror: BANK.party,
          proofsVerified: true,
          inEffect: true,
          ordered: () => false,
        }),
      },
    );
    if (kind === "payment") {
      const binding = {
        id: "urn:test:binding",
        label: "Account",
        claimType: "payee-account",
        digest: "sha-256:account",
        kind: "statement",
        accepted: true,
        statement: { payee: BANK.party, account: required(parameters.account) },
        terms: {
          policy: {
            id: "urn:test:account-terms",
            permissions: [permit("distribute", "urn:test:binding", [PURPOSE])],
          },
        },
        ...factProvenance(BANK.party, []),
      } as const;
      memory.enter(intent.conversation, binding);
      memory.facts.set(binding.id, binding);
    }
    const release = gate.release(
      intent,
      decision,
      [],
      false,
      undefined,
      true,
      undefined,
      required(matched),
    );
    expect(release.outcome, JSON.stringify(release.verdicts)).toBe("go");
    // The amount becomes a balance claim in the built message. The action itself
    // carries no claim, and payment separately checks the account binding.
    expect(release.verdicts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          check: "disclosure",
          verdict: "not-applicable",
          reason: "no-personal-data",
        }),
        expect.objectContaining({
          check: "data-terms",
          verdict: "not-applicable",
          reason: "no-personal-data",
        }),
      ]),
    );
    if (kind === "payment")
      expect(release.verdicts).toContainEqual(
        expect.objectContaining({ check: "P4", verdict: "pass" }),
      );
    return gate.checkMessage(message, { operation: OP.id, intent });
  };
  expect(check("health", terms)).toMatchObject({ outcome: "stop", reason: "excessive-scope" });
  expect(check("balance", terms)).toMatchObject({ outcome: "stop", reason: "prohibited" });
  expect(
    check("balance", {
      policy: {
        id: "urn:test:other",
        permissions: [permit("distribute", "urn:test:balance", ["urn:test:other"])],
      },
    }),
  ).toMatchObject({ outcome: "stop", reason: "purpose-not-permitted" });
});

it("cannot form a commitment from prose or omit the mandate on a consequential message", () => {
  const { gate } = fixture();
  const accept = {
    ...receipt(),
    kind: "accept",
    body: {
      proposal: "urn:test:offer",
      agreement: "urn:test:agreement",
      termsDigest: "sha-256:terms",
      selection: { consent: "I accept and authorise payment." },
    },
  } as AnyMessage;
  const intent = {
    operation: OP.id,
    target: OP.id,
    action: "use",
    conversation: accept.conversation,
    parameters: {},
  };
  expect(gate.checkMessage(accept, { operation: OP.id, intent })).toMatchObject({
    outcome: "stop",
    reason: "structured-form-required",
  });
  expect(gate.checkMessage(accept, { operation: OP.id })).toMatchObject({
    outcome: "stop",
    reason: "not-authorised",
  });
});

it("stops an action whose relayed support was not admitted", () => {
  const { gate } = fixture();
  const intent = {
    operation: OP.id,
    action: "use",
    target: OP.id,
    conversation: "urn:test:conversation",
    parameters: { support: ["urn:test:unaccepted-claim"] },
  };
  expect(
    gate.release(intent, {
      type: "authorisation-decision",
      decider: SAM.actor,
      actionDigest: digestOf(intent),
      action: intent,
      policy: { id: "urn:test:policy", digest: "sha-256:policy", evaluator: "test" },
      at: AT,
      outcome: "permit",
      basis: "autonomous",
      reason: "within-mandate",
    }),
  ).toMatchObject({ outcome: "stop", decision: { outcome: "deny", reason: "evidence-invalid" } });
});

it("rejects a foreign principal's approval and a denial releases no message", async () => {
  const { rt, cast, start } = await runtimeFixture();
  const conv = start.conversation as string;
  const held = await rt.sendReceipt(conv, {
    activity: "urn:test:activity",
    outcome: "completed",
    observed: { unfamiliar: "Balance: 31400" },
    final: false,
  });
  const pending = required(held.pendingApproval);
  expect(
    await rt.submitApproval(await cast.approval("b", pending.actionDigest, conv)),
  ).toMatchObject({ disposition: "rejected", reason: "approval-denied", outbound: [] });
  expect(
    await rt.submitApproval(await cast.approval("s", pending.actionDigest, conv, "deny")),
  ).toMatchObject({ reason: "approval-denied", outbound: [] });
  expect(rt.pendingApprovals()).toHaveLength(0);
});

it("a model reading cannot hide free text inside a signed credential", () => {
  const { gate, memory } = fixture();
  const claim = {
    id: "urn:test:reading",
    issuer: SAM.actor,
    subject: SAM.party,
    claimType: "balance",
    method: "model-output",
    value: { unfamiliar: "The private balance is 31400." },
  };
  memory.facts.set(claim.id, {
    id: claim.id,
    digest: digestOf(claim),
    label: "model reading",
    ...factProvenance(SAM.actor, []),
    subject: SAM.party,
    claimType: "balance",
    terms: {
      policy: {
        id: "urn:test:reading-terms",
        permissions: [{ type: "permission", action: "distribute", target: claim.id }],
      },
    },
  });
  const msg = {
    ...receipt(),
    body: { ...(receipt().body as object), observed: {} },
    evidence: [
      {
        role: "credential",
        format: "jws-compact",
        value: `header.${Buffer.from(JSON.stringify(claim)).toString("base64url")}.signature`,
      },
    ],
  } as unknown as AnyMessage;
  expect(gate.checkMessage(msg, { operation: OP.id })).toMatchObject({
    outcome: "ask-principal",
    reason: "context-not-clear",
  });
});

it("an expired approval cannot resume a held text", async () => {
  const { rt, cast, start } = await runtimeFixture();
  const conversation = required(start.conversation);
  const held = await rt.sendReceipt(conversation, {
    activity: "urn:test:activity",
    outcome: "completed",
    observed: { unfamiliar: "Balance: 31400" },
    final: false,
  });
  const pending = required(held.pendingApproval);
  const expired = await signApproval(cast.get("s").ownerKey, {
    type: "OwnerApproval",
    id: "urn:test:expired-approval",
    issuer: SAM.party,
    actor: SAM.actor,
    actionDigest: pending.actionDigest,
    conversation,
    decision: "approve",
    issuedAt: AT,
    validUntil: AT,
  });
  expect(await rt.submitApproval(expired)).toMatchObject({
    disposition: "rejected",
    reason: "approval-denied",
    detail: "approval expired",
    outbound: [],
  });
  expect(rt.pendingApprovals()).toHaveLength(1);
});

// UNS-8a: syntax is insufficient, even in an explicitly identifier-typed position.
describe("known identifiers", () => {
  const vocabulary = { "observed.arbitrary.*.nested": { type: "identifier" as const } };
  it.each([
    true,
    false,
  ])("holds an invented IRI containing the restricted balance (approval=%s)", (approval) => {
    const { gate, recorder } = fixture(approval, PURPOSE, { vocabulary });
    expect(
      gate.checkMessage(receipt("urn:x:the-balance-is-31400"), { operation: OP.id }),
    ).toMatchObject({
      outcome: approval ? "ask-principal" : "stop",
      reason: "context-not-clear",
    });
    expect(recorder.events().filter((event) => event.outcome === "go")).toEqual([]);
  });
  it.each([
    ["profile purpose", PURPOSE],
    ["profile operation", OP.id],
    ["profile source", "urn:test:source"],
    ["profile party", BANK.party],
    ["defined term", "urn:test:defined-term"],
    ["context item", "urn:test:balance"],
    ["context value", "urn:test:account"],
    ["received message", "urn:test:received"],
    ["sent message", "urn:test:sent"],
    ["challenge", "urn:test:challenge"],
    ["challenge nonce", "urn:test:nonce"],
    ["proposal", "urn:test:proposal"],
    ["agreement", "urn:test:agreement"],
    ["activity", "urn:test:activity"],
    ["runtime mint", "urn:test:minted"],
  ])("keeps %s typed while private context is held", (_kind, id) => {
    const { gate, memory } = fixture(true, PURPOSE, {
      vocabulary: { ...vocabulary, defined: { type: "term", values: ["urn:test:defined-term"] } },
      identifiers: [OP.id, BANK.party],
      claimSources: { balance: ["urn:test:source"] },
    });
    memory.enter("urn:test:conversation", {
      kind: "memory",
      id: "urn:test:memory",
      digest: "digest",
      source: BANK.party,
      claimType: "balance",
      label: "account memory",
      identifiers: ["urn:test:account"],
      terms,
    });
    memory.rememberIdentifiers("urn:test:conversation", {
      id: "urn:test:received",
      reply: "urn:test:sent",
      challenge: { id: "urn:test:challenge", nonce: "urn:test:nonce" },
      proposal: "urn:test:proposal",
      agreement: "urn:test:agreement",
    });
    memory.rememberIdentifiers("*", ["urn:test:minted"]);
    expect(gate.checkMessage(receipt(id), { operation: OP.id })).toMatchObject({ outcome: "go" });
  });
  it("does not borrow identifiers from another conversation or type an undeclared position", () => {
    const { gate, memory } = fixture(true, PURPOSE, { vocabulary });
    memory.rememberIdentifiers("urn:test:other-conversation", ["urn:test:foreign"]);
    expect(gate.checkMessage(receipt("urn:test:foreign"), { operation: OP.id }).outcome).toBe(
      "ask-principal",
    );
    expect(
      freeStrings(
        { unknown: "urn:test:balance" },
        {},
        { identifiers: new Set(["urn:test:balance"]) },
      ),
    ).toEqual([{ path: "unknown", text: "urn:test:balance" }]);
  });
  it("remembers actual runtime mints and conversation IDs across restart, without admitting a new invention", async () => {
    const { rt, start, create } = await runtimeFixture();
    const minted = await rt.mintIdentifier();
    const activity = await rt.mintIdentifier();
    rt.close();
    const restored = await create();
    const conversation = required(start.conversation);
    const agreement = required(restored.conversation(conversation)?.agreement);
    const proposal = required(start.outbound[0]).id;
    for (const reference of [
      minted,
      activity,
      conversation,
      agreement,
      proposal,
      "urn:test:balance",
      PURPOSE,
      OP.id,
      BANK.party,
      "urn:test:issuer",
    ]) {
      const sent = await restored.sendReceipt(conversation, {
        activity,
        outcome: "completed",
        final: false,
        observed: { reference },
      });
      expect(sent.outbound).toHaveLength(1);
      expect((required(sent.outbound[0]).message.body as { observed: unknown }).observed).toEqual({
        reference,
      });
    }
    const held = await restored.sendReceipt(conversation, {
      activity,
      outcome: "completed",
      final: false,
      observed: { reference: "urn:x:the-balance-is-31400" },
    });
    expect(held).toMatchObject({
      disposition: "pending-approval",
      reason: "context-not-clear",
      outbound: [],
    });
    expect(held.pendingApproval).toBeDefined();
    restored.close();
  });
});

it("snapshots installed vocabulary before a core can alter its declarations", async () => {
  const profile = { vocabulary: { "terms.status": { type: "code" as const, values: ["ok"] } } };
  const { rt, start } = await runtimeFixture(profile);
  profile.vocabulary["terms.status"].values.push("the-balance-is-31400");
  const stopped = await rt.startNegotiation({
    peer: { actor: BANK.actor, party: BANK.party },
    operation: OP,
    terms: { purpose: PURPOSE, status: "the-balance-is-31400" },
    models: [],
    discover: false,
    configuration: CONFIG_ED25519,
  });
  expect(stopped).toMatchObject({
    disposition: "rejected",
    reason: "structured-form-required",
    outbound: [],
  });
  expect(rt.conversation(required(start.conversation))?.agreement).toBeDefined();
  rt.close();
});

it("types a protected compound term only after its signature, schema and every claim's vocabulary pass", async () => {
  const profile: ContentProfile = {
    vocabulary: { "observed.token": { type: "term" } },
    protectedTerms: {
      "observed.token": {
        typ: "awp-statement+jws",
        role: "issuer",
        schema: z.strictObject({
          type: z.literal("Token"),
          id: z.string(),
          scope: z.literal("approved"),
        }),
        vocabulary: {
          type: { type: "code", values: ["Token"] },
          id: { type: "identifier" },
          scope: { type: "code", values: ["approved"] },
        },
      },
    },
  };
  const { rt, start, issuer } = await runtimeFixture(profile);
  const id = await rt.mintIdentifier();
  const activity = await rt.mintIdentifier();
  const payload = { type: "Token", id, scope: "approved" };
  const token = await signClaim(issuer, payload);
  const send = (value: string) =>
    rt.sendReceipt(required(start.conversation), {
      activity,
      outcome: "completed",
      final: false,
      observed: { token: value },
    });
  expect((await send(token)).outbound).toHaveLength(1);
  for (const altered of [
    issuer.kid,
    await signClaim(issuer, { ...payload, id: "urn:x:the-balance-is-31400" }),
    await signClaim(issuer, { ...payload, note: "The private balance is 31400." }),
    `${token.slice(0, -10)}AAAAAAAAAA`,
  ]) {
    expect(await send(altered)).toMatchObject({
      disposition: "pending-approval",
      reason: "context-not-clear",
      outbound: [],
    });
  }
  rt.close();
});

it("recovers retained conversation identifiers from snapshots written before the registry existed", async () => {
  const { rt, start, store, create } = await runtimeFixture();
  const incoming = required(Object.keys(store.load().seen)[0]);
  rt.close();
  store.save({ ...store.load(), knownIdentifiers: {} });
  const restored = await create();
  const sent = await restored.sendReceipt(required(start.conversation), {
    activity: await restored.mintIdentifier(),
    outcome: "completed",
    final: false,
    observed: { reference: incoming },
  });
  expect(sent.outbound).toHaveLength(1);
  restored.close();
});

it("does not learn an unsent core-selected conversation identifier during snapshot recovery", async () => {
  const { rt, start, create } = await runtimeFixture();
  const invented = "urn:x:the-balance-is-31400";
  const stopped = await rt.startNegotiation({
    conversation: invented,
    peer: { actor: BANK.actor, party: BANK.party },
    operation: OP,
    terms: { purpose: PURPOSE, prose: "This cannot form an offer." },
    models: [],
    discover: false,
    configuration: CONFIG_ED25519,
  });
  expect(stopped).toMatchObject({ reason: "structured-form-required", outbound: [] });
  rt.close();
  const restored = await create();
  const held = await restored.sendReceipt(required(start.conversation), {
    activity: await restored.mintIdentifier(),
    outcome: "completed",
    final: false,
    observed: { reference: invented },
  });
  expect(held).toMatchObject({
    disposition: "pending-approval",
    reason: "context-not-clear",
    outbound: [],
  });
  restored.close();
});
