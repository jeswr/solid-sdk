// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import { type RecordClause, verifyCoreRecord } from "../src/engine/core-record.js";
import { type LedgerRecord, MemoryLedger } from "../src/store/ledger.js";

const at = "2026-11-13T09:00:00.000Z";
const configuration = "urn:example:configuration";
const rule = "urn:example:rule";
type Fields = Record<string, unknown>;
const record = (type: string, fields: Fields) => ({ type, ...fields }) as LedgerRecord;

/** A held message: asked, approved, decided, sent, and its result recorded. */
function complete(): LedgerRecord[] {
  const subject = { actionDigest: "sha-256:a", configuration };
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
    record("approval-requested", subject),
    record("approval", { ...subject, decision: "approve" }),
    pass,
    record("gate-decision", {
      ...subject,
      messageId: "urn:example:m1",
      outcome: "go",
      reason: "approval-given",
      rule,
      checks: [digestOf(pass as never)],
    }),
    record("message-out", { id: "urn:example:m1", digest: "sha-256:m", configuration }),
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

  it("does not say a clause holds when nothing was decided", () => {
    expect(verify([]).clauses["CORE-R-1"]).toBe("not-exercised");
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
    ["an outcome names no rule", edit(5, { rule: undefined }), "CORE-R-2", "field-missing"],
    [
      "a digest is a placeholder",
      edit(1, { digestBasis: "attempt" }),
      "CORE-R-2",
      "subject-placeholder",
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
});
