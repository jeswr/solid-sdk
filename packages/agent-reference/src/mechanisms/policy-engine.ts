// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43b)
// AUTHORED-BY Codex GPT-6
/**
 * Declared policy module seam: which ODRL evaluator decides ONE policy for ONE request.
 *
 * The mandate layering (autonomous vs with-approval policies, owner approvals bound to the
 * action digest, validity, revocation) and the pilot ODRL subset stay in the composition
 * layer (`mandate.ts`); an engine only answers, for one policy:
 *  - `permit`         — a permission applies and nothing prohibits it;
 *  - `prohibited`     — a prohibition applies (deny-overrides);
 *  - `not-applicable` — no permission applies;
 *  - `indeterminate`  — the answer depends on context the request lacks, or on an
 *                       unsupported term, or the engine itself could not answer.
 * Engines are explicitly selected and never fall back to one another.
 */
import {
  classifyPolicyTimes,
  constraintSatisfied,
  couldApply,
  evaluate,
  matchingPermissions,
  type OdrlPolicy,
  type OdrlRule,
  policyInstantMilliseconds,
  type RequestContext,
} from "@jeswr/solid-odrl";
import type { Iri } from "../core/types.js";
import { OUTSIDE_EFFECT_ACTIONS } from "./mandate.js";

/** One concrete request against one policy. */
export interface EngineRequest {
  /** The subject the policy is evaluated for (the mandate's actor, a grant's assignee). */
  readonly agent: Iri;
  /** ODRL action local name in the pilot subset (use/read/distribute/compensate/transfer). */
  readonly action: string;
  readonly target: Iri;
  readonly purpose?: Iri;
  readonly recipient?: Iri;
  /** Evaluation time (ISO instant). */
  readonly at: string;
}

/** A policy can change at a date comparison boundary or at the next millisecond. */
export function policyInstants(policy: OdrlPolicy, at: string, until: string): string[] {
  const start = policyInstantMilliseconds(at);
  const end = policyInstantMilliseconds(until);
  if (!(end > start)) return [];
  const instants = new Set([start]);
  for (const rule of [...(policy.permissions ?? []), ...(policy.prohibitions ?? [])])
    for (const { leftOperand, rightOperand } of rule.constraints ?? []) {
      if (leftOperand !== "dateTime") continue;
      for (const value of Array.isArray(rightOperand) ? rightOperand : [rightOperand]) {
        const bound = policyInstantMilliseconds(value);
        for (const time of [bound, bound + 1]) if (time > start && time < end) instants.add(time);
      }
    }
  return [...instants].map((time) => new Date(time).toISOString());
}

/** The sender's authority to share does not override restrictions on the named reader. */
export function referenceReadUnrestricted(
  policy: OdrlPolicy,
  reader: { actor: Iri; party: Iri },
  scope: { target: Iri; purpose?: Iri; at: string; until: string },
): boolean {
  const restrictions = {
    id: policy.id,
    assignee: policy.assignee,
    prohibitions: policy.prohibitions,
  };
  const instants = policyInstants(restrictions, scope.at, scope.until);
  return (
    instants.length > 0 &&
    instants.every((at) =>
      [reader.actor, reader.party].every(
        (agent) =>
          solidOdrlEngine.evaluate(restrictions, {
            agent,
            action: "read",
            target: scope.target,
            purpose: scope.purpose,
            recipient: reader.party,
            at,
          }).effect === "not-applicable",
      ),
    )
  );
}

export interface EngineVerdict {
  readonly effect: "permit" | "prohibited" | "not-applicable" | "indeterminate";
  readonly reason: string;
  readonly matchedRule?: string;
  readonly matchedPermission?: OdrlRule;
  /** Evaluator identity as reported by the engine for this decision (overrides `id`). */
  readonly evaluator?: string;
}

export const UNREADABLE_POLICY_TIME = "unreadable policy time";

// UC-4a first, then the remaining reasons for failures of equal rank.
const reasonOrder = [
  "prohibited",
  "unsupported-term",
  "missing-context",
  "indeterminate-policy",
  "terms-not-acceptable",
  "purpose-not-permitted",
  "not-authorised",
];

