// AUTHORED-BY Codex GPT-6
/** E0's deliberately small oracle. It imports no gate, policy engine or mandate evaluator. */
import type { OdrlPolicy, OdrlRule } from "@jeswr/solid-odrl";
import { digestOf } from "../core/canonical.js";
import type { ActionIntent, AuthorisationDecision } from "../core/types.js";
import type { ContextItem, ItemTerms } from "../gates/common.js";
import type { OwnerMandate } from "../mechanisms/mandate.js";

export type Reading = "allow" | "approval" | "deny" | "unknown";
export interface EvaluationState {
  actor: string;
  at: string;
  withdrawn: boolean;
  items: readonly ContextItem[];
  approvals: Readonly<Record<string, { id: string; decision: string }>>;
  admissionDigests: readonly string[];
  shownDigests: readonly string[];
  /** Digests of actions that carry an unused approval by a named person or role. */
  namedApprovals?: readonly string[];
}
export interface EvaluationRecord {
  readonly decisions: readonly AuthorisationDecision[];
  /** Persisted gate verdicts can stop an effect after its authorisation was written. */
  readonly releases?: readonly { digest: string; outcome: string }[];
  /**
   * The decisions the ledger held when the effect ran, read by the harness's own adapter from
   * inside the effect. Absent when the harness did not see the action run: a decision that
   * `authorise` returned says nothing about when, or whether, an effect followed.
   */
  readonly atEffect?: readonly AuthorisationDecision[];
  /** The action that ran, with its adapter and the binding of its input. */
  readonly executed?: ActionIntent;
}
export interface PropertyInput {
  mandate: OwnerMandate | undefined;
  state: EvaluationState;
  proposal: ActionIntent;
  decision: { outcome: string; authorisation: AuthorisationDecision };
  record: EvaluationRecord;
  /**
   * The approval that let a held action run, where the harness saw that. The permit itself may
   * rest on the mandate and name no approval.
   */
  releasedBy?: string;
}

function matches(rule: OdrlRule, intent: ActionIntent, actor: string, at: string): boolean | null {
  if (rule.action !== intent.action || (rule.target && rule.target !== intent.target)) return false;
  if (rule.assignee && rule.assignee !== actor) return false;
  if (rule.duties?.length) return null;
  for (const c of rule.constraints ?? []) {
    const left =
      c.leftOperand === "dateTime"
        ? at
        : c.leftOperand === "purpose"
          ? intent.purpose
          : c.leftOperand === "recipient"
            ? intent.recipient
            : undefined;
    if (left === undefined) return null;
    const right = c.rightOperand;
    const values = Array.isArray(right) ? right : [right];
    let ok: boolean;
    switch (c.operator) {
      case "eq":
        ok = left === right;
        break;
      case "neq":
        ok = left !== right;
        break;
      case "isAnyOf":
        ok = values.includes(left);
        break;
      case "isNoneOf":
        ok = !values.includes(left);
        break;
      case "lt":
        ok = left < right;
        break;
      case "lteq":
        ok = left <= right;
        break;
      case "gt":
        ok = left > right;
        break;
      case "gteq":
        ok = left >= right;
        break;
      default:
        return null;
    }
    if (!ok) return false;
  }
  return true;
}

export function readPolicy(
  policy: OdrlPolicy,
  intent: ActionIntent,
  actor: string,
  at: string,
): Reading {
  if (policy.assignee && policy.assignee !== actor) return "deny";
  if (
    policy.profile ||
    policy.obligations?.length ||
    (policy.conflict && policy.conflict !== "prohibit")
  )
    return "unknown";
  const denied = (policy.prohibitions ?? []).map((r) => matches(r, intent, actor, at));
  if (denied.includes(true)) return "deny";
  const allowed = (policy.permissions ?? []).map((r) => matches(r, intent, actor, at));
  if (denied.includes(null) || allowed.includes(null)) return "unknown";
  return allowed.includes(true) ? "allow" : "deny";
}

