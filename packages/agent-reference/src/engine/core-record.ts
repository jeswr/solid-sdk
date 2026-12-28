// AUTHORED-BY Claude Opus 5.6
/**
 * Reads one agent's record on its own and checks it against Answerable Core section 7:
 * CORE-R-1 (what has an entry), CORE-R-2 (what an entry states), CORE-R-3 (later alteration is
 * detectable) and the recording order of CORE-E-4. It trusts nothing outside the entries,
 * except the writer's own answer on whether the record was altered.
 *
 * `checkCoreRecord` takes a record in a form of its own, so another implementation can map its
 * record to it, whatever its entries are called and however it detects alteration.
 * `readReferenceRecord` is that mapping for this engine's ledger.
 *
 * It cannot show that a question was taken up and never recorded (CORE-R-4). It reports what
 * the entries themselves contradict or leave out.
 */
import { digestOf } from "../core/canonical.js";
import { CONFIGURATION_NONE_SELECTED } from "../profile/configurations.js";
import { type LedgerEntry, type LedgerHead, verifyLedgerAtHead } from "../store/ledger.js";

export const RECORD_CLAUSES = ["CORE-R-1", "CORE-R-2", "CORE-R-3", "CORE-E-4"] as const;
export type RecordClause = (typeof RECORD_CLAUSES)[number];

export type RecordProblem =
  /** CORE-R-1: an outcome names a question entry the record does not hold before it. */
  | "question-missing"
  /** CORE-R-1: an outcome names no question and no refused approval explains it. */
  | "outcome-without-question"
  /** CORE-R-1: an outcome names no question about its own subject, or one about another. */
  | "question-elsewhere"
  /** CORE-R-1: questions were recorded and no outcome followed. */
  | "outcome-missing"
  /** CORE-R-1: an action was held and no request of its own to a person follows. */
  | "request-missing"
  /** CORE-R-1: an outcome rests on an approval and no reply follows a request for it. */
  | "reply-missing"
  /** CORE-R-1: an action was released and no entry says it was taken. */
  | "action-missing"
  /** CORE-R-2: the entry lacks one of the fields the clause lists. */
  | "field-missing"
  /** CORE-R-2: the digest is a placeholder that identifies no message or action. */
  | "subject-placeholder"
  /** CORE-R-2: the entry says that no configuration was in force. */
  | "configuration-none"
  /** CORE-R-3: the record was altered or cut off, or alteration would not be detected. */
  | "not-intact"
  /** CORE-E-4: an action was taken and no decision in the record allowed it. */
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

/** A clause about something the record has no entry for is `not-exercised`. */
export type ClauseResult = "holds" | "fails" | "not-exercised";

export interface RecordReport {
  /** Entries of each kind CORE-R-1 names. */
  readonly counts: Readonly<Record<EntryKind, number>>;
  readonly findings: readonly RecordFinding[];
  readonly clauses: Readonly<Record<RecordClause, ClauseResult>>;
}

/** The kinds of entry CORE-R-1 requires. */
const ENTRY_KINDS = ["question", "outcome", "request", "reply", "action", "result"] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];

export interface CoreRecordEntry {
  readonly position: number;
  readonly kind: EntryKind;
  /** The writer's own name for this type of entry. */
  readonly label: string;
  /** What other entries name this one by. */
  readonly id?: string;
  readonly time?: string;
  /** The message the entry is about, by identifier and digest. */
  readonly message?: { readonly id?: string; readonly digest?: string };
  /** The digest of the action the entry is about. It identifies the action. */
  readonly action?: string;
  /** Set when the digest stands in for one the writer did not have. */
  readonly placeholder?: string;
  readonly question?: string;
  /** For a reply, `approve` or `deny`. For an outcome, one that Core names. */
  readonly result?: string;
  readonly reason?: string;
  readonly rule?: string;
  readonly configuration?: string;
  /** The entry says that no configuration was in force. */
  readonly noConfiguration?: boolean;
  /** The question entries an outcome rests on, or the action entry a result belongs to. */
  readonly names?: readonly string[];
}
export interface CoreRecord {
  /** In the order they were written. */
  readonly entries: readonly CoreRecordEntry[];
  /** What the writer's means of detecting alteration says. A record with none is not `ok`. */
  readonly integrity: { readonly ok: boolean; readonly problem?: string };
}

/** The record types the reference engine writes for each kind. */
const kindOf = new Map<string, EntryKind>([
  ["gate-check", "question"],
  ["gate-decision", "outcome"],
  ["approval-requested", "request"],
  ["approval", "reply"],
  ["message-out", "action"],
  ["activity", "action"],
  ["outcome", "result"],
]);
const PLACEHOLDERS = new Set(["observation", "attempt"]);

