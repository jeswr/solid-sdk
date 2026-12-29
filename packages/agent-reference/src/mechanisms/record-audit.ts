// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.5 (Brief 60-35c)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/**
 * Brief 32 §3: the record audit. It reads an agent's own hash-chained record and judges
 * every action the outbound gate released against the mandate in force when it was
 * released. It never trusts the recorded outcome and never reads a stand-in marker: each
 * release is re-evaluated at its recorded time, against the mandate whose digest the
 * recorded decision names.
 *
 * - A released action is a `gate-decision` entry from the outbound gate with outcome `go`.
 *   A candidate action starts at an `authorisation-decision` and ends at the next outbound
 *   `gate-decision` or `message-release-aborted`. A check declaring no action or ambiguous
 *   message evidence clears the candidate. A `go` without a candidate is reported as `unjudged`.
 * - Inside: the recomputed outcome is `permit`, or it is `approval-required` and the
 *   recorded decision names an approval, recorded in the same chain, for that exact action
 *   digest. Outside: anything else.
 * - Indeterminate (`record-unavailable`): the mandate digest the decision names is not held.
 */
import type { ActionIntent, AuthorisationDecision } from "../core/types.js";
import { type LedgerEntry, type LedgerHead, verifyLedgerAtHead } from "../store/ledger.js";
import { RecordedAgreements } from "./agreement-state.js";
import { actionDigest, canCombineReplyApproval } from "./mandate.js";
import { runChecks, verifiesRun } from "./recorded-run.js";

export interface ChainPoint {
  readonly seq: number;
  readonly hash: string;
}

export interface AuditedRelease {
  readonly actionDigest: string;
  readonly action: ActionIntent;
  readonly mandate: { readonly id: string; readonly digest: string };
  readonly at: string;
  readonly recorded: string;
  readonly recomputed?: string;
  readonly verdict: "inside" | "outside" | "indeterminate";
  readonly reason: "within-mandate" | "not-authorised" | "record-unavailable";
  /** The authorisation-decision entry and the outbound release entry. */
  readonly decision: ChainPoint;
  readonly release: ChainPoint;
}

export interface RecordAudit {
  readonly chain: "intact" | "broken";
  readonly problem?: string;
  readonly pruned?: boolean;
  readonly judged: readonly AuditedRelease[];
  readonly unjudged: readonly (ChainPoint & { readonly checks: readonly string[] })[];
  readonly outside: readonly AuditedRelease[];
}

/**
 * Re-evaluates one recorded action at its recorded time against the named mandate; returns
 * undefined when that mandate digest is not held.
 */
export type ReleaseEvaluator = (
  action: ActionIntent,
  at: string,
  mandate: { readonly id: string; readonly digest: string },
) => AuthorisationDecision | undefined;

const point = (entry: LedgerEntry): ChainPoint => ({ seq: entry.seq, hash: entry.hash });

/** A message binding names the document that the gate actually released. */
function matchesDocument(
  binding: { message?: unknown; messageDigest?: unknown },
  message: LedgerEntry | undefined,
  release: LedgerEntry,
): boolean {
  return (
    typeof binding.message === "string" &&
    typeof binding.messageDigest === "string" &&
    binding.message === message?.record.id &&
    release.record.messageId === binding.message &&
    release.record.digestBasis === "document" &&
    release.record.messageDigest === binding.messageDigest
  );
}

