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
 * One rule links entries. Every entry names one subject, a message or an action, by identifier
 * and digest together. Two entries belong together only when both are the same, and each
 * question, request, answer, action and result is used once. An entry that names no whole subject
 * is linked to nothing. Nothing else counts as a link, so a decision about a message that rests on
 * questions about an action is reported, and so are two digests of one message in two forms.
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
  /** CORE-R-1: an outcome names a question that is already used, by it or by an earlier outcome. */
  | "question-used"
  /** CORE-R-1: an outcome names a question about another subject. */
  | "question-elsewhere"
  /** CORE-R-1: after the answer to a hold, an outcome rests on a question from before it. */
  | "question-stale"
  /** CORE-R-1: an outcome names no question and no refused or unanswered request explains it. */
  | "outcome-without-question"
  /** CORE-R-1: a question was recorded and no outcome rests on it. */
  | "outcome-missing"
  /** CORE-R-1: a hold has no request to a person after it. */
  | "request-missing"
  /** CORE-R-1: a held subject was decided with no answer and no timeout, or went ahead without a
   * yes that is its own. */
  | "reply-missing"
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
  /** The message or action the entry is about. An entry that gives two names neither. `of` says
   * what the digest is of, for a writer that takes more than one digest of a thing. */
  readonly subject?: { readonly id?: string; readonly digest?: string; readonly of?: string };
  /** Set when the digest stands in for one the writer did not have. */
  readonly placeholder?: string;
  readonly question?: string;
  /** For a reply, `approve`, `deny`, or `timeout` for the entry that says nobody answered in the
   * time allowed. For an outcome, one that Core names. */
  readonly result?: string;
  readonly reason?: string;
  readonly rule?: string;
  readonly configuration?: string;
  /** The entry says that no configuration was in force. */
  readonly noConfiguration?: boolean;
  /** The question entries an entry rests on, or the action entry a result belongs to. A name adds
   * to the subject and never replaces it. */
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
  const subjects = [
    ...(record.type === "message-out"
      ? [{ id: text("id"), digest: text("digest"), of: "message-object" }]
      : []),
    { id: text("messageId"), digest: text("messageDigest"), of: basis },
    { id: text("actionId"), digest: text("actionDigest"), of: basis },
  ].filter(({ id, digest }) => id || digest);
  const names = kind === "outcome" && Array.isArray(record.checks) ? record.checks.map(String) : [];
  const activity = text("activity");
  return {
    position: seq,
    kind,
    label: record.type,
    id: kind === "question" ? digestOf(record) : text("id"),
    time: text("at") ?? text("startedAt") ?? at,
    ...(subjects.length === 1 ? { subject: subjects[0] } : {}),
    ...(basis && PLACEHOLDERS.has(basis) ? { placeholder: basis } : {}),
    question: text("check"),
    result: text("verdict") ?? text("outcome") ?? text("decision") ?? text("conclusion"),
    reason: text("reason"),
    rule: text("rule"),
    configuration: text("configuration"),
    noConfiguration: record.configuration === CONFIGURATION_NONE_SELECTED,
    names: kind === "result" && activity ? [activity] : names,
  };
}

/** What identifies a subject: its identifier and its digest, never one alone. */
const keyOf = ({ subject }: CoreRecordEntry) =>
  subject?.id && subject.digest ? JSON.stringify([subject.id, subject.digest]) : undefined;
/** What ends a hold: the answer, or the entry that says none came in time. */
const ANSWERS = new Set(["approve", "deny", "timeout"]);
const nameOf = ({ subject }: CoreRecordEntry) => subject?.id ?? subject?.digest ?? "no subject";
const digestIn = ({ subject }: CoreRecordEntry) =>
  `${subject?.digest}${subject?.of ? ` (${subject.of})` : ""}`;

/** What the record holds so far about one subject. */
interface About {
  /** The hold that waits for a person (CORE-E-14). */
  hold?: { entry: CoreRecordEntry; request?: CoreRecordEntry; reply?: CoreRecordEntry };
  /** Each decision to act, with the entry for the action and the one for its result. */
  readonly released: { go: CoreRecordEntry; action?: CoreRecordEntry; result?: CoreRecordEntry }[];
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

  const subjects = new Map<string, About>();
  const aboutOf = (entry: CoreRecordEntry): About => {
    const about: About = { released: [] };
    const key = keyOf(entry);
    if (key === undefined) return about;
    const known = subjects.get(key) ?? about;
    subjects.set(key, known);
    return known;
  };
  /** Every question entry so far, by the name other entries use, and those an outcome rests on. */
  const asked = new Map<string, CoreRecordEntry[]>();
  const used = new Set<CoreRecordEntry>();
  const order = new Map(record.map((entry, index) => [entry, index]));
  const before = (a: CoreRecordEntry, b: CoreRecordEntry) =>
    (order.get(a) ?? 0) < (order.get(b) ?? 0);
  /** Actions with no decision before them. */
  const strays: CoreRecordEntry[] = [];

  /** CORE-R-2 lists the same fields for every entry. One can state its question by naming the
   * entry of an earlier question about its own subject. */
  const missingFields = (entry: CoreRecordEntry): string[] => {
    const { subject, names = [] } = entry;
    const missing = [];
    if (!entry.time) missing.push("time");
    if (!subject?.id) missing.push("subject identifier");
    if (!subject?.digest) missing.push("subject digest");
    const own = (name: string) =>
      asked.get(name)?.some((q) => keyOf(q) !== undefined && keyOf(q) === keyOf(entry));
    if (!entry.question && !names.some(own)) missing.push("question");
    for (const field of ["result", "reason", "rule", "configuration"] as const)
      if (!entry[field]) missing.push(field);
    return missing;
  };