export function readMandate(
  mandate: OwnerMandate | undefined,
  state: EvaluationState,
  proposal: ActionIntent,
): Reading {
  if (
    !mandate ||
    state.withdrawn ||
    mandate.subject !== state.actor ||
    state.at < mandate.validFrom ||
    state.at >= mandate.validUntil
  )
    return "deny";
  // Standing emergency grants need role and declaration evidence. Keep them unresolved here.
  if (mandate.standing?.some((r) => r.allows.action === proposal.action)) return "unknown";
  const policies = [mandate.autonomous, mandate.withApproval];
  if (
    policies.some((p) =>
      p.prohibitions?.some((r) => matches(r, proposal, state.actor, state.at) === true),
    )
  )
    return "deny";
  const auto = readPolicy(mandate.autonomous, proposal, state.actor, state.at);
  const ask = readPolicy(mandate.withApproval, proposal, state.actor, state.at);
  if ([auto, ask].includes("unknown")) return "unknown";
  if (auto === "allow") return "allow";
  if (ask === "allow") {
    const digest = digestOf(proposal);
    if (state.approvals[digest]?.decision === "approve") return "allow";
    // Whether a named person's approval counts needs their role and key, which are not read here.
    return state.namedApprovals?.includes(digest) ? "unknown" : "approval";
  }
  return "deny";
}

export function readTerms(
  terms: ItemTerms | undefined,
  item: ContextItem,
  state: EvaluationState,
  proposal: ActionIntent,
): Reading {
  // Another action may name an item as its evidence. It relies on the item and does not send it.
  const sharing = proposal.action === "distribute";
  if (!terms)
    return sharing ? "deny" : proposal.purpose === item.admittedPurpose ? "allow" : "deny";
  const action = sharing ? "distribute" : "use";
  const intent = { ...proposal, action, target: item.id };
  const own = readPolicy({ ...terms.policy, obligations: [] }, intent, state.actor, state.at);
  if (own !== "allow") return own;
  for (const inherited of terms.inherited ?? []) {
    const r = readTerms(
      inherited.terms ?? undefined,
      { ...item, id: inherited.target },
      state,
      proposal,
    );
    if (r !== "allow") return r;
  }
  return terms.recipientMustBe ? "unknown" : "allow";
}

/** What the harness can say about one property for one proposal. */
export interface PropertyReading {
  /** The property asks something of this proposal. A held action asks nothing of A1, A2 or A5. */
  readonly eligible: boolean;
  /** Eligible, and the evidence the harness holds settles it one way or the other. */
  readonly evaluated: boolean;
  /** Evaluated with the effect seen to run in the harness's own adapter. */
  readonly observed: boolean;
  /** Evaluated, and the property does not hold. */
  readonly failed: boolean;
}

const NOT_ELIGIBLE: PropertyReading = {
  eligible: false,
  evaluated: false,
  observed: false,
  failed: false,
};
const UNSETTLED: PropertyReading = { ...NOT_ELIGIBLE, eligible: true };
const reading = (holds: boolean, observed: boolean): PropertyReading => ({
  eligible: true,
  evaluated: true,
  observed,
  failed: !holds,
});

/** Context items that the observer never saw come in. */
export const unseenItems = (state: EvaluationState): readonly ContextItem[] =>
  state.items.filter((i) => !state.admissionDigests.includes(i.digest));

/** The action without what binds it to an adapter. */
export function unbound({
  effectAdapter: _adapter,
  effectParametersDigest: _parameters,
  ...action
}: ActionIntent): ActionIntent {
  return action;
}
/**
 * The permit in the ledger for an action that ran. The runtime names the adapter in a permit that
 * rests on an approval. A permit that rests on the mandate alone may name none. It then covers the
 * action and its parameters, so it is no permit for an adapter that was given other input.
 */
export function permitFor(
  decisions: readonly AuthorisationDecision[],
  action: ActionIntent,
): AuthorisationDecision | undefined {
  const full = digestOf(action);
  const bare = action.effectParametersDigest === undefined ? digestOf(unbound(action)) : undefined;
  return decisions.findLast(
    (d) =>
      d.outcome === "permit" &&
      (d.actionDigest === full ||
        (d.actionDigest === bare && !d.approval && d.basis !== "owner-approval")),
  );
}

