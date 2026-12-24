// AUTHORED-BY Claude Opus 5.6
/**
 * Reads one agent's record on its own and checks it against Answerable Core section 7:
 * CORE-R-1 (what has an entry), CORE-R-2 (what an entry states), CORE-R-3 (later alteration is
 * detectable) and the recording order of CORE-E-4. It trusts nothing outside the entries
 * except the head the writer kept.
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
  /** CORE-R-1: questions were recorded and no outcome followed. */
  | "outcome-missing"
  /** CORE-R-1: an action was held and no request to a person is recorded for it. */
  | "request-missing"
  /** CORE-R-1: an outcome rests on an approval and no reply is recorded for the action. */
  | "reply-missing"
  /** CORE-R-1: an action was released and no entry says it was taken. */
  | "action-missing"
  /** CORE-R-2: the entry lacks one of the fields the clause lists. */
  | "field-missing"
  /** CORE-R-2: the digest is a placeholder that identifies no message or action. */
  | "subject-placeholder"
  /** CORE-R-2: the entry says that no configuration was in force. */
  | "configuration-none"
  /** CORE-R-3: the chain, its seals or its head do not verify. */
  | "chain-broken"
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

/** An agent that took nothing up has an empty record, which tests no clause. */
export type ClauseResult = "holds" | "fails" | "not-exercised";

export interface RecordReport {
  /** Entries of each kind CORE-R-1 names. */
  readonly counts: Readonly<Record<EntryKind, number>>;
  readonly findings: readonly RecordFinding[];
  readonly clauses: Readonly<Record<RecordClause, ClauseResult>>;
}

/** The kinds of entry CORE-R-1 requires, and the record types the engine writes for each. */
const KINDS = {
  question: ["gate-check"],
  outcome: ["gate-decision"],
  request: ["approval-requested"],
  reply: ["approval"],
  action: ["message-out", "activity"],
  result: ["outcome"],
} as const;
export type EntryKind = keyof typeof KINDS;
const kindOf = new Map<string, EntryKind>(
  Object.entries(KINDS).flatMap(([kind, types]) =>
    types.map((type) => [type, kind as EntryKind] as const),
  ),
);
const PLACEHOLDERS = new Set(["observation", "attempt"]);

/**
 * The field names that carry each thing CORE-R-2 lists. The question, its result, the reason
 * and the rule belong to the entries for questions and outcomes. The time, the subject and the
 * configuration are required of every entry CORE-R-1 names.
 */
function missingFields(entry: LedgerEntry, kind: EntryKind): string[] {
  const { record } = entry;
  const has = (...names: string[]) =>
    names.some((name) => typeof record[name] === "string" && record[name] !== "");
  const missing = [];
  if (!has("at", "startedAt") && !entry.at) missing.push("time");
  // An action has no identifier of its own: its digest is one.
  const named =
    has("actionDigest") || has("messageDigest") || (record.type === "message-out" && has("digest"));
  if (!named) missing.push("subject");
  if (!has("configuration")) missing.push("configuration");
  if (kind === "question" || kind === "outcome") {
    if (kind === "question" && !has("check")) missing.push("question");
    if (!has(kind === "question" ? "verdict" : "outcome")) missing.push("result");
    if (!has("reason")) missing.push("reason");
    if (!has("rule")) missing.push("rule");
  }
  return missing;
}

export function verifyCoreRecord(
  entries: readonly LedgerEntry[],
  head: LedgerHead | undefined,
): RecordReport {
  const findings: RecordFinding[] = [];
  const counts = { question: 0, outcome: 0, request: 0, reply: 0, action: 0, result: 0 };
  const find = (
    clause: RecordClause,
    problem: RecordProblem,
    detail: string,
    entry?: LedgerEntry,
  ) => {
    findings.push({
      clause,
      problem,
      ...(entry ? { seq: entry.seq, type: entry.record.type } : {}),
      detail,
    });
  };

  const chain = verifyLedgerAtHead(entries, head);
  if (!chain.ok) find("CORE-R-3", "chain-broken", chain.problem ?? "the chain does not verify");

  // Question entries not yet named by an outcome, by the digest the outcome names them by.
  const open = new Map<string, LedgerEntry[]>();
  const actionsNamed = (type: string, digest: unknown, decision?: string) =>
    entries.filter(
      ({ record }) =>
        record.type === type &&
        record.actionDigest === digest &&
        (decision === undefined || record.decision === decision),
    );
  const text = (value: unknown) => (typeof value === "string" ? value : "");

  for (const entry of entries) {
    const { record, seq } = entry;
    const kind = kindOf.get(record.type);
    if (!kind) continue;
    counts[kind]++;
    const missing = missingFields(entry, kind);
    if (missing.length) find("CORE-R-2", "field-missing", missing.join(", "), entry);
    if (PLACEHOLDERS.has(text(record.digestBasis)))
      find("CORE-R-2", "subject-placeholder", text(record.digestBasis), entry);
    if (record.configuration === CONFIGURATION_NONE_SELECTED)
      find("CORE-R-2", "configuration-none", "no configuration selected", entry);

    if (kind === "question") {
      const digest = digestOf(record);
      open.set(digest, [...(open.get(digest) ?? []), entry]);
      continue;
    }
    if (kind !== "outcome") continue;

    const { actionDigest, messageId, outcome, reason } = record;
    const subject = text(messageId) || text(actionDigest);
    const named = Array.isArray(record.checks) ? record.checks.map(String) : [];
    for (const digest of named) {
      const waiting = open.get(digest);
      if (!waiting?.length) find("CORE-R-1", "question-missing", digest, entry);
      else if (waiting.length === 1) open.delete(digest);
      else open.set(digest, waiting.slice(1));
    }
    const replies = (decision: string) =>
      actionsNamed("approval", actionDigest, decision).filter((reply) => reply.seq < seq);
    const refusedByPerson = reason === "approval-denied" && replies("deny").length > 0;
    if (!named.length && !refusedByPerson)
      find("CORE-R-1", "outcome-without-question", `${text(outcome)} ${text(reason)}`, entry);

    if (outcome === "ask-principal") {
      const requests = actionsNamed("approval-requested", actionDigest);
      if (!requests.some((request) => request.seq > seq))
        find("CORE-R-1", "request-missing", subject, entry);
    }
    if (outcome !== "go") continue;
    if (reason === "approval-given" && !replies("approve").length)
      find("CORE-R-1", "reply-missing", subject, entry);
    if (messageId === undefined) {
      // An activity entry names no action, so only a later result shows how this came out.
      if (!entries.some((later) => later.seq > seq && later.record.type === "outcome"))
        find("CORE-E-4", "result-missing", subject, entry);
      continue;
    }
    const sent = entries.filter(
      ({ record: out }) => out.type === "message-out" && out.id === messageId,
    );
    if (!sent.length) find("CORE-R-1", "action-missing", subject, entry);
    else if (!sent.some((out) => out.seq > seq))
      find("CORE-E-4", "result-missing", `${subject}: sent before the decision, no result`, entry);
  }
  for (const [first] of open.values())
    if (first)
      find(
        "CORE-R-1",
        "outcome-missing",
        `${text(first.record.check)} ${text(first.record.verdict)}`,
        first,
      );

  const clauses = Object.fromEntries(
    RECORD_CLAUSES.map((clause): [RecordClause, ClauseResult] => [
      clause,
      findings.some((finding) => finding.clause === clause)
        ? "fails"
        : counts.outcome
          ? "holds"
          : "not-exercised",
    ]),
  ) as Record<RecordClause, ClauseResult>;
  return { counts, findings, clauses };
}
