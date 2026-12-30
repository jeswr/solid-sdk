// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.6
/**
 * Reads one agent's record on its own and checks it against Answerable Core section 7:
 * CORE-R-1 (what has an entry), CORE-R-2 (what an entry states), CORE-R-3 (later alteration is
 * detectable), the recording order of CORE-E-4, that nothing was admitted (CORE-E-1) or done
 * (CORE-E-4) over a question that was not established, and that what was turned down gives the
 * reason of one that was not (CORE-E-9). Where entries say which gate run they belong to, it also
 * checks CORE-C-1d of Answerable Decision Semantics. It trusts nothing outside the entries, except
 * the writer's own answer on whether the record was altered.
 *
 * `checkCoreRecord` takes a record in a form of its own, so another implementation can map its
 * record to it, whatever its entries are called and however it detects alteration.
 * `readReferenceRecord` is that mapping for this engine's ledger.
 *
 * These rules link entries.
 *
 * 1. Every entry names one subject, a message or an action, by identifier and digest together. Two
 *    entries belong together only when both are the same. An entry that names no whole subject is
 *    linked to nothing. So a decision about a message that rests on questions about an action is
 *    reported, and so are two digests of one message in two forms. Rule 11 is the only exception.
 * 2. An evaluation is the questions about one subject up to its outcome. Where entries say their
 *    gate run, it is the questions about one subject in one run, and evaluations can overlap. In a
 *    record without runs it is all the questions about the subject, so two that overlap count as
 *    one. The answer to a hold also ends one, so nothing asked before a yes, a no or a timeout
 *    supports what follows. An outcome names questions of its own evaluation, or states one of
 *    them, and covers all.
 * 3. `go` and `admit` need every question of the evaluation to be established, however the outcome
 *    refers to them (CORE-E-1, CORE-E-4, CORE-E-8). One that says it is settled and gives a reason
 *    of another group than section 9 gives it is not. A message can be admitted without one of its
 *    statements (CORE-E-2), so a question about source, terms, fitness or evidence that says it is
 *    about one statement does not stop `admit`. The record cannot show whether the message could do
 *    without that statement. Any other question is about the whole message.
 * 4. After a no, timeout, principal stop or offer withdrawal, the closing decision stands alone (CORE-C-7).
 *    An action needs a `go` that no later outcome of another kind has replaced.
 * 5. Each question, request, answer, action and result is used once, and an approval is used once
 *    in the whole record (CORE-E-7).
 * 6. A decision to act is followed by its action and the result, or by a result that says it was
 *    not taken. After a decision not to act there can be one such result too.
 * 7. A result belongs to the action it names. One that names none belongs to an action that no
 *    result names. The name of an action is never the name of a question.
 * 8. An outcome that turns something down gives the reason of a question of its evaluation that was
 *    not established (CORE-E-9). Only the decision of rule 4, after a no or a timeout, needs none.
 *    One that says it is settled gives none. After a failed integrity question the outcome is
 *    `refuse`. Where no entry says that the gate is `inbound-gate`, `stop` will do.
 * 9. A run is one evaluation of one subject by one gate (CORE-C-1d). It ends with its decision, and
 *    nothing after that has its identifier. An outcome names questions of its own run only. Once
 *    one question or outcome in a record has a run, each of them needs one, and with
 *    `decisionSemantics` they always do. A wait for the record ends the run it suspends, which then
 *    has no outcome, if the run that replaces it comes to its outcome after the wait (CORE-OUT-9a).
 * 10. Where an entry says too little to judge a clause, the entry is in `unjudged` and the clause
 *    `cannot-be-judged`: a question under a name this check does not know, a reason in no group it
 *    knows, or `unsigned-public-request` under a configuration whose registry it does not know.
 * 11. A decision to send a message can rest on questions about the action that the message carries
 *    out, when the entry for the action taken names both (CORE-R-2). In a correct record, three
 *    findings about such a `go` are then no fault: that it rests on those questions, that its run
 *    has two subjects, and that the hold of the action has no final outcome of its own. They are
 *    taken back together or not at all. The entries that count are those of the run that the `go`
 *    ended (without run numbers, the `go` and what it rests on), the entry for the action taken,
 *    and each such hold with what it rests on, its request and its reply. None of them may have
 *    another finding, except that the result is missing. Each question and outcome has to give the
 *    gate of the `go`, which is not the `inbound-gate`, and its run where the record has runs. The
 *    other entries give nothing or the same. The only subjects are the message and the action. The
 *    reply to a hold is a yes, with an approval that was not used before. It comes before the
 *    first entry that the `go` rests on. A record with a fault in one of these places gets every
 *    finding, as if the entry for the action taken had not named the action.
 *
 * An entry has no field that says whether its subject is a message or an action, so after a no it
 * accepts `refuse` for an action and `stop` for a message.
 *
 * It cannot show that a question was taken up and never recorded (CORE-R-4). It reports what
 * the entries themselves contradict or leave out.
 */
import { digestOf } from "../core/canonical.js";
import { CORE_REASON_CODES, REASON_CODES } from "../core/types.js";
import { NOT_APPLICABLE, PASS_CODE } from "../gates/common.js";
import { closesHold } from "../gates/ruled-out.js";
import { CONFIGURATION_NONE_SELECTED, CONFIGURATIONS } from "../profile/configurations.js";
import { type LedgerEntry, type LedgerHead, verifyLedgerAtHead } from "../store/ledger.js";

export const RECORD_CLAUSES = [
  "CORE-R-1",
  "CORE-R-2",
  "CORE-R-3",
  "CORE-E-1",
  "CORE-E-4",
  "CORE-E-9",
  "CORE-C-1d",
] as const;
export type RecordClause = (typeof RECORD_CLAUSES)[number];

