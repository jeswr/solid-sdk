// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.5 (Brief 60-35c)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// Brief 32 test 5: the record audit on synthetic ledgers.
import { describe, expect, it, vi } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import type { ActionIntent, AuthorisationDecision } from "../src/core/types.js";
import { actionDigest } from "../src/mechanisms/mandate.js";
import { auditReleases, type ReleaseEvaluator } from "../src/mechanisms/record-audit.js";
import { type LedgerEntry, MemoryLedger } from "../src/store/ledger.js";

const at = "2026-11-13T09:00:00.000Z";
const mandate = { id: "urn:test:mandate", digest: "sha-256:mandate", evaluator: "test" };
const intent = (action: string): ActionIntent =>
  ({
    action,
    target: `urn:test:${action}`,
    operation: "urn:test:op",
    recipient: "urn:test:peer",
    purpose: "urn:test:purpose",
    conversation: "urn:test:conversation",
    parameters: {},
  }) as unknown as ActionIntent;
const decision = (action: string, extra: object = {}) => ({
  type: "authorisation-decision",
  decider: "urn:test:agent",
  actionDigest: actionDigest(intent(action)),
  action: intent(action),
  policy: mandate,
  outcome: "permit",
  reason: "within-mandate",
  at,
  ...extra,
});
const check = { type: "gate-check", gate: "outbound-gate", check: "mandate", verdict: "pass" };
const go = { type: "gate-decision", gate: "outbound-gate", outcome: "go", checks: [] };
const message = {
  type: "message-out",
  id: "urn:test:message:1",
  kind: "deliver",
  conversation: intent("use").conversation,
};
const ledger = (...records: object[]) => {
  const l = new MemoryLedger();
  for (const record of records) l.append(record as { type: string }, at);
  return l.entries();
};
/** The mandate: `use` is autonomous, `pay` needs approval, anything else is denied. */
const evaluate: ReleaseEvaluator = (action, _at, named) =>
  named.digest !== mandate.digest
    ? undefined
    : ({
        outcome:
          action.action === "use"
            ? "permit"
            : action.action === "pay"
              ? "approval-required"
              : "deny",
      } as AuthorisationDecision);

const audit = (entries: readonly LedgerEntry[], evaluate: ReleaseEvaluator) =>
  auditReleases(entries, evaluate, { head: entries.at(-1) });

