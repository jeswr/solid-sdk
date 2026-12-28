// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import {
  type CoreRecordEntry,
  checkCoreRecord,
  type EntryKind,
  type RecordProblem,
  verifyCoreRecord,
} from "../src/engine/core-record.js";
import { type LedgerRecord, MemoryLedger } from "../src/store/ledger.js";

const at = "2026-11-13T09:00:00.000Z";
const RESULTS: Record<EntryKind, string> = {
  question: "established",
  outcome: "go",
  request: "asked",
  reply: "approve",
  action: "taken",
  result: "completed",
};
type Draft = Omit<CoreRecordEntry, "position">;
/** One complete entry about thing A, with what differs. */
const entry = (kind: EntryKind, change: Partial<CoreRecordEntry> = {}): Draft => ({
  kind,
  label: kind,
  time: at,
  subject: { id: "A", digest: "sha-256:a" },
  ...(kind === "outcome" ? {} : { question: "May it go ahead?" }),
  result: RESULTS[kind],
  reason: kind === "reply" ? "approval-given" : "within-mandate",
  rule: "urn:example:rule",
  configuration: "urn:example:configuration",
  ...change,
});
const B = { subject: { id: "B", digest: "sha-256:b" } };
const question = (id: string, more: Partial<CoreRecordEntry> = {}) =>
  entry("question", { id, ...more });
const decided = (result: string, names: string[], more: Partial<CoreRecordEntry> = {}) =>
  entry("outcome", { result, names, ...more });

/** Held, asked, answered yes, established again, released, taken, and the result recorded. */
const HELD = {
  q1: question("q1", { result: "not established", reason: "approval-required" }),
  hold: decided("ask-principal", ["q1"], { reason: "approval-required" }),
  request: entry("request"),
  reply: entry("reply"),
  q2: question("q2", { reason: "approval-given" }),
  go: decided("go", ["q2"], { reason: "approval-given" }),
  action: entry("action", { id: "act-1" }),
  result: entry("result", { names: ["act-1"] }),
};
type Step = keyof typeof HELD;
/** The held run with some entries changed, or left out where the change is `null`. */
const held = (change: Partial<Record<Step, Partial<CoreRecordEntry> | null>> = {}): Draft[] =>
  (Object.keys(HELD) as Step[]).flatMap((step) =>
    change[step] === null ? [] : [{ ...HELD[step], ...change[step] }],
  );
/** The held run in another order. */
const inOrder = (...steps: Step[]) => steps.map((step) => HELD[step]);
/** One action that needs no approval. */
const plain = (n: string, more: Partial<CoreRecordEntry> = {}, activity = `act-${n}`): Draft[] => [
  question(`q-${n}`, more),
  decided("go", [`q-${n}`], more),
  entry("action", { id: activity, ...more }),
  entry("result", { names: [activity], ...more }),
];
const denial = (more: Partial<CoreRecordEntry> = {}) =>
  decided("stop", [], { question: "May it go ahead?", reason: "approval-denied", ...more });
const refused = { q2: null, action: null, result: null } as const;

const check = (drafts: readonly Draft[], ok = true) =>
  checkCoreRecord({
    entries: drafts.map((draft, index) => ({ ...draft, position: index + 1 })),
    integrity: { ok },
  });
/** Every problem found, once each, with its clause. */
const problems = (drafts: readonly Draft[]) => [
  ...new Set(check(drafts).findings.map(({ clause, problem }) => `${clause} ${problem}`)),
];