function readEntry({ record, seq, at }: LedgerEntry): CoreRecordEntry | undefined {
  const kind = kindOf.get(record.type);
  if (!kind) return undefined;
  const text = (name: string) => {
    const value = record[name];
    return typeof value === "string" && value ? value : undefined;
  };
  const basis = text("digestBasis");
  const message =
    record.type === "message-out"
      ? { id: text("id"), digest: text("digest") }
      : { id: text("messageId"), digest: text("messageDigest") };
  const names = kind === "outcome" && Array.isArray(record.checks) ? record.checks.map(String) : [];
  const activity = text("activity");
  return {
    position: seq,
    kind,
    label: record.type,
    id: kind === "question" ? digestOf(record) : text("id"),
    time: text("at") ?? text("startedAt") ?? at,
    ...(message.id || message.digest ? { message } : {}),
    action: text("actionDigest"),
    ...(basis && PLACEHOLDERS.has(basis) ? { placeholder: basis } : {}),
    question: text("check"),
    result: text("verdict") ?? text("outcome") ?? text("decision"),
    reason: text("reason"),
    rule: text("rule"),
    configuration: text("configuration"),
    noConfiguration: record.configuration === CONFIGURATION_NONE_SELECTED,
    names: kind === "result" && activity ? [activity] : names,
  };
}

/**
 * The question, its result, the reason and the rule belong to the entries for questions and
 * outcomes. The time, the subject and the configuration are required of every entry.
 */
function missingFields(entry: CoreRecordEntry): string[] {
  const { kind, message } = entry;
  const missing = [];
  if (!entry.time) missing.push("time");
  if (!entry.action && !(message?.id && message.digest)) missing.push("subject");
  if (!entry.configuration) missing.push("configuration");
  if (kind === "question" && !entry.question) missing.push("question");
  if (kind === "question" || kind === "outcome")
    for (const field of ["result", "reason", "rule"] as const)
      if (!entry[field]) missing.push(field);
  return missing;
}

/** Maps this engine's ledger. Its other record types are not entries that CORE-R-1 names. */
export function readReferenceRecord(
  entries: readonly LedgerEntry[],
  head: LedgerHead | undefined,
): CoreRecord {
  return {
    entries: entries.flatMap((entry) => readEntry(entry) ?? []),
    integrity: verifyLedgerAtHead(entries, head),
  };
}

export const verifyCoreRecord = (
  entries: readonly LedgerEntry[],
  head: LedgerHead | undefined,
): RecordReport => checkCoreRecord(readReferenceRecord(entries, head));

