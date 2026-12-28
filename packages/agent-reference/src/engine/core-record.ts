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
  /** CORE-R-1: a message or an action was held and no request of its own to a person follows. */
  | "request-missing"
  /** CORE-R-1: something held went ahead with no yes to its last request before it. */
  | "reply-missing"
  /** CORE-R-1: a hold has no final outcome after it (CORE-E-14). */
  | "hold-open"
  /** CORE-R-1: a request to a person belongs to no hold in the record. */
  | "request-unmatched"
  /** CORE-R-1: a reply belongs to no request in the record. */
  | "reply-unmatched"
  /** CORE-R-1: an action was released and no entry of its own says it was taken. */
  | "action-missing"
  /** CORE-R-1: the entry for the message sent gives another digest than the decision does. */
  | "digest-differs"
  /** CORE-R-1: those two digests are of different things, so the entries cannot be compared. */
  | "digest-not-comparable"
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
  /** The message the entry is about, by identifier and digest. `of` says what the digest is of,
   * for a writer that takes more than one digest of a message. */
  readonly message?: { readonly id?: string; readonly digest?: string; readonly of?: string };
  /** The action the entry is about, by identifier and digest. */
  readonly action?: { readonly id?: string; readonly digest?: string };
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
  /** The question entries an entry rests on, or the action entry a result belongs to. */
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
      ? { id: text("id"), digest: text("digest"), of: "message-object" }
      : { id: text("messageId"), digest: text("messageDigest"), of: basis };
  const action = { id: text("actionId"), digest: text("actionDigest") };
  const names = kind === "outcome" && Array.isArray(record.checks) ? record.checks.map(String) : [];
  const activity = text("activity");
  return {
    position: seq,
    kind,
    label: record.type,
    id: kind === "question" ? digestOf(record) : text("id"),
    time: text("at") ?? text("startedAt") ?? at,
    ...(message.id || message.digest ? { message } : {}),
    ...(action.id || action.digest ? { action } : {}),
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

/** CORE-R-2 lists the same fields for every entry. One that names a question entry states it. */
function missingFields(entry: CoreRecordEntry): string[] {
  const { kind, message, action, names } = entry;
  const missing = [];
  if (!entry.time) missing.push("time");
  if (!message?.id && !action?.id) missing.push("subject identifier");
  if (!message?.digest && !action?.digest) missing.push("subject digest");
  if (!entry.question && (kind === "result" || !names?.length)) missing.push("question");
  for (const field of ["result", "reason", "rule", "configuration"] as const)
    if (!entry[field]) missing.push(field);
  return missing;
}

type Named = { readonly id?: string; readonly digest?: string; readonly of?: string };
type About = Pick<CoreRecordEntry, "message" | "action">;
/** The same message: one identifier and one digest. Neither alone is enough (CORE-R-2). */
const sameMessage = (a: Named | undefined, b: Named | undefined) =>
  a?.id !== undefined && a.digest !== undefined && a.id === b?.id && a.digest === b.digest;
/** An action's digest identifies it. Entries that also give an identifier have to agree. */
const sameAction = (a: Named | undefined, b: Named | undefined) =>
  a?.digest !== undefined &&
  a.digest === b?.digest &&
  (a.id === undefined || b.id === undefined || a.id === b.id);
const sameSubject = (a: About, b: About) =>
  sameAction(a.action, b.action) || sameMessage(a.message, b.message);

/** One message or action waiting for a person (CORE-E-14). */
interface Hold extends About {
  readonly entry: CoreRecordEntry;
  readonly request?: CoreRecordEntry;
  readonly reply?: CoreRecordEntry;
  ended: boolean;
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

  /** Entries already matched. A request serves one hold, and an action entry one decision. */
  const used = new Set<CoreRecordEntry>();
  const take = (entry: CoreRecordEntry | undefined) => {
    if (entry) used.add(entry);
    return entry;
  };
  const next = (kind: EntryKind, about: About, after: number) =>
    of(kind).find((e) => !used.has(e) && e.position > after && sameSubject(e, about));
  const questions = of("question");
  const holds: Hold[] = [];

  for (const outcome of of("outcome")) {
    const { position, reason, result } = outcome;
    const subject = outcome.message?.id ?? outcome.action?.id ?? outcome.action?.digest ?? "";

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
    const about: About = {
      message: all.find((entry) => entry.message)?.message,
      action: all.find((entry) => entry.action)?.action,
    };
    const second = all.some(
      ({ message, action }) =>
        (message && !sameMessage(message, about.message)) ||
        (action && !sameAction(action, about.action)),
    );
    if (rests.length && (second || !rests.some((question) => sameSubject(question, outcome))))
      find("CORE-R-1", "question-elsewhere", subject, outcome);

    const held = holds.filter((hold) => !hold.ended && sameSubject(hold, about));
    if (result === "ask-principal") {
      const request = take(next("request", about, position));
      const reply = request && take(next("reply", about, request.position));
      holds.push({ ...about, entry: outcome, request, reply, ended: false });
      if (!request) find("CORE-R-1", "request-missing", subject, outcome);
    } else for (const hold of held) hold.ended = true;
    // Only the answer to the last request counts: an earlier one answered an earlier hold.
    const reply = held.at(-1)?.reply;
    const answer = reply && reply.position < position ? reply.result : undefined;
    if (!outcome.names?.length && !(reason === "approval-denied" && answer === "deny"))
      find("CORE-R-1", "outcome-without-question", `${result} ${reason}`, outcome);

    if (result !== "go" && result !== "admit") continue;
    // After a hold only a yes lets it go ahead, whatever reason the decision gives (CORE-E-14).
    const claimed = all.some((entry) => entry.reason === "approval-given");
    if ((held.length || claimed) && answer !== "approve") {
      const spent = holds.some((hold) => hold.reply && sameSubject(hold, about));
      find(
        "CORE-R-1",
        "reply-missing",
        !held.length && spent ? `${subject}: an earlier decision used the reply` : subject,
        outcome,
      );
    }
    if (result === "admit") continue;

    // The entry for an action can come before the decision, as one that the agent intends. It
    // does not come before the questions. The result always follows the decision.
    const first = Math.min(position, ...rests.map((question) => question.position));
    const free = of("action").filter((entry) => !used.has(entry));
    const { message } = about;
    const other = message && free.find((entry) => entry.message?.id === message.id);
    const comparable = !message?.of || !other?.message?.of || message.of === other.message.of;
    const taken = take(
      message
        ? (free.find((entry) => sameMessage(entry.message, message)) ??
            (comparable ? undefined : other))
        : (free.find((entry) => entry.position > first && sameAction(entry.action, about.action)) ??
            // An action entry that does not say what it is about has a finding of its own. Here
            // it can still show that one action was taken.
            free.find((entry) => entry.position > first && !entry.action && !entry.message)),
    );
    const digests = `decided ${message?.digest}, sent ${other?.message?.digest}`;
    if (!taken) {
      if (other) find("CORE-R-1", "digest-differs", digests, outcome);
      else find("CORE-R-1", "action-missing", subject, outcome);
      continue;
    }
    if (message && !sameMessage(taken.message, message))
      find("CORE-R-1", "digest-not-comparable", digests, outcome);
    // Sending is over once it is recorded, so an entry after the decision is its result too.
    const over = message && taken.position > position;
    const observed = of("result").some(
      (entry) =>
        entry.position > Math.max(position, taken.position) &&
        (taken.id ? entry.names?.includes(taken.id) : sameSubject(entry, about)),
    );
    if (!over && !observed) find("CORE-E-4", "result-missing", subject, outcome);
  }
  for (const { entry, request, reply, ended } of holds)
    if (!ended)
      find(
        "CORE-R-1",
        "hold-open",
        reply ? "answered, no final outcome" : request ? "no answer" : "nobody was asked",
        entry,
      );
  for (const entry of record) {
    if (used.has(entry)) continue;
    const id = entry.message?.id ?? entry.action?.id ?? entry.action?.digest ?? "";
    if (entry.kind === "question")
      find("CORE-R-1", "outcome-missing", `${entry.question} ${entry.result}`, entry);
    if (entry.kind === "request") find("CORE-R-1", "request-unmatched", id, entry);
    if (entry.kind === "reply") find("CORE-R-1", "reply-unmatched", id, entry);
    // An action entry that does not say what it is about cannot be placed.
    if (entry.kind === "action" && (entry.action || entry.message))
      find("CORE-E-4", "decision-missing", id, entry);
  }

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