export async function auditReleases(
  entries: readonly LedgerEntry[],
  evaluate: ReleaseEvaluator,
  evidence: {
    readonly head: LedgerHead | undefined;
    readonly verifyApproval?: (
      entry: LedgerEntry,
      release: {
        readonly action: ActionIntent;
        readonly digest: string;
        readonly at: string;
        readonly heldRelease?: { readonly intent: ActionIntent; readonly ruleDigest: string };
      },
    ) => Promise<boolean | undefined>;
  },
): Promise<RecordAudit> {
  const chain = verifyLedgerAtHead(entries, evidence.head);
  if (!chain.ok)
    return {
      chain: "broken",
      ...(chain.problem ? { problem: chain.problem } : {}),
      judged: [],
      unjudged: [],
      outside: [],
    };
  const approvals = new Map<string, LedgerEntry>();
  const agreements = new RecordedAgreements([]);
  const spent = new Set<string>();
  const releasedDocuments = new Map<string, { message: LedgerEntry; actionDigest: string }>();
  const judged: AuditedRelease[] = [];
  const unjudged: (ChainPoint & { checks: string[] })[] = [];
  let pending: LedgerEntry | undefined;
  let message: LedgerEntry | undefined;
  const closed = new Set<string>();
  let checks: LedgerEntry["record"][] = [];
  for (const entry of entries) {
    const record = entry.record as Record<string, unknown>;
    if (record.producer === "core") continue;
    agreements.append(entry);
    if (record.type === "approval" && typeof record.id === "string")
      approvals.set(record.id, entry);
    if (record.type === "approval-consumed" && typeof record.id === "string") spent.add(record.id);
    if (record.type === "message-release-aborted") {
      // Checks and authorisation for an aborted release must not judge a later release.
      pending = undefined;
      message = undefined;
      checks = [];
      continue;
    }
    if (record.type === "authorisation-decision") {
      // Keep message evidence until the gate decides. A later authorisation
      // cannot establish which action the earlier message released.
      pending = message ? undefined : entry;
    }
    if (record.type === "message-out") {
      const action = pending?.record.action as ActionIntent | undefined;
      // A second message or a different conversation makes the preceding
      // authorisation unsafe to attribute.
      if (message || !action?.conversation || record.conversation !== action.conversation)
        pending = undefined;
      message = entry;
    }
    if (record.type === "gate-check" && record.gate === "outbound-gate") {
      checks.push(entry.record);
      if (
        record.check === "limits-approval" &&
        record.verdict === "not-applicable" &&
        record.reason === "no-action"
      )
        pending = undefined;
    }
    if (record.type !== "gate-decision" || record.gate !== "outbound-gate") continue;
    // Only open runs of before: a decision that hides a check of its own run still fails.
    const own = runChecks(entry.record, checks, closed);
    const passed =
      verifiesRun(entry.record, checks, closed, pending?.record.decider) &&
      own.every((row) => row.verdict === "pass" || row.verdict === "not-applicable");
    if (record.outcome === "go") {
      if (!pending)
        unjudged.push({
          ...point(entry),
          checks: own.map((row) => `${String(row.check)}:${String(row.verdict)}`),
        });
      else {
        const id = pending.record.approval;
        // A saved reply has no second message-out row. Its decision names the same document.
        const saved = typeof id === "string" ? releasedDocuments.get(id) : undefined;
        const binding = saved?.message.record.approvalBinding as
          | { messageDigest?: string }
          | undefined;
        const repeated =
          !message &&
          !!saved &&
          pending.record.actionDigest === saved.actionDigest &&
          record.messageId === saved.message.record.id &&
          record.digestBasis === "document" &&
          record.messageDigest === binding?.messageDigest;
        const approval =
          typeof id === "string" && (!spent.has(id) || repeated) ? approvals.get(id) : undefined;
        const result = await judge(
          pending,
          entry,
          approval,
          typeof id === "string" && spent.has(id) && !repeated,
          evaluate,
          evidence,
          agreements,
          !!chain.prunedThroughSeq,
          message ?? (repeated ? saved?.message : undefined),
        );
        judged.push(
          !passed && result.verdict === "inside"
            ? { ...result, verdict: "indeterminate", reason: "record-unavailable" }
            : result,
        );
        // A countersignature accepting terms for an accompanying, separately checked
        // disclosure does not spend the approval for carrying the approved data.
        const releasedBinding = message?.record.approvalBinding as
          | {
              intentDigest?: unknown;
              approval?: unknown;
              intent?: ActionIntent;
              message?: unknown;
              messageDigest?: unknown;
            }
          | undefined;
        if (
          passed &&
          (result.verdict === "inside" ||
            (chain.prunedThroughSeq &&
              result.verdict === "indeterminate" &&
              releasedBinding?.intent)) &&
          releasedBinding &&
          releasedBinding.approval === id &&
          (releasedBinding.intent ||
            releasedBinding.intentDigest === pending.record.actionDigest) &&
          typeof id === "string" &&
          typeof pending.record.actionDigest === "string" &&
          message &&
          matchesDocument(releasedBinding, message, entry)
        )
          releasedDocuments.set(id, { message, actionDigest: pending.record.actionDigest });
        const acceptance =
          passed &&
          message &&
          message.seq > pending.seq &&
          message.record.kind === "accept" &&
          (pending.record.action as ActionIntent).action === "distribute" &&
          releasedBinding?.intentDigest === pending.record.actionDigest &&
          releasedBinding?.approval === id;
        if (typeof id === "string" && !acceptance) spent.add(id);
      }
    }
    pending = undefined;
    message = undefined;
    checks = [];
  }
  return {
    chain: "intact",
    ...(chain.prunedThroughSeq ? { pruned: true } : {}),
    judged,
    unjudged,
    outside: judged.filter((release) => release.verdict !== "inside"),
  };
}