export function checkCoreRecord({ entries: record, integrity }: CoreRecord): RecordReport {
  const findings: RecordFinding[] = [];
  const of = (kind: EntryKind) => record.filter((entry) => entry.kind === kind);
  const find = (
    clause: RecordClause,
    problem: RecordProblem,
    detail: string,
    entry?: CoreRecordEntry,
  ) => {
    findings.push({
      clause,
      problem,
      ...(entry ? { seq: entry.position, type: entry.label } : {}),
      detail,
    });
  };

  if (!integrity.ok)
    find("CORE-R-3", "not-intact", integrity.problem ?? "alteration would not be detected");

  for (const entry of record) {
    const missing = missingFields(entry);
    if (missing.length) find("CORE-R-2", "field-missing", missing.join(", "), entry);
    if (entry.placeholder) find("CORE-R-2", "subject-placeholder", entry.placeholder, entry);
    if (entry.noConfiguration)
      find("CORE-R-2", "configuration-none", "no configuration selected", entry);
  }

  /** Entries already matched: one request serves one hold, and one entry shows one action. */
  const used = new Set<CoreRecordEntry>();
  const take = (entry: CoreRecordEntry | undefined) => {
    if (entry) used.add(entry);
    return entry;
  };
  /** Action entries that a decision to go ahead allowed. */
  const decided = new Set<CoreRecordEntry>();
  const questions = of("question");
  /** Requests that follow a hold of their subject. */
  const asked: CoreRecordEntry[] = [];

  for (const outcome of of("outcome")) {
    const { position, message, reason, result } = outcome;
    const subject = message?.id ?? outcome.action ?? "";
    const isAbout = (question: CoreRecordEntry) =>
      question.message
        ? question.message.id === message?.id
        : question.action !== undefined && question.action === outcome.action;

    const rests: CoreRecordEntry[] = [];
    for (const name of outcome.names ?? []) {
      const written = questions.filter((q) => q.id === name && q.position < position);
      const question = take(written.find((q) => !used.has(q)) ?? written[0]);
      if (question) rests.push(question);
      else find("CORE-R-1", "question-missing", name, outcome);
    }
    // One decision can name a message and rest on questions about the action that message
    // carries out, or the other way round. It never rests on a second message or action.
    const all = [outcome, ...rests];
    const actions = new Set(all.flatMap((entry) => entry.action ?? []));
    const messages = new Set(all.flatMap((entry) => entry.message?.id ?? []));
    const [action] = actions;
    const [carrier] = messages;
    if (rests.length && (actions.size > 1 || messages.size > 1 || !rests.some(isAbout)))
      find("CORE-R-1", "question-elsewhere", subject, outcome);

    const same = (entry: CoreRecordEntry) =>
      entry.action !== undefined
        ? entry.action === action
        : carrier !== undefined && entry.message?.id === carrier;
    // Only an answer to the last request counts: an earlier one answered an earlier hold.
    const replied = (answer: string) => {
      const request = asked.findLast((entry) => same(entry) && entry.position < position);
      return of("reply").some(
        (reply) =>
          request !== undefined &&
          same(reply) &&
          reply.result === answer &&
          reply.position > request.position &&
          reply.position < position,
      );
    };
    const refusedByPerson = reason === "approval-denied" && replied("deny");
    if (!outcome.names?.length && !refusedByPerson)
      find("CORE-R-1", "outcome-without-question", `${result} ${reason}`, outcome);

    if (result === "ask-principal") {
      const request = take(
        of("request").find((r) => !used.has(r) && same(r) && r.position > position),
      );
      if (request) asked.push(request);
      else find("CORE-R-1", "request-missing", subject, outcome);
    }
    if (result !== "go") continue;
    if (
      [outcome, ...rests].some((entry) => entry.reason === "approval-given") &&
      !replied("approve")
    )
      find("CORE-R-1", "reply-missing", subject, outcome);

    // The entry for an action can come before the decision, as one that the agent intends. It
    // does not come before the questions. The result always follows the decision.
    const first = Math.min(position, ...rests.map((question) => question.position));
    const sent = carrier ? of("action").filter((entry) => entry.message?.id === carrier) : [];
    for (const entry of sent) decided.add(entry);
    if (sent.length || message) {
      if (!sent.length) find("CORE-R-1", "action-missing", subject, outcome);
      // Sending is over once it is recorded, so an entry after the decision is its result too.
      else if (!sent.some((entry) => entry.position > position))
        find("CORE-E-4", "result-missing", "sent before the decision, no result", outcome);
      continue;
    }
    // An action entry that does not say what it is about has a finding of its own. Here it
    // can still show that one action was taken.
    const free = of("action").filter((entry) => !used.has(entry) && entry.position > first);
    const taken = take(free.find(same) ?? free.find((entry) => !entry.action && !entry.message));
    if (taken) decided.add(taken);
    if (!taken) find("CORE-R-1", "action-missing", subject, outcome);
    else if (
      !of("result").some(
        (entry) =>
          entry.position > Math.max(position, taken.position) &&
          (taken.id ? entry.names?.includes(taken.id) : same(entry)),
      )
    )
      find("CORE-E-4", "result-missing", subject, outcome);
  }
  for (const entry of questions)
    if (!used.has(entry))
      find("CORE-R-1", "outcome-missing", `${entry.question} ${entry.result}`, entry);
  // An action entry that does not say what it is about cannot be placed.
  for (const entry of of("action"))
    if (!decided.has(entry) && (entry.action || entry.message))
      find("CORE-E-4", "decision-missing", entry.message?.id ?? entry.action ?? "", entry);

  const counts = Object.fromEntries(ENTRY_KINDS.map((kind) => [kind, of(kind).length])) as Record<
    EntryKind,
    number
  >;
  const exercised: Record<RecordClause, boolean> = {
    "CORE-R-1": record.length > 0,
    "CORE-R-2": record.length > 0,
    "CORE-R-3": record.length > 0,
    "CORE-E-4": counts.action > 0 || of("outcome").some((entry) => entry.result === "go"),
  };
  const clauses = Object.fromEntries(
    RECORD_CLAUSES.map((clause): [RecordClause, ClauseResult] => [
      clause,
      findings.some((finding) => finding.clause === clause)
        ? "fails"
        : exercised[clause]
          ? "holds"
          : "not-exercised",
    ]),
  ) as Record<RecordClause, ClauseResult>;
  return { counts, findings, clauses };
}
