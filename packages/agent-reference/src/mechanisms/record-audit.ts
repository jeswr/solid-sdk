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
 *   digest. Where the rule names approvers, their recorded answers must satisfy it instead.
 *   Outside: anything else.
 * - Indeterminate (`record-unavailable`): the mandate digest the decision names is not held.
 */
import type { ActionIntent, AuthorisationDecision } from "../core/types.js";
import type { ApprovalsRule } from "../gates/approvals.js";
import { type LedgerEntry, type LedgerHead, verifyLedgerAtHead } from "../store/ledger.js";
import { approvalPart, identifiedAction } from "../wire/approval-release.js";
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
) => (AuthorisationDecision & { readonly approvals?: ApprovalsRule }) | undefined;

const point = (entry: LedgerEntry): ChainPoint => ({ seq: entry.seq, hash: entry.hash });

/** The row of a sent invocation leaves its approval to the row before it. */
export const withBinding = (entry: LedgerEntry, approvalBinding: unknown): LedgerEntry =>
  approvalBinding === undefined || entry.record.approvalBinding !== undefined
    ? entry
    : { ...entry, record: { ...entry.record, approvalBinding } };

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
    /**
     * The ids of the named approvers' answers that the rule of the action counts. None when they
     * don't satisfy it, and `undefined` when the evidence is missing.
     */
    readonly verifyDesignated?: (
      entries: readonly LedgerEntry[],
      release: {
        readonly action: ActionIntent;
        readonly at: string;
        readonly rule: ApprovalsRule;
      },
    ) => Promise<readonly string[] | undefined>;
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
  const designated: LedgerEntry[] = [];
  const decisions = new Map<number, LedgerEntry>();
  const documents = new Map<string, LedgerEntry>();
  const accepted = new Set<string>();
  const agreements = new RecordedAgreements([]);
  const spent = new Set<string>();
  const releasedDocuments = new Map<string, { message: LedgerEntry; actionDigest: string }>();
  const judged: AuditedRelease[] = [];
  const unjudged: (ChainPoint & { checks: string[] })[] = [];
  let pending: LedgerEntry | undefined;
  let message: LedgerEntry | undefined;
  const closed = new Set<string>();
  let checks: LedgerEntry["record"][] = [];
  const bindings = new Map<string, unknown>();
  for (const entry of entries) {
    const record = entry.record as Record<string, unknown>;
    if (record.producer === "core") continue;
    if (record.type === "approval-message-binding")
      bindings.set(String(record.id), record.approvalBinding);
    agreements.append(entry);
    if (record.type === "approval" && typeof record.id === "string")
      approvals.set(record.id, entry);
    if (record.type === "organisation-approval" && typeof record.id === "string")
      designated.push(entry);
    if (record.type === "approval-consumed" && typeof record.id === "string") spent.add(record.id);
    if (record.type === "message-release-aborted") {
      bindings.delete(String(record.id));
      // Checks and authorisation for an aborted release must not judge a later release.
      pending = undefined;
      message = undefined;
      checks = [];
      continue;
    }
    if (record.type === "authorisation-decision") {
      decisions.set(entry.seq, entry);
      // Keep message evidence until the gate decides. A later authorisation cannot establish
      // which action the earlier message released. One that permits the same action again, as a
      // payment's reservation does, leaves the decision that the message names in place.
      const again =
        typeof message?.record.releaseDecision === "number" &&
        record.outcome === "permit" &&
        record.actionDigest === pending?.record.actionDigest;
      if (!again) pending = message ? undefined : entry;
    }
    if (record.type === "message-out") {
      if (typeof record.releaseDecision === "number")
        pending = decisions.get(record.releaseDecision);
      const action = pending?.record.action as ActionIntent | undefined;
      // A second message or a different conversation makes the preceding
      // authorisation unsafe to attribute.
      if (message || !action?.conversation || record.conversation !== action.conversation)
        pending = undefined;
      message = withBinding(entry, bindings.get(String(record.id)));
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
    const prior =
      !message && typeof record.messageId === "string"
        ? documents.get(record.messageId)
        : undefined;
    const linked = message ?? prior;
    const binding = linked?.record.approvalBinding as LinkedBinding | undefined;
    // An empty list names no answer, so it says as little as no list.
    const linkedBinding =
      binding?.links === undefined || (Array.isArray(binding.links) && !binding.links.length)
        ? undefined
        : binding;
    const links = Array.isArray(linkedBinding?.links) ? linkedBinding.links : undefined;
    // The answers of named approvers: those that the message names, or any not used before.
    const answers = designated.filter(
      ({ record: { actionDigest, id } }) =>
        actionDigest === pending?.record.actionDigest &&
        (links ? links.some((link) => link.id === id) : !spent.has(String(id))),
    );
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
        if (linked && typeof linked.record.releaseDecision === "number") {
          const result = await judge(
            pending,
            entry,
            typeof id === "string" ? approvals.get(id) : undefined,
            false,
            evaluate,
            evidence,
            agreements,
            !!chain.prunedThroughSeq,
            linked,
            links,
            answers,
          );
          const kind = linked.record.kind;
          const pair = links?.find(
            ({ intent }) =>
              intent && approvalPart(intent, "accept") && approvalPart(intent, "deliver"),
          );
          const part =
            pair && (kind === "accept" || kind === "deliver")
              ? approvalPart(pair.intent, kind)
              : undefined;
          const validPart =
            !pair ||
            (!!part &&
              (kind === "accept"
                ? pair.actionDigest === result.actionDigest && (!!prior || !accepted.has(pair.id))
                : actionDigest(part) === result.actionDigest && accepted.has(pair.id)));
          const released = identifiedAction(part ?? result.action);
          const linksHold = !linkedBinding
            ? true
            : matchesDocument(linkedBinding, linked, entry) &&
              (await verifyLinks(
                linkedBinding,
                result,
                releasePurpose(
                  linkedBinding.replyContext,
                  result.action,
                  result.at,
                  agreements,
                  !!chain.prunedThroughSeq,
                ),
                !!chain.prunedThroughSeq,
                approvals,
                spent,
                !!prior,
                id,
                pair?.id,
                evidence.verifyApproval,
                evaluate(result.action, result.at, result.mandate)?.approvals ? answers : [],
              ));
          const valid =
            validPart &&
            linked.record.actionDigest === released.actionDigest &&
            linked.record.actionId === released.actionId &&
            (linked.record.id === record.messageId ||
              (record.digestBasis === "action-intent" &&
                record.actionDigest === result.actionDigest)) &&
            (!prior || prior.record.conversation === result.action.conversation) &&
            linksHold !== false;
          const judgedResult = !valid
            ? { ...result, verdict: "outside" as const, reason: "not-authorised" as const }
            : (!passed || linksHold === undefined) && result.verdict === "inside"
              ? {
                  ...result,
                  verdict: "indeterminate" as const,
                  reason: "record-unavailable" as const,
                }
              : result;
          judged.push(judgedResult);
          // The purpose of a held reply can be unknown because its agreement was removed.
          const unknown =
            passed &&
            !!chain.prunedThroughSeq &&
            judgedResult.verdict === "indeterminate" &&
            !!linkedBinding?.intent;
          if ((judgedResult.verdict === "inside" || unknown) && message && linkedBinding) {
            documents.set(String(message.record.id), message);
            for (const link of linkedBinding.links) {
              if (pair?.id === link.id && kind === "accept") accepted.add(link.id);
              else spent.add(link.id);
            }
          }
          pending = undefined;
          message = undefined;
          checks = [];
          continue;
        }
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
          undefined,
          answers,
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

interface LinkedBinding {
  message: string;
  messageDigest: string;
  approval: string;
  ruleDigest?: string;
  intent?: ActionIntent;
  replyContext?: { requestPurpose?: string };
  links: {
    id: string;
    decision: string;
    actionId: string;
    actionDigest: string;
    intent: ActionIntent;
  }[];
}

/** The purpose a held reply is released for. Not known when its agreement left the record. */
type ReleasePurpose = { readonly known: boolean; readonly purpose?: string };

function releasePurpose(
  context: { requestPurpose?: string } | undefined,
  action: ActionIntent,
  at: string,
  agreements: RecordedAgreements,
  pruned: boolean,
): ReleasePurpose {
  if (!context) return { known: true, purpose: action.purpose };
  const purpose = context.requestPurpose ?? agreements.inEffect(action.conversation, at)?.purpose;
  return {
    known: !!purpose || !pruned || agreements.hasFormation(action.conversation),
    purpose: purpose ?? action.purpose,
  };
}

async function verifyLinks(
  binding: LinkedBinding,
  release: AuditedRelease,
  held: ReleasePurpose,
  /** Rows were removed, so an answer that is not there may have been one of them. */
  pruned: boolean,
  approvals: Map<string, LedgerEntry>,
  spent: Set<string>,
  repeat: boolean,
  requiredApproval: unknown,
  pairedApproval: string | undefined,
  verify: Parameters<typeof auditReleases>[2]["verifyApproval"],
  answers: readonly LedgerEntry[],
): Promise<boolean | undefined> {
  let unknown = false;
  if (
    !Array.isArray(binding.links) ||
    !binding.links.some((link) => link.id === binding.approval) ||
    (typeof requiredApproval === "string" &&
      !binding.links.some((link) => link.id === requiredApproval))
  )
    return false;
  for (const link of binding.links) {
    // `judge` checked these together, under the rule of the release.
    const answer = answers.find(({ record }) => record.id === link.id);
    const approval = answer ?? approvals.get(link.id);
    const intent = link.intent;
    const combined = binding.intent && binding.ruleDigest && binding.approval === link.id;
    const other = link.actionDigest !== release.actionDigest && link.id !== pairedApproval;
    // The question about the reply itself can have the purpose of the request that it answers.
    const reply = combined || (other && binding.replyContext);
    // An action that states no purpose leaves it to the question about the message.
    const stated = reply ? held.known : release.action.purpose !== undefined;
    const expected = reply ? held.purpose : release.action.purpose;
    if (
      (!approval && !pruned) ||
      !intent ||
      link.decision !== "approve" ||
      (approval && approval.record.decision !== link.decision) ||
      (!repeat && spent.has(link.id)) ||
      identifiedAction(intent).actionId !== link.actionId ||
      actionDigest(intent) !== link.actionDigest ||
      (approval && approval.record.actionDigest !== link.actionDigest) ||
      intent.conversation !== release.action.conversation ||
      (other &&
        (intent.action !== "distribute" ||
          intent.parameters.messageDigest !== binding.messageDigest ||
          intent.recipient !== release.action.recipient ||
          (stated && intent.purpose !== expected)))
    )
      return false;
    if (other && reply && !held.known && intent.purpose !== release.action.purpose) unknown = true;
    if (!approval) {
      unknown = true;
      continue;
    }
    if (answer) continue;
    if (
      !(await verify?.(approval, {
        action: combined ? release.action : intent,
        digest: link.actionDigest,
        at: release.at,
        ...(combined && binding.intent && binding.ruleDigest
          ? { heldRelease: { intent: binding.intent, ruleDigest: binding.ruleDigest } }
          : {}),
      }))
    )
      return false;
  }
  return unknown ? undefined : true;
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
  links?: LinkedBinding["links"],
  answers: readonly LedgerEntry[] = [],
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
  if (again.approvals && again.outcome !== "deny") {
    // A message names the answers it rests on. Without them, nothing says which it used.
    if (!links && (message || typeof releaseEntry.record.messageId === "string"))
      return indeterminate;
    if (
      pruned &&
      links?.some(
        ({ id, actionDigest }) =>
          actionDigest === digest && !answers.some(({ record }) => record.id === id),
      )
    )
      return indeterminate;
    const counted = await evidence.verifyDesignated?.(answers, {
      action,
      at: releaseEntry.at,
      rule: again.approvals,
    });
    if (counted === undefined) return indeterminate;
    // It names exactly the answers that the rule counts, and no other.
    approved =
      counted.length > 0 &&
      (!links || answers.every(({ record }) => counted.includes(String(record.id))));
  } else if (
    again.outcome === "approval-required" &&
    !spent &&
    typeof recorded.approval === "string"
  ) {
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
    const { known, purpose } = releasePurpose(context, action, releaseEntry.at, agreements, pruned);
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
    const missingPurpose = bound && !known && held.purpose !== purpose;
    const linked = bound && (held.purpose === purpose || missingPurpose);
    const pair = links?.find(
      ({ id, intent }) =>
        id === recorded.approval &&
        intent &&
        message?.record.kind === "deliver" &&
        actionDigest(approvalPart(intent, "deliver") ?? intent) === digest,
    );
    const approvedDigest = linked && held ? actionDigest(held) : (pair?.actionDigest ?? digest);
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
      (links
        ? true
        : await evidence.verifyApproval?.(approval, {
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
  const inside = approved || (!again.approvals && again.outcome === "permit");
  return {
    ...base,
    recomputed: again.outcome,
    verdict: inside ? "inside" : "outside",
    reason: inside ? "within-mandate" : "not-authorised",
  };
}
