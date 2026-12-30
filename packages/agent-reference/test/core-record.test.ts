// AUTHORED-BY Claude Opus 5.6
import { readFileSync } from "fs";
import { isDeepStrictEqual } from "util";
import { describe, expect, it } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import {
  type CoreRecord,
  type CoreRecordEntry,
  checkCoreRecord,
  type EntryKind,
  type RecordCheckOptions,
  type RecordReport,
  readReferenceRecord,
  type verifyCoreRecord,
} from "../src/engine/core-record.js";
import { CONFIG_PUBLIC } from "../src/profile/configurations.js";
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
  reply: entry("reply", { id: "approval-1" }),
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
/** The same run a second time, with an approval of its own. */
const again = (change: Parameters<typeof held>[0] = {}) =>
  held({ ...change, reply: { id: "approval-2", ...change.reply } });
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
/** A question and an outcome that state the same question and name nothing. */
const direct = (n = "", more: Partial<CoreRecordEntry> = {}): Draft[] => [
  entry("question", { question: `Is it current${n}?`, ...more }),
  entry("outcome", { question: `Is it current${n}?`, result: "admit", ...more }),
];
/** Two releases and two actions of one subject, then results that name what is given. */
const twoTaken = (...results: string[][]): Draft[] => [
  ...plain("1").slice(0, 3),
  ...plain("2").slice(0, 3),
  ...results.map((names) => entry("result", { names })),
];
const refused = { q2: null, action: null, result: null } as const;
/** A question that was not established, and the decision to stop that gives its reason. */
const failed = { result: "not established", reason: "expired" } as const;
const stopped = (names: string[], more: Partial<CoreRecordEntry> = {}) =>
  decided("stop", names, { reason: "expired", ...more });

/** What the entry for a sent message can take back, when it names the action (rule 11). */
const ABOUT_THE_ACTION = new Set(["run-shared", "question-elsewhere"]);
/** The same record in which no entry for an action taken names what the message carries out. */
const apart = <T extends Partial<CoreRecordEntry>>(entries: readonly T[]) =>
  entries.map((own) => ({ ...own, carriesOut: undefined }));
/**
 * Check a record, and compare it with others that differ only in whether the entry for an action
 * taken names what the message carries out. Naming it may only take back findings of those two
 * kinds, and leaves every other one in its place. Where the record names none, each entry for an
 * action is given each other subject in turn.
 */
const checkBoth = (record: CoreRecord, options?: RecordCheckOptions) => {
  const report = checkCoreRecord(record, options);
  const { entries } = record;
  const compare = (joined: RecordReport, without: RecordReport) => {
    expect(joined.unjudged).toEqual(without.unjudged);
    const left = [...joined.findings];
    const takenBack = without.findings.filter((finding) => {
      if (!isDeepStrictEqual(left[0], finding)) return true;
      left.shift();
      return false;
    });
    expect(left).toEqual([]);
    for (const { problem } of takenBack) expect(ABOUT_THE_ACTION).toContain(problem);
  };
  if (entries.some(({ carriesOut }) => carriesOut)) {
    compare(report, checkCoreRecord({ ...record, entries: apart(entries) }, options));
    return report;
  }
  const whole = new Map(
    entries.flatMap(({ subject }) =>
      subject?.id && subject.digest
        ? [[digestOf(subject), subject as NonNullable<CoreRecordEntry["carriesOut"]>] as const]
        : [],
    ),
  );
  for (const own of entries)
    for (const carriesOut of own.kind === "action" ? whole.values() : []) {
      if (carriesOut.id === own.subject?.id) continue;
      const named = entries.map((entry) => (entry === own ? { ...own, carriesOut } : entry));
      compare(checkCoreRecord({ ...record, entries: named }, options), report);
    }
  return report;
};
const verifyBoth = (...[entries, head, options]: Parameters<typeof verifyCoreRecord>) =>
  checkBoth(readReferenceRecord(entries, head), options);
const check = (drafts: readonly Draft[], ok = true) =>
  checkBoth({
    entries: drafts.map((draft, index) => ({ ...draft, position: index + 1 })),
    integrity: { ok },
  });
/** Every finding in order: the position of its entry, its clause and the problem. */
const listed = ({ findings }: Pick<RecordReport, "findings">) =>
  findings.map(({ seq, clause, problem }) => `${seq} ${clause.replace("CORE-", "")} ${problem}`);
const problems = (drafts: readonly Draft[]) => listed(check(drafts));

it.each([
  "stopped-by-principal",
  "status-withdrawn",
])("closes only a waiting question with %s", (reason) => {
  const end = denial({ reason });
  const waiting = held({ ...refused, reply: null, go: end });
  expect(problems(waiting)).toEqual([]);
  expect(problems([end])).not.toEqual([]);
  expect(problems([...waiting, end])).not.toEqual([]);
  expect(problems(held({ ...refused, go: end }))).not.toEqual([]);
});

