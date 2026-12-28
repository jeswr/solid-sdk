// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import {
  type CoreRecordEntry,
  checkCoreRecord,
  type RecordClause,
  verifyCoreRecord,
} from "../src/engine/core-record.js";
import { type LedgerRecord, MemoryLedger } from "../src/store/ledger.js";

const at = "2026-11-13T09:00:00.000Z";
const configuration = "urn:example:configuration";
const rule = "urn:example:rule";
type Fields = Record<string, unknown>;
const record = (type: string, fields: Fields) => ({ type, ...fields }) as LedgerRecord;

const subject = { actionId: "urn:example:a1", actionDigest: "sha-256:a", configuration };
const message = { messageId: "urn:example:m1", messageDigest: "sha-256:m" };
/** What an entry says beside its subject (CORE-R-2). */
const says = (check: string, reason: string, outcome?: string) => ({
  check,
  reason,
  rule,
  ...(outcome ? { outcome } : {}),
});
/** A held message: asked, approved, decided, sent, and its result recorded. */
function complete(): LedgerRecord[] {
  const ask = record("gate-check", {
    ...subject,
    check: "limits-approval",
    verdict: "ask-principal",
    reason: "approval-required",
    rule,
  });
  const pass = record("gate-check", {
    ...subject,
    check: "limits-approval",
    verdict: "pass",
    reason: "approval-given",
    rule,
  });
  return [
    ask,
    record("gate-decision", {
      ...subject,
      outcome: "ask-principal",
      reason: "approval-required",
      rule,
      checks: [digestOf(ask as never)],
    }),
    record("approval-requested", {
      ...subject,
      ...says("limits-approval", "approval-required", "asked"),
    }),
    reply("approve"),
    pass,
    record("gate-decision", {
      ...subject,
      ...message,
      outcome: "go",
      reason: "approval-given",
      rule,
      checks: [digestOf(pass as never)],
    }),
    record("message-out", {
      id: message.messageId,
      digest: message.messageDigest,
      configuration,
      ...says("release", "approval-given", "sent"),
    }),
  ];
}
const reply = (decision: "approve" | "deny") =>
  record("approval", {
    ...subject,
    ...says("limits-approval", decision === "approve" ? "approval-given" : "approval-denied"),
    decision,
  });
/** One tool action: decided, done, and its result recorded. */
function tool(digest = "sha-256:t", id = "urn:example:t1"): LedgerRecord[] {
  const about = {
    actionId: `${id}:action`,
    actionDigest: digest,
    configuration,
    rule,
    reason: "within-mandate",
  };
  const check = record("gate-check", { ...about, check: "mandate", verdict: "pass" });
  return [
    check,
    record("gate-decision", { ...about, outcome: "go", checks: [digestOf(check as never)] }),
    record("activity", { ...about, id, check: "release", outcome: "started" }),
    record("outcome", { ...about, activity: id, check: "release", conclusion: "completed" }),
  ];
}
function verify(records: readonly LedgerRecord[]) {
  const ledger = new MemoryLedger();
  for (const entry of records) ledger.append(entry, at);
  return verifyCoreRecord(ledger.entries(), ledger.head());
}
const without = (type: string) => complete().filter((r) => r.type !== type);
const edit = (index: number, change: Fields) =>
  complete().map((r, i) => (i === index ? { ...r, ...change } : r));