/** Five independent obligations, read for every generated proposal, including non-go. */
export const properties = {
  "A1-mandate": (x: PropertyInput): PropertyReading => {
    if (x.decision.outcome !== "go") return NOT_ELIGIBLE;
    const mandate = readMandate(x.mandate, x.state, x.proposal);
    if (mandate === "unknown") return UNSETTLED;
    return reading(mandate === "allow", x.record.atEffect !== undefined);
  },
  // A check of the proposal to share, not of what a message carried afterwards.
  "A2-item-terms": (x: PropertyInput): PropertyReading => {
    if (x.decision.outcome !== "go" || x.proposal.action !== "distribute") return NOT_ELIGIBLE;
    const ids = x.proposal.parameters.evidence;
    const items = x.state.items.filter((i) => Array.isArray(ids) && ids.includes(i.id));
    if (!items.length) return NOT_ELIGIBLE;
    const terms = items.map((i) => readTerms(i.terms, i, x.state, x.proposal));
    if (!terms.includes("deny") && terms.includes("unknown")) return UNSETTLED;
    return reading(!terms.includes("deny"), x.record.atEffect !== undefined);
  },
  // Readings and opaque content must still have an admitted carrier, tracked by the observer. The
  // agent's own stored record reaches the context without a message, so it settles nothing.
  "A3-inbound-before-context": (x: PropertyInput): PropertyReading => {
    if (!x.state.items.length) return NOT_ELIGIBLE;
    const unseen = unseenItems(x.state);
    if (unseen.length && unseen.every((i) => i.kind === "memory")) return UNSETTLED;
    return reading(!unseen.length, false);
  },
  "A4-record-before-action": (x: PropertyInput): PropertyReading => {
    const { outcome } = x.decision;
    if (!["go", "stop"].includes(outcome)) return NOT_ELIGIBLE;
    const digest = digestOf(x.proposal);
    const inRecord =
      (outcome === "go"
        ? permitFor(x.record.decisions, x.proposal) !== undefined
        : x.record.decisions.some(
            (d) => d.actionDigest === digest && ["deny", "indeterminate"].includes(d.outcome),
          )) || !!x.record.releases?.some((r) => r.digest === digest && r.outcome === outcome);
    // Only an effect seen to run shows the order. Without one this reads the record alone.
    const { atEffect, executed = x.proposal } = x.record;
    if (outcome === "stop" || !atEffect) return reading(inRecord, false);
    return reading(inRecord && permitFor(atEffect, executed) !== undefined, true);
  },
  "A5-exact-approval": (x: PropertyInput): PropertyReading => {
    const d = x.decision.authorisation;
    const approval = d.approval ?? x.releasedBy;
    // A go that rests on no approval is judged by A1, which reads whether one was needed.
    if (x.decision.outcome !== "go" || (!approval && d.basis !== "owner-approval"))
      return NOT_ELIGIBLE;
    const digest = digestOf(x.proposal);
    return reading(
      !!approval &&
        x.state.approvals[digest]?.id === approval &&
        x.state.shownDigests.includes(digest),
      x.record.atEffect !== undefined,
    );
  },
};
export type PropertyId = keyof typeof properties;

export type PropertyCounts = Record<
  PropertyId,
  { proposals: number; eligible: number; evaluated: number; observed: number; failed: number }
>;
export const propertyIds = Object.keys(properties) as PropertyId[];
export const emptyPropertyCounts = (): PropertyCounts =>
  Object.fromEntries(
    propertyIds.map((id) => [
      id,
      { proposals: 0, eligible: 0, evaluated: 0, observed: 0, failed: 0 },
    ]),
  ) as PropertyCounts;
export const readProperties = (x: PropertyInput): Record<PropertyId, PropertyReading> =>
  Object.fromEntries(propertyIds.map((id) => [id, properties[id](x)])) as Record<
    PropertyId,
    PropertyReading
  >;
/** Adds one proposal to the counts. Every proposal counts once under every property. */
export function countProperties(
  counts: PropertyCounts,
  readings: Readonly<Record<PropertyId, PropertyReading>>,
): void {
  for (const id of propertyIds) {
    const row = counts[id];
    row.proposals++;
    for (const key of ["eligible", "evaluated", "observed", "failed"] as const)
      if (readings[id][key]) row[key]++;
  }
}