export type RecordProblem =
  /** CORE-R-1: an outcome names a question entry the record does not hold before it. */
  | "question-missing"
  /** CORE-R-1: an outcome names a question that is already used, by it or by an earlier outcome. */
  | "question-used"
  /** CORE-R-1: an outcome names a question about another subject. */
  | "question-elsewhere"
  /** CORE-R-1: an outcome names a question of an evaluation that had already ended. */
  | "question-stale"
  /** CORE-R-1: an outcome names no question, and none of its evaluation asks what it states. */
  | "outcome-without-question"
  /** CORE-R-1: a question was recorded and no outcome rests on it. */
  | "outcome-missing"
  /** CORE-R-1: a hold has no request to a person after it. */
  | "request-missing"
  /** CORE-R-1: a held subject was decided with no answer and no timeout, or an outcome claims an
   * approval that is not its own. */
  | "reply-missing"
  /** CORE-R-1: the decision after a no or a timeout is not the one that has to follow it. */
  | "denial-not-followed"
  /** CORE-R-1: an answer has the identifier of one that is already used. */
  | "approval-used"
  /** CORE-R-1: a hold never came to an answered or timed out end and a final outcome (CORE-E-14). */
  | "hold-open"
  /** CORE-R-1: a request to a person belongs to no hold in the record. */
  | "request-unmatched"
  /** CORE-R-1: a reply belongs to no request in the record. */
  | "reply-unmatched"
  /** CORE-R-1: an action was released and no entry after that says it was taken. */
  | "action-missing"
  /** CORE-R-1: the entry with the identifier of the action released gives another digest. */
  | "digest-differs"
  /** CORE-R-1: a result belongs to no action in the record. */
  | "result-unmatched"
  /** CORE-R-2: the entry lacks one of the fields the clause lists. */
  | "field-missing"
  /** CORE-R-2: the digest is a placeholder that identifies no message or action. */
  | "subject-placeholder"
  /** CORE-R-2: the entry says that no configuration was in force. */
  | "configuration-none"
  /** CORE-R-3: the record was altered or cut off, or alteration would not be detected. */
  | "not-intact"
  /** CORE-E-1 for `admit`, CORE-E-4 for `go`: a question of the evaluation was not established. */
  | "question-open"
  /** CORE-E-9: no question that was not established gives the reason for turning this down. */
  | "reason-unfounded"
  /** CORE-E-9: a message that failed its integrity question was answered with more than a no. */
  | "integrity-not-refused"
  /** CORE-C-1d: a question or an outcome has the identifier of a run that had already ended. */
  | "run-ended"
  /** CORE-C-1d: a question or an outcome has the identifier of a run about another subject. */
  | "run-shared"
  /** CORE-C-1d: an outcome names a question of another run. */
  | "run-differs"
  /** CORE-C-1d: a question or an outcome has no run, and other entries have one. */
  | "run-missing"
  /** CORE-E-4: an action was taken and no decision before it allowed it. */
  | "decision-missing"
  /** CORE-E-4: nothing after the decision records how the action came out. */
  | "result-missing";

export interface RecordFinding {
  readonly clause: RecordClause;
  readonly problem: RecordProblem;
  /** The entry the finding is about; absent for the chain as a whole. */
  readonly seq?: number;
  /** The entry's record type. */
  readonly type?: string;
  readonly detail: string;
}

/** An entry that does not carry what is needed to judge a clause. It is no finding. */
export type UnjudgedEntry = Omit<RecordFinding, "problem">;

/** A clause about something the record has no entry for is `not-exercised`. One that nothing breaks,
 * and that an entry says too little about, is `cannot-be-judged`. */
export type ClauseResult = "holds" | "fails" | "cannot-be-judged" | "not-exercised";

export interface RecordReport {
  /** Entries of each kind CORE-R-1 names. */
  readonly counts: Readonly<Record<EntryKind, number>>;
  readonly findings: readonly RecordFinding[];
  readonly unjudged: readonly UnjudgedEntry[];
  readonly clauses: Readonly<Record<RecordClause, ClauseResult>>;
}

/** The kinds of entry CORE-R-1 requires. */
const ENTRY_KINDS = ["question", "outcome", "request", "reply", "action", "result"] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];

export interface CoreRecordEntry {
  readonly position: number;
  /** A `wait` comes before the outcome of the run that replaces the suspended one. */
  readonly kind: EntryKind | "wait";
  /** The writer's own name for this type of entry. */
  readonly label: string;
  /** What other entries name this one by. For a reply, the identifier of the approval:
   * a reply without one cannot be compared with another. */
  readonly id?: string;
  readonly time?: string;
  /** The message or action the entry is about. An entry that gives two names neither. `of` says
   * what the digest is of, for a writer that takes more than one digest of a thing. */
  readonly subject?: { readonly id?: string; readonly digest?: string; readonly of?: string };
  /** For an action taken by sending a message, which is then the subject, the action that the
   * message carries out (CORE-R-2). Only an entry that says that the sending began gives it. */
  readonly carriesOut?: { readonly id: string; readonly digest: string };
  /** Set when the digest stands in for one the writer did not have. */
  readonly placeholder?: string;
  /** For a question about one statement of the message, what identifies that statement. It counts
   * only for the questions that can be about one: `source`, `terms`, `fitness` and `evidence`. */
  readonly part?: string;
  /** The question. `integrity`, `source`, `authority`, `terms` and `fitness` for a message and
   * `mandate`, `recipient`, `disclosure`, `data-terms`, `limits-approval` and `evidence` for an
   * action are known here. With any other name some clauses cannot be judged. */
  readonly question?: string;
  /** For a question, `established`, `does not arise` (CORE-E-8), `not established` or
   * `not decided`. The first two need a reason of the group that section 9 gives them.
   * For a reply, `approve`, `deny`, or `timeout` for the entry that says nobody answered in the
   * time allowed. For an outcome, one that Core names. For a result, `not taken` where a decision to
   * act led to no action. It then names none. */
  readonly result?: string;
  readonly reason?: string;
  readonly rule?: string;
  readonly configuration?: string;
  /** The entry says that no configuration was in force. */
  readonly noConfiguration?: boolean;
  /** The question entries an entry rests on, or the action entry a result belongs to. A name adds
   * to the subject and never replaces it. */
  readonly names?: readonly string[];
  /** For a question or an outcome, the run that gave it. Its identifier is unique for its gate.
   * A record gives it for all of them or for none. */
  readonly run?: Run;
  /** The gate that wrote it, also when it gives no number of its run. */
  readonly gate?: string;
  /** The entry gives the number of a run and not the gate that it belongs to. */
  readonly runWithoutGate?: boolean;
  /** For a reply, that the record says earlier that this approval was used. */
  readonly usedBefore?: boolean;
  /** For a result, that a later one about the same attempt says how the action came out. */
  readonly superseded?: boolean;
  /** A signature submitted after the question had already been answered. */
  readonly late?: boolean;
  /** For a wait, what CORE-OUT-9a lists: the run that was suspended while the record could not be
   * written, how many attempts failed and how long it took. Its `run` is the one that replaces it.
   * Without all of these it accounts for no run. */
  readonly wait?: {
    readonly suspended?: Run;
    readonly failedAttempts?: number;
    readonly milliseconds?: number;
  };
}
interface Run {
  readonly gate: string;
  readonly id: string | number;
}
export interface CoreRecord {
  /** In the order they were written. */
  readonly entries: readonly CoreRecordEntry[];
  /** What the writer's means of detecting alteration says. A record with none is not `ok`. */
  /** The verified chain may start just after a kept point. */
  readonly integrity: {
    readonly ok: boolean;
    readonly problem?: string;
    readonly prunedThroughSeq?: number;
  };
}