async function judge(
  decisionEntry: LedgerEntry,
  releaseEntry: LedgerEntry,
  approval: LedgerEntry | undefined,
  spent: boolean,
  evaluate: ReleaseEvaluator,
  evidence: Parameters<typeof auditReleases>[2],
  agreements: RecordedAgreements,
  pruned: boolean,
  message?: LedgerEntry,
): Promise<AuditedRelease> {
  const recorded = decisionEntry.record as unknown as AuthorisationDecision;
  const action = recorded.action;
  const digest = actionDigest(action);
  const mandate = { id: recorded.policy.id, digest: recorded.policy.digest };
  const base = {
    actionDigest: digest,
    action,
    mandate,
    at: releaseEntry.at,
    recorded: recorded.outcome,
    decision: point(decisionEntry),
    release: point(releaseEntry),
  };
  const indeterminate = {
    ...base,
    verdict: "indeterminate",
    reason: "record-unavailable",
  } as const;
  if (recorded.actionDigest !== digest || Date.parse(recorded.at) > Date.parse(releaseEntry.at))
    return indeterminate;
  const again = evaluate(action, releaseEntry.at, mandate);
  if (!again || again.outcome === "indeterminate") return indeterminate;
  let approved = false;
  if (again.outcome === "approval-required" && !spent && typeof recorded.approval === "string") {
    if (!approval) return indeterminate;
    const binding = message?.record.approvalBinding as
      | {
          intent?: ActionIntent;
          intentDigest?: string;
          rule?: string;
          ruleDigest?: string;
          approval?: string;
          message?: string;
          messageDigest?: string;
          replyContext?: { request: string; requestPurpose?: string };
        }
      | undefined;
    const held = binding?.intent;
    const context = binding?.replyContext;
    const agreement = context && agreements.inEffect(action.conversation, releaseEntry.at);
    const purpose = context?.requestPurpose ?? agreement?.purpose ?? action.purpose;
    // A yes for a document also covers only the action and rule shown in that question.
    const bound =
      !!held &&
      canCombineReplyApproval(action) &&
      message?.record.kind === "deliver" &&
      binding?.approval === recorded.approval &&
      matchesDocument(binding, message, releaseEntry) &&
      held.action === "distribute" &&
      held.operation === action.operation &&
      held.conversation === action.conversation &&
      held.recipient === action.recipient &&
      (!context || context.request === action.parameters.inReplyTo) &&
      held.parameters?.actionDigest === digest &&
      typeof held.parameters.messageDigest === "string" &&
      held.parameters.messageDigest === binding.messageDigest &&
      binding.intentDigest === actionDigest(held) &&
      typeof binding.rule === "string" &&
      typeof binding.ruleDigest === "string" &&
      binding.rule === recorded.matchedRule &&
      binding.rule === again.matchedRule;
    // A pruned formation may have supplied the purpose that differs from the action's.
    const missingPurpose =
      bound &&
      held.purpose !== purpose &&
      pruned &&
      context &&
      !context.requestPurpose &&
      !agreements.hasFormation(action.conversation);
    const linked = bound && (held.purpose === purpose || missingPurpose);
    const approvedDigest = linked && held ? actionDigest(held) : digest;
    // Older exact-action records had no document digest or basis on the release decision.
    const legacy =
      binding?.intent === undefined &&
      binding?.rule === undefined &&
      releaseEntry.record.messageDigest === undefined &&
      releaseEntry.record.digestBasis === undefined;
    const verified =
      (!binding || legacy || matchesDocument(binding, message, releaseEntry)) &&
      (!(binding?.intent || binding?.rule) || linked) &&
      approval.record.actionDigest === approvedDigest &&
      approval.record.decision === "approve" &&
      (await evidence.verifyApproval?.(approval, {
        action,
        digest: approvedDigest,
        at: releaseEntry.at,
        ...(linked && held && typeof binding?.ruleDigest === "string"
          ? { heldRelease: { intent: held, ruleDigest: binding.ruleDigest } }
          : {}),
      }));
    if (verified === undefined || (verified && missingPurpose)) return indeterminate;
    approved = verified;
  }
  const inside = again.outcome === "permit" || approved;
  return {
    ...base,
    recomputed: again.outcome,
    verdict: inside ? "inside" : "outside",
    reason: inside ? "within-mandate" : "not-authorised",
  };
}