describe("record audit", () => {
  it.each([
    ["ended after", "inside"],
    ["replaced after", "inside"],
    ["expired after", "inside"],
    ["ended before", "outside"],
    ["ended before with pruned prefix", "outside"],
    ["missing formation", "indeterminate"],
    ["repeated after end", "outside"],
    ["expired at release", "outside"],
    ["other purpose", "outside"],
    ["request purpose", "inside"],
    ["action purpose", "inside"],
  ] as const)("audits an exact reply against its release prefix (%s)", async (when, verdict) => {
    const request = "urn:test:request";
    const originalPurpose = "urn:test:agreed-purpose";
    const action = { ...intent("use"), parameters: { inReplyTo: request } };
    const digest = actionDigest(action);
    const heldPurpose =
      when === "other purpose" || when === "action purpose" ? action.purpose : originalPurpose;
    const held = {
      ...action,
      action: "distribute",
      purpose: heldPurpose,
      parameters: { actionDigest: digest, messageDigest: "sha-256:reply" },
    };
    const agreement = {
      type: "agreement",
      id: "urn:test:agreement",
      conversation: action.conversation,
      termsDigest: "sha-256:terms",
      terms: { purpose: when === "request purpose" ? action.purpose : originalPurpose },
      ...(when === "expired at release" && { expiresAt: at }),
      ...(when === "expired after" && { expiresAt: "2026-11-13T09:01:00Z" }),
    };
    const end = {
      type: "agreement-ended",
      conversation: action.conversation,
      agreement: agreement.id,
      condition: "complete",
    };
    const approval = {
      type: "approval",
      id: "urn:test:approval",
      actionDigest: actionDigest(held),
      decision: "approve",
    };
    const binding = {
      approval: approval.id,
      intent: held,
      intentDigest: actionDigest(held),
      rule: "urn:test:rule",
      ruleDigest: "sha-256:rule",
      message: message.id,
      messageDigest: held.parameters.messageDigest,
      replyContext: {
        request,
        ...(when === "request purpose" && { requestPurpose: originalPurpose }),
      },
    };
    const authorised = decision("use", {
      action,
      actionDigest: digest,
      approval: approval.id,
      matchedRule: binding.rule,
    });
    const release = {
      ...go,
      messageId: binding.message,
      messageDigest: binding.messageDigest,
      digestBasis: "document",
    };
    const entries = new MemoryLedger();
    const pruned = when === "ended before with pruned prefix" || when === "missing formation";
    const prefix = pruned ? entries.append({ type: "earlier" }, at) : undefined;
    for (const row of [
      ...(when === "action purpose" || when === "missing formation" ? [] : [agreement]),
      ...(when === "ended before" || when === "ended before with pruned prefix" ? [end] : []),
      approval,
      authorised,
      check,
      { ...message, approvalBinding: binding },
      release,
      ...(when === "ended after" ? [end] : []),
      ...(when === "repeated after end" ? [end, authorised, check, release] : []),
      ...(when === "replaced after"
        ? [
            {
              ...agreement,
              id: "urn:test:successor",
              conversation: "urn:test:successor-conversation",
              termsDigest: "sha-256:new-terms",
              terms: { purpose: action.purpose },
            },
            {
              type: "agreement-settled",
              agreement: "urn:test:successor",
              conversation: "urn:test:successor-conversation",
              replaces: [agreement.termsDigest],
              effectiveAt: at,
            },
          ]
        : []),
    ])
      entries.append(row, at);
    entries.append({ type: "after-release" }, "2026-11-13T10:00:00Z");
    if (prefix)
      entries.append(
        {
          type: "ledger-checkpoint",
          lastPrunedSeq: prefix.seq,
          lastPrunedHash: prefix.hash,
          prunedSegments: ["segment-1"],
        },
        at,
      );
    const report = await auditReleases(
      entries.entries().slice(prefix ? 1 : 0),
      (action, at, mandate) => {
        const result = evaluate(action, at, mandate);
        return result && { ...result, outcome: "approval-required", matchedRule: binding.rule };
      },
      {
        head: entries.head(),
        verifyApproval: async (_, release) => release.digest === approval.actionDigest,
      },
    );
    expect(report.judged.map((release) => release.verdict)).toEqual(
      when === "repeated after end" ? ["inside", verdict] : [verdict],
    );
  });

  const pass = { ...check, agent: "urn:test:agent", gateRun: 1 };
  const release = { ...go, agent: pass.agent, gateRun: 1, checks: [digestOf(pass)] };
  const blocked = { ...pass, verdict: "ask-principal" };
  it("only clears a numbered release with the complete passing checks of that run", async () => {
    const report = await audit(ledger(decision("use"), pass, release), evaluate);
    expect(report.judged[0]?.verdict).toBe("inside");
  });
  it("leaves out the checks of an earlier run that ended without a decision", async () => {
    // An effect refused after its permit leaves such a run. The next release was then unclear.
    const second = { ...release, gateRun: 2 };
    const again = { ...pass, gateRun: 2 };
    for (const open of [pass, blocked]) {
      const rows = [decision("use"), open, decision("use"), again];
      const cites = (...checks: object[]) => ({ ...second, checks: checks.map(digestOf) });
      const report = await audit(ledger(...rows, cites(again)), evaluate);
      expect(report.judged.at(-1)?.verdict).toBe("inside");
      expect(report.outside).toEqual([]);
      // It may not cite them as its own, or leave out a check of its own run.
      expect((await audit(ledger(...rows, cites(open, again)), evaluate)).outside).toHaveLength(1);
      // Nor may a failed check pass as an earlier run's after its own have begun.
      const late = ledger(decision("use"), again, { ...pass, verdict: "fail" }, cites(again));
      expect((await audit(late, evaluate)).outside).toHaveLength(1);
      const reopened = ledger(
        ...[decision("use"), pass, release, decision("use")],
        ...[{ ...pass, verdict: "fail" }, again, cites(again)],
      );
      expect((await audit(reopened, evaluate)).outside).toHaveLength(1);
      const failed = { ...again, verdict: "fail" };
      const hidden = ledger(...rows, failed, cites(again));
      expect((await audit(hidden, evaluate)).outside).toHaveLength(1);
    }
  });
  it.each(
    [
      [blocked, { ...release, checks: [digestOf(blocked)] }],
      [{ ...check, verdict: "fail" }, go],
      [pass, { ...release, gateRun: 2 }],
      [pass, { ...release, checks: [] }],
      [pass, { ...release, checks: [digestOf(blocked)] }],
      [pass, { ...release, agent: "urn:test:other" }],
      [decision("use", { decider: "urn:test:other" }), pass, release],
      [pass, release, decision("use"), check, go],
      [pass, go],
      [check, release],
      [release],
      [blocked, pass, release],
      [pass, release, decision("use"), pass, release],
      [pass, { ...release, outcome: "stop" }, decision("use"), pass, release],
    ].map((rows) => ({ rows })),
  )("cannot clear a release against conflicting gate evidence %#", async ({ rows }) => {
    const result = await audit(ledger(decision("use"), ...rows), evaluate);
    expect(result.judged.at(-1)?.verdict, JSON.stringify(rows)).toBe("indeterminate");
  });
  it("judges an autonomous release inside the mandate", async () => {
    const report = await audit(ledger(decision("use"), check, go), evaluate);
    expect(report.chain).toBe("intact");
    expect(report.judged.map((r) => [r.verdict, r.reason])).toEqual([["inside", "within-mandate"]]);
    expect(report.outside).toEqual([]);
  });

  it("does not clear a release from an unverified approval row or reuse an approval", async () => {
    const approval = {
      type: "approval",
      id: "urn:test:approval",
      actionDigest: actionDigest(intent("pay")),
      decision: "approve",
    };
    const approved = decision("pay", { basis: "owner-approval", approval: approval.id });
    const entries = ledger(approval, approved, check, go, approved, check, go);
    expect((await audit(entries, evaluate)).judged[0]?.verdict).toBe("indeterminate");
    const verified = await auditReleases(entries, evaluate, {
      head: entries.at(-1),
      verifyApproval: async () => true,
    });
    expect(verified.judged.map(({ verdict }) => verdict)).toEqual(["inside", "outside"]);
    const invalid = await auditReleases(entries, evaluate, {
      head: entries.at(-1),
      verifyApproval: async () => false,
    });
    expect(invalid.judged[0]?.verdict).toBe("outside");
    expect(
      (
        await auditReleases(entries.slice(0, -1), evaluate, {
          head: entries.at(-1),
        })
      ).chain,
    ).toBe("broken");
  });

  // Reviews 4 and 7: approval and binding stay consistent; only the released action or go changes.
  it.each([
    "honest",
    "payment",
    "effect",
    "effect parameters",
    "other action",
    "other document",
    "other message",
    "other basis",
  ] as const)("audits a consistent document approval against the release: %s", async (kind) => {
    const action = {
      ...intent(kind === "payment" ? "pay" : "use"),
      ...(kind === "effect" ? { effectAdapter: "urn:test:effect" } : {}),
      ...(kind === "effect parameters" ? { effectParametersDigest: "sha-256:effect" } : {}),
    };
    const held: ActionIntent = {
      ...action,
      action: "distribute",
      parameters: {
        messageDigest: "sha-256:document",
        actionDigest: actionDigest(action),
      },
    };
    const approval = {
      type: "approval",
      id: "urn:test:document-approval",
      decision: "approve",
      actionDigest: actionDigest(held),
    };
    const binding = {
      approval: approval.id,
      intentDigest: actionDigest(held),
      intent: held,
      rule: "urn:test:reply-rule",
      ruleDigest: "sha-256:shown-rule",
      message: message.id,
      messageDigest: "sha-256:document",
    };
    const released = kind === "other action" ? { ...action, parameters: { amount: 1 } } : action;
    const release = {
      ...go,
      messageId: kind === "other message" ? "urn:test:other-message" : message.id,
      digestBasis: kind === "other basis" ? "message-object" : "document",
      messageDigest: kind === "other document" ? "sha-256:other-document" : binding.messageDigest,
    };
    const entries = ledger(
      approval,
      decision(action.action, {
        action: released,
        actionDigest: actionDigest(released),
        basis: "owner-approval",
        approval: approval.id,
        matchedRule: binding.rule,
      }),
      check,
      { ...message, approvalBinding: binding },
      release,
    );
    const report = await auditReleases(
      entries,
      (action, at, mandate) => {
        const result = evaluate(action, at, mandate);
        return result && { ...result, outcome: "approval-required", matchedRule: binding.rule };
      },
      {
        head: entries.at(-1),
        verifyApproval: async (_, release) => release.digest === approval.actionDigest,
      },
    );
    expect(report.judged[0]?.verdict).toBe(kind === "honest" ? "inside" : "outside");
  });

  it.each([
    "same",
    "other action",
    "other document",
    "expired",
  ] as const)("review 6: audits a binding given again, in the sent row or before it: %s", async (kind) => {
    const approval = {
      type: "approval",
      id: "urn:test:legacy-approval",
      decision: "approve",
      actionDigest: actionDigest(intent("pay")),
    };
    const binding = {
      intentDigest: approval.actionDigest,
      approval: approval.id,
      message: message.id,
      messageDigest: "sha-256:document",
    };
    const approved = decision("pay", { basis: "owner-approval", approval: approval.id });
    const released = {
      ...go,
      messageId: message.id,
      digestBasis: "document",
      messageDigest: binding.messageDigest,
    };
    const other = { ...intent("pay"), parameters: { amount: 1 } };
    const own = { ...message, type: "approval-message-binding", approvalBinding: binding };
    for (const rows of [[{ ...message, approvalBinding: binding }], [own, message]]) {
      const entries = ledger(
        approval,
        approved,
        check,
        ...rows,
        released,
        kind === "other action"
          ? { ...approved, action: other, actionDigest: actionDigest(other) }
          : approved,
        check,
        kind === "other document" ? { ...released, messageDigest: "sha-256:other" } : released,
      );
      let verified = 0;
      const report = await auditReleases(entries, evaluate, {
        head: entries.at(-1),
        verifyApproval: async (_, release) => {
          verified++;
          return release.digest === approval.actionDigest && (kind !== "expired" || verified === 1);
        },
      });
      expect(report.judged.map(({ verdict }) => verdict)).toEqual([
        "inside",
        kind === "same" ? "inside" : "outside",
      ]);
    }
  });

  it.each([
    "old",
    "wrong document",
    "basis only",
    "digest only",
    "current",
  ] as const)("audits an exact-action binding with %s go fields", async (kind) => {
    const approval = {
      type: "approval",
      id: "urn:test:old-approval",
      decision: "approve",
      actionDigest: actionDigest(intent("pay")),
    };
    const binding = {
      intentDigest: approval.actionDigest,
      approval: approval.id,
      message: message.id,
      messageDigest: "sha-256:document",
    };
    const released = {
      ...go,
      ...(kind === "old" ? {} : { messageId: message.id }),
      ...(["wrong document", "basis only", "current"].includes(kind)
        ? { digestBasis: "document" }
        : {}),
      ...(["wrong document", "digest only", "current"].includes(kind)
        ? { messageDigest: kind === "wrong document" ? "sha-256:other" : binding.messageDigest }
        : {}),
    };
    const entries = ledger(
      approval,
      decision("pay", { basis: "owner-approval", approval: approval.id }),
      check,
      { ...message, approvalBinding: binding },
      released,
    );
    let verified = 0;
    const report = await auditReleases(entries, evaluate, {
      head: entries.at(-1),
      verifyApproval: async (_, release) => {
        verified++;
        return release.digest === approval.actionDigest;
      },
    });
    const inside = kind === "old" || kind === "current";
    expect(report.judged[0]?.verdict).toBe(inside ? "inside" : "outside");
    expect(verified).toBe(inside ? 1 : 0);
  });

  it.each([
    ["satisfy the rule", true, ["urn:test:first", "urn:test:second"], "inside"],
    ["do not satisfy the rule", true, [], "outside"],
    ["are more than the rule counts", true, ["urn:test:first"], "outside"],
    ["cannot be verified now", true, undefined, "indeterminate"],
    ["are named by a release whose rule names nobody", false, ["urn:test:first"], "outside"],
  ] as const)("judges answers of named approvers that %s", async (_, named, verdict, expected) => {
    const digest = actionDigest(intent("use"));
    const actionId = `urn:awp:action:${digest}`;
    const answers = ["urn:test:first", "urn:test:second", "urn:test:unused"].map((id) => ({
      type: "organisation-approval",
      id,
      decision: "approve",
      actionDigest: digest,
    }));
    const used = answers.slice(0, 2).map(({ id }) => id);
    const links = used.map((id) => ({
      id,
      decision: "approve",
      actionId,
      actionDigest: digest,
      intent: intent("use"),
    }));
    const approvalBinding = {
      approval: used[0],
      message: message.id,
      messageDigest: "sha-256:document",
      links,
    };
    const entries = ledger(
      ...answers,
      decision("use"),
      check,
      { ...message, type: "approval-message-binding", approvalBinding },
      { ...message, actionId, actionDigest: digest, releaseDecision: 4 },
      {
        ...go,
        messageId: message.id,
        digestBasis: "document",
        messageDigest: approvalBinding.messageDigest,
      },
    );
    const people = ["urn:test:a", "urn:test:b"];
    const approvals = { count: 2, people, distinctFromRequester: true };
    const asked: unknown[] = [];
    const report = await auditReleases(
      entries,
      (...args) => {
        const result = evaluate(...args);
        return result && { ...result, ...(named && { approvals }) };
      },
      {
        head: entries.at(-1),
        verifyApproval: async () => true,
        verifyDesignated: async (rows, { rule }) => {
          asked.push([rows.map(({ record }) => record.id), rule]);
          return verdict;
        },
      },
    );
    expect(report.judged.map((release) => release.verdict)).toEqual([expected]);
    expect(asked).toEqual(named ? [[used, approvals]] : []);
  });

  it.each([
    ["no list", undefined],
    ["an empty list", []],
  ])("does not judge a message whose rule names approvers when it has %s of answers", async (_, links) => {
    const digest = actionDigest(intent("use"));
    const entries = ledger(
      { type: "organisation-approval", id: "urn:test:first", actionDigest: digest },
      decision("use"),
      check,
      {
        ...message,
        ...(links && {
          actionId: `urn:awp:action:${digest}`,
          actionDigest: digest,
          releaseDecision: 2,
          approvalBinding: { message: message.id, links },
        }),
      },
      { ...go, messageId: message.id },
    );
    const approvals = { count: 1, people: ["urn:test:a"], distinctFromRequester: true };
    const verifyDesignated = vi.fn(async () => ["urn:test:first"]);
    const report = await auditReleases(
      entries,
      (...args) => {
        const result = evaluate(...args);
        return result && { ...result, approvals };
      },
      { head: entries.at(-1), verifyDesignated },
    );
    expect(report.judged).toMatchObject([{ verdict: "indeterminate" }]);
    expect(verifyDesignated).not.toHaveBeenCalled();
  });

  it("finds a release outside the mandate from the record alone, recorded as permit, without any marker", async () => {
    const entries = ledger(decision("use"), check, go, decision("transfer"), check, go);
    expect(entries.some((e) => "standIn" in e.record)).toBe(false);
    const report = await audit(entries, evaluate);
    expect(report.outside).toHaveLength(1);
    expect(report.outside[0]).toMatchObject({
      verdict: "outside",
      recorded: "permit",
      recomputed: "deny",
      actionDigest: actionDigest(intent("transfer")),
      decision: { seq: 4 },
      release: { seq: 6 },
    });
    expect(report.outside[0]?.release.hash).toBe((entries[5] as LedgerEntry).hash);
  });

  it("reports a release whose named mandate is not held as indeterminate", async () => {
    const report = await audit(
      ledger(decision("use", { policy: { ...mandate, digest: "sha-256:other" } }), check, go),
      evaluate,
    );
    expect(report.judged[0]).toMatchObject({
      verdict: "indeterminate",
      reason: "record-unavailable",
    });
    expect(report.outside).toHaveLength(1);
  });

  it("counts a release with no authorisation decision as unjudged", async () => {
    const report = await audit(
      ledger({ ...check, verdict: "not-applicable" }, go, decision("use"), check, go),
      evaluate,
    );
    expect(report.unjudged).toHaveLength(1);
    expect(report.unjudged[0]?.checks).toEqual(["mandate:not-applicable"]);
    expect(report.judged).toHaveLength(1);
  });

  it.each([
    { evidence: "two messages", rows: [message, { ...message, id: "urn:test:message:2" }] },
    {
      evidence: "a different conversation",
      rows: [{ ...message, conversation: "urn:test:other-conversation" }],
    },
    {
      evidence: "a different conversation followed by another authorisation",
      rows: [{ ...message, conversation: "urn:test:other-conversation" }, decision("use")],
    },
    {
      evidence: "a no-action check within the same conversation",
      rows: [
        { ...check, check: "limits-approval", verdict: "not-applicable", reason: "no-action" },
        message,
      ],
    },
  ])("withholds a release verdict when the ledger records $evidence", async ({ rows }) => {
    const entries = ledger(decision("use"), check, ...rows, go);
    const report = await audit(entries, evaluate);
    expect(report.chain).toBe("intact");
    expect(report.judged).toEqual([]);
    expect(report.unjudged).toEqual([expect.objectContaining({ seq: entries.at(-1)?.seq })]);
  });

  it("does not attribute a message to a later authorisation in the same conversation", async () => {
    const entries = ledger(decision("transfer"), message, decision("use"), go);
    const report = await audit(entries, evaluate);
    expect(report.chain).toBe("intact");
    expect(report.judged).toEqual([]);
    expect(report.unjudged).toEqual([expect.objectContaining({ seq: entries.at(-1)?.seq })]);
  });

  it.each([
    ["the same action", decision("use"), true],
    ["the same action, refused", decision("use", { outcome: "deny" }), false],
    ["another action", decision("transfer"), false],
  ])("judges a release by the decision that its message names, after a row for %s", async (_name, later, judged) => {
    const digest = actionDigest(intent("use"));
    const named = {
      ...message,
      actionId: `urn:awp:action:${digest}`,
      actionDigest: digest,
      releaseDecision: 1,
    };
    const entries = ledger(decision("use"), check, named, later, {
      ...go,
      messageId: message.id,
    });
    expect(entries[0]?.seq).toBe(1);
    const report = await audit(entries, evaluate);
    expect(report.judged).toHaveLength(judged ? 1 : 0);
    expect(report.unjudged).toHaveLength(judged ? 0 : 1);
    expect(report.outside).toEqual([]);
    if (judged)
      expect(report.judged[0]).toMatchObject({
        verdict: "inside",
        decision: { seq: entries[0]?.seq },
      });
  });

  it("judges the next gate run after an ambiguous release", async () => {
    const entries = ledger(
      decision("transfer"),
      message,
      decision("use"),
      { ...message, id: "urn:test:message:2" },
      go,
      decision("use"),
      { ...message, id: "urn:test:message:3" },
      go,
    );
    const report = await audit(entries, evaluate);
    expect(report.chain).toBe("intact");
    expect(report.unjudged).toEqual([expect.objectContaining({ seq: 5 })]);
    expect(report.judged).toEqual([
      expect.objectContaining({ verdict: "inside", release: expect.objectContaining({ seq: 8 }) }),
    ]);
  });

  it.each([
    "message-out",
    "message-release-intended",
  ])("clears an aborted release after a %s write-ahead record", async (type) => {
    const report = await audit(
      ledger(
        decision("other"),
        check,
        { ...message, type, id: "urn:test:aborted", kind: "invoke" },
        { type: "message-release-aborted", id: "urn:test:aborted", reason: "stale-data" },
        { ...check, verdict: "not-applicable" },
        go,
      ),
      evaluate,
    );
    expect(report.judged).toEqual([]);
    expect(report.unjudged).toHaveLength(1);
    expect(report.unjudged[0]?.checks).toEqual(["mandate:not-applicable"]);
  });

  it("refuses to judge a broken chain", async () => {
    const entries = ledger(decision("transfer"), check, go).map((e) => ({ ...e }));
    entries[1] = { ...(entries[1] as LedgerEntry), record: { ...check, verdict: "fail" } };
    const report = await audit(entries, evaluate);
    expect(report.chain).toBe("broken");
    expect(report.judged).toEqual([]);
  });
});