/** The record types the reference engine writes for each kind. */
const kindOf = new Map<string, EntryKind>([
  ["gate-check", "question"],
  ["gate-decision", "outcome"],
  ["approval-requested", "request"],
  ["trust-requested", "request"],
  ["configuration-approval-requested", "request"],
  ["approval", "reply"],
  ["organisation-approval", "reply"],
  ["message-out", "action"],
  ["activity", "action"],
  ["outcome", "result"],
]);
/** Why a question does not arise (CORE-E-8, section 9). */
const DOES_NOT_ARISE = new Set<unknown>(Object.values(NOT_APPLICABLE));
/** The reasons of a question that is established: the Pass group of section 9. */
const PASSES = new Set<unknown>([
  ...Object.values(PASS_CODE),
  "approval-given",
  "established-earlier",
]);
/** The codes whose group is known here. A profile can add others (CORE-X-2). */
const KNOWN_CODES = new Set<unknown>([
  ...CORE_REASON_CODES,
  ...REASON_CODES,
  ...PASSES,
  ...DOES_NOT_ARISE,
]);
/** Section 9 puts this code in the Pass group of a later registry, which `public-read/0.2` pins.
 * No configuration published before that lists it. */
const PUBLIC_REQUEST = "unsigned-public-request";
const CONFIGURATION = "https://answerableagents.org/ns/config/";
const LISTS_PUBLIC_REQUEST = `${CONFIGURATION}public-read/0.2`;
const EARLIER_CONFIGURATIONS = new Set<unknown>([
  ...Object.keys(CONFIGURATIONS),
  `${CONFIGURATION}public-read/0.1`,
  `${CONFIGURATION}public-read-mortgage/0.1`,
]);

const ESTABLISHED = "established";
const NOT_ARISING = "does not arise";
const INTEGRITY = "integrity";
/** The questions this check knows. */
const QUESTIONS = new Set<unknown>(Object.keys(PASS_CODE));
/** Those that can be about one statement of a message, which can then be left out (CORE-E-2).
 * The integrity of a message, its audience and its purpose are always about the whole message. */
const ABOUT_A_STATEMENT = new Set<unknown>(["source", "terms", "fitness", "evidence"]);
/** How an entry says that a question was not established, rather than not decided. */
const FAILED = new Set<unknown>(["fail", "not established"]);

/** What a question entry shows. `contradicted` is one that says it is settled and gives a reason
 * that says otherwise: nothing goes ahead on it, and it is no ground to turn anything down. */
type Standing = "settled" | "open" | "contradicted" | "unknown";
function standingOf({ question, result, reason, configuration }: CoreRecordEntry): Standing {
  if (result !== ESTABLISHED && result !== NOT_ARISING) return "open";
  // No profile adds a reason why a question does not arise.
  if (result === NOT_ARISING) return DOES_NOT_ARISE.has(reason) ? "settled" : "contradicted";
  if (PASSES.has(reason)) return "settled";
  if (reason === PUBLIC_REQUEST) {
    if (question !== INTEGRITY && QUESTIONS.has(question)) return "contradicted";
    if (EARLIER_CONFIGURATIONS.has(configuration)) return "contradicted";
    return question === INTEGRITY && configuration === LISTS_PUBLIC_REQUEST ? "settled" : "unknown";
  }
  return reason === undefined || KNOWN_CODES.has(reason) ? "contradicted" : "unknown";
}
const PLACEHOLDERS = new Set(["observation", "attempt"]);

const textOf = (record: LedgerEntry["record"], name: string) => {
  const value = record[name];
  return typeof value === "string" && value ? value : undefined;
};
/** What a row is about. One that gives two subjects names neither. */
function subjectsOf(record: LedgerEntry["record"]) {
  const text = (name: string) => textOf(record, name);
  const basis = text("digestBasis");
  // The digest of the action a person was asked about, beside the message that is held for it.
  const beside = text("messageId") && text("messageDigest") && !text("actionId");
  // A message release also names the action it carries out. Its basis identifies the subject.
  const sent = record.type === "activity" && record.activityType === "message-release";
  const aboutAction = sent && basis === "action-intent";
  return [
    ...(record.type === "message-out"
      ? [{ id: text("id"), digest: text("digest"), of: "message-object" }]
      : []),
    ...(aboutAction ? [] : [{ id: text("messageId"), digest: text("messageDigest"), of: basis }]),
    ...(sent && !aboutAction && text("messageId")
      ? []
      : [{ id: text("actionId"), digest: beside ? undefined : text("actionDigest"), of: basis }]),
  ].filter(({ id, digest }) => id || digest);
}

/** What the rows of the activities say together. */
interface Activities {
  /** Rows that another one says more about, so they are not entries that CORE-R-1 names. */
  readonly repeated: ReadonlySet<LedgerEntry>;
  /** The uncertain outcomes that a later one about the same attempt settles. */
  readonly settled: ReadonlySet<LedgerEntry>;
  /** The outcomes that say that an activity which never began did not run. */
  readonly neverRan: ReadonlySet<LedgerEntry>;
  /** The replies with an approval that an earlier row says was used. */
  readonly usedBefore: ReadonlySet<LedgerEntry>;
}
/**
 * Goes through the attempts at each activity. Rows are about one attempt when they give the same
 * activity and the same subject. An attempt starts with the row that says so and ends with an
 * outcome that is not uncertain, so the next row belongs to another one.
 *
 * Two rows only repeat another: the copy of a message kept before it is decided on, where a later
 * row says that this message was sent, and an activity that was intended, where a later row says
 * that it began or never ran. An older record has no row for the start, and its copy or intention
 * counts as the action.
 */