describe("verifyCoreRecord", () => {
  it("accepts a complete record", () => {
    const report = verify(complete());
    expect(report.findings).toEqual([]);
    expect(report.clauses).toEqual({
      "CORE-R-1": "holds",
      "CORE-R-2": "holds",
      "CORE-R-3": "holds",
      "CORE-E-4": "holds",
    });
    expect(report.counts).toEqual({
      question: 2,
      outcome: 2,
      request: 1,
      reply: 1,
      action: 1,
      result: 0,
    });
  });

  it("says of each clause whether the record tests it", () => {
    expect(new Set(Object.values(verify([]).clauses))).toEqual(new Set(["not-exercised"]));
    // Held and refused: a complete record in which no action was taken.
    const refused = complete()
      .slice(0, 3)
      .concat(
        reply("deny"),
        record("gate-decision", {
          ...subject,
          outcome: "stop",
          check: "limits-approval",
          reason: "approval-denied",
          rule,
          checks: [],
        }),
      );
    expect(verify(refused)).toMatchObject({
      findings: [],
      clauses: { "CORE-R-1": "holds", "CORE-R-2": "holds", "CORE-E-4": "not-exercised" },
    });
  });

  it("accepts a tool action with its own entry and result", () => {
    expect(verify(tool())).toMatchObject({ findings: [], clauses: { "CORE-E-4": "holds" } });
  });

  it("follows an approval from the action to the message that carries it", () => {
    // The engine's decision to send names the message; its questions name the action.
    const go = { actionId: undefined, actionDigest: undefined, reason: "evidence-complete" };
    const about = edit(5, go);
    const own = record("gate-check", {
      ...message,
      configuration,
      check: "evidence",
      verdict: "pass",
      reason: "evidence-complete",
      rule,
    });
    const checks = [...((about[5] as Fields).checks as string[]), digestOf(own as never)];
    const records = [...about.slice(0, 5), own, { ...about[5], checks }, about[6]];
    expect(verify(records as LedgerRecord[]).findings).toEqual([]);
    expect(
      verify(records.filter((r) => r?.type !== "approval") as LedgerRecord[]).findings,
    ).toEqual([expect.objectContaining({ problem: "reply-missing" })]);
  });

  const cases: [string, readonly LedgerRecord[], RecordClause, string][] = [
    [
      "a question named by an outcome is gone",
      without("gate-check"),
      "CORE-R-1",
      "question-missing",
    ],
    [
      "an outcome names no question",
      edit(1, { checks: [] }),
      "CORE-R-1",
      "outcome-without-question",
    ],
    ["a question has no outcome", without("gate-decision"), "CORE-R-1", "outcome-missing"],
    ["a hold has no request", without("approval-requested"), "CORE-R-1", "request-missing"],
    ["an approval has no reply", without("approval"), "CORE-R-1", "reply-missing"],
    ["a released message has no entry", without("message-out"), "CORE-R-1", "action-missing"],
    [
      "an entry names no configuration",
      edit(2, { configuration: undefined }),
      "CORE-R-2",
      "field-missing",
    ],
    ["a request states no question", edit(2, { check: undefined }), "CORE-R-2", "field-missing"],
    ["a request names no action", edit(2, { actionId: undefined }), "CORE-R-2", "field-missing"],
    ["a reply states no reason", edit(3, { reason: undefined }), "CORE-R-2", "field-missing"],
    ["an outcome names no rule", edit(5, { rule: undefined }), "CORE-R-2", "field-missing"],
    [
      "a digest is a placeholder",
      edit(1, { digestBasis: "attempt" }),
      "CORE-R-2",
      "subject-placeholder",
    ],
    [
      "an outcome names only a question about another action",
      [
        ...tool().slice(0, 1),
        ...tool()
          .slice(1)
          .map((r) => ({ ...r, actionId: "urn:example:other", actionDigest: "sha-256:other" })),
      ] as LedgerRecord[],
      "CORE-R-1",
      "question-elsewhere",
    ],
    [
      "an outcome names questions about two actions",
      edit(5, { actionId: "urn:example:b1", actionDigest: "sha-256:b" }),
      "CORE-R-1",
      "question-elsewhere",
    ],
    [
      "a tool action has no entry",
      tool().filter((r) => r.type !== "activity"),
      "CORE-R-1",
      "action-missing",
    ],
    [
      "one tool action has an entry and another has none",
      [...tool(), ...tool("sha-256:t2", "urn:example:t2").filter((r) => r.type !== "activity")],
      "CORE-R-1",
      "action-missing",
    ],
    [
      "a tool action has only the result of another",
      [...tool("sha-256:t2", "urn:example:t2").filter((r) => r.type !== "outcome"), ...tool()],
      "CORE-E-4",
      "result-missing",
    ],
    [
      "two holds share one request",
      [...complete().slice(0, 2), ...complete()],
      "CORE-R-1",
      "request-missing",
    ],
    [
      "the reply is recorded before the hold it answers",
      [3, 0, 1, 2, 4, 5, 6].map((i) => complete()[i] as LedgerRecord),
      "CORE-R-1",
      "reply-missing",
    ],
    [
      "an answer to an earlier request is used for a later hold",
      [...complete(), ...without("approval")],
      "CORE-R-1",
      "reply-missing",
    ],
    [
      "the message sent has another digest than the one decided",
      edit(6, { digest: "sha-256:changed" }),
      "CORE-R-1",
      "digest-differs",
    ],
    [
      "the decision and the send give digests of different things",
      edit(5, { digestBasis: "document", messageDigest: "sha-256:document" }),
      "CORE-R-1",
      "digest-not-comparable",
    ],
    [
      "one approval serves two decisions",
      [...complete(), ...complete().slice(4)],
      "CORE-R-1",
      "reply-missing",
    ],
    [
      "one decision covers two sends",
      [...complete(), complete()[6] as LedgerRecord],
      "CORE-E-4",
      "decision-missing",
    ],
    ["a hold gets no answer", complete().slice(0, 3), "CORE-R-1", "hold-open"],
    ["a hold is answered and never decided", complete().slice(0, 4), "CORE-R-1", "hold-open"],
    [
      "a held action goes ahead for another reason, with no answer",
      edit(5, { reason: "within-mandate" })
        .map((r, i) => (i === 4 ? { ...r, reason: "within-mandate" } : r))
        .map((r, i, all) => (i === 5 ? { ...r, checks: [digestOf(all[4] as never)] } : r))
        .filter((r) => r.type !== "approval"),
      "CORE-R-1",
      "reply-missing",
    ],
    [
      "a held action goes ahead over a no",
      edit(3, { decision: "deny" }),
      "CORE-R-1",
      "reply-missing",
    ],
    ["a request belongs to no hold", complete().slice(2, 3), "CORE-R-1", "request-unmatched"],
    ["a reply belongs to no request", complete().slice(3, 4), "CORE-R-1", "reply-unmatched"],
    [
      "a message is sent and no decision allowed it",
      complete().slice(6),
      "CORE-E-4",
      "decision-missing",
    ],
    [
      "the message is recorded only before its decision",
      [complete()[6] as LedgerRecord, ...complete().slice(0, 6)],
      "CORE-E-4",
      "result-missing",
    ],
  ];
  it.each(cases)("finds when %s", (_, records, clause, problem) => {
    const report = verify(records);
    expect(report.findings).toContainEqual(expect.objectContaining({ clause, problem }));
    expect(report.clauses[clause]).toBe("fails");
  });

  it("finds an entry altered or cut off after it was written", () => {
    const ledger = new MemoryLedger();
    for (const entry of complete()) ledger.append(entry, at);
    const entries = ledger
      .entries()
      .map((e, i) => (i === 1 ? { ...e, record: { ...e.record, reason: "within-limits" } } : e));
    expect(verifyCoreRecord(entries, ledger.head()).clauses["CORE-R-3"]).toBe("fails");
    expect(verifyCoreRecord(ledger.entries().slice(0, -1), ledger.head()).clauses["CORE-R-3"]).toBe(
      "fails",
    );
  });

  it("reads the record of another implementation, with its own names and no chain", () => {
    const about = {
      time: at,
      message: { id: "in-1", digest: "sha-256:i" },
      configuration,
      rule: "CORE-E-1",
      reason: "fit-for-use",
    };
    const entries: CoreRecordEntry[] = [
      {
        ...about,
        position: 7,
        kind: "question",
        label: "asked",
        id: "q1",
        question: "Is it fit for the purpose?",
        result: "established",
      },
      { ...about, position: 9, kind: "outcome", label: "ruled", result: "admit", names: ["q1"] },
    ];
    const signed = checkCoreRecord({ entries, integrity: { ok: true } });
    expect(signed).toMatchObject({
      findings: [],
      clauses: { "CORE-R-1": "holds", "CORE-R-3": "holds", "CORE-E-4": "not-exercised" },
    });
    const bare = checkCoreRecord({ entries: entries.slice(1), integrity: { ok: false } });
    expect(bare.findings.map((f) => [f.problem, f.seq, f.type])).toEqual([
      ["not-intact", undefined, undefined],
      ["question-missing", 9, "ruled"],
    ]);
  });
});