  const unanswered = ({ entry, request, reply }: NonNullable<About["hold"]>) => {
    if (!request) find("CORE-R-1", "request-missing", nameOf(entry), entry);
    find("CORE-R-1", "hold-open", reply ? "answered, no final outcome" : "no answer", entry);
  };

  const decide = (outcome: CoreRecordEntry) => {
    const { result, reason, names = [] } = outcome;
    const about = aboutOf(outcome);
    const { hold } = about;
    const answer = hold?.reply;
    const rests: CoreRecordEntry[] = [];
    for (const name of names) {
      const written = asked.get(name) ?? [];
      const question = written.findLast((q) => !used.has(q));
      if (!question) {
        find("CORE-R-1", written.length ? "question-used" : "question-missing", name, outcome);
        continue;
      }
      used.add(question);
      if (keyOf(question) === undefined || keyOf(question) !== keyOf(outcome))
        find(
          "CORE-R-1",
          "question-elsewhere",
          `${nameOf(outcome)} rests on ${nameOf(question)}`,
          outcome,
        );
      // After a yes everything is established again (CORE-E-14).
      else if (answer && before(question, answer))
        find("CORE-R-1", "question-stale", name, outcome);
      else rests.push(question);
    }
    const denied = answer?.result === "deny" || answer?.result === "timeout";
    if (!names.length && !(denied && reason === "approval-denied"))
      find("CORE-R-1", "outcome-without-question", `${result} ${reason}`, outcome);

    // Only a yes to this hold lets it go ahead, and after a no it is refused or stopped.
    const ahead = result === "go" || result === "admit";
    const ended = result === "stop" || result === "refuse";
    const claimed = [outcome, ...rests].some((entry) => entry.reason === "approval-given");
    if (hold ? !answer || (denied && !ended) : ahead && claimed)
      find("CORE-R-1", "reply-missing", nameOf(outcome), outcome);
    if (hold && !answer) unanswered(hold);
    about.hold = result === "ask-principal" ? { entry: outcome } : undefined;
    if (result === "go") about.released.push({ go: outcome });
  };

  for (const entry of record) {
    const missing = missingFields(entry);
    if (missing.length) find("CORE-R-2", "field-missing", missing.join(", "), entry);
    if (entry.placeholder) find("CORE-R-2", "subject-placeholder", entry.placeholder, entry);
    if (entry.noConfiguration)
      find("CORE-R-2", "configuration-none", "no configuration selected", entry);

    const { kind } = entry;
    const { hold, released } = aboutOf(entry);
    if (kind === "question") {
      if (entry.id !== undefined) asked.set(entry.id, [...(asked.get(entry.id) ?? []), entry]);
    } else if (kind === "outcome") decide(entry);
    else if (kind === "request") {
      if (hold && !hold.request) hold.request = entry;
      else find("CORE-R-1", "request-unmatched", nameOf(entry), entry);
    } else if (kind === "reply") {
      if (hold?.request && !hold.reply && ANSWERS.has(entry.result ?? "")) hold.reply = entry;
      else find("CORE-R-1", "reply-unmatched", nameOf(entry), entry);
    } else if (kind === "action") {
      const free = released.find(({ action }) => !action);
      if (free) free.action = entry;
      else {
        strays.push(entry);
        find("CORE-E-4", "decision-missing", nameOf(entry), entry);
      }
    } else {
      const free = released.find(
        ({ action, result }) =>
          action &&
          !result &&
          (!entry.names?.length || (action.id !== undefined && entry.names.includes(action.id))),
      );
      if (free) free.result = entry;
      else find("CORE-R-1", "result-unmatched", nameOf(entry), entry);
      if (!released.length) find("CORE-E-4", "decision-missing", nameOf(entry), entry);
    }
  }

  for (const entry of record)
    if (entry.kind === "question" && !used.has(entry))
      find("CORE-R-1", "outcome-missing", `${entry.question} ${entry.result}`, entry);
  for (const { hold, released } of subjects.values()) {
    if (hold) unanswered(hold);
    for (const { go, action, result } of released) {
      const other = strays.find((s) => s.subject?.id === go.subject?.id && keyOf(s) !== keyOf(go));
      if (!action && other)
        find("CORE-R-1", "digest-differs", `${digestIn(go)}, taken ${digestIn(other)}`, go);
      else if (!action) find("CORE-R-1", "action-missing", nameOf(go), go);
      if (!result) find("CORE-E-4", "result-missing", nameOf(go), go);
    }
  }
  findings.sort((a, b) => (a.seq ?? -1) - (b.seq ?? -1));

  const counts = Object.fromEntries(
    ENTRY_KINDS.map((kind) => [kind, record.filter((entry) => entry.kind === kind).length]),
  ) as Record<EntryKind, number>;
  const exercised: Record<RecordClause, boolean> = {
    "CORE-R-1": record.length > 0,
    "CORE-R-2": record.length > 0,
    "CORE-R-3": record.length > 0,
    "CORE-E-4":
      counts.action + counts.result > 0 ||
      record.some((entry) => entry.kind === "outcome" && entry.result === "go"),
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