function activitiesOf(entries: readonly LedgerEntry[]): Activities {
  const repeated = new Set<LedgerEntry>();
  const settled = new Set<LedgerEntry>();
  const neverRan = new Set<LedgerEntry>();
  const usedBefore = new Set<LedgerEntry>();
  const consumed = new Set<unknown>();
  const attempts = new Map<string, { started: boolean; uncertain?: LedgerEntry }>();
  /** The copies and intentions that no later row has been matched with. */
  let copies: LedgerEntry[] = [];
  let intended: LedgerEntry[] = [];
  for (const entry of entries) {
    const { type, id, activity, activityType, status, conclusion } = entry.record;
    if (type === "approval-consumed") consumed.add(id);
    if (kindOf.get(type) === "reply" && consumed.has(id)) usedBefore.add(entry);
    if (type === "message-out") copies.push(entry);
    if (type === "activity" && status === "intended") intended.push(entry);
    const starts = type === "activity" && status === "started";
    if (!starts && type !== "outcome") continue;
    const own = starts ? id : activity;
    const subjects = JSON.stringify(subjectsOf(entry.record).map((s) => [s.id, s.digest]));
    const key = JSON.stringify([own, subjects]);
    const attempt = starts ? { started: true } : (attempts.get(key) ?? { started: false });
    const final = !starts && conclusion !== "uncertain";
    const none = final && !attempt.started && conclusion === "not-executed";
    if (none) neverRan.add(entry);
    if (attempt.uncertain) settled.add(attempt.uncertain);
    if (final) attempts.delete(key);
    else attempts.set(key, { ...attempt, uncertain: starts ? undefined : entry });
    // The first row about an attempt is the one that its copy and its intention are matched with.
    if (attempt.started && !starts) continue;
    if (starts || final) {
      // Older rows do not say what the intended activity is about.
      const same = ({ record }: LedgerEntry) => {
        const about = subjectsOf(record).map((s) => [s.id, s.digest]);
        return record.id === own && (!about.length || JSON.stringify(about) === subjects);
      };
      if (starts || none) for (const row of intended.filter(same)) repeated.add(row);
      intended = intended.filter((row) => !same(row));
    }
    const { messageId, messageDigest } = entry.record;
    const sending = starts
      ? activityType === "message-release" && (messageId ?? own) === own
      : !none && (own ?? messageId) === messageId;
    if (!sending) continue;
    // The copy can have a digest of another form. Then it is the last one of that message.
    const ofMessage = copies.filter(({ record }) => record.id === (messageId ?? own));
    const exact = ofMessage.filter(({ record }) => record.digest === messageDigest);
    const matched = new Set(exact.length ? exact : ofMessage.slice(-1));
    if (starts) for (const row of matched) repeated.add(row);
    copies = copies.filter((row) => !matched.has(row));
  }
  return { repeated, settled, neverRan, usedBefore };
}

function runIn(record: LedgerEntry["record"], field: string): Run | undefined {
  const gate = textOf(record, "gate");
  const id = record[field];
  return gate && (typeof id === "string" || typeof id === "number") ? { gate, id } : undefined;
}
const runKey = ({ gate, id }: Run) => JSON.stringify([gate, id]);

/** The row about a wait for the record (CORE-OUT-9a). */
function readWait({ record, seq, at }: LedgerEntry): CoreRecordEntry {
  const suspended = runIn(record, "suspendedRun");
  const run = runIn(record, "gateRun");
  const number = (name: string) => (typeof record[name] === "number" ? record[name] : undefined);
  return {
    position: seq,
    kind: "wait",
    label: record.type,
    time: textOf(record, "at") ?? at,
    ...(run ? { run } : {}),
    wait: {
      ...(suspended ? { suspended } : {}),
      failedAttempts: number("failedAttempts"),
      milliseconds: number("waitedMs"),
    },
  };
}

/** The verdicts that say a question is settled. The others stay as they are written. */
const SETTLED = new Map<unknown, string>([
  ["pass", ESTABLISHED],
  ["not-applicable", NOT_ARISING],
]);

function readEntry(entry: LedgerEntry, activities: Activities): CoreRecordEntry | undefined {
  const { record, seq, at } = entry;
  if (record.type === "record-wait") return readWait(entry);
  const kind = kindOf.get(record.type);
  if (!kind || activities.repeated.has(entry)) return undefined;
  if (record.type === "configuration-approval-requested" && !record.messageDigest) return undefined;
  const text = (name: string) => textOf(record, name);
  const neverRan = activities.neverRan.has(entry);
  const basis = text("digestBasis");
  const subjects = subjectsOf(record);
  const names = kind === "outcome" && Array.isArray(record.checks) ? record.checks.map(String) : [];
  const activity = text("activity");
  const run = runIn(record, "gateRun");
  const action = { id: text("actionId"), digest: text("actionDigest") };
  const sending = record.type === "message-out" || record.status === "started";
  return {
    position: seq,
    kind,
    label: record.type,
    ...(record.type === "approval" && record.late === true ? { late: true } : {}),
    id: kind === "question" ? digestOf(record) : text("id"),
    time: text("at") ?? text("startedAt") ?? at,
    ...(subjects.length === 1 ? { subject: subjects[0] } : {}),
    ...(kind === "action" && sending && action.id && action.digest && subjects[0]?.id !== action.id
      ? { carriesOut: { id: action.id, digest: action.digest } }
      : {}),
    ...(basis && PLACEHOLDERS.has(basis) ? { placeholder: basis } : {}),
    ...(kind === "question" && text("statementDigest") ? { part: text("statementDigest") } : {}),
    question: text("check"),
    ...(activities.settled.has(entry) ? { superseded: true } : {}),
    result: neverRan
      ? NOT_TAKEN
      : (SETTLED.get(record.verdict) ??
        text("verdict") ??
        text("outcome") ??
        text("decision") ??
        text("conclusion") ??
        text("status")),
    reason: text("reason"),
    rule: text("rule"),
    configuration: text("configuration"),
    noConfiguration: record.configuration === CONFIGURATION_NONE_SELECTED,
    names: kind !== "result" ? names : activity && !neverRan ? [activity] : [],
    ...(run ? { run } : {}),
    ...(text("gate") ? { gate: text("gate") } : {}),
    ...(!run && record.gateRun !== undefined ? { runWithoutGate: true } : {}),
    ...(activities.usedBefore.has(entry) ? { usedBefore: true } : {}),
  };
}

/** What identifies a subject: its identifier and its digest, never one alone. */
const keyOf = ({ subject }: Pick<CoreRecordEntry, "subject">) =>
  subject?.id && subject.digest ? JSON.stringify([subject.id, subject.digest]) : undefined;
/** What ends a hold: the answer, or the entry that says none came in time. */
const ANSWERS = new Set(["approve", "deny", "timeout"]);
/** What the decision after a no or a timeout says, for an action and for a message. */
const DENIED = new Set(["stop", "refuse"]);
/** The result of a decision to act that led to no action. */
const NOT_TAKEN = "not taken";
/** The outcomes that let a subject through, and the hold. Any other turns it down. */
const LETS_THROUGH = new Set(["go", "admit"]);
const HOLD = "ask-principal";
/** What rule 11 expects at the hold of an action, and may find at a decision to send. */
const HOLD_OPEN = ["hold-open"] as const;
const RESULT_MISSING = ["result-missing"] as const;
const INBOUND = "inbound-gate";
/** The gate of an entry, where it names one and not two. */
const gateOf = ({ gate, run }: CoreRecordEntry) =>
  gate && run && gate !== run.gate ? undefined : (gate ?? run?.gate);