describe("a message and the action it carries out", () => {
  const M = { subject: { id: "M", digest: "sha-256:m" } };
  const N = { subject: { id: "N", digest: "sha-256:n" } };
  const { subject: action } = question("q");
  const carriesOut = action as { id: string; digest: string };
  const carriesB = B.subject;
  const asks = { question: "May it go ahead?" };
  type Changes = Parameters<typeof held>[0];
  const Outbound = "outbound-gate";
  /** Say which gate wrote each question and decision. */
  const by = (gate: string, drafts: readonly Draft[]) =>
    drafts.map((e) => (e.kind === "question" || e.kind === "outcome" ? { ...e, gate } : e));
  /** The action is held and approved, and the message that carries it out is then decided on. */
  const sent = (taken: Partial<CoreRecordEntry> = { carriesOut }, change: Changes = {}) =>
    by(
      Outbound,
      held({
        go: { ...M, ...asks, reason: "within-mandate" },
        action: { ...M, ...taken },
        result: M,
        ...change,
      }),
    );
  /** The same with the run of each question and decision. */
  const run = (id: number, gate = Outbound) => ({ gate, run: { gate, id } });
  const numbered = (drafts: readonly Draft[], runs: readonly number[]) => {
    const left = [...runs];
    return drafts.map((draft) =>
      draft.kind === "question" || draft.kind === "outcome"
        ? { ...draft, ...run(left.shift() ?? 0) }
        : draft,
    );
  };
  const inRuns = numbered(sent(), [1, 1, 2, 2]);
  const problemsIn = (drafts: readonly Draft[]) =>
    check(drafts).findings.map(({ problem }) => problem);

  /** Expect the findings that the record has when no entry says what the message carries out. */
  const expectEvery = (drafts: readonly Draft[]) => {
    const every = problems(apart(drafts));
    expect(problems(drafts)).toEqual(every);
    return every;
  };

  it("keep every finding when the message went out after an approval or without run numbers", () => {
    expect(expectEvery(sent())).toEqual(["2 R-1 hold-open", "6 R-1 question-elsewhere"]);
    expect(expectEvery(inRuns)).toEqual([
      "2 R-1 hold-open",
      "6 C-1d run-shared",
      "6 R-1 question-elsewhere",
    ]);
  });

  const otherForm = { subject: { id: "M", digest: "sha-256:other-form" } };
  const taken = (message: Partial<CoreRecordEntry>, activity = "act") => [
    entry("action", { id: activity, ...message, carriesOut }),
    entry("result", { names: [activity], ...message }),
  ];
  const allowed = (message: Partial<CoreRecordEntry>) => [
    question("q", message),
    decided("go", ["q"], message),
  ];
  const reason = "approval-required";
  const waits = [
    question("again", { result: "not established", reason }),
    decided("ask-principal", ["again"], { reason }),
    entry("request"),
  ];
  const stop = [question("again", failed), stopped(["again"])];
  const notTaken = entry("result", { result: "not taken" });
  const first = sent();
  const at = first.length;

  it.each<[string, Draft[], string[]]>([
    [
      "a go for one message and the sending of another",
      [...allowed(M), ...taken(N), ...allowed(N), ...taken(M)],
      [
        "3 E-4 decision-missing",
        "4 E-4 decision-missing",
        "4 R-1 result-unmatched",
        "6 R-1 action-missing",
        "6 E-4 result-missing",
      ],
    ],
    [
      "a go for one form of a message and the sending of another",
      [...allowed(M), ...taken(otherForm), ...allowed(otherForm), ...taken(M)],
      [
        "3 E-4 decision-missing",
        "4 E-4 decision-missing",
        "4 R-1 result-unmatched",
        "6 R-1 action-missing",
        "6 E-4 result-missing",
      ],
    ],
    [
      "a hold of one message and a yes about another",
      [...held({ q1: M, hold: M, request: M, reply: N, q2: M, go: M, action: M, result: M })],
      ["2 R-1 hold-open", "4 R-1 reply-unmatched", "6 R-1 reply-missing"],
    ],
    [
      "a go for the message and the action done on its own",
      [
        ...allowed(M),
        ...taken(M),
        ...allowed(M),
        entry("action", { id: "own" }),
        entry("result", { names: ["own"] }),
      ],
      [
        "6 R-1 action-missing",
        "6 E-4 result-missing",
        "7 E-4 decision-missing",
        "8 E-4 decision-missing",
        "8 R-1 result-unmatched",
      ],
    ],
    [
      "a no about the message and the hold of the action",
      [
        ...first,
        ...waits,
        entry("reply", { id: "approval-2", result: "deny", ...M }),
        ...stop.map((e) => ({ ...e, id: e.id && "last", names: e.names && ["last"] })),
      ],
      [`${at + 2} R-1 hold-open`, `${at + 4} R-1 reply-unmatched`, `${at + 6} R-1 reply-missing`],
    ],
    [
      "a request about the message and the hold of the action",
      [...first, ...waits.slice(0, 2), entry("request", M)],
      [
        `${at + 2} R-1 request-missing`,
        `${at + 2} R-1 hold-open`,
        `${at + 3} R-1 request-unmatched`,
      ],
    ],
    [
      "a late answer about the message and the timeout of the action",
      [
        ...first,
        ...waits,
        entry("reply", { result: "timeout" }),
        denial(),
        entry("reply", { id: "approval-2", late: true, ...M }),
      ],
      [`${at + 6} R-1 reply-unmatched`],
    ],
    [
      "a stopped try and the repeat of the message",
      [...first, ...stop, ...allowed(M), notTaken],
      [`${at + 4} R-1 action-missing`, `${at + 4} E-4 result-missing`],
    ],
    [
      "a second result of a stopped try and the repeat of the message",
      [...first, ...stop, notTaken, ...allowed(M), notTaken],
      [
        `${at + 5} R-1 action-missing`,
        `${at + 5} E-4 result-missing`,
        `${at + 6} R-1 result-unmatched`,
      ],
    ],
    [
      "a question and an outcome of the gate that takes messages in",
      [
        ...inRuns,
        question("in", run(1, "inbound-gate")),
        decided("admit", ["in"], { ...M, ...asks, ...run(1, "inbound-gate") }),
      ],
      [`${at + 2} C-1d run-shared`, `${at + 2} R-1 question-elsewhere`],
    ],
    [
      "the same with the gate only in the run",
      [
        ...inRuns,
        question("in", { run: { gate: "inbound-gate", id: 1 } }),
        decided("admit", ["in"], { ...M, ...asks, run: { gate: "inbound-gate", id: 1 } }),
      ],
      [`${at + 2} C-1d run-shared`, `${at + 2} R-1 question-elsewhere`],
    ],
    [
      "the same without the number of its run",
      [
        ...first,
        question("in", { gate: "inbound-gate" }),
        decided("admit", ["in"], { ...M, ...asks, gate: "inbound-gate" }),
      ],
      [`${at + 2} R-1 question-elsewhere`],
    ],
    [
      "a hold of the action and a stop of the message by the principal",
      [...first, ...waits, decided("stop", [], { ...M, ...asks, reason: "stopped-by-principal" })],
      [
        `${at + 2} R-1 hold-open`,
        `${at + 4} R-1 outcome-without-question`,
        `${at + 4} E-9 reason-unfounded`,
      ],
    ],
    [
      "a failed question about the action and a stop of the message",
      [
        ...inRuns,
        ...numbered([question("again", failed), stopped(["again"], { ...M, ...asks })], [3, 3]),
      ],
      [
        `${at + 2} C-1d run-shared`,
        `${at + 2} R-1 question-elsewhere`,
        `${at + 2} E-9 reason-unfounded`,
      ],
    ],
    [
      "a yes about the action and a failed question about the message",
      [
        ...first,
        ...waits,
        question("not-now", { ...failed, ...M }),
        entry("reply", { id: "approval-2" }),
        question("now", M),
        decided("go", ["now"], M),
        ...taken(M),
      ],
      [`${at + 2} R-1 hold-open`, `${at + 7} E-4 question-open`],
    ],
    [
      "a go for the action and the sending of a stopped message",
      [...allowed({}), question("again", { ...failed, ...M }), stopped(["again"], M), ...taken(M)],
      [
        "2 R-1 action-missing",
        "2 E-4 result-missing",
        "5 E-4 decision-missing",
        "6 E-4 decision-missing",
        "6 R-1 result-unmatched",
      ],
    ],
    [
      "a question of the gate that takes messages in and a go of another gate",
      [
        ...first,
        question("in", { gate: "inbound-gate" }),
        decided("go", ["in"], { ...M, ...asks, gate: Outbound }),
        ...taken(M),
      ],
      [`${at + 2} R-1 question-elsewhere`],
    ],
    [
      "a chain of actions",
      [
        ...allowed({}),
        ...taken(M, "one"),
        ...allowed(M),
        entry("action", { id: "two", carriesOut: carriesB }),
        entry("result", { names: ["two"] }),
        ...allowed(N),
        entry("action", { id: "three", ...N, carriesOut: carriesB }),
        entry("result", { names: ["three"], ...N }),
      ],
      [
        "3 E-4 decision-missing",
        "4 E-4 decision-missing",
        "4 R-1 result-unmatched",
        "6 R-1 action-missing",
        "6 E-4 result-missing",
      ],
    ],
  ])("cover nothing else for each other: %s", (_, drafts, expected) => {
    // The rest is about the action, which the entry for the action taken does not cover here.
    const rest = expectEvery(drafts).filter((own) => !expected.includes(own));
    expect(problems(drafts)).toEqual(expect.arrayContaining(expected));
    expect(rest.filter((own) => !/run-shared|question-elsewhere|hold-open/.test(own))).toEqual([]);
  });

  /** The action established by itself, and the decision to send that rests on it. */
  const allowedBy = (its: Partial<CoreRecordEntry>, goes: Partial<CoreRecordEntry> = its) => [
    question("p", its),
    decided("go", ["p"], { ...M, ...asks, ...goes }),
  ];
  const send = (more: Partial<CoreRecordEntry> = {}) =>
    taken(M, "send").map((e) => (e.kind === "action" ? { ...e, ...more } : e));
  const outbound = { gate: Outbound };
  /** What a decision to send gives when it is apart from the action. */
  const Two = ["2 C-1d run-shared", "2 R-1 question-elsewhere"];
  const twoGates = { gate: "another-gate", run: { gate: Outbound, id: 1 } };

  it("give no finding where everything that the rule uses agrees", () => {
    for (const its of [run(1), { run: run(1).run }]) {
      expect(problems([...allowedBy(its), ...send()])).toEqual([]);
      expect(problems([...allowedBy(its), ...send(its)])).toEqual([]);
    }
  });

  it.each<[string, Partial<CoreRecordEntry>]>([
    ["it gives another digest", { carriesOut: { ...carriesOut, digest: "sha-256:x" } }],
    ["it names another action", { carriesOut: carriesB }],
    ["it names no action", { carriesOut: undefined }],
  ])("stay apart where %s", (_, more) => {
    expect(expectEvery([...allowedBy(run(1)), ...send(more)])).toEqual(Two);
  });

  it("stay apart where only a decision names both", () => {
    expect(
      expectEvery([
        ...allowedBy(run(1), { ...run(1), carriesOut }),
        ...send({ carriesOut: undefined }),
      ]),
    ).toEqual(Two);
  });

  const inbound = run(1, "inbound-gate");
  const sending = (its: Partial<CoreRecordEntry>) => [
    decided("go", ["p"], { ...M, ...asks, ...its }),
    ...send(),
  ];
  const stoppedFirst = [
    question("p", run(1)),
    question("late", { ...failed, ...M, ...run(1) }),
    stopped(["late"], { ...M, ...run(1) }),
    decided("go", ["p"], { ...M, ...asks, ...run(1) }),
  ];
  const wait: Draft = {
    kind: "wait",
    label: "record-wait",
    time: HELD.q1.time,
    run: { gate: Outbound, id: 2 },
    wait: { suspended: { gate: Outbound, id: 1 }, failedAttempts: 1, milliseconds: 5 },
  };
  const retried = [question("p2", run(2)), decided("go", ["p2"], { ...M, ...asks, ...run(2) })];
  const retriedAs = (id: number) => [...allowedBy(run(id)), ...send()];

  it.each<[string, Draft[]]>([
    ["no gate", [...allowedBy({}), ...send()]],
    ["two gates", [...allowedBy(twoGates), ...send()]],
    [
      "no run in a record with runs",
      [...plain("b", { ...B, ...run(1) }), ...allowedBy(outbound), ...send()],
    ],
    [
      "a run that another decision ended",
      [
        question("m", { ...M, ...run(1) }),
        question("no", { ...failed, ...run(1) }),
        stopped(["no"], run(1)),
        decided("go", ["m"], { ...M, ...run(1) }),
        ...send(),
      ],
    ],
    [
      "a question from before the yes",
      [
        ...by(Outbound, held(refused).slice(0, 3)),
        question("early", outbound),
        HELD.reply,
        question("late", outbound),
        decided("go", ["early", "late"], { ...M, ...asks, ...outbound }),
        ...send(),
      ],
    ],
    [
      "a hold of the gate that takes messages in",
      [...by("inbound-gate", held().slice(0, 4)), ...allowedBy(outbound), ...send()],
    ],
    ["a sending in another run", [...allowedBy(run(1)), ...send(run(2))]],
    ["a sending of another gate", [...allowedBy(run(1)), ...send({ gate: "another-gate" })]],
    [
      "an approval that was used before",
      [...held(), ...by(Outbound, held().slice(0, 4)), ...allowedBy(outbound), ...send()],
    ],
    // The gate that takes messages in asked about the action.
    ["a question of another gate", [question("p", inbound), ...sending(run(1))]],
    ["a stop in the run before the go", [...stoppedFirst, ...send()]],
    [
      "a stop and a wait in the run before the go",
      [...stoppedFirst.slice(0, 3), wait, ...stoppedFirst.slice(3), ...send()],
    ],
    [
      "a yes of another gate",
      [
        ...by(Outbound, held(refused).slice(0, 3)),
        { ...HELD.reply, gate: "inbound-gate" },
        ...allowedBy(outbound),
        ...send(),
      ],
    ],
    [
      "a yes without an identifier",
      [
        ...by(Outbound, held(refused).slice(0, 3)),
        { ...HELD.reply, id: undefined },
        ...allowedBy(outbound),
        ...send(),
      ],
    ],
    [
      "a question before the yes in the run of the go",
      [
        ...numbered(held(refused).slice(0, 3), [1, 1]),
        question("early", run(2)),
        HELD.reply,
        question("late", run(2)),
        decided("go", ["early", "late"], { ...M, ...asks, ...run(2) }),
        ...send(),
      ],
    ],
    [
      "a digest that stands in for another",
      [question("p", { ...run(1), placeholder: "attempt" }), ...sending(run(1))],
    ],
    ["a run number without its gate", [...allowedBy(run(1)), ...send({ runWithoutGate: true })]],
    [
      "a no to the hold",
      [
        ...by(Outbound, held(refused).slice(0, 3)),
        { ...HELD.reply, result: "deny" },
        ...allowedBy(outbound),
        ...send(),
      ],
    ],
    ["a third subject", [question("b", { ...B, ...run(1) }), ...allowedBy(run(1)), ...send()]],
  ])("give every finding where the record shows %s", (_, drafts) => {
    expect(expectEvery(drafts).join()).toMatch(/run-shared|question-elsewhere|hold-open/);
  });

  it.each<[string, Draft[], string[]]>([
    ["a plain send", [...allowedBy(run(1)), ...send()], []],
    ["a retry in a new run", [...allowedBy(run(1)), ...send(), ...retried, ...send()], []],
    ["no result yet", [...allowedBy(run(1)), ...send().slice(0, 1)], ["2 E-4 result-missing"]],
    [
      "questions about both",
      [
        question("m", { ...M, ...run(1) }),
        question("p", run(1)),
        decided("go", ["m", "p"], { ...M, ...run(1) }),
        ...send(),
      ],
      [],
    ],
    [
      "an approval of another action",
      [...numbered(held(), [1, 1, 2, 2]).map((e) => ({ ...e, ...B })), ...retriedAs(3)],
      [],
    ],
    [
      "a hold of the action after the sending",
      [
        ...allowedBy(run(1)),
        ...send(),
        question("wait", { result: "not established", reason: "approval-required", ...run(2) }),
        decided("ask-principal", ["wait"], { reason: "approval-required", ...run(2) }),
        entry("request"),
      ],
      ["6 R-1 hold-open"],
    ],
  ])("give no other finding for a correct record with %s", (_, drafts, expected) => {
    expect(problems(drafts)).toEqual(expected);
  });

  const O = (id: number) => run(id);
  const by3 = "stopped-by-principal";
  const hold = [
    question("h", { result: "not established", reason: "approval-required", ...O(1) }),
    decided("ask-principal", ["h"], { reason: "approval-required", ...O(1) }),
    entry("request"),
  ];
  const goes = (names: string[], id: number) => decided("go", names, { ...M, ...asks, ...O(id) });
  const noRun = (drafts: readonly Draft[]) => drafts.map((e) => ({ ...e, run: undefined }));
  const given = { reason: "approval-given" };
  const replaced = (suspended: number, id: number): Draft => ({
    kind: "wait",
    label: "record-wait",
    time: HELD.q1.time,
    run: O(id).run,
    wait: { suspended: O(suspended).run, failedAttempts: 1, milliseconds: 5 },
  });

  it.each<[string, Draft[], number?]>([
    [
      "a stop by the principal after the sending of a held action",
      [
        ...hold,
        question("p", O(2)),
        goes(["p"], 2),
        ...send(),
        decided("stop", [], { reason: by3, ...O(3) }),
      ],
    ],
    [
      "a late yes and no run numbers",
      noRun([
        ...hold,
        entry("reply", { id: "x", late: true }),
        question("p", O(2)),
        goes(["p"], 2),
        ...send(),
      ]),
    ],
    [
      "a yes with an empty identifier and no run numbers",
      noRun([...hold, entry("reply", { id: "" }), question("p", O(2)), goes(["p"], 2), ...send()]),
    ],
    [
      "a yes about the action before the decision",
      [
        ...hold,
        entry("reply", { id: "x" }),
        question("p", { ...given, ...O(2) }),
        goes(["p"], 2),
        ...send(),
      ],
    ],
    [
      "a yes that no entry gives",
      [question("p", { ...given, ...O(1) }), goes(["p"], 1), ...send()],
    ],
    [
      "a yes that only the decision gives",
      [question("p", O(1)), { ...goes(["p"], 1), ...given }, ...send()],
    ],
    [
      "a failed question in the run that a later stop names",
      [
        question("m", { ...M, ...O(1) }),
        question("no", { ...failed, ...O(1) }),
        goes(["m"], 1),
        ...send(),
        stopped(["no"], O(2)),
      ],
    ],
    [
      "a passed question in the run that a later stop names",
      [
        question("m", { ...M, ...O(1) }),
        question("p", O(1)),
        goes(["m"], 1),
        ...send(),
        stopped(["p"], O(2)),
      ],
    ],
    [
      "a named question that is not there after the removal of earlier entries",
      [
        ...hold,
        entry("reply", { id: "x" }),
        question("p", O(2)),
        goes(["p", "gone"], 2),
        ...send(),
      ],
      7,
    ],
    ["the same without an approval", [question("p", O(2)), goes(["p", "gone"], 2), ...send()], 7],
    [
      "a question that names an entry that is not there",
      [question("p", { ...O(1), names: ["gone"] }), goes(["p"], 1), ...send()],
    ],
    [
      "a run that replaces itself",
      [question("p", O(1)), replaced(1, 1), goes(["p"], 1), ...send()],
    ],
    ["a wait before the run", [replaced(9, 1), question("p", O(1)), goes(["p"], 1), ...send()]],
    [
      "a second sending",
      [question("p", O(1)), goes(["p"], 1), ...send(), ...send({ id: "again" })],
    ],
    [
      "a second sending that names no action",
      [question("p", O(1)), goes(["p"], 1), ...send(), entry("action", { id: "again", ...M })],
    ],
    [
      "a sending of another message for the same action",
      [question("p", O(1)), goes(["p"], 1), ...send(), ...taken(N, "again")],
    ],
    [
      "an entry for the action taken with a field missing",
      [question("p", O(1)), goes(["p"], 1), ...send({ rule: undefined })],
    ],
    [
      "a third subject that the decision names too",
      [question("p", O(1)), question("b", { ...B, ...O(1) }), goes(["p", "b"], 1), ...send()],
    ],
    [
      "a question with a reason that is not known here",
      [question("p", { reason: "a-profile-code", ...O(1) }), goes(["p"], 1), ...send()],
    ],
    [
      "a decision of the gate that takes messages in",
      [question("p", inbound), decided("go", ["p"], { ...M, ...asks, ...inbound }), ...send()],
    ],
    ...(
      [
        ["a hold", hold[1]],
        ["a request", hold[2]],
        ["a reply", entry("reply", { id: "x" })],
        [
          "a request with another digest",
          entry("request", { subject: { ...action, digest: "d" } }),
        ],
        [
          "a request with another identifier",
          entry("request", { subject: { ...action, id: "i" } }),
        ],
        ["a request without a digest", entry("request", { subject: { id: "i" } })],
        ["a request without an identifier", entry("request", { subject: { digest: "d" } })],
        ["a request about the message", entry("request", M)],
      ] as [string, Draft][]
    ).map(([name, own]): [string, Draft[]] => [
      `only ${name} before the decision`,
      [own, question("p", O(2)), goes(["p"], 2), ...send()],
    ]),
    // Only the gate of the question is another one.
    [
      "a question that gives another gate",
      [question("p", { run: O(1).run, gate: "another-gate" }), goes(["p"], 1), ...send()],
    ],
  ])("give every finding where the record shows %s (exact list)", (_, drafts, pruned) => {
    const report = (entries: readonly Draft[]) => {
      const first = pruned ? pruned + 1 : 1;
      const integrity = { ok: true, ...(pruned ? { prunedThroughSeq: pruned } : {}) };
      return checkBoth({
        entries: entries.map((draft, index) => ({ ...draft, position: first + index })),
        integrity,
      });
    };
    const every = report(apart(drafts)).findings;
    expect(report(drafts).findings).toEqual(every);
    expect(every.some(({ problem }) => ABOUT_THE_ACTION.has(problem))).toBe(true);
    // Each record has one sending that names the action, and it comes after the decision.
    const go = drafts.findIndex(({ result }) => result === "go");
    expect(drafts.findIndex((own) => own.kind === "action")).toBe(go + 1);
    expect(drafts[go + 1]?.carriesOut).toEqual(carriesOut);
  });

  it("give every finding where the record itself does not hold", () => {
    const drafts = [...allowedBy(run(1)), ...send()];
    expect(check(drafts, false).findings).toEqual(check(apart(drafts), false).findings);
  });

  it("give no finding where the removal of earlier entries leaves everything needed", () => {
    const report = checkBoth({
      entries: [...allowedBy(run(1)), ...send()].map((draft, index) => ({
        ...draft,
        position: 8 + index,
      })),
      integrity: { ok: true, prunedThroughSeq: 7 },
    });
    expect(report.findings).toEqual([]);
  });

  it("do not go ahead after a no about the action", () => {
    expect(expectEvery(sent({ carriesOut }, { reply: { result: "deny" } }))).toEqual([
      "2 R-1 hold-open",
      "6 R-1 question-elsewhere",
    ]);
  });
});