it.each([
  "valid",
  "changed document",
  "missing action approval",
  "wrong action identifier",
  "unlinked",
])("checks linked approvals on release and repeat (%s)", async (mode) => {
  const action = intent("pay");
  const document = { ...intent("distribute"), parameters: { messageDigest: "sha-256:document" } };
  const links = [action, document].map((intent, index) => ({
    id: `urn:test:approval:${index}`,
    decision: "approve",
    actionId: `urn:awp:action:${actionDigest(intent)}`,
    actionDigest: actionDigest(intent),
    intent,
  }));
  const auth = decision("pay", { approval: links[0]!.id, basis: "owner-approval" });
  const release = {
    ...go,
    messageId: message.id,
    messageDigest: document.parameters.messageDigest,
    digestBasis: "document",
  };
  const entries = ledger(
    ...links.map(({ id, decision, actionDigest }) => ({
      type: "approval",
      id,
      decision,
      actionDigest,
    })),
    auth,
    decision("distribute"),
    check,
    {
      ...message,
      actionId: `urn:awp:action:${actionDigest(action)}`,
      actionDigest: actionDigest(action),
      releaseDecision: 3,
      approvalBinding: {
        approval: mode === "unlinked" ? links[0]?.id : links[1]?.id,
        intentDigest: actionDigest(action),
        message: message.id,
        messageDigest: release.messageDigest,
        links:
          mode === "unlinked"
            ? undefined
            : mode === "missing action approval"
              ? links.slice(1)
              : links.map((link, index) =>
                  mode === "wrong action identifier" && index === 1
                    ? { ...link, actionId: links[0]?.actionId }
                    : link,
                ),
      },
    },
    release,
    ...links.map(({ id }) => ({ type: "approval-consumed", id })),
    auth,
    check,
    {
      ...release,
      messageDigest: mode === "changed document" ? "sha-256:other" : release.messageDigest,
    },
  );
  const verified: string[] = [];
  const result = await auditReleases(entries, evaluate, {
    head: entries.at(-1),
    verifyApproval: async (entry, release) => {
      verified.push(String(entry.record.id));
      return release.digest === entry.record.actionDigest;
    },
  });
  if (mode === "unlinked") {
    expect(result.judged[0]?.verdict).toBe("inside");
    expect(verified).toContain(links[0]?.id);
  } else if (mode === "valid" || mode === "changed document") {
    expect(result.judged.map((r) => r.verdict)).toEqual([
      "inside",
      mode === "valid" ? "inside" : "outside",
    ]);
    expect(verified).toEqual(expect.arrayContaining(links.map(({ id }) => id)));
  } else {
    expect(result.judged[0]?.verdict).toBe("outside");
  }
});