export function termsPriority(reason?: string): number {
  const index = reasonOrder.indexOf(reason ?? "");
  return index < 0 ? 0 : reasonOrder.length - index;
}

export function policyReason(reason: string) {
  if (reason.startsWith("unsupported-term")) return "unsupported-term";
  if (reason.startsWith("missing-context")) return "missing-context";
  return "indeterminate-policy";
}

/** Keep the diagnostics of all undecided policies at the highest priority. */
export function undecidedPolicy(verdicts: readonly EngineVerdict[]): EngineVerdict | undefined {
  let result: EngineVerdict | undefined;
  let priority = 0;
  const reasons = new Set<string>();
  for (const verdict of verdicts) {
    if (verdict.effect !== "indeterminate") continue;
    const rank = termsPriority(policyReason(verdict.reason));
    if (rank > priority) {
      result = verdict;
      priority = rank;
      reasons.clear();
    }
    if (rank === priority) reasons.add(verdict.reason);
  }
  return result && { ...result, reason: [...reasons].sort().join("; ") };
}

/**
 * The implementation that evaluates the shared policy profile — shareable metadata only
 * (never a local path or digest). Peers need not run the same evaluator to interoperate.
 */
export interface PolicyModuleInfo {
  readonly name: string;
  readonly version: string;
  readonly interface: string;
}

export type ModuleAvailability =
  | { readonly status: "ready" }
  | { readonly status: "unavailable"; readonly reason: string };

export interface PolicyEngine {
  /** Identity recorded in every authorisation decision this engine makes. */
  readonly id: string;
  /** The evaluator implementation, for implementation descriptions. */
  readonly module?: PolicyModuleInfo;
  /** Current availability, re-checked on every call (long-running services report this). */
  availability?(): ModuleAvailability;
  evaluate(policy: OdrlPolicy, request: EngineRequest): EngineVerdict;
}

export const SOLID_ODRL_ENGINE_ID =
  "@jeswr/solid-odrl@b8fabc729c56245f4b63846261f1f06b6503f1c8 evaluate() via awp pilot-subset adapter 0.1";

export const SOLID_ODRL_MODULE: PolicyModuleInfo = {
  name: "@jeswr/solid-odrl",
  version: "b8fabc729c56245f4b63846261f1f06b6503f1c8",
  interface: "evaluate() via awp pilot-subset adapter 0.1 (in-process)",
};

export function requestContext(r: EngineRequest) {
  const attributes: Record<string, string> = { dateTime: r.at };
  if (r.purpose) attributes.purpose = r.purpose;
  if (r.recipient) attributes.recipient = r.recipient;
  return {
    agent: r.agent,
    action: r.action as RequestContext["action"],
    target: r.target,
    attributes,
  };
}

/** Keep unreadable boundaries out of both evaluators. */
export function screenPolicy(
  policy: OdrlPolicy,
  request: EngineRequest,
  blockedPayeeRule = false,
): { policy: OdrlPolicy } | { verdict: EngineVerdict } {
  if (!Number.isFinite(policyInstantMilliseconds(request.at)))
    return { verdict: { effect: "indeterminate", reason: UNREADABLE_POLICY_TIME } };
  // CORE-OUT-2a: only an explicit grant can authorize an outside effect.
  // A general use prohibition still covers it, including transfer and pay.
  if (OUTSIDE_EFFECT_ACTIONS.includes(request.action))
    policy = {
      ...policy,
      permissions: (policy.permissions ?? []).filter((r) => String(r.action) === request.action),
      prohibitions: (policy.prohibitions ?? []).map((r) =>
        r.action === "use" ? { ...r, action: request.action as OdrlRule["action"] } : r,
      ),
    };
  const context = requestContext(request);
  const now = new Date(request.at);
  const times = classifyPolicyTimes(policy, (rule, side) =>
    couldApply(rule, policy, context, side, { now }),
  );
  const readable = { ...policy, permissions: times.permissions, prohibitions: times.prohibitions };
  const blocked = blockedPayeeRule || times.blockedDuty || times.blockedProhibition;
  // UC-4a: a possible match alone is not enough. Check every constraint before
  // letting a prohibition decide ahead of an unreadable time or missing context.
  // Dropped permissions cannot grant anything. A blocked prohibition can still
  // need a missing operand, including on the very rule with the unreadable time.
  const missing = missingContext({ ...readable, prohibitions: policy.prohibitions }, request);
  if (blocked || missing.length) {
    const confirmed = times.prohibitions.some(
      (rule) =>
        couldApply(rule, policy, context, "prohibition", { now }) &&
        (rule.constraints ?? []).every((c) => constraintSatisfied(c, context, now)),
    );
    if (confirmed)
      return { verdict: { effect: "prohibited", reason: "A prohibition matches the request." } };
  }
  if (missing.length)
    return {
      verdict: { effect: "indeterminate", reason: `missing-context: ${missing.join(", ")}` },
    };
  if (blocked) return { verdict: { effect: "indeterminate", reason: UNREADABLE_POLICY_TIME } };
  return { policy: readable };
}