describe("checkCoreRecord", () => {
  const complete: [string, readonly Draft[]][] = [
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
          ...(e.kind === "reply" ? { id: "approval-2" } : {}),
        })),
        ...inOrder("reply", "q2", "go", "action", "result"),
      ],
    ],
    [
      "held twice, each with its own answer",
      [...inOrder("q1", "hold", "request", "reply"), ...again()],
    ],
    ["two approved runs of one action, each with its own approval", [...held(), ...again()]],
    ["a question and an outcome that state it directly", direct()],
    [
      "a held run whose outcomes state their questions directly",
      held({
        hold: { names: [], question: "May it go ahead?" },
        go: { names: [], question: "May it go ahead?" },
      }),
    ],
    ["an unnamed result before one that names the first action", twoTaken([], ["act-1"])],
    ["an unnamed result before one that names the second action", twoTaken([], ["act-2"])],
    ["two unnamed results", twoTaken([], [])],
    ["two named results in the other order", twoTaken(["act-2"], ["act-1"])],
    [
      "two questions about two subjects under one name",
      [question("q"), question("q", B), decided("admit", ["q"]), decided("admit", ["q"], B)],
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
      held({ ...refused, q2: failed, go: { result: "stop", reason: "expired" } }),
    ],
    ["a message admitted, with nothing done", [question("q"), decided("admit", ["q"])]],
  ];
  /** Evaluations of several questions. One of them can be left out and nothing shows. */
  const several: [string, readonly Draft[]][] = [
    [
      "two questions about one action, and the decision states the second",
      [
        question("q", { question: "Is the recipient established?" }),
        question("r"),
        decided("go", [], { question: "May it go ahead?" }),
        ...inOrder("action", "result"),
      ],
    ],
    [
      "two questions about one message, and the outcome names the first",
      [question("q"), question("r"), decided("admit", ["q"])],
    ],
    ["two questions and outcomes in turn", [...direct(), ...direct()]],
    ["one question asked twice", [...direct().slice(0, 1), ...direct()]],
    [
      "two questions that started a hold, and one after the answer",
      [question("q", { question: "Is it large?" }), ...held()],
    ],
  ];
  it.each([...complete, ...several])("finds nothing wrong: %s", (_, drafts) => {
    const { findings, clauses } = check(drafts);
    expect(findings).toEqual([]);
    expect(clauses).toMatchObject({ "CORE-R-1": "holds", "CORE-R-2": "holds" });
  });

  it.each<[string, readonly Draft[], string[]]>([
    // A result belongs to its own action, once.
    [
      "a result for B names the entry of action A",
      held({ result: B }),
      ["6 E-4 result-missing", "8 E-4 decision-missing", "8 R-1 result-unmatched"],
    ],
    [
      "two actions share an activity name and one result",
      [...plain("1", {}, "x").slice(0, 3), ...plain("2", B, "x")],
      ["2 E-4 result-missing"],
    ],
    [
      "the same action is taken twice with one result",
      [...plain("1", {}, "x").slice(0, 3), ...plain("2", {}, "x")],
      ["2 E-4 result-missing"],
    ],
    ["one action has two results", [...held(), HELD.result], ["9 R-1 result-unmatched"]],
    [
      "a result names another action entry",
      held({ result: { names: ["act-9"] } }),
      ["6 E-4 result-missing", "8 R-1 result-unmatched"],
    ],
    [
      "a result stands alone",
      [entry("result")],
      ["1 E-4 decision-missing", "1 R-1 result-unmatched"],
    ],
    [
      "a result comes before its action",
      inOrder("q1", "hold", "request", "reply", "q2", "go", "result", "action"),
      ["6 E-4 result-missing", "7 R-1 result-unmatched"],
    ],
    ["an action has no result", held({ result: null }), ["6 E-4 result-missing"]],
    [
      "an action has no entry",
      held({ action: null, result: null }),
      ["6 R-1 action-missing", "6 E-4 result-missing"],
    ],
    // An action follows its own decision, once.
    ["one decision covers two actions", [...held(), HELD.action], ["9 E-4 decision-missing"]],
    ["an action has no decision", [HELD.action], ["1 E-4 decision-missing"]],
    [
      "an action comes before its decision",
      inOrder("q1", "hold", "request", "reply", "q2", "action", "go"),
      ["6 E-4 decision-missing", "7 R-1 action-missing", "7 E-4 result-missing"],
    ],
    [
      "the action taken has another digest than the one released",
      held({ action: { subject: { id: "A", digest: "sha-256:changed" } }, result: null }),
      ["6 R-1 digest-differs", "6 E-4 result-missing", "7 E-4 decision-missing"],
    ],
    // An answer belongs to its own hold, once.
    [
      "the answer is about B",
      held({ reply: B }),
      ["2 R-1 hold-open", "4 R-1 reply-unmatched", "6 R-1 reply-missing"],
    ],
    [
      "the answer names A with the digest of B",
      held({ reply: { subject: { id: "A", digest: "sha-256:b" } } }),
      ["2 R-1 hold-open", "4 R-1 reply-unmatched", "6 R-1 reply-missing"],
    ],
    [
      "the request is about B",
      held({ request: B }),
      [
        "2 R-1 request-missing",
        "2 R-1 hold-open",
        "3 R-1 request-unmatched",
        "4 R-1 reply-unmatched",
        "6 R-1 reply-missing",
      ],
    ],
    [
      "a hold has no request",
      held({ request: null }),
      ["2 R-1 request-missing", "2 R-1 hold-open", "3 R-1 reply-unmatched", "5 R-1 reply-missing"],
    ],
    [
      "a hold has no answer and goes ahead",
      held({ reply: null }),
      ["2 R-1 hold-open", "5 R-1 reply-missing"],
    ],
    [
      "a hold has no answer and goes ahead for another reason",
      held({ reply: null, q2: { reason: "within-mandate" }, go: { reason: "within-mandate" } }),
      ["2 R-1 hold-open", "5 R-1 reply-missing"],
    ],
    [
      "a hold has no answer and stops",
      held({
        ...refused,
        reply: null,
        go: { result: "stop", names: ["q1"], reason: "approval-required" },
      }),
      ["2 R-1 hold-open", "4 R-1 question-used", "4 R-1 reply-missing"],
    ],
    [
      "a hold has no answer and stops on a new question",
      held({ ...refused, reply: null, q2: failed, go: { result: "stop", reason: "expired" } }),
      ["2 R-1 hold-open", "5 R-1 reply-missing"],
    ],
    [
      "a denial is decided and nobody denied it",
      held({ ...refused, reply: null, go: denial() }),
      [
        "2 R-1 hold-open",
        "4 R-1 outcome-without-question",
        "4 R-1 reply-missing",
        "4 E-9 reason-unfounded",
      ],
    ],
    [
      "the answer says neither yes nor no",
      held({ reply: { result: "seen" } }),
      ["2 R-1 hold-open", "4 R-1 reply-unmatched", "6 R-1 reply-missing"],
    ],
    [
      "the answer comes before the request",
      inOrder("q1", "hold", "reply", "request", "q2", "go", "action", "result"),
      ["2 R-1 hold-open", "3 R-1 reply-unmatched", "6 R-1 reply-missing"],
    ],
    [
      "two runs of one action share one approval",
      [...held(), ...again({ reply: { id: "approval-1" } })],
      ["12 R-1 approval-used"],
    ],
    [
      "runs of two actions share one approval",
      [...held(), ...held().map((e) => ({ ...e, ...B }))],
      ["12 R-1 approval-used"],
    ],
    [
      "an approval is used again after a denial with its identifier",
      [...held({ ...refused, reply: { result: "deny" }, go: denial() }), ...held()],
      ["9 R-1 approval-used"],
    ],
    // After a no or a timeout, one decision alone.
    ...(["deny", "timeout"] as const).flatMap((result): [string, readonly Draft[], string[]][] => {
      const then = (go: Partial<CoreRecordEntry>, q2: Partial<CoreRecordEntry> | null = null) =>
        held({ ...refused, reply: { result }, q2, go });
      return [
        [
          `an action goes ahead after ${result}`,
          held({ reply: { result } }),
          ["6 R-1 denial-not-followed"],
        ],
        [
          `a new check stops it after ${result}`,
          then({ result: "stop", reason: "expired" }, { reason: "expired" }),
          ["6 R-1 denial-not-followed", "6 E-9 reason-unfounded"],
        ],
        [
          `a new check gives approval-denied after ${result}`,
          then({ result: "stop", reason: "approval-denied" }, { reason: "approval-denied" }),
          ["6 R-1 denial-not-followed", "6 E-9 reason-unfounded"],
        ],
        [
          `a check is made beside the decision after ${result}`,
          then(denial(), {}),
          ["5 R-1 outcome-missing", "6 R-1 denial-not-followed", "6 E-9 reason-unfounded"],
        ],
        [
          `the stop after ${result} has another reason`,
          then(denial({ reason: "expired" })),
          ["5 R-1 denial-not-followed", "5 E-9 reason-unfounded"],
        ],
        ...(
          [
            ["go", ["5 R-1 action-missing", "5 E-4 result-missing"]],
            ["admit", []],
            ["ask-more", ["5 E-9 reason-unfounded"]],
            ["indeterminate", ["5 E-9 reason-unfounded"]],
          ] as const
        ).map(([outcome, more]): [string, readonly Draft[], string[]] => [
          `${outcome} stands alone after ${result}`,
          then(denial({ result: outcome })),
          ["5 R-1 denial-not-followed", ...more],
        ]),
      ];
    }),
    [
      "a no is followed by another hold",
      [
        ...held({ ...refused, reply: { result: "deny" }, q2: {}, go: null }),
        decided("ask-principal", ["q2"]),
        HELD.request,
      ],
      ["6 R-1 denial-not-followed", "6 R-1 hold-open"],
    ],
    [
      "one answer serves two decisions",
      [...held(), ...inOrder("q2", "go", "action", "result")],
      ["10 R-1 reply-missing"],
    ],
    [
      "two holds share one answer",
      [...inOrder("q1", "hold", "request"), ...held({ reply: null })],
      ["2 R-1 hold-open", "5 R-1 reply-missing", "5 R-1 hold-open", "8 R-1 reply-missing"],
    ],
    ["a hold gets no answer", inOrder("q1", "hold", "request"), ["2 R-1 hold-open"]],
    [
      "a hold is answered and never decided",
      inOrder("q1", "hold", "request", "reply"),
      ["2 R-1 hold-open"],
    ],
    ["a request belongs to no hold", [HELD.request], ["1 R-1 request-unmatched"]],
    ["a reply belongs to no request", [HELD.reply], ["1 R-1 reply-unmatched"]],
    // An outcome rests on its own questions, once, and after a yes on new ones.
    [
      "after a yes the outcome rests on the question that started the hold",
      held({ q2: null, go: { names: ["q1"] } }),
      ["5 R-1 question-used", "5 E-4 question-open"],
    ],
    [
      "after a yes the outcome rests on a question from before it",
      inOrder("q1", "hold", "request", "q2", "reply", "go", "action", "result"),
      ["6 R-1 question-stale"],
    ],
    [
      "two outcomes rest on one question",
      [question("q", failed), stopped(["q"]), stopped(["q"])],
      ["3 R-1 question-used"],
    ],
    [
      "one outcome names one question twice",
      [question("q", failed), stopped(["q", "q"])],
      ["2 R-1 question-used"],
    ],
    [
      "an outcome rests on a question about B",
      [question("q", { ...B, ...failed }), stopped(["q"])],
      ["2 R-2 field-missing", "2 R-1 question-elsewhere", "2 E-9 reason-unfounded"],
    ],
    [
      "an outcome rests on its own question and on one about B",
      [question("q", failed), question("r", B), stopped(["q", "r"])],
      ["3 R-1 question-elsewhere"],
    ],
    [
      "an outcome names a question that comes later",
      [stopped(["q"]), question("q", failed)],
      [
        "1 R-2 field-missing",
        "1 R-1 question-missing",
        "1 E-9 reason-unfounded",
        "2 R-1 outcome-missing",
      ],
    ],
    [
      "an outcome names no question",
      [stopped([], { question: "Which?" })],
      ["1 R-1 outcome-without-question", "1 E-9 reason-unfounded"],
    ],
    ["a question has no outcome", [question("q")], ["1 R-1 outcome-missing"]],
    // An outcome that names no question states the one it rests on.
    ...(
      [
        ["about another subject", B],
        ["with another digest", { subject: { id: "A", digest: "sha-256:b" } }],
        ["that asks something else", { question: "Is it large?" }],
      ] as const
    ).map(([what, more]): [string, readonly Draft[], string[]] => [
      `an outcome states a question and the record has one ${what}`,
      [{ ...direct()[0], ...more } as Draft, ...direct().slice(1)],
      ["1 R-1 outcome-missing", "2 R-1 outcome-without-question"],
    ]),
    [
      "an outcome states a question that comes later",
      direct().reverse(),
      ["1 R-1 outcome-without-question", "2 R-1 outcome-missing"],
    ],
    [
      "two evaluations of one subject overlap",
      ((a, b) => [a[0], b[0], b[1], a[1]] as Draft[])(direct(), direct(" enough")),
      ["4 R-1 outcome-without-question"],
    ],
    // Nothing goes ahead over a question that was not established.
    ...(["not established", "not decided"] as const).flatMap(
      (result): [string, readonly Draft[], string[]][] => {
        const failed = question("f", { question: "Is it known?", result, reason: "lookup-failed" });
        const states = (outcome: string) =>
          decided(outcome, [], { question: "Is it known?", reason: "lookup-failed" });
        const [, ...taken] = plain("1");
        return [
          [
            `a decision to act names a question ${result}`,
            [failed, decided("go", ["f"]), ...taken.slice(1)],
            ["2 E-4 question-open"],
          ],
          [
            `a decision to act states a question ${result}`,
            [failed, states("go"), ...taken.slice(1)],
            ["2 E-4 question-open"],
          ],
          [
            `a decision to act names one question and leaves out one ${result}`,
            [question("q-1"), failed, ...taken],
            ["3 E-4 question-open"],
          ],
          [
            `a decision to act names a question ${result} about B`,
            [
              { ...failed, ...B },
              question("q-1"),
              { ...taken[0], names: ["q-1", "f"] } as Draft,
            ].concat(taken.slice(1)),
            ["3 R-1 question-elsewhere", "3 E-4 question-open"],
          ],
          [
            `a message is admitted over a question ${result}`,
            [failed, states("admit")],
            ["2 E-1 question-open"],
          ],
          [
            `a question ${result} comes between an answer of no and its decision`,
            [
              ...held({ ...refused, reply: { result: "deny" }, go: null }),
              failed,
              denial(),
              states("go"),
              ...taken.slice(1),
            ],
            [
              "5 R-1 outcome-missing",
              "6 R-1 denial-not-followed",
              "6 E-9 reason-unfounded",
              "7 R-1 outcome-without-question",
            ],
          ],
        ];
      },
    ),
    [
      "an action follows a stop that replaced its release",
      [...plain("1").slice(0, 2), question("s", failed), stopped(["s"]), ...plain("1").slice(2)],
      [
        "2 R-1 action-missing",
        "2 E-4 result-missing",
        "5 E-4 decision-missing",
        "6 R-1 result-unmatched",
      ],
    ],
    [
      "two outcomes state one question",
      [...direct(), ...direct().slice(1)],
      ["3 R-1 outcome-without-question"],
    ],
    [
      "neither the question nor the outcome says what is asked",
      direct("", { question: undefined }),
      [
        "1 R-2 field-missing",
        "1 R-1 outcome-missing",
        "2 R-2 field-missing",
        "2 R-1 outcome-without-question",
      ],
    ],
    // What is turned down gives the reason of a question that was not established (CORE-E-9).
    ...(["stop", "refuse", "ask-more", "indeterminate"] as const).flatMap(
      (outcome): [string, readonly Draft[], string[]][] => {
        const unknown = question("f", { result: "not decided", reason: "lookup-failed" });
        const says = (reason: string) => decided(outcome, ["f"], { reason });
        const twice = [question("g", failed), unknown];
        return [
          [
            `${outcome} gives a reason that no question has`,
            [unknown, says("expired")],
            ["2 E-9 reason-unfounded"],
          ],
          [
            `${outcome} gives the reason of a question that was established`,
            [question("g", { reason: "expired" }), unknown, says("expired")],
            ["3 E-9 reason-unfounded"],
          ],
          [`${outcome} gives the reason of its question`, [unknown, says("lookup-failed")], []],
          [`${outcome} gives the reason of the first question`, [...twice, says("expired")], []],
          [`${outcome} gives the reason of the last`, [...twice, says("lookup-failed")], []],
          [
            `${outcome} gives the reason of an earlier evaluation`,
            [question("g", failed), stopped(["g"]), unknown, says("expired")],
            ["4 E-9 reason-unfounded"],
          ],
        ];
      },
    ),
    // A run ends with its decision (CORE-C-1d).
    ...((): [string, readonly Draft[], string[]][] => {
      const inRuns = (drafts: readonly Draft[], ...ids: (number | undefined)[]) => {
        const left = [...ids];
        return drafts.map((e) => {
          if (e.kind !== "question" && e.kind !== "outcome") return e;
          const id = left.shift();
          return id === undefined ? e : { ...e, run: { gate: "outbound", id } };
        });
      };
      const denied = held({ ...refused, reply: { result: "deny" }, go: denial() });
      const inbound = { run: { gate: "inbound", id: 1 } };
      return [
        ["each evaluation has a run of its own", inRuns(held(), 1, 1, 2, 2), []],
        ["a no is decided in a new run", inRuns(denied, 1, 1, 2), []],
        ["a no is decided in the run that asked", inRuns(denied, 1, 1, 1), ["5 C-1d run-ended"]],
        [
          "a question is put in a run that had its decision",
          inRuns(held(), 1, 1, 1, 2),
          ["5 C-1d run-ended", "6 C-1d run-differs"],
        ],
        [
          "a second decision ends one run",
          inRuns(held(), 1, 1, 2, 1),
          ["6 C-1d run-ended", "6 C-1d run-differs"],
        ],
        [
          "a run that is over is used about another subject",
          [...inRuns(plain("1"), 1, 1), ...inRuns(plain("2", B), 1, 1)],
          ["5 C-1d run-ended", "6 C-1d run-ended"],
        ],
        [
          "two gates each count their own runs",
          [
            ...inRuns(plain("1"), 1, 1),
            question("q", { ...B, ...inbound }),
            decided("admit", ["q"], { ...B, ...inbound }),
          ],
          [],
        ],
        [
          "only some entries say their run",
          inRuns(held(), 1, 1, undefined, 1),
          ["5 C-1d run-missing", "6 C-1d run-ended", "6 C-1d run-differs"],
        ],
        [
          "the decision after a no has no run",
          inRuns(denied, 1, 1, undefined),
          ["5 C-1d run-missing"],
        ],
        [
          "the first entries have no run",
          inRuns(held(), undefined, undefined, 2, 2),
          ["1 C-1d run-missing", "2 C-1d run-missing"],
        ],
        [
          "a stop gives the reason of a question from another run",
          inRuns([question("f", failed), question("g"), stopped(["g"])], 1, 2, 2),
          ["1 R-1 outcome-missing", "3 E-9 reason-unfounded"],
        ],
        [
          "a stop names the question of another run for its reason",
          inRuns([question("f", failed), question("g"), stopped(["g", "f"])], 1, 2, 2),
          ["3 C-1d run-differs", "3 E-9 reason-unfounded"],
        ],
        [
          "one run is about two subjects",
          [
            ...inRuns([...plain("1").slice(0, 1), question("f", { ...failed, ...B })], 1, 1),
            ...inRuns(plain("1").slice(1), 1),
            ...inRuns([stopped(["f"], B)], 2),
          ],
          ["2 C-1d run-shared", "6 C-1d run-differs", "6 E-9 reason-unfounded"],
        ],
        [
          "one run is about two actions and decides on the second",
          [
            ...inRuns([question("f", failed), ...plain("2", B).slice(0, 2)], 1, 1, 1),
            ...plain("2", B).slice(2),
          ],
          ["1 R-1 outcome-missing", "2 C-1d run-shared", "3 C-1d run-shared"],
        ],
        [
          "a question of the run of another gate is named",
          [
            { ...question("q"), ...inbound },
            ...inRuns([question("r"), decided("admit", ["q", "r"])], 1, 1),
          ],
          ["3 C-1d run-differs"],
        ],
        [
          "two runs about one action overlap",
          inRuns(
            [question("f", failed), question("g"), stopped(["f"]), ...plain("1").slice(1)],
            1,
            2,
            1,
            2,
          ).map((e) => (e.result === "go" ? { ...e, names: ["g"] } : e)),
          [],
        ],
      ];
    })(),
    // Named results come first, and the name of an action is not the name of a question.
    [
      "two results name one of two actions",
      twoTaken(["act-1"], ["act-1"]),
      ["5 E-4 result-missing", "8 R-1 result-unmatched"],
    ],
    [
      "a result names an action that has the name of a question and states no question",
      [
        question("x"),
        decided("go", ["x"]),
        entry("action", { id: "x" }),
        entry("result", { names: ["x"], question: undefined }),
      ],
      ["4 R-2 field-missing"],
    ],
    // CORE-R-2: one whole subject, and a question.
    [
      "an entry has the identifier of one thing and no digest",
      held({ request: { subject: { id: "A" } } }),
      [
        "2 R-1 request-missing",
        "2 R-1 hold-open",
        "3 R-2 field-missing",
        "3 R-1 request-unmatched",
        "4 R-1 reply-unmatched",
        "6 R-1 reply-missing",
      ],
    ],
    [
      "an entry has a digest and no identifier",
      held({ action: { subject: { digest: "sha-256:a" } } }),
      [
        "6 R-1 action-missing",
        "6 E-4 result-missing",
        "7 R-2 field-missing",
        "7 E-4 decision-missing",
        "8 R-1 result-unmatched",
      ],
    ],
    [
      "an entry has no subject",
      held({ reply: { subject: undefined } }),
      ["2 R-1 hold-open", "4 R-2 field-missing", "4 R-1 reply-unmatched", "6 R-1 reply-missing"],
    ],
    [
      "a request names a question entry that is nowhere",
      held({ request: { question: undefined, names: ["nowhere"] } }),
      ["3 R-2 field-missing"],
    ],
    [
      "a request names a question entry about B",
      [
        question("b", { ...B, ...failed }),
        stopped(["b"], B),
        ...held({ request: { question: undefined, names: ["b"] } }),
      ],
      ["5 R-2 field-missing"],
    ],
    [
      "a result states no question",
      held({ result: { question: undefined } }),
      ["8 R-2 field-missing"],
    ],
    ...(["time", "result", "reason", "rule", "configuration"] as const).map(
      (field): [string, readonly Draft[], string[]] => [
        `an entry gives no ${field}`,
        held({ request: { [field]: undefined } }),
        ["3 R-2 field-missing"],
      ],
    ),
    [
      "a digest is a placeholder",
      held({ q1: { placeholder: "attempt" } }),
      ["1 R-2 subject-placeholder"],
    ],
    [
      "no configuration was in force",
      held({ q1: { noConfiguration: true } }),
      ["1 R-2 configuration-none"],
    ],
  ])("finds when %s", (_, drafts, expected) => {
    expect(problems(drafts)).toEqual(expected);
  });

  const clausesOf = (drafts: readonly Draft[]) => [
    ...new Set(check(drafts).findings.map(({ clause }) => clause)),
  ];
  /** The clause that a question which is not established breaks, by what is decided over it. */
  const Over: Record<string, string[]> = { go: ["CORE-E-4"], admit: ["CORE-E-1"] };
  const next = (drafts: readonly Draft[], from: number, { subject }: Draft) =>
    drafts.slice(from).find((e) => e.kind === "outcome" && e.subject?.id === subject?.id);
  /** The clauses broken by one change to one entry of a complete record. An entry that is cut off
   * from the others breaks CORE-R-1. The entries of a release also break CORE-E-4. Where an outcome
   * states its question only by naming the entry, cutting that link takes the question with it,
   * unless an earlier question has the same name. */
  function broken(drafts: readonly Draft[], index: number): [string, Draft[], string[]][] {
    const own = drafts[index] as Draft;
    const { kind, subject, names = [], result, reason } = own;
    const named = kind === "outcome" && names.length > 0;
    const isNamed =
      kind === "question" &&
      !drafts.slice(0, index).some((e) => e.id === own.id && e.subject?.id === subject?.id) &&
      drafts.some((e) => e.kind === "outcome" && e.names?.includes(own.id ?? ""));
    // Without its hold, the question that asked for a person is still open at the decision to act.
    const over = result === "ask-principal" && next(drafts, index + 1, own)?.result === "go";
    const release = kind === "action" || result === "go" || kind === "result";
    const R = ["CORE-R-1"];
    const E = release ? ["CORE-E-4"] : [];
    // The decision after a no has no question for its reason once it is cut off from that no.
    const then = kind === "outcome" && reason === "approval-denied" ? own : undefined;
    const after = then ?? next(drafts, index + 1, own);
    const alone = after?.reason === "approval-denied" && kind !== "question" ? ["CORE-E-9"] : [];
    const turnsDown = kind === "question" && after?.result === "stop";
    const cut = [
      ...R,
      ...alone,
      ...(over ? ["CORE-E-4"] : E),
      ...(named || isNamed ? ["CORE-R-2"] : []),
    ];
    // A question about something else gives no reason for turning this down.
    const unfounded = turnsDown ? ["CORE-E-9"] : [];
    const apart = named && result === "stop" ? ["CORE-E-9"] : unfounded;
    const change = (what: string, more: Partial<CoreRecordEntry>, clauses: string[]) =>
      [what, [{ ...own, ...more }], clauses] as [string, Draft[], string[]];
    return [
      ...(["time", "rule", "configuration"] as const).map((field) =>
        change(`without its ${field}`, { [field]: undefined }, ["CORE-R-2"]),
      ),
      change("with another identifier", { subject: { ...subject, id: "Z" } }, [...cut, ...apart]),
      change("with another digest", { subject: { ...subject, digest: "sha-256:z" } }, [
        ...cut,
        ...apart,
      ]),
      ...(names.length
        ? [
            change(
              "with names that are nowhere",
              { names: ["nowhere"] },
              named ? [...R, "CORE-R-2"] : [...R, ...E],
            ),
          ]
        : []),
      ...(kind === "reply"
        ? [
            change("turned round", { result: result === "approve" ? "deny" : "approve" }, [
              ...R,
              ...alone,
            ]),
          ]
        : []),
      ...(reason === "approval-denied"
        ? [change("for another reason", { reason: "expired" }, [...R, "CORE-E-9"])]
        : []),
      [
        "left out",
        [],
        kind === "result"
          ? E
          : [...(then ? R : cut.filter((c) => !named || c !== "CORE-R-2")), ...unfounded],
      ],
      [
        "written twice",
        [own, own],
        kind === "question"
          ? []
          : kind === "action"
            ? E
            : kind === "result"
              ? R
              : [...R, ...E, ...(then ? alone : [])],
      ],
      ...(kind === "question"
        ? ["not established", "not decided"].map((open) =>
            change(open, { result: open }, Over[next(drafts, index, own)?.result ?? ""] ?? []),
          )
        : []),
      ...(turnsDown ? [change("established", { result: "established" }, ["CORE-E-9"])] : []),
    ];
  }
  it.each(complete)("finds each single change to a complete record: %s", (_, drafts) => {
    drafts.forEach((own, index) => {
      for (const [what, by, clauses] of broken(drafts, index))
        expect(
          clausesOf(drafts.toSpliced(index, 1, ...by)).sort(),
          `${index + 1} ${own.kind} ${what}`,
        ).toEqual([...clauses].sort());
    });
  });
  it.each(complete)("finds when two linked entries change places: %s", (_, drafts) => {
    // Neighbours are independent when they are about two subjects, are of one kind, or are the end
    // of one action and the first question of the next.
    const ended = (kind: Draft["kind"]) => kind === "action" || kind === "result";
    for (let i = 1; i < drafts.length; i++) {
      const [a, b] = [drafts[i - 1], drafts[i]] as [Draft, Draft];
      // A result that names no action may belong to an earlier one, so its place says nothing.
      if (b.kind === "result" && !b.names?.length) continue;
      const linked =
        a.subject?.id === b.subject?.id &&
        a.kind !== b.kind &&
        !(b.kind === "question" && ended(a.kind));
      const found = clausesOf(drafts.toSpliced(i - 1, 2, b, a));
      expect(found.length > 0, `${i} ${a.kind}, ${b.kind}: ${found}`).toBe(linked);
    }
  });

  /** The record with a run for each evaluation: a question or outcome shares it up to the outcome. */
  const numbered = (drafts: readonly Draft[]) => {
    const done = new Map<unknown, number>();
    return drafts.map((e): Draft => {
      if (e.kind !== "question" && e.kind !== "outcome") return e;
      const own = done.get(e.subject?.id) ?? 0;
      if (e.kind === "outcome") done.set(e.subject?.id, own + 1);
      return { ...e, run: { gate: "outbound", id: `${e.subject?.id} ${own}` } };
    });
  };
  it.each([...complete, ...several])("finds each change to one run: %s", (_, drafts) => {
    const own = numbered(drafts);
    expect(problems(own)).toEqual([]);
    own.forEach((e, index) => {
      if (!e.run) return;
      const put = (run: CoreRecordEntry["run"]) => problems(own.toSpliced(index, 1, { ...e, run }));
      const at = `${index + 1} ${e.kind}`;
      expect(put(undefined), at).toContain(`${index + 1} C-1d run-missing`);
      // The decision after a no stands alone, so any new run will do.
      if (e.reason === "approval-denied")
        expect(put({ gate: "outbound", id: "x" }), at).toEqual([]);
      else expect(put({ gate: "outbound", id: "x" }), at).not.toEqual([]);
      const last = drafts.findIndex((d) => d.kind === "outcome");
      if (index > last) expect(put(own[last]?.run), at).toContain(`${index + 1} C-1d run-ended`);
    });
  });

  /** Whole evaluations with names of their own. */
  const refusedRun = held({
    ...refused,
    q1: { id: "x1" },
    hold: { names: ["x1"] },
    reply: { id: "approval-x", result: "deny" },
    go: denial(),
  });
  const approvedRun = held({
    q1: { id: "x1" },
    hold: { names: ["x1"] },
    reply: { id: "approval-x" },
    q2: { id: "x2" },
    go: { names: ["x2"] },
    action: { id: "act-x" },
    result: { names: ["act-x"] },
  });
  const heldRuns: [string, readonly Draft[]][] = [
    ["asked and refused", refusedRun],
    ["asked, approved and done", approvedRun],
  ];
  const runs: [string, readonly Draft[]][] = [...heldRuns, ["done without approval", plain("x")]];
  /** What one more whole evaluation of A breaks where it is put in: nothing between evaluations,
   * CORE-R-1 inside one, and CORE-E-4 too where it stops an action that was released. */
  function broughtIn(drafts: readonly Draft[], at: number, run: readonly Draft[]): string[] {
    const own = drafts.slice(0, at).filter((e) => e.subject?.id === "A");
    const last = own.at(-1);
    const count = (what: (e: Draft) => boolean) => own.filter(what).length;
    const waiting = count((e) => e.result === "go") > count((e) => e.kind === "action");
    if (waiting) return run.some((e) => e.kind === "reply") ? ["CORE-E-4", "CORE-R-1"] : [];
    if (last?.kind === "reply" && last.result === "approve") {
      const then = next(drafts, at, last);
      return then?.result === "go" ? ["CORE-R-1"] : [];
    }
    const then = last && next(drafts, at, last);
    if (last?.kind !== "question")
      return ["request", "reply"].includes(last?.kind ?? "") || last?.result === "ask-principal"
        ? [...(then?.reason === "approval-denied" ? ["CORE-E-9"] : []), "CORE-R-1"]
        : [];
    // The run takes over the questions asked so far, so what follows cannot rest on them.
    const closed = own.findLastIndex((e) => e.kind !== "question") + 1;
    const taken = own.slice(closed);
    const over = run[1]?.result === "go" && taken.some((q) => q.result !== "established");
    const later = drafts
      .slice(at, then && drafts.indexOf(then))
      .filter((e) => e.kind === "question" && e.subject?.id === "A");
    const left = then?.names?.length
      ? then.names.every((name) => later.some((q) => q.id === name))
      : later.some((q) => q.question === then?.question);
    return [...(over ? ["CORE-E-4"] : []), ...(left ? [] : ["CORE-R-1"])];
  }
  const everywhere = (drafts: readonly Draft[], see: (at: number) => void) => {
    for (let at = 0; at <= drafts.length; at++) see(at);
  };
  it.each([
    ...complete,
    ...several,
  ])("places one more whole evaluation anywhere: %s", (_, drafts) => {
    const other = { subject: { id: "C", digest: "sha-256:c" } };
    for (const [what, run] of runs)
      everywhere(drafts, (at) => {
        const place = `${what}, after ${at}`;
        const put = (block: readonly Draft[]) =>
          clausesOf(drafts.toSpliced(at, 0, ...block)).sort();
        expect(put(run), place).toEqual(broughtIn(drafts, at, run));
        // One about another subject never matters.
        expect(put(run.map((e) => ({ ...e, ...other }))), `${place}, about C`).toEqual([]);
      });
  });
  it.each(runs)("counts an evaluation that is repeated whole: %s", (_, run) => {
    const approved = run.some((e) => e.kind === "reply");
    expect(problems([...run, ...run])).toEqual(
      approved ? [`${run.length + 4} R-1 approval-used`] : [],
    );
  });
  it("finds the parts of one run in any other order", () => {
    const asked = inOrder("q1", "hold", "request", "reply");
    const released = inOrder("q2", "go");
    const done = inOrder("action", "result");
    const orders = [
      [released, asked, done],
      [released, done, asked],
      [asked, done, released],
      [done, asked, released],
      [done, released, asked],
    ].map((parts) => clausesOf(parts.flat()).sort());
    const both = ["CORE-E-4", "CORE-R-1"];
    expect(orders).toEqual([both, ["CORE-R-1"], both, both, both]);
  });

  it("accepts a question that an entry gives by naming its own earlier one", () => {
    expect(check(held({ request: { question: undefined, names: ["q1"] } })).findings).toEqual([]);
  });

  it("accepts a decision to act that led to no action, where an entry says so", () => {
    const none = { action: null, result: { result: "not taken", names: [] } };
    expect(check(held(none)).findings).toEqual([]);
    const both = ["6 R-1 action-missing", "6 E-4 result-missing"];
    expect(problems(held({ action: null, result: null }))).toEqual(both);
    // It ends one decision, and an action after it needs another.
    expect(problems([...held(none), ...held({ q1: null, ...{ hold: null } }).slice(-2)])).toEqual([
      "8 E-4 decision-missing",
      "9 R-1 result-unmatched",
    ]);
    const alone = entry("result", { result: "not taken" });
    expect(problems([alone])).toEqual(["1 R-1 result-unmatched"]);
    // Each decision has one such result at the most, and a hold has none.
    expect(problems([...held(none), alone])).toEqual(["8 R-1 result-unmatched"]);
    const stop = [question("s", failed), stopped(["s"])];
    expect(problems([...stop, alone])).toEqual([]);
    expect(problems([...stop, alone, alone])).toEqual(["4 R-1 result-unmatched"]);
    expect(problems([...inOrder("q1", "hold", "request"), alone])).toEqual([
      "2 R-1 hold-open",
      "4 R-1 result-unmatched",
    ]);
  });

  it("goes ahead only on a question whose reason says that it is settled (CORE-E-8)", () => {
    const over = (more: Partial<CoreRecordEntry>) =>
      check([
        question("q", { question: "recipient", ...more }),
        ...plain("1")
          .slice(1)
          .map((e) => (e.kind === "outcome" ? { ...e, names: ["q"] } : e)),
      ]);
    expect(over({ reason: "recipient-established" }).findings).toEqual([]);
    expect(over({ result: "does not arise", reason: "no-data" }).findings).toEqual([]);
    for (const [result, reason] of [
      ["established", "lookup-failed"],
      ["established", "no-data"],
      ["does not arise", "recipient-established"],
      ["does not arise", "urn:example:known-here"],
    ])
      expect(listed(over({ result, reason }))).toEqual(["2 E-4 question-open"]);
    // A profile can add a code, and nothing in the record says which group it belongs to.
    const added = over({ reason: "urn:example:known-here" });
    expect(added.findings).toEqual([]);
    expect(added.unjudged).toMatchObject([{ clause: "CORE-E-4", seq: 2 }]);
    expect(added.clauses["CORE-E-4"]).toBe("cannot-be-judged");
  });

  it("turns nothing down for the reason of a question that says it is settled (CORE-E-9)", () => {
    for (const result of ["established", "does not arise"])
      for (const names of [["q"], []])
        expect(
          problems([
            question("q", { question: "recipient", result, reason: "lookup-failed" }),
            decided("stop", names, { question: "recipient", reason: "lookup-failed" }),
          ]),
        ).toEqual(["2 E-9 reason-unfounded"]);
  });

  it("leaves out a statement only for a question that can be about one (CORE-E-2)", () => {
    const over = (name: string, more: Partial<CoreRecordEntry> = failed) =>
      check([question("q", { question: name, part: "S", ...more }), decided("admit", ["q"])]);
    for (const name of ["source", "terms", "fitness", "evidence"])
      expect(over(name).clauses["CORE-E-1"], name).toBe("holds");
    // One that says it is settled leaves nothing out, so its reason has to agree.
    const contradicted = { result: "established", reason: "lookup-failed" };
    expect(listed(over("source", contradicted))).toEqual(["2 E-1 question-open"]);
    for (const name of ["integrity", "authority"])
      expect(listed(over(name)), name).toEqual(["2 E-1 question-open"]);
    expect(over("Is it for us?")).toMatchObject({
      findings: [],
      clauses: { "CORE-E-1": "cannot-be-judged" },
    });
  });

  it("answers a message that fails its integrity question with a refusal only (CORE-E-9)", () => {
    const reply = (name: string, result: string, more: Partial<CoreRecordEntry> = {}) =>
      check([question("q", { question: name, ...failed, ...more }), stopped(["q"], { result })]);
    expect(reply("integrity", "refuse").findings).toEqual([]);
    expect(listed(reply("integrity", "ask-more"))).toEqual(["2 E-9 integrity-not-refused"]);
    expect(reply("fitness", "ask-more").findings).toEqual([]);
    // A question that was not decided did not fail.
    expect(reply("integrity", "indeterminate", { result: "not decided" }).findings).toEqual([]);
    expect(reply("Is it intact?", "ask-more")).toMatchObject({
      findings: [],
      clauses: { "CORE-E-9": "cannot-be-judged" },
    });
    // An entry that names the inbound gate is about a message, which is refused and not stopped.
    for (const [gate, result, expected] of [
      ["inbound-gate", "refuse", []],
      ["inbound-gate", "stop", ["2 E-9 integrity-not-refused"]],
      ["outbound-gate", "stop", []],
    ] as const) {
      const run = { gate, id: 1 };
      const integrity = question("q", { question: "integrity", ...failed, run });
      expect(problems([integrity, stopped(["q"], { result, run })])).toEqual(expected);
    }
    const run = { gate: "inbound-gate", id: 1 };
    expect(
      problems([
        question("q", { question: "integrity", ...failed, run }),
        decided("ask-principal", ["q"], { reason: "expired", run }),
      ]),
    ).toContain("2 E-9 integrity-not-refused");
  });

  it("needs a run for each question and outcome where Decision Semantics is claimed", () => {
    const entries = plain("1").map((e, index) => ({ ...e, position: index + 1 }));
    const record = { entries, integrity: { ok: true } };
    expect(checkCoreRecord(record).clauses["CORE-C-1d"]).toBe("not-exercised");
    expect(listed(checkCoreRecord(record, { decisionSemantics: true }))).toEqual([
      "1 C-1d run-missing",
      "2 C-1d run-missing",
    ]);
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
    return verifyBoth(kept.entries(), kept.head());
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

  /** What an effect writes: that it is intended, the decision, its start and how it came out. */
  const effect = (...steps: string[]) => {
    const about = {
      ...says,
      messageId: undefined,
      messageDigest: undefined,
      actionId: "urn:example:a1",
      actionDigest: "sha-256:a",
      digestBasis: "action-intent",
      check: "evidence",
    };
    const pass = { ...about, type: "gate-check", verdict: "pass" };
    const fail = { ...pass, verdict: "fail" };
    const decision = (outcome: string, check: object) => ({
      ...about,
      type: "gate-decision",
      outcome,
      checks: [digestOf(check as never)],
    });
    const all: Record<string, object> = {
      intended: { type: "activity", id: "urn:example:act", status: "intended" },
      check: pass,
      failed: fail,
      go: decision("go", pass),
      stop: decision("stop", fail),
      started: { ...about, type: "activity", id: "urn:example:act", status: "started" },
      ...Object.fromEntries(
        ["completed", "not-executed", "uncertain"].map((conclusion) => [
          conclusion,
          { ...about, type: "outcome", activity: "urn:example:act", conclusion },
        ]),
      ),
    };
    return listed(verify(steps.map((step) => all[step] as LedgerRecord)));
  };
  it.each<[string, string[], string[]]>([
    ["runs", ["intended", "check", "go", "started", "completed"], []],
    ["is refused by the other side", ["check", "go", "started", "not-executed"], []],
    ["is settled later", ["check", "go", "started", "uncertain", "completed"], []],
    [
      "is settled after two uncertain results",
      ["check", "go", "started", "uncertain", "uncertain", "completed"],
      [],
    ],
    [
      "is tried again after a new decision",
      ["check", "go", "started", "uncertain", "check", "go", "started", "completed"],
      [],
    ],
    [
      "is tried again without one",
      ["check", "go", "started", "uncertain", "started", "completed"],
      ["5 E-4 decision-missing", "6 R-1 result-unmatched"],
    ],
    ["is released and never starts", ["intended", "check", "go", "not-executed"], []],
    ["is stopped", ["intended", "failed", "stop", "not-executed"], []],
    [
      "starts without a decision",
      ["started", "completed"],
      ["1 E-4 decision-missing", "2 E-4 decision-missing", "2 R-1 result-unmatched"],
    ],
    [
      "never starts and nothing was decided",
      ["intended", "not-executed"],
      ["2 R-1 result-unmatched"],
    ],
    ["starts and has no result", ["check", "go", "started"], ["2 E-4 result-missing"]],
    [
      // Rows of older versions say no more than this, so the intention counts as the action.
      "is released and nothing follows",
      ["intended", "check", "go"],
      [
        "1 R-2 field-missing",
        "1 E-4 decision-missing",
        "3 R-1 action-missing",
        "3 E-4 result-missing",
      ],
    ],
  ])("reads the rows of an effect that %s", (_, steps, expected) => {
    expect(effect(...steps)).toEqual(expected);
  });

  it("lets a later result stand for an uncertain one only between an action and that result", () => {
    const [q, go, action, result] = plain("1") as [Draft, Draft, Draft, Draft];
    const early = { ...result, result: "uncertain", superseded: true };
    expect(problems([q, go, action, early, result])).toEqual([]);
    expect(problems([q, go, action, early, early, result])).toEqual([]);
    expect(problems([q, go, early, action, result])).toEqual(["3 R-1 result-unmatched"]);
    expect(problems([q, go, action, result, early])).toEqual(["5 R-1 result-unmatched"]);
    const other = { ...early, names: ["act-2"] };
    expect(problems([q, go, action, other, result])).toEqual(["4 R-1 result-unmatched"]);
    expect(problems([early, q, go, action, result])).toEqual([
      "1 E-4 decision-missing",
      "1 R-1 result-unmatched",
    ]);
    // A new attempt under the same identifier has its own result, and settles no earlier one.
    const next = [question("q-2"), decided("go", ["q-2"]), action];
    expect(problems([q, go, action, early, ...next, result])).toEqual([]);
    expect(problems([q, go, action, { ...early, names: [] }, ...next, result])).toEqual([]);
    expect(problems([q, go, action, ...next, result])).toEqual(["2 E-4 result-missing"]);
    // Without a later result it is the result of its action.
    expect(problems([q, go, action, early])).toEqual([]);
    expect(problems([q, go, action, early, ...plain("2").slice(0, 3)])).toEqual([
      "6 E-4 result-missing",
    ]);
  });

  it("takes the copy of a message for the message sent only where no row says it was sent", () => {
    const [copy, outcome] = ledger().slice(-2) as [LedgerRecord, LedgerRecord];
    const row = { ...says, id: message.messageId, check: "evidence" };
    const sent = { ...row, type: "activity", activityType: "message-release", status: "started" };
    const queued = { ...outcome, activity: message.messageId, conclusion: "queued" };
    const decided = ledger().slice(0, -2);
    const other = { ...copy, digest: "sha-256:another-form" };
    const go = decided.at(-1) as LedgerRecord;
    // The engine keeps the copy before it decides.
    const steps = [...decided.slice(0, -1), other, go, sent, queued] as LedgerRecord[];
    expect(verify(steps).findings).toEqual([]);
    expect(verify([...decided, other, outcome]).clauses["CORE-E-4"]).toBe("fails");
  });

  it("reads a record that an older version began, and what a newer one added to it", () => {
    const old = ledger();
    const { messageId: _, messageDigest: __, ...rest } = says;
    const later = { ...rest, messageId: "urn:example:m2", messageDigest: "sha-256:m2" };
    const row = { ...later, check: "limits-approval" };
    const begun = { activityType: "message-release", status: "started" };
    const pass = { ...row, type: "gate-check", verdict: "pass" };
    const added = [
      { ...row, type: "message-out", id: later.messageId, digest: "sha-256:another-form" },
      pass,
      { ...row, type: "gate-decision", outcome: "go", checks: [digestOf(pass as never)] },
      { ...row, type: "activity", id: later.messageId, ...begun },
      { ...row, type: "outcome", activity: later.messageId, conclusion: "queued" },
    ] as unknown as LedgerRecord[];
    expect(verify(added).findings).toEqual([]);
    expect(verify([...old, ...added]).findings).toEqual([]);
    const missing = verify([...old.filter(({ type }) => type !== "message-out"), ...added]);
    expect(missing.findings.map(({ problem }) => problem)).toContain("action-missing");
  });

  it("counts a message that an older version sent beside a later one with the same identifier", () => {
    const { messageId: id } = message;
    const second = { ...says, messageDigest: "sha-256:m2", check: "limits-approval" };
    const pass = { ...second, type: "gate-check", verdict: "pass" };
    const go = { ...second, type: "gate-decision", outcome: "go", checks: [digestOf(pass)] };
    const begun = { ...second, type: "activity", id, activityType: "message-release" };
    const done = { ...second, type: "outcome", activity: id, conclusion: "completed" };
    const later = [pass, go, { ...begun, status: "started" }, done] as LedgerRecord[];
    const old = ledger();
    const named = [...old.slice(0, -1), { ...old.at(-1), activity: id } as LedgerRecord];
    for (const first of [old, named])
      expect(verify([...first, ...later])).toMatchObject({
        findings: [],
        counts: { action: 2, result: 2 },
      });
    // Without a result the older row can be the copy of the later message, so it is no action.
    expect(listed(verify([...old.slice(0, -1), ...later]))).toEqual([
      "6 R-1 action-missing",
      "6 E-4 result-missing",
    ]);
    // The newer version keeps a copy of its own, which can have a digest of another form.
    const copy = { ...second, type: "message-out", id, digest: "sha-256:another-form" };
    expect(verify([...old, copy as LedgerRecord, ...later]).findings).toEqual([]);
    expect(listed(verify([...old.slice(0, -1), copy as LedgerRecord, ...later]))).toEqual([
      "6 E-4 result-missing",
    ]);
  });

  it("matches the rows of an activity by its subject too, and each attempt by itself", () => {
    const rows = (a: string) => {
      const about = {
        ...says,
        messageId: undefined,
        messageDigest: undefined,
        actionId: `urn:example:${a}`,
        actionDigest: `sha-256:${a}`,
        check: "evidence",
      };
      const pass = { ...about, type: "gate-check", verdict: "pass" };
      const row = (more: object) => ({ ...about, ...more }) as unknown as LedgerRecord;
      const outcome = (conclusion: string) => row({ type: "outcome", activity: "X", conclusion });
      return {
        intended: { type: "activity", id: "X", status: "intended" } as unknown as LedgerRecord,
        allowed: [
          pass as LedgerRecord,
          row({ type: "gate-decision", outcome: "go", checks: [digestOf(pass)] }),
        ],
        started: row({ type: "activity", id: "X", status: "started" }),
        completed: outcome("completed"),
        never: outcome("not-executed"),
        uncertain: outcome("uncertain"),
      };
    };
    const [a, b] = [rows("a"), rows("b")];
    const done = [a.intended, ...a.allowed, a.started, a.completed];
    expect(verify([...done, b.intended, ...b.allowed, b.never]).findings).toEqual([]);
    // The same action a second time: this time it never began.
    expect(verify([...done, a.intended, ...a.allowed, a.never]).findings).toEqual([]);
    expect(listed(verify([...done, ...b.allowed, a.never]))).toEqual([
      "7 R-1 action-missing",
      "7 E-4 result-missing",
      "8 R-1 result-unmatched",
    ]);
    // An uncertain outcome of one is not settled by the outcome of the other.
    const mixed = [...a.allowed, a.started, ...b.allowed, b.started, a.uncertain, b.completed];
    expect(verify(mixed)).toMatchObject({ findings: [], counts: { action: 2, result: 2 } });
  });

  it("matches two results of one message by the subject they are about", () => {
    const [copy, result] = ledger().slice(-2) as [LedgerRecord, LedgerRecord];
    const row = { ...result, activity: message.messageId };
    const started = {
      ...says,
      type: "activity",
      activityType: "message-release",
      id: message.messageId,
      status: "started",
      check: "evidence",
    };
    const extra = { ...row, conclusion: "uncertain", actionDigest: "sha-256:a" };
    const steps = [...ledger().slice(0, -2), copy, started, extra, row] as LedgerRecord[];
    expect(verify(steps)).toMatchObject({ findings: [], counts: { action: 1, result: 2 } });
    // Each result states its own fields, also one that a later result settles.
    const bare = { ...extra, reason: undefined };
    const partly = [...ledger().slice(0, -2), copy, started, bare, row] as LedgerRecord[];
    expect(listed(verify(partly))).toEqual(["9 R-2 field-missing"]);
  });

  describe("a run that waited for the record (CORE-OUT-9a)", () => {
    const gate = "outbound-gate";
    const check = (gateRun: number, name: string, reason: string, more: object = {}) =>
      ({
        ...says,
        type: "gate-check",
        gate,
        gateRun,
        check: name,
        verdict: "pass",
        reason,
        ...more,
      }) as LedgerRecord;
    const suspended = check(1, "mandate", "within-mandate");
    const own = [check(2, "mandate", "within-mandate"), check(2, "evidence", "evidence-complete")];
    const wait = {
      type: "record-wait",
      gate,
      gateRun: 2,
      suspendedRun: 1,
      failedAttempts: 1,
      waitedMs: 40,
    };
    const go = (...rests: LedgerRecord[]) =>
      ({
        ...says,
        type: "gate-decision",
        gate,
        gateRun: 2,
        outcome: "go",
        checks: rests.map((row) => digestOf(row as never)),
      }) as LedgerRecord;
    const sent = ledger().slice(-2);
    const waited = wait as unknown as LedgerRecord;

    it("has no outcome", () => {
      expect(verify([suspended, ...own, waited, go(...own), ...sent])).toMatchObject({
        findings: [],
        clauses: { "CORE-C-1d": "holds", "CORE-R-1": "holds" },
      });
      expect(listed(verify([suspended, ...own, go(...own), ...sent]))).toEqual([
        "1 R-1 outcome-missing",
      ]);
    });
    it("supports nothing in the new one, and does not go on", () => {
      expect(listed(verify([suspended, ...own, waited, go(suspended, ...own), ...sent]))).toEqual([
        "5 C-1d run-differs",
        "5 R-1 question-used",
      ]);
      const late = check(1, "recipient", "recipient-established");
      expect(listed(verify([suspended, ...own, waited, go(...own), ...sent, late]))).toEqual([
        "8 C-1d run-ended",
        "8 R-1 outcome-missing",
      ]);
    });
    it("has ended at the wait, which comes before the new outcome", () => {
      const late = check(1, "recipient", "recipient-established");
      const run = [go(...own), ...sent];
      expect(listed(verify([suspended, ...own, waited, late, ...run]))).toEqual([
        "5 C-1d run-ended",
      ]);
      // The new run had begun, so the wait was over.
      expect(listed(verify([suspended, ...own, late, waited, ...run]))).toEqual([
        "4 C-1d run-ended",
      ]);
      expect(listed(verify([suspended, ...own, ...run, waited]))).toEqual([
        "1 R-1 outcome-missing",
        "7 C-1d run-ended",
      ]);
      // A run with an outcome was not suspended.
      expect(
        listed(verify([...own, ...run, { ...waited, ...{ gateRun: 3, suspendedRun: 2 } }])),
      ).toEqual(["6 C-1d run-ended"]);
    });
    it.each(["suspendedRun", "failedAttempts", "waitedMs"])("is not known without %s", (field) => {
      const part = { ...waited, [field]: undefined };
      expect(listed(verify([suspended, ...own, part, go(...own), ...sent]))).toEqual([
        "1 R-1 outcome-missing",
      ]);
    });
    it("is about the same subject", () => {
      const other = check(1, "mandate", "within-mandate", { messageDigest: "sha-256:other" });
      expect(listed(verify([other, ...own, waited, go(...own), ...sent]))).toEqual([
        "1 R-1 outcome-missing",
      ]);
    });
  });

  it("takes a public request as settled where the configuration lists its code (CORE-E-1a)", () => {
    const clause = (configuration: string, more: object = {}) => {
      const reason = "unsigned-public-request";
      const row = {
        ...says,
        type: "gate-check",
        check: "integrity",
        configuration,
        reason,
        ...more,
      };
      const pass = { ...row, verdict: "pass" };
      const admit = { ...says, type: "gate-decision", configuration, outcome: "admit", reason };
      return verify([pass, { ...admit, checks: [digestOf(pass)] }] as LedgerRecord[]).clauses[
        "CORE-E-1"
      ];
    };
    const published = "https://answerableagents.org/ns/config/public-read";
    expect(clause(`${published}/0.2`)).toBe("holds");
    expect(clause(`${published}/0.2`, { check: "source" })).toBe("fails");
    expect(clause(`${published}/0.1`)).toBe("fails");
    expect(clause(CONFIG_PUBLIC)).toBe("fails");
    // This check does not know which registry another configuration pins.
    expect(clause("urn:example:configuration")).toBe("cannot-be-judged");
    // The code says nothing about the sender, and this name does not say that it is integrity.
    const unfamiliar = { check: "Is the sender trusted?" };
    expect(clause(`${published}/0.2`, unfamiliar)).toBe("cannot-be-judged");
    expect(clause(`${published}/0.1`, unfamiliar)).toBe("fails");
  });

  it("counts a message sent and an effect that have one name", () => {
    const { messageId: id } = message;
    const about = { ...says, messageId: undefined, messageDigest: undefined, check: "evidence" };
    const own = { ...about, actionId: id, actionDigest: "sha-256:a" };
    const pass = { ...own, type: "gate-check", verdict: "pass" };
    const added = [
      pass,
      { ...own, type: "gate-decision", outcome: "go", checks: [digestOf(pass as never)] },
      { ...own, type: "activity", activityType: "effect", id, status: "started" },
      { ...own, type: "outcome", activity: id, conclusion: "completed" },
    ] as LedgerRecord[];
    const { findings, counts } = verify([...ledger(), ...added]);
    expect(findings).toEqual([]);
    expect(counts).toMatchObject({ action: 2, result: 2 });
    // Neither result settles what the other left uncertain.
    const [sent, result] = ledger().slice(-2) as [LedgerRecord, LedgerRecord];
    const uncertain = { ...result, activity: id, conclusion: "uncertain" };
    const mixed = [...ledger().slice(0, -2), sent, uncertain, ...added] as LedgerRecord[];
    expect(verify(mixed)).toMatchObject({ findings: [], counts: { action: 2, result: 2 } });
  });

  it("reads the digest a person was asked about beside the message that is held", () => {
    const asked = { actionDigest: "sha-256:a" };
    expect(verify(ledger({ "approval-requested": asked, approval: asked })).findings).toEqual([]);
  });

  it("takes a check that passed as settled only with a reason to pass (CORE-E-8)", () => {
    const verdictOf = (reason: string | undefined) => {
      const row = { ...says, type: "gate-check", check: "recipient", verdict: "pass", reason };
      const checks = [digestOf(row as never)];
      const go = { ...says, type: "gate-decision", outcome: "go", checks };
      return listed(verify([row, go, ...ledger().slice(-2)] as LedgerRecord[]));
    };
    const registry = readFileSync(
      new URL("../vocab/answerable-registries.ttl", import.meta.url),
      "utf8",
    );
    const codes = registry
      .split("\n\n")
      .map((block) => [block, /skos:notation "([^"]+)"/.exec(block)?.[1]] as const)
      .filter(([block, code]) => code && block.includes("skos:inScheme <https://answerableagents"));
    const passes = codes.filter(([block]) => /skos:broader <[^>]*reason-codes\/pass>/.test(block));
    expect(passes).toHaveLength(13);
    const reasons = codes.filter(([block]) => block.includes("ns/reason-codes/"));
    expect(reasons.length).toBeGreaterThan(60);
    for (const own of reasons)
      expect(verdictOf(own[1]).includes("2 E-4 question-open"), own[1]).toBe(!passes.includes(own));
    expect(verdictOf(undefined)).toEqual(["1 R-2 field-missing", "2 E-4 question-open"]);
  });

  it.each([
    ["no-action", "holds"],
    ["no-claims", "holds"],
    ["no-principal", "holds"],
    ["no-data", "holds"],
    ["no-personal-data", "holds"],
    ["lookup-failed", "fails"],
    ["within-mandate", "fails"],
    [undefined, "fails"],
  ])("takes a question that does not arise as settled only where it says why: %s", (reason, is) => {
    const pass = { ...says, check: "recipient", verdict: "pass" };
    const row = { ...pass, type: "gate-check", verdict: "not-applicable", reason } as LedgerRecord;
    const other = { ...pass, type: "gate-check" } as LedgerRecord;
    for (const outcome of ["go", "admit"]) {
      const { clauses } = verify([
        row,
        other,
        {
          ...says,
          type: "gate-decision",
          outcome,
          checks: [row, other].map((own) => digestOf(own as never)),
        } as LedgerRecord,
        ...(outcome === "go" ? ledger().slice(-2) : []),
      ]);
      expect(clauses[outcome === "go" ? "CORE-E-4" : "CORE-E-1"]).toBe(is);
    }
  });

  it("reads which statement a check is about, so a message can be admitted without it", () => {
    const row = { ...says, type: "gate-check", check: "source" };
    const pass = { ...row, check: "integrity", verdict: "pass", reason: "intact" };
    const failed = { ...row, verdict: "fail", reason: "unknown-key" };
    const over = (question: object, outcome: string, reason: string) => {
      const checks = [pass, question].map((own) => digestOf(own as never));
      const decision = { ...says, type: "gate-decision", outcome, reason, checks };
      return listed(verify([pass, question, decision] as LedgerRecord[]));
    };
    const about = { ...failed, statementDigest: "sha-256:s" };
    expect(over(failed, "admit", "fit-for-use")).toEqual(["3 E-1 question-open"]);
    expect(over(about, "admit", "fit-for-use")).toEqual([]);
    // It can still hold the message up, and an action never goes ahead over it.
    expect(over(about, "refuse", "unknown-key")).toEqual([]);
    expect(over(about, "go", "within-mandate")).toContain("3 E-4 question-open");
    // Who a message is for, and what it is for, are about all of it.
    for (const [check, reason] of [
      ["integrity", "wrong-audience"],
      ["authority", "purpose-not-permitted"],
      [undefined, "purpose-not-permitted"],
    ])
      expect(over({ ...about, check, reason }, "admit", "fit-for-use")).toContain(
        "3 E-1 question-open",
      );
  });

  it("reads the gate run of each check and decision (CORE-C-1d)", () => {
    /** The held message, with the runs of its two checks and two decisions. */
    const inRuns = (...ids: number[]) => {
      const names = new Map<string, string>();
      return ledger().map((record) => {
        if (record.type !== "gate-check" && record.type !== "gate-decision") return record;
        const own = { ...record, gate: "outbound-gate", gateRun: ids.shift() } as LedgerRecord;
        if (record.type === "gate-check")
          names.set(digestOf(record as never), digestOf(own as never));
        const checks = (own as { checks?: string[] }).checks;
        return checks ? { ...own, checks: checks.map((name) => names.get(name) ?? name) } : own;
      });
    };
    expect(verify(ledger()).clauses["CORE-C-1d"]).toBe("not-exercised");
    expect(verify(inRuns(1, 1, 2, 2))).toMatchObject({
      findings: [],
      clauses: { "CORE-C-1d": "holds" },
    });
    expect(verify(inRuns(1, 1, 1, 1)).findings).toEqual([
      { clause: "CORE-C-1d", problem: "run-ended", seq: 5, type: "gate-check", detail: over },
      { clause: "CORE-C-1d", problem: "run-ended", seq: 6, type: "gate-decision", detail: over },
    ]);
  });
  const over = "outbound-gate run 1";

  it("says what each digest is of when a decision and a send give two", () => {
    const document = { digestBasis: "document", messageDigest: "sha-256:document" };
    const { findings } = verify(ledger({ "gate-check": document, "gate-decision": document }));
    expect(findings.find(({ problem }) => problem === "digest-differs")?.detail).toBe(
      "sha-256:document (document), taken sha-256:m (message-object)",
    );
  });

  it("reads what a message carries out only where its sending began", () => {
    const action = { actionId: "urn:example:a1", actionDigest: "sha-256:a" };
    const about = { messageId: undefined, messageDigest: undefined, digestBasis: "action-intent" };
    const gate = "outbound-gate";
    const release = { activityType: "message-release", id: "urn:example:send" };
    const row = (type: string, fields: object) => ({
      ...says,
      type,
      check: "limits-approval",
      ...fields,
    });
    const pass = row("gate-check", { ...about, ...action, gate, gateRun: 1, verdict: "pass" });
    const log = (sending: object, conclusion: string, question: object = {}, goes: object = {}) => {
      const asked = { ...pass, ...question };
      return verify([
        asked,
        row("gate-decision", {
          ...{ gate, gateRun: 1, outcome: "go", checks: [digestOf(asked as never)] },
          ...goes,
        }),
        row("activity", { ...release, ...action, ...sending }),
        row("outcome", { activity: release.id, conclusion }),
      ] as LedgerRecord[]).findings.map(({ seq, problem }) => `${seq} ${problem}`);
    };
    const apart = ["2 run-shared", "2 question-elsewhere"];
    const started = { status: "started" };
    expect(log(started, "completed")).toEqual([]);
    expect(log(started, "queued")).toEqual([]);
    expect(log({ status: "intended" }, "failed")).toEqual(apart);
    expect(log({ status: "intended" }, "not-executed")).toEqual(apart);
    // A run number without a gate says nothing clear about where the sending belongs.
    expect(log({ ...started, gateRun: 2 }, "queued")).toEqual(apart);
    // Runs whose numbers can't be read are no run numbers.
    expect(log(started, "queued", { gateRun: [1] }, { gateRun: [2] })).toEqual([
      "2 question-elsewhere",
    ]);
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
    expect(verifyBoth(entries, kept.head()).clauses["CORE-R-3"]).toBe("fails");
    expect(verifyBoth(kept.entries().slice(0, -1), kept.head()).clauses["CORE-R-3"]).toBe("fails");
  });
});

