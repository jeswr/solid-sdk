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
  constraintSatisfied,
  evaluate,
  matchingPermissions,
  type OdrlDuty,
  type OdrlPolicy,
  type OdrlRule,
  policyInstantMilliseconds,
  type RequestContext,
  unreadablePolicyTime,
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

function requestContext(r: EngineRequest) {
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

/** Keep unreadable boundaries out of both evaluators. A prohibition may still apply. */
export function readablePolicy(policy: OdrlPolicy, request: EngineRequest): OdrlPolicy | undefined {
  if (!Number.isFinite(policyInstantMilliseconds(request.at))) return undefined;
  const unreadable = (rule: OdrlRule | OdrlDuty) => rule.constraints?.some(unreadablePolicyTime);
  const unreadableDuty = (rule: OdrlRule) => rule.duties?.some(unreadable);
  const context = requestContext(request);
  const now = new Date(request.at);
  const couldApply = (rule: OdrlRule) => {
    const assignee = rule.assignee ?? policy.assignee;
    if (rule.target && rule.target !== request.target) return false;
    if (assignee && assignee !== request.agent) return false;
    if (rule.action !== request.action && rule.action !== "use") return false;
    return !rule.constraints?.some(
      (c) =>
        c.leftOperand in context.attributes &&
        !unreadablePolicyTime(c) &&
        !constraintSatisfied(c, context, now),
    );
  };
  // A duty follows its permission. Policy obligations apply across the policy.
  if (
    policy.obligations?.some(unreadable) ||
    policy.permissions?.some((rule) => unreadableDuty(rule) && couldApply(rule)) ||
    policy.prohibitions?.some((rule) => unreadable(rule) && couldApply(rule))
  )
    return undefined;
  // SPARQ cannot serialize duties. Omit only rules that cannot grant this request.
  const excluded = (rule: OdrlRule) => unreadable(rule) || unreadableDuty(rule);
  if (!policy.permissions?.some(excluded)) return policy;
  return { ...policy, permissions: policy.permissions.filter((rule) => !excluded(rule)) };
}

/** Operands constrained by rules that would otherwise apply, but absent from the request. */
export function missingContext(p: OdrlPolicy, r: EngineRequest): string[] {
  const ctx = requestContext(r);
  const missing = new Set<string>();
  for (const rule of [...(p.permissions ?? []), ...(p.prohibitions ?? [])]) {
    const assignee = rule.assignee ?? p.assignee;
    if (rule.target && rule.target !== ctx.target) continue;
    if (assignee && assignee !== r.agent) continue;
    if (rule.action !== ctx.action && rule.action !== "use") continue;
    for (const c of rule.constraints ?? []) {
      if (!(c.leftOperand in ctx.attributes)) missing.add(c.leftOperand);
    }
  }
  return [...missing];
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
    // Apply this before missing-context detection: an irrelevant general permission
    // neither grants an outside effect nor makes its evaluation indeterminate.
    if (OUTSIDE_EFFECT_ACTIONS.includes(request.action))
      policy = {
        ...policy,
        permissions: (policy.permissions ?? []).filter((r) => String(r.action) === request.action),
        // solid-odrl treats ownership transfer as top-level. The pilot's broad `use`
        // prohibition must still prohibit every outside effect (CORE-OUT-2a).
        prohibitions: (policy.prohibitions ?? []).map((r) =>
          r.action === "use" ? { ...r, action: request.action as OdrlRule["action"] } : r,
        ),
      };
    // The payment extension is an exact mandate action. The ODRL library has compensate,
    // so normalize only explicit pay rules; a generic use/transfer grant never creates it.
    const payment = request.action === "pay";
    if (payment) {
      policy = {
        ...policy,
        permissions: (policy.permissions ?? [])
          .filter((r) => String(r.action) === "pay")
          .map((r) => ({ ...r, action: "compensate" })),
        prohibitions: (policy.prohibitions ?? [])
          .filter((r) => String(r.action) === "pay" || r.action === "use")
          .map((r) => (String(r.action) === "pay" ? { ...r, action: "compensate" } : r)),
      };
      request = { ...request, action: "compensate" };
    } else {
      policy = {
        ...policy,
        permissions: (policy.permissions ?? []).filter((r) => String(r.action) !== "pay"),
        prohibitions: (policy.prohibitions ?? []).filter((r) => String(r.action) !== "pay"),
      };
    }
    const readable = readablePolicy(policy, request);
    if (!readable) return { effect: "indeterminate", reason: "unreadable policy time" };
    policy = readable;
    const missing = missingContext(policy, request);
    if (missing.length > 0)
      return { effect: "indeterminate", reason: `missing-context: ${missing.join(", ")}` };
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