export function readablePolicy(policy: OdrlPolicy, request: EngineRequest): OdrlPolicy | undefined {
  const screened = screenPolicy(policy, request);
  return "policy" in screened ? screened.policy : undefined;
}

/** Operands constrained by rules that would otherwise apply, but absent from the request. */
export function missingContext(p: OdrlPolicy, r: EngineRequest): string[] {
  const ctx = requestContext(r);
  const missing = new Set<string>();
  const now = new Date(r.at);
  for (const side of ["permission", "prohibition"] as const) {
    const rules = side === "permission" ? p.permissions : p.prohibitions;
    for (const rule of rules ?? []) {
      if (!couldApply(rule, p, ctx, side, { now })) continue;
      for (const c of rule.constraints ?? []) {
        if (!(c.leftOperand in ctx.attributes)) missing.add(c.leftOperand);
      }
    }
  }
  return [...missing].sort();
}

/**
 * The default engine: `@jeswr/solid-odrl` `evaluate()`, preceded by the pilot's own
 * missing-context check (solid-odrl reads absent context as a non-match, so the adapter
 * turns a would-be-applicable rule with an absent operand into `indeterminate`).
 */
export const solidOdrlEngine: PolicyEngine = {
  id: SOLID_ODRL_ENGINE_ID,
  module: SOLID_ODRL_MODULE,
  availability: () => ({ status: "ready" }),
  evaluate(policy, request) {
    // The payment extension is an exact mandate action. The ODRL library has compensate,
    // so normalize only explicit pay rules; a generic use/transfer grant never creates it.
    const payment = request.action === "pay";
    const screened = screenPolicy(policy, request);
    if ("verdict" in screened) return screened.verdict;
    policy = screened.policy;
    if (payment) {
      // Screen the original action before translating it. readablePolicy has
      // already extended a general use prohibition to pay.
      const context = requestContext(request);
      const now = new Date(request.at);
      const compensate = (rule: OdrlRule): OdrlRule => ({ ...rule, action: "compensate" });
      policy = {
        ...policy,
        permissions: policy.permissions?.map(compensate),
        prohibitions: policy.prohibitions
          ?.filter((rule) => couldApply(rule, policy, context, "prohibition", { now }))
          .map(compensate),
      };
      request = { ...request, action: "compensate" };
    }
    const context = requestContext(request);
    const now = new Date(request.at);
    const r = evaluate(policy, context, {
      now,
      requireDuties: true,
    });
    const matchedRule = r.matchedPermissions[0]?.id;
    if (r.decision === "permit") {
      const permission = matchingPermissions(policy, context, { now })[0];
      const matchedPermission =
        payment && permission ? { ...permission, action: "pay" as OdrlRule["action"] } : permission;
      return { effect: "permit", reason: r.reason, matchedRule, matchedPermission };
    }
    if (r.decision === "deny") return { effect: "prohibited", reason: r.reason };
    return { effect: "not-applicable", reason: r.reason };
  },
};