describe("checkCoreRecord", () => {
  it.each<[string, readonly Draft[]]>([
    ["held, approved, released, taken", held()],
    ["two actions of their own", [...plain("1"), ...plain("2", B)]],
    ["the same action twice, each with its own entries", [...plain("1"), ...plain("2")]],
    ["two actions under one activity name", [...plain("1", {}, "x"), ...plain("2", B, "x")]],
    ["a result that names no action entry", held({ result: { names: [] } })],
    ["one action finished before another starts", [...held(), ...plain("2", B)]],
    [
      "two holds side by side",
      [
        ...inOrder("q1", "hold", "request"),
        ...inOrder("q1", "hold", "request", "reply", "q2", "go", "action", "result").map((e) => ({
          ...e,
          ...B,
        })),
        ...inOrder("reply", "q2", "go", "action", "result"),
      ],
    ],
    [
      "held twice, each with its own answer",
      [...inOrder("q1", "hold", "request", "reply"), ...held()],
    ],
    [
      "denied, with the one decision that a denial needs",
      held({ ...refused, reply: { result: "deny" }, go: denial() }),
    ],
    [
      "timed out, with the same one decision",
      held({ ...refused, reply: { result: "timeout" }, go: denial() }),
    ],
    [
      "a held message refused after a no",
      held({ ...refused, reply: { result: "deny" }, go: denial({ result: "refuse" }) }),
    ],
    [
      "approved, and stopped by the new evaluation",
      held({ go: { result: "stop", reason: "expired" }, action: null, result: null }),
    ],
    ["a message admitted, with nothing done", [question("q"), decided("admit", ["q"])]],
  ])("finds nothing wrong: %s", (_, drafts) => {
    const { findings, clauses } = check(drafts);
    expect(findings).toEqual([]);
    expect(clauses).toMatchObject({ "CORE-R-1": "holds", "CORE-R-2": "holds" });
  });

  const R1 = (...found: RecordProblem[]) => found.map((problem) => `CORE-R-1 ${problem}`);
  const E4 = (...found: RecordProblem[]) => found.map((problem) => `CORE-E-4 ${problem}`);
  const missing = ["CORE-R-2 field-missing"];
  it.each<[string, readonly Draft[], string[]]>([
    // A result belongs to its own action, once.
    [
      "a result for B names the entry of action A",
      held({ result: B }),
      [...R1("result-unmatched"), ...E4("decision-missing", "result-missing")],
    ],
    [
      "two actions share an activity name and one result",
      [...plain("1", {}, "x").slice(0, 3), ...plain("2", B, "x")],
      E4("result-missing"),
    ],
    [
      "the same action is taken twice with one result",
      [...plain("1", {}, "x").slice(0, 3), ...plain("2", {}, "x")],
      E4("result-missing"),
    ],
    ["one action has two results", [...held(), HELD.result], R1("result-unmatched")],
    [
      "a result names another action entry",
      held({ result: { names: ["act-9"] } }),
      [...R1("result-unmatched"), ...E4("result-missing")],
    ],
    [
      "a result stands alone",
      [entry("result")],
      [...R1("result-unmatched"), ...E4("decision-missing")],
    ],
    [
      "a result comes before its action",
      inOrder("q1", "hold", "request", "reply", "q2", "go", "result", "action"),
      [...R1("result-unmatched"), ...E4("result-missing")],
    ],
    ["an action has no result", held({ result: null }), E4("result-missing")],
    [
      "an action has no entry",
      held({ action: null, result: null }),
      [...R1("action-missing"), ...E4("result-missing")],
    ],
    // An action follows its own decision, once.
    ["one decision covers two actions", [...held(), HELD.action], E4("decision-missing")],
    ["an action has no decision", [HELD.action], E4("decision-missing")],
    [
      "an action comes before its decision",
      inOrder("q1", "hold", "request", "reply", "q2", "action", "go"),
      [...R1("action-missing"), ...E4("decision-missing", "result-missing")],
    ],
    [
      "the action taken has another digest than the one released",
      held({ action: { subject: { id: "A", digest: "sha-256:changed" } }, result: null }),
      [...E4("decision-missing"), ...R1("digest-differs"), ...E4("result-missing")],
    ],
    // An answer belongs to its own hold, once.
    [
      "the answer is about B",
      held({ reply: B }),
      R1("hold-open", "reply-unmatched", "reply-missing"),
    ],
    [
      "the answer names A with the digest of B",
      held({ reply: { subject: { id: "A", digest: "sha-256:b" } } }),
      R1("hold-open", "reply-unmatched", "reply-missing"),
    ],
    [
      "the request is about B",
      held({ request: B }),
      R1("request-missing", "hold-open", "request-unmatched", "reply-unmatched", "reply-missing"),
    ],
    [
      "a hold has no request",
      held({ request: null }),
      R1("request-missing", "hold-open", "reply-unmatched", "reply-missing"),
    ],
    [
      "a hold has no answer and goes ahead",
      held({ reply: null }),
      R1("hold-open", "reply-missing"),
    ],
    [
      "a hold has no answer and goes ahead for another reason",
      held({ reply: null, q2: { reason: "within-mandate" }, go: { reason: "within-mandate" } }),
      R1("hold-open", "reply-missing"),
    ],
    [
      "a hold has no answer and stops",
      held({ ...refused, reply: null, go: { result: "stop", names: ["q1"] } }),
      R1("hold-open", "question-used", "reply-missing"),
    ],
    [
      "a hold has no answer and stops on a new question",
      held({ ...refused, reply: null, q2: {}, go: { result: "stop" } }),
      R1("hold-open", "reply-missing"),
    ],
    [
      "a denial is decided and nobody denied it",
      held({ ...refused, reply: null, go: denial() }),
      R1("hold-open", "outcome-without-question", "reply-missing"),
    ],
    [
      "the answer says neither yes nor no",
      held({ reply: { result: "seen" } }),
      R1("hold-open", "reply-unmatched", "reply-missing"),
    ],
    [
      "the answer comes before the request",
      inOrder("q1", "hold", "reply", "request", "q2", "go", "action", "result"),
      R1("hold-open", "reply-unmatched", "reply-missing"),
    ],
    ["an action goes ahead over a no", held({ reply: { result: "deny" } }), R1("reply-missing")],
    [
      "an action goes ahead after a timeout",
      held({ reply: { result: "timeout" } }),
      R1("reply-missing"),
    ],
    [
      "a no is followed by another hold",
      [
        ...held({ ...refused, reply: { result: "deny" }, q2: {}, go: null }),
        decided("ask-principal", ["q2"]),
        HELD.request,
      ],
      R1("reply-missing", "hold-open"),
    ],
    [
      "one answer serves two decisions",
      [...held(), ...inOrder("q2", "go", "action", "result")],
      R1("reply-missing"),
    ],
    [
      "two holds share one answer",
      [...inOrder("q1", "hold", "request"), ...held({ reply: null })],
      R1("hold-open", "reply-missing"),
    ],
    ["a hold gets no answer", inOrder("q1", "hold", "request"), R1("hold-open")],
    [
      "a hold is answered and never decided",
      inOrder("q1", "hold", "request", "reply"),
      R1("hold-open"),
    ],
    ["a request belongs to no hold", [HELD.request], R1("request-unmatched")],
    ["a reply belongs to no request", [HELD.reply], R1("reply-unmatched")],
    // An outcome rests on its own questions, once, and after a yes on new ones.
    [
      "after a yes the outcome rests on the question that started the hold",
      held({ q2: null, go: { names: ["q1"] } }),
      R1("question-used"),
    ],
    [
      "after a yes the outcome rests on a question from before it",
      inOrder("q1", "hold", "request", "q2", "reply", "go", "action", "result"),
      R1("question-stale"),
    ],
    [
      "two outcomes rest on one question",
      [question("q"), decided("stop", ["q"]), decided("stop", ["q"])],
      R1("question-used"),
    ],
    [
      "one outcome names one question twice",
      [question("q"), decided("stop", ["q", "q"])],
      R1("question-used"),
    ],
    [
      "an outcome rests on a question about B",
      [question("q", B), decided("stop", ["q"])],
      [...missing, ...R1("question-elsewhere")],
    ],
    [
      "an outcome rests on its own question and on one about B",
      [question("q"), question("r", B), decided("stop", ["q", "r"])],
      R1("question-elsewhere"),
    ],
    [
      "an outcome names a question that comes later",
      [decided("stop", ["q"]), question("q")],
      [...missing, ...R1("question-missing", "outcome-missing")],
    ],
    [
      "an outcome names no question",
      [decided("stop", [], { question: "Which?" })],
      R1("outcome-without-question"),
    ],
    ["a question has no outcome", [question("q")], R1("outcome-missing")],
    // CORE-R-2: one whole subject, and a question.
    [
      "an entry has the identifier of one thing and no digest",
      held({ request: { subject: { id: "A" } } }),
      [
        ...missing,
        ...R1(
          "request-missing",
          "hold-open",
          "request-unmatched",
          "reply-unmatched",
          "reply-missing",
        ),
      ],
    ],
    [
      "an entry has a digest and no identifier",
      held({ action: { subject: { digest: "sha-256:a" } } }),
      [
        ...missing,
        ...E4("decision-missing"),
        ...R1("action-missing", "result-unmatched"),
        ...E4("result-missing"),
      ],
    ],
    [
      "an entry has no subject",
      held({ reply: { subject: undefined } }),
      [...missing, ...R1("hold-open", "reply-unmatched", "reply-missing")],
    ],
    [
      "a request names a question entry that is nowhere",
      held({ request: { question: undefined, names: ["nowhere"] } }),
      missing,
    ],
    [
      "a request names a question entry about B",
      [
        question("b", B),
        decided("stop", ["b"], B),
        ...held({ request: { question: undefined, names: ["b"] } }),
      ],
      missing,
    ],
    ["a result states no question", held({ result: { question: undefined } }), missing],
    ...(["time", "result", "reason", "rule", "configuration"] as const).map(
      (field): [string, readonly Draft[], string[]] => [
        `an entry gives no ${field}`,
        held({ request: { [field]: undefined } }),
        missing,
      ],
    ),
    [
      "a digest is a placeholder",
      held({ q1: { placeholder: "attempt" } }),
      ["CORE-R-2 subject-placeholder"],
    ],
    [
      "no configuration was in force",
      held({ q1: { noConfiguration: true } }),
      ["CORE-R-2 configuration-none"],
    ],
  ])("finds when %s", (_, drafts, expected) => {
    expect(problems(drafts).sort()).toEqual([...new Set(expected)].sort());
  });

  it("accepts a question that an entry gives by naming its own earlier one", () => {
    expect(check(held({ request: { question: undefined, names: ["q1"] } })).findings).toEqual([]);
  });

  it("says of each clause whether the record tests it", () => {
    expect(new Set(Object.values(check([]).clauses))).toEqual(new Set(["not-exercised"]));
    expect(check(held()).clauses["CORE-E-4"]).toBe("holds");
    const denied = held({ ...refused, reply: { result: "deny" }, go: denial() });
    expect(check(denied).clauses["CORE-E-4"]).toBe("not-exercised");
    // A result with nothing else is a sign of an action, so the clause is tested.
    expect(check([entry("result")]).clauses["CORE-E-4"]).toBe("fails");
    expect(check(held()).counts).toEqual({
      question: 2,
      outcome: 2,
      request: 1,
      reply: 1,
      action: 1,
      result: 1,
    });
  });

  it("reports a record that cannot show alteration, and names each entry it finds fault with", () => {
    const { findings, clauses } = check([decided("admit", ["q1"], { label: "ruled" })], false);
    expect(clauses["CORE-R-3"]).toBe("fails");
    expect(findings.map((f) => [f.problem, f.seq, f.type])).toEqual([
      ["not-intact", undefined, undefined],
      ["field-missing", 1, "ruled"],
      ["question-missing", 1, "ruled"],
    ]);
  });
});