describe("a record after removal", () => {
  const checkSuffix = (drafts: Draft[], prunedThroughSeq = 7, first = 8) =>
    checkBoth({
      entries: drafts.map((draft, index) => ({ ...draft, position: first + index })),
      integrity: { ok: true, prunedThroughSeq },
    });
  const stop = [question("q1", failed), stopped(["q1"])];
  it("finds an action after a kept stop even though its result could belong to an older action", () => {
    const report = checkSuffix([
      ...plain("z", B),
      ...stop,
      entry("action", { id: "x" }),
      entry("result", { names: ["x"] }),
    ]);
    expect(listed(report)).toEqual(["14 E-4 decision-missing"]);
    expect(report.unjudged.map(({ seq, clause }) => [seq, clause])).toEqual([
      [15, "CORE-E-4"],
      [15, "CORE-R-1"],
    ]);
  });
  it("requires a new hold and reply after a kept outcome", () => {
    const report = checkSuffix([
      ...stop,
      entry("request"),
      entry("reply"),
      ...held({ q1: null, hold: null, request: null, reply: null }),
    ]);
    expect(listed(report)).toEqual([
      "10 R-1 request-unmatched",
      "11 R-1 reply-unmatched",
      "13 R-1 reply-missing",
    ]);
    expect(report.unjudged).toEqual([]);
  });
  it("allows for a missing question in a different run", () => {
    const run = (id: number) => ({ run: { gate: "outbound-gate", id } });
    const other = { subject: { id: "C", digest: "c" } };
    const report = checkSuffix([
      ...plain("a", run(20)),
      decided("go", ["nope"], { ...other, ...run(21), rule: undefined }),
      entry("action", other),
      entry("result", other),
    ]);
    expect(listed(report)).toEqual(["12 R-2 field-missing"]);
    expect(report.findings[0]?.detail).toBe("rule");
    expect(report.unjudged.map(({ clause }) => clause)).toEqual([
      "CORE-R-2",
      "CORE-R-1",
      "CORE-E-4",
    ]);
  });
  it("can only lose a question before the kept point, not between two outcomes", () => {
    const report = checkSuffix([...stop, stopped(["absent"], { question: "May it go ahead?" })]);
    expect(listed(report)).toEqual(["10 R-1 question-missing", "10 E-9 reason-unfounded"]);
    expect(report.unjudged).toEqual([]);
  });
  it.each([
    0, -1, 1.5, 7,
  ])("rejects a claimed prefix through %s when the first entry is 1", (through) => {
    const report = checkSuffix(
      [entry("action", { id: "x" }), entry("result", { names: ["x"] })],
      through,
      1,
    );
    expect(listed(report)).toEqual([
      "undefined R-3 not-intact",
      "1 E-4 decision-missing",
      "2 E-4 decision-missing",
      "2 R-1 result-unmatched",
    ]);
    expect(report.unjudged).toEqual([]);
  });
});