const runName = ({ run }: CoreRecordEntry) => (run ? `${run.gate} run ${run.id}` : "no run");
const nameOf = ({ subject }: CoreRecordEntry) => subject?.id ?? subject?.digest ?? "no subject";
const digestIn = ({ subject }: CoreRecordEntry) =>
  `${subject?.digest}${subject?.of ? ` (${subject.of})` : ""}`;

/** The run of an entry. Entries without one have the same: they are told apart by subject alone. */
const runOf = ({ run }: CoreRecordEntry) => (run ? runKey(run) : "");

/** What the record holds so far about one subject. */
interface About {
  /** A kept outcome supersedes an earlier hold. */
  hasOutcome?: boolean;
  /** A timeout or withdrawal ended the question most recently put to this subject. */
  endedWithoutAnswer?: boolean;
  /** Only a non-go outcome cancels unused permissions from the removed prefix. */
  cancelledPermissions?: boolean;
  /** The hold that waits for a person (CORE-E-14). */
  hold?: { entry: CoreRecordEntry; request?: CoreRecordEntry; reply?: CoreRecordEntry };
  /** The questions of each evaluation under way, by its run. */
  readonly evaluations: Map<string, CoreRecordEntry[]>;
  /** Each decision to act, with the entry for the action and the one for its result. */
  readonly released: Release[];
  readonly results: CoreRecordEntry[];
  /** The outcomes that turned it down and that no result says more about. */
  turnedDown: number;
}
interface OwnRun {
  subject?: string;
  /** All its questions and outcomes. */
  entries?: readonly CoreRecordEntry[];
  /** The outcome that ended it. */
  outcome?: CoreRecordEntry;
  first?: CoreRecordEntry;
  last?: CoreRecordEntry;
  ended?: boolean;
  /** The suspended run that this one replaces. */
  replaces?: string;
}
interface Release {
  readonly go: CoreRecordEntry;
  /** An entry says that no action came of it. */
  notTaken?: boolean;
  /** A later outcome that is not `go` came before the action, so the action may not be taken. */
  withdrawn?: boolean;
  action?: CoreRecordEntry;
  result?: CoreRecordEntry;
}

/** Maps this engine's ledger. Its other record types are not entries that CORE-R-1 names. */
export function readReferenceRecord(
  entries: readonly LedgerEntry[],
  head: LedgerHead | undefined,
): CoreRecord {
  const activities = activitiesOf(entries);
  return {
    entries: entries.flatMap((entry) => readEntry(entry, activities) ?? []),
    integrity: verifyLedgerAtHead(entries, head),
  };
}

export const verifyCoreRecord = (
  entries: readonly LedgerEntry[],
  head: LedgerHead | undefined,
  options?: RecordCheckOptions,
): RecordReport => checkCoreRecord(readReferenceRecord(entries, head), options);

export interface RecordCheckOptions {
  /** The writer claims Answerable Decision Semantics, so every question and outcome needs a run. */
  readonly decisionSemantics?: boolean;
}