describe("verifyCoreRecord", () => {
  const message = { messageId: "urn:example:m1", messageDigest: "sha-256:m" };
  const says = {
    ...message,
    digestBasis: "message-object",
    rule: "urn:example:rule",
    reason: "within-mandate",
    configuration: "urn:example:configuration",
  };
  /** A held message in the form of this engine's ledger. */
  function ledger(change: Record<string, object> = {}): LedgerRecord[] {
    const record = (type: string, fields: object) =>
      ({ ...says, type, check: "limits-approval", ...fields, ...change[type] }) as LedgerRecord;
    const ask = record("gate-check", { verdict: "ask-principal", reason: "approval-required" });
    const pass = record("gate-check", { verdict: "pass", reason: "approval-given" });
    const { messageId: id, messageDigest: digest } = message;
    const sent = { messageId: undefined, messageDigest: undefined, id, digest };
    return [
      ask,
      record("gate-decision", { outcome: "ask-principal", checks: [digestOf(ask as never)] }),
      record("approval-requested", { outcome: "asked" }),
      record("approval", { decision: "approve" }),
      pass,
      record("gate-decision", { outcome: "go", checks: [digestOf(pass as never)] }),
      record("message-out", { ...sent, outcome: "sent" }),
      record("outcome", { conclusion: "completed" }),
    ];
  }
  const keep = (records: readonly LedgerRecord[]) => {
    const kept = new MemoryLedger();
    for (const own of records) kept.append(own, at);
    return kept;
  };
  const verify = (records: readonly LedgerRecord[]) => {
    const kept = keep(records);
    return verifyCoreRecord(kept.entries(), kept.head());
  };

  it("reads this engine's record types", () => {
    expect(verify(ledger())).toMatchObject({
      findings: [],
      clauses: {
        "CORE-R-1": "holds",
        "CORE-R-2": "holds",
        "CORE-R-3": "holds",
        "CORE-E-4": "holds",
      },
    });
  });

  it("says what each digest is of when a decision and a send give two", () => {
    const document = { digestBasis: "document", messageDigest: "sha-256:document" };
    const { findings } = verify(ledger({ "gate-check": document, "gate-decision": document }));
    expect(findings.find(({ problem }) => problem === "digest-differs")?.detail).toBe(
      "sha-256:document (document), taken sha-256:m (message-object)",
    );
  });

  it("takes an entry that gives a message and an action to name neither", () => {
    const both = { actionId: "urn:example:a1", actionDigest: "sha-256:a" };
    expect(verify(ledger({ approval: both })).findings).toContainEqual(
      expect.objectContaining({
        problem: "field-missing",
        type: "approval",
        detail: "subject identifier, subject digest",
      }),
    );
  });

  it("finds an entry altered or cut off after it was written", () => {
    const kept = keep(ledger());
    const entries = kept
      .entries()
      .map((e, i) => (i === 1 ? { ...e, record: { ...e.record, reason: "within-limits" } } : e));
    expect(verifyCoreRecord(entries, kept.head()).clauses["CORE-R-3"]).toBe("fails");
    expect(verifyCoreRecord(kept.entries().slice(0, -1), kept.head()).clauses["CORE-R-3"]).toBe(
      "fails",
    );
  });
});