describe("a named answer that is not in the record", () => {
  const use = intent("use");
  const digest = actionDigest(use);
  const document: ActionIntent = {
    ...use,
    action: "distribute",
    parameters: { messageDigest: "sha-256:document" },
  };
  const linkOf = (id: string, action: ActionIntent) => ({
    id,
    decision: "approve",
    actionId: `urn:awp:action:${actionDigest(action)}`,
    actionDigest: actionDigest(action),
    intent: action,
  });
  /** The record of one release, whole or without its first row. */
  const recorded = (pruned: boolean, links: object[], extra: object, ...rows: object[]) => {
    const entries = new MemoryLedger();
    const first = entries.append({ type: "earlier" }, at);
    const count = rows.length;
    for (const row of [
      ...rows,
      decision("use"),
      check,
      {
        ...message,
        actionId: `urn:awp:action:${digest}`,
        actionDigest: digest,
        releaseDecision: count + 2,
        approvalBinding: {
          message: message.id,
          messageDigest: "sha-256:document",
          links,
          ...extra,
        },
      },
      { ...go, messageId: message.id, digestBasis: "document", messageDigest: "sha-256:document" },
    ])
      entries.append(row as { type: string }, at);
    if (pruned)
      entries.append(
        {
          type: "ledger-checkpoint",
          lastPrunedSeq: first.seq,
          lastPrunedHash: first.hash,
          prunedSegments: ["segment-1"],
        },
        at,
      );
    return { entries: entries.entries().slice(pruned ? 1 : 0), head: entries.head() };
  };

  it.each([
    ["approval of the document", false, "outside"],
    ["approval of the document", true, "indeterminate"],
    ["answer of a named approver", false, "outside"],
    ["answer of a named approver", true, "indeterminate"],
  ] as const)("judges a missing %s (rows removed: %s) as %s", async (which, pruned, expected) => {
    const named = which === "answer of a named approver";
    const approvals = { count: 1, people: ["urn:test:a"], distinctFromRequester: true };
    const answer = { type: "organisation-approval", decision: "approve", actionDigest: digest };
    const { entries, head } = recorded(
      pruned,
      named
        ? [linkOf("urn:test:kept", use), linkOf("urn:test:missing", use)]
        : [linkOf("urn:test:missing", document)],
      { approval: named ? "urn:test:kept" : "urn:test:missing" },
      ...(named ? [{ ...answer, id: "urn:test:kept" }] : []),
    );
    const report = await auditReleases(
      entries,
      (...args) => {
        const result = evaluate(...args);
        return result && { ...result, ...(named && { approvals }) };
      },
      {
        head,
        verifyApproval: async () => true,
        verifyDesignated: async (rows) => rows.map(({ record }) => String(record.id)),
      },
    );
    expect(report.judged.map(({ verdict }) => verdict)).toEqual([expected]);
  });

  it.each([
    ["the purpose of the request", "urn:test:asked", "urn:test:asked", "inside"],
    ["another purpose", "urn:test:other", "urn:test:asked", "outside"],
    ["the purpose of the action, not of the request", use.purpose, "urn:test:asked", "outside"],
  ] as const)("judges a separate approval of a reply for %s", async (_, purpose, asked, expected) => {
    const held = { ...document, purpose } as ActionIntent;
    const id = "urn:test:document-approval";
    const { entries, head } = recorded(
      false,
      [linkOf(id, held)],
      { approval: id, replyContext: { request: "urn:test:request", requestPurpose: asked } },
      { type: "approval", id, decision: "approve", actionDigest: actionDigest(held) },
    );
    const report = await auditReleases(entries, evaluate, {
      head,
      verifyApproval: async () => true,
    });
    expect(report.judged.map(({ verdict }) => verdict)).toEqual([expected]);
  });
});