export function checkCoreRecord(
  { entries: record, integrity }: CoreRecord,
  { decisionSemantics = false }: RecordCheckOptions = {},
): RecordReport {
  const findings: RecordFinding[] = [];
  const unjudged: UnjudgedEntry[] = [];
  // For rule 11: the findings of each entry, what each outcome rests on, the questions whose
  // evaluation had ended by then, and the holds without an outcome.
  const found = new Map<CoreRecordEntry, RecordFinding[]>();
  const rested = new Map<CoreRecordEntry, readonly CoreRecordEntry[]>();
  const stale = new Set<CoreRecordEntry>();
  const open: NonNullable<About["hold"]>[] = [];
  const unsure = (clause: RecordClause, detail: string, entry: CoreRecordEntry) =>
    unjudged.push({ clause, seq: entry.position, type: entry.label, detail });
  const { prunedThroughSeq: through } = integrity;
  const invalidPrefix =
    through !== undefined &&
    (!Number.isInteger(through) ||
      through <= 0 ||
      record.some(({ position }) => !(position > through)));
  const pruned = integrity.ok && through !== undefined && !invalidPrefix;
  const find = (
    clause: RecordClause,
    problem: RecordProblem,
    detail: string,
    entry?: CoreRecordEntry,
  ) => {
    const finding = {
      clause,
      problem,
      ...(entry ? { seq: entry.position, type: entry.label } : {}),
      detail,
    };
    findings.push(finding);
    if (entry) found.set(entry, [...(found.get(entry) ?? []), finding]);
  };

  if (!integrity.ok || invalidPrefix)
    find(
      "CORE-R-3",
      "not-intact",
      integrity.problem ??
        (invalidPrefix ? "invalid kept point" : "alteration would not be detected"),
    );

  // A missing predecessor can be in the removed prefix. A missing successor cannot.
  const predecessor = (
    clause: RecordClause,
    problem: RecordProblem,
    detail: string,
    entry: CoreRecordEntry,
  ) => {
    if (pruned && keyOf(entry) !== undefined)
      unsure(clause, `${detail} (earlier entries removed)`, entry);
    else find(clause, problem, detail, entry);
  };
  const subjects = new Map<string, About>();
  const aboutOf = (entry: CoreRecordEntry): About => {
    const about: About = { evaluations: new Map(), released: [], results: [], turnedDown: 0 };
    const key = keyOf(entry);
    if (key === undefined) return about;
    const known = subjects.get(key) ?? about;
    subjects.set(key, known);
    return known;
  };
  /** Every question entry so far, by the name other entries use, and those an outcome covers. */
  const asked = new Map<string, CoreRecordEntry[]>();
  const used = new Set<CoreRecordEntry>();
  const order = new Map(record.map((entry, index) => [entry, index]));
  const before = (a: CoreRecordEntry, b: CoreRecordEntry) =>
    (order.get(a) ?? 0) < (order.get(b) ?? 0);
  /** The approvals already used, anywhere in the record. */
  const approvals = new Set<string>();
  /** What each run is about, and whether it has had its decision. */
  const runs = new Map<string, OwnRun>();
  const numbered = record.some(
    ({ kind, run }) =>
      (kind === "question" || kind === "outcome") && (decisionSemantics || run !== undefined),
  );
  /** Actions with no decision before them. */
  const strays: CoreRecordEntry[] = [];

  const same = (a: CoreRecordEntry, b: CoreRecordEntry) =>
    keyOf(a) !== undefined && keyOf(a) === keyOf(b);

  // A numbered evaluation can overlap other runs. An unnumbered one starts afresh
  // after a decision on this subject, and a replacement starts after its wait.
  const canLoseQuestion = (entry: CoreRecordEntry) => {
    if (!pruned || keyOf(entry) === undefined) return false;
    if (entry.run) {
      const run = runs.get(runOf(entry));
      return run?.replaces === undefined && !run?.ended;
    }
    return !aboutOf(entry).hasOutcome;
  };

  /** CORE-R-2 lists the same fields for every entry. One can state its question by naming the
   * entry of an earlier question about its own subject. */
  const missingFields = (entry: CoreRecordEntry): string[] => {
    const { subject } = entry;
    const names = entry.kind === "result" ? [] : (entry.names ?? []);
    const missing = [];
    if (!entry.time) missing.push("time");
    if (!subject?.id) missing.push("subject identifier");
    if (!subject?.digest) missing.push("subject digest");
    const own = (name: string) => asked.get(name)?.some((q) => same(q, entry));
    if (!entry.question && !names.some(own)) {
      const couldBeRemoved =
        entry.kind === "outcome" ? canLoseQuestion(entry) : pruned && keyOf(entry) !== undefined;
      if (names.length && couldBeRemoved)
        unsure("CORE-R-2", "Question may have been removed", entry);
      else missing.push("question");
    }
    for (const field of ["result", "reason", "rule", "configuration"] as const)
      if (!entry[field]) missing.push(field);
    return missing;
  };

  const unanswered = ({ entry, request, reply }: NonNullable<About["hold"]>) => {
    if (!request) find("CORE-R-1", "request-missing", nameOf(entry), entry);
    find("CORE-R-1", "hold-open", reply ? "answered, no final outcome" : "no answer", entry);
    open.push({ entry, request, reply });
  };

  /** Ends the evaluation of an outcome and gives the questions it rests on: rule 2 above. */
  const restsOn = (
    outcome: CoreRecordEntry,
    own: CoreRecordEntry[],
    couldBeRemoved: boolean,
  ): CoreRecordEntry[] => {
    const free = (question: CoreRecordEntry) => !used.has(question);
    const { names = [] } = outcome;
    const others: CoreRecordEntry[] = [];
    let covers = false;
    if (!names.length) {
      covers = own.some((q) => free(q) && !!q.question && q.question === outcome.question);
      if (!covers) {
        const missing = couldBeRemoved ? predecessor : find;
        missing("CORE-R-1", "outcome-without-question", nameOf(outcome), outcome);
      }
    }
    for (const name of names) {
      const written = asked.get(name) ?? [];
      const question =
        own.findLast((q) => q.id === name && free(q)) ??
        written.findLast((q) => free(q) && same(q, outcome)) ??
        written.findLast(free) ??
        written.at(-1);
      // A digest can recur. A kept occurrence outside this evaluation does not
      // identify the one the outcome named if its own occurrence could be gone.
      if (
        !question ||
        (couldBeRemoved &&
          (!free(question) ||
            runOf(question) !== runOf(outcome) ||
            (!outcome.run && !same(question, outcome))))
      ) {
        const missing = couldBeRemoved ? predecessor : find;
        missing("CORE-R-1", "question-missing", name, outcome);
        continue;
      }
      if (runOf(question) !== runOf(outcome))
        find("CORE-C-1d", "run-differs", `${question.question} ${runName(question)}`, outcome);
      if (!own.includes(question)) others.push(question);
      if (!free(question)) {
        find("CORE-R-1", "question-used", name, outcome);
        continue;
      }
      used.add(question);
      if (own.includes(question)) covers = true;
      else if (same(question, outcome)) {
        if (runOf(question) === runOf(outcome)) find("CORE-R-1", "question-stale", name, outcome);
      } else {
        const detail = `${nameOf(outcome)} rests on ${nameOf(question)}`;
        find("CORE-R-1", "question-elsewhere", detail, outcome);
        if (!aboutOf(question).evaluations.get(runOf(question))?.includes(question))
          stale.add(question);
      }
    }
    if (covers || couldBeRemoved) for (const question of own) used.add(question);
    return [...own, ...others];
  };

  const decide = (outcome: CoreRecordEntry, canLose: boolean) => {
    const { result = "", reason, names = [] } = outcome;
    const about = aboutOf(outcome);
    const { hold, evaluations } = about;
    const evaluation = evaluations.get(runOf(outcome)) ?? [];
    evaluations.delete(runOf(outcome));
    // The run that waited for the record has no outcome, and nothing rests on it.
    const suspended = runs.get(runOf(outcome))?.replaces;
    if (suspended !== undefined) {
      for (const question of evaluations.get(suspended) ?? []) used.add(question);
      evaluations.delete(suspended);
    }
    const ahead = LETS_THROUGH.has(result);
    const turnsDown = result !== "" && result !== HOLD && !ahead;
    if (turnsDown) about.turnedDown++;
    const answer = hold?.reply;
    const denied = answer !== undefined && answer.result !== "approve";
    const closed =
      !!hold?.request &&
      !answer &&
      closesHold(reason) &&
      (outcome.run?.gate === undefined
        ? DENIED.has(result)
        : result === (outcome.run.gate === INBOUND ? "refuse" : "stop"));
    const follows =
      (denied || closed) &&
      !names.length &&
      !evaluation.length &&
      (closed || reason === "approval-denied") &&
      DENIED.has(result);
    if (denied && !follows) find("CORE-R-1", "denial-not-followed", `${result} ${reason}`, outcome);
    const couldBeRemoved = canLose && (names.length > 0 || !!outcome.question);
    const rests =
      (denied || closed) && !names.length
        ? evaluation
        : restsOn(outcome, evaluation, couldBeRemoved);
    rested.set(outcome, rests);
    const missingEarlier =
      couldBeRemoved &&
      (!names.length || names.some((name) => !evaluation.some((q) => q.id === name)));
    // A question about another subject is reported as that, and says nothing about this one.
    const own = rests.filter((q) => same(q, outcome) && runOf(q) === runOf(outcome));
    if (!denied && !follows) {
      const claimed = [outcome, ...own].some(({ reason }) => reason === "approval-given");
      if (hold ? !answer : claimed && ahead) {
        const missing = about.hasOutcome ? find : predecessor;
        missing("CORE-R-1", "reply-missing", nameOf(outcome), outcome);
      }
    }
    const founded = own.some((q) => standingOf(q) === "open" && q.reason === reason);
    if (turnsDown && reason && !founded && !follows) {
      const missing = couldBeRemoved ? predecessor : find;
      missing("CORE-E-9", "reason-unfounded", `${result} ${reason}`, outcome);
    }
    const allowed = outcome.run?.gate === INBOUND ? result === "refuse" : DENIED.has(result);
    if (!allowed && (turnsDown || (result === HOLD && outcome.run?.gate === INBOUND))) {
      const failures = own.filter((q) => FAILED.has(q.result));
      const other = failures.find((q) => !q.part && !QUESTIONS.has(q.question));
      if (failures.some((q) => q.question === INTEGRITY))
        find("CORE-E-9", "integrity-not-refused", `${result} ${reason}`, outcome);
      else if (other)
        unsure("CORE-E-9", `${other.question}: may be about the integrity of the message`, outcome);
    }
    if (ahead) {
      const clause = result === "go" ? "CORE-E-4" : "CORE-E-1";
      // A message can go in without a statement that a question about it found wanting.
      const stands = (q: CoreRecordEntry): Standing => {
        const standing = standingOf(q);
        if (standing !== "open" || !q.part || result === "go") return standing;
        if (ABOUT_A_STATEMENT.has(q.question)) return "settled";
        return q.question === undefined || QUESTIONS.has(q.question) ? "open" : "unknown";
      };
      const open = rests.find((q) => ["open", "contradicted"].includes(stands(q)));
      const unknown = rests.find((q) => stands(q) === "unknown");
      if (open)
        find(clause, "question-open", `${open.question} ${open.result} ${open.reason}`, outcome);
      else if (unknown)
        unsure(clause, `${unknown.question} ${unknown.result} ${unknown.reason}`, outcome);
      else if (missingEarlier) unsure(clause, "Earlier questions were removed", outcome);
    }
    if (hold && !answer && !follows) unanswered(hold);
    if (closed && follows) about.endedWithoutAnswer = true;
    about.hasOutcome = true;
    about.hold = result === HOLD ? { entry: outcome } : undefined;
    if (about.hold) about.endedWithoutAnswer = false;
    if (result === "go") about.released.push({ go: outcome });
    else {
      about.cancelledPermissions = true;
      for (const release of about.released) release.withdrawn ??= !release.action;
    }
  };

  /**
   * Gives each result of one subject to the latest free action before it: the results that name one
   * first. A superseded result needs none when it stands between an action and its later result.
   */
  const settle = ({ released, results }: About) => {
    const names = (entry: CoreRecordEntry, { id }: CoreRecordEntry) =>
      !entry.names?.length || (id !== undefined && entry.names.includes(id));
    const match = (entry: CoreRecordEntry) => {
      const free = released.findLast(
        ({ action, result }) => action && !result && before(action, entry) && names(entry, action),
      );
      if (free) free.result = entry;
      else predecessor("CORE-R-1", "result-unmatched", nameOf(entry), entry);
    };
    const last = results.filter(({ superseded }) => !superseded);
    for (const entry of last) if (entry.names?.length) match(entry);
    for (const entry of last) if (!entry.names?.length) match(entry);
    for (const entry of results) {
      if (!entry.superseded) continue;
      const between = released.some(
        ({ action, result }) =>
          action &&
          result &&
          !result.superseded &&
          before(action, entry) &&
          before(entry, result) &&
          names(entry, action),
      );
      if (!between) match(entry);
    }
  };

  /** A wait ends the run it suspends, and the run that replaces it has its outcome after that. */
  const suspend = (entry: CoreRecordEntry) => {
    const { run, wait: { suspended, failedAttempts, milliseconds } = {} } = entry;
    if (!run || !suspended || typeof failedAttempts !== "number") return;
    if (typeof milliseconds !== "number") return;
    const [earlier, later] = [suspended, run].map((own) => {
      const known = runs.get(runKey(own)) ?? {};
      runs.set(runKey(own), known);
      return known;
    }) as [OwnRun, OwnRun];
    if (earlier === later || earlier.ended || later.ended) {
      const { gate, id } = earlier.ended ? suspended : run;
      find("CORE-C-1d", "run-ended", `${gate} run ${id}`, entry);
      return;
    }
    // The new run starts after the wait, so the suspended one had ended by its first entry.
    const { last } = earlier;
    if (last && later.first && before(later.first, last))
      find("CORE-C-1d", "run-ended", runName(last), last);
    earlier.ended = true;
    later.replaces = runKey(suspended);
  };

  for (const entry of record) {
    if (entry.kind === "wait") {
      suspend(entry);
      continue;
    }
    const missing = missingFields(entry);
    if (missing.length) find("CORE-R-2", "field-missing", missing.join(", "), entry);
    if (entry.placeholder) find("CORE-R-2", "subject-placeholder", entry.placeholder, entry);
    if (entry.noConfiguration)
      find("CORE-R-2", "configuration-none", "no configuration selected", entry);

    const { kind, run } = entry;
    const canLose = kind === "outcome" && canLoseQuestion(entry);
    if (run && (kind === "question" || kind === "outcome")) {
      const own = runs.get(runOf(entry)) ?? {};
      const subject = keyOf(entry);
      if (own.ended) {
        find("CORE-C-1d", "run-ended", runName(entry), entry);
      } else if (own.subject && subject && own.subject !== subject)
        find("CORE-C-1d", "run-shared", `${runName(entry)}, ${nameOf(entry)}`, entry);
      own.entries = [...(own.entries ?? []), entry];
      own.subject ??= subject;
      own.first ??= entry;
      own.last = entry;
      if (kind === "outcome" && !own.ended) own.outcome = entry;
      own.ended ||= kind === "outcome";
      runs.set(runOf(entry), own);
    } else if (numbered && (kind === "question" || kind === "outcome"))
      find("CORE-C-1d", "run-missing", nameOf(entry), entry);
    const about = aboutOf(entry);
    const { hold, released, results } = about;
    if (kind === "question") {
      const { evaluations } = about;
      evaluations.set(runOf(entry), [...(evaluations.get(runOf(entry)) ?? []), entry]);
      if (entry.id !== undefined) asked.set(entry.id, [...(asked.get(entry.id) ?? []), entry]);
    } else if (kind === "outcome") decide(entry, canLose);
    else if (kind === "request") {
      if (hold && !hold.request) hold.request = entry;
      else {
        const missing = about.hasOutcome ? find : predecessor;
        missing("CORE-R-1", "request-unmatched", nameOf(entry), entry);
      }
    } else if (kind === "reply") {
      if (entry.id !== undefined) {
        if (approvals.has(entry.id)) find("CORE-R-1", "approval-used", entry.id, entry);
        approvals.add(entry.id);
      }
      if (entry.late && about.endedWithoutAnswer && ANSWERS.has(entry.result ?? "")) continue;
      if (hold?.request && !hold.reply && ANSWERS.has(entry.result ?? "")) {
        hold.reply = entry;
        about.endedWithoutAnswer =
          entry.result === "timeout" || (entry.result === "deny" && entry.id === undefined);
        about.evaluations.clear();
      } else {
        const missing = about.hasOutcome || !ANSWERS.has(entry.result ?? "") ? find : predecessor;
        missing("CORE-R-1", "reply-unmatched", nameOf(entry), entry);
      }
    } else if (kind === "action") {
      const free = released.find((own) => !own.action && !own.withdrawn && !own.notTaken);
      if (free) free.action = entry;
      else {
        strays.push(entry);
        const missing = about.cancelledPermissions ? find : predecessor;
        missing("CORE-E-4", "decision-missing", nameOf(entry), entry);
      }
    } else if (entry.result === NOT_TAKEN) {
      const free = released.find((own) => !own.action && !own.notTaken);
      if (free) free.notTaken = true;
      else if (about.turnedDown) about.turnedDown--;
      else predecessor("CORE-R-1", "result-unmatched", nameOf(entry), entry);
    } else {
      // One that names no whole subject has no other place to be reported.
      if (keyOf(entry) === undefined) find("CORE-R-1", "result-unmatched", nameOf(entry), entry);
      results.push(entry);
      if (!released.length) predecessor("CORE-E-4", "decision-missing", nameOf(entry), entry);
    }
  }

  for (const entry of record)
    if (entry.kind === "question" && !used.has(entry))
      find("CORE-R-1", "outcome-missing", `${entry.question} ${entry.result}`, entry);
  for (const about of subjects.values()) {
    const { hold, released } = about;
    settle(about);
    if (hold) unanswered(hold);
    for (const { go, action, result, notTaken } of released) {
      if (notTaken) continue;
      const other = strays.find((s) => s.subject?.id === go.subject?.id && keyOf(s) !== keyOf(go));
      if (!action && other)
        find("CORE-R-1", "digest-differs", `${digestIn(go)}, taken ${digestIn(other)}`, go);
      else if (!action) find("CORE-R-1", "action-missing", nameOf(go), go);
      if (!result) find("CORE-E-4", "result-missing", nameOf(go), go);
    }
  }

  /** The entries that a decision and its run bring, and those that it rests on. */
  const entriesOf = (outcome: CoreRecordEntry) => [
    ...new Set([
      outcome,
      ...(rested.get(outcome) ?? []),
      ...(outcome.run ? (runs.get(runOf(outcome))?.entries ?? []) : []),
    ]),
  ];
  /** Rule 11: the findings that the sending of this message takes back. */
  const takenBack = (go: CoreRecordEntry, action: CoreRecordEntry): readonly RecordFinding[] => {
    const carried = action.carriesOut && keyOf({ subject: action.carriesOut });
    const message = keyOf(go);
    const gate = gateOf(go);
    if (!carried || !message || !gate || gate === INBOUND || !integrity.ok || invalidPrefix)
      return [];
    const own = entriesOf(go);
    const holds = open.filter(({ entry }) => keyOf(entry) === carried && before(entry, go));
    /** Whether this question or outcome gives the gate and the run of this decision. */
    const belongs = (entry: CoreRecordEntry, to: CoreRecordEntry) =>
      gateOf(entry) === gate && (!numbered || !!entry.run) && runOf(entry) === runOf(to);
    /** Any other entry can leave both out. */
    const agrees = (entry: CoreRecordEntry, to: CoreRecordEntry) =>
      !entry.runWithoutGate && ((!entry.gate && !entry.run) || belongs(entry, to));
    const sound = (entry: CoreRecordEntry, ...known: readonly RecordProblem[]) =>
      (found.get(entry) ?? []).every(({ problem }) => known.includes(problem));
    const correct =
      (!go.run || runs.get(runOf(go))?.outcome === go) &&
      agrees(action, go) &&
      sound(action) &&
      own.every(
        (entry) =>
          belongs(entry, go) &&
          [message, carried].includes(keyOf(entry) ?? "") &&
          !stale.has(entry) &&
          sound(entry, "question-elsewhere", "run-shared", ...(entry === go ? RESULT_MISSING : [])),
      ) &&
      holds.every(
        ({ entry: hold, request, reply }) =>
          request !== undefined &&
          reply?.result === "approve" &&
          reply.id !== undefined &&
          !reply.usedBefore &&
          [request, reply].every((entry) => agrees(entry, hold) && sound(entry)) &&
          entriesOf(hold).every(
            (entry) =>
              belongs(entry, hold) &&
              keyOf(entry) === carried &&
              sound(entry, ...(entry === hold ? HOLD_OPEN : [])),
          ) &&
          own.every((entry) => before(reply, entry)),
      );
    if (!correct || !own.some((entry) => keyOf(entry) === carried)) return [];
    return [...own, ...holds.map(({ entry }) => entry)].flatMap((entry) =>
      (found.get(entry) ?? []).filter(({ problem }) => problem !== "result-missing"),
    );
  };
  const excused = new Set(
    [...subjects.values()].flatMap(({ released }) =>
      released.flatMap(({ go, action }) => (action ? takenBack(go, action) : [])),
    ),
  );
  const kept = findings.filter((finding) => !excused.has(finding));
  kept.sort((a, b) => (a.seq ?? -1) - (b.seq ?? -1));

  const counts = Object.fromEntries(
    ENTRY_KINDS.map((kind) => [kind, record.filter((entry) => entry.kind === kind).length]),
  ) as Record<EntryKind, number>;
  const exercised: Record<RecordClause, boolean> = {
    "CORE-R-1": record.length > 0,
    "CORE-R-2": record.length > 0,
    "CORE-R-3": record.length > 0 || pruned,
    "CORE-E-1": record.some((entry) => entry.kind === "outcome" && entry.result === "admit"),
    "CORE-E-4":
      counts.action + counts.result > 0 ||
      record.some((entry) => entry.kind === "outcome" && entry.result === "go"),
    "CORE-E-9": record.some(
      ({ kind, result = HOLD }) =>
        kind === "outcome" && result !== HOLD && !LETS_THROUGH.has(result),
    ),
    "CORE-C-1d": numbered,
  };
  const clauses = Object.fromEntries(
    RECORD_CLAUSES.map((clause): [RecordClause, ClauseResult] => [
      clause,
      kept.some((finding) => finding.clause === clause)
        ? "fails"
        : unjudged.some((entry) => entry.clause === clause)
          ? "cannot-be-judged"
          : exercised[clause]
            ? "holds"
            : "not-exercised",
    ]),
  ) as Record<RecordClause, ClauseResult>;
  return { counts, findings: kept, unjudged, clauses };
}
