// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate
// AUTHORED-BY Codex GPT-6.1-Sol
//
// The CLIENT-SIDE ODRL policy evaluator. PURE + DETERMINISTIC: given an OdrlPolicy
// and a RequestContext it decides permit / deny / notApplicable, reporting the
// matched rules, the constraint outcomes and the active duties. It performs NO I/O
// (no fetch, no clock unless the caller omits `now`), so it is fully testable.
//
// ODRL semantics implemented (per the ODRL 2.2 Information Model + the Formal
// Semantics CG draft, scoped to a single policy + request):
//   - A rule MATCHES the request iff its action implies the requested action
//     (odrl:use is the umbrella that implies any concrete action), its target
//     equals the requested target (or the rule has no target), its assignee equals
//     the requesting agent (or the rule has no assignee), AND every one of its
//     constraints is SATISFIED by the request context. A constraint whose
//     left-operand value is not supplied by the context is UNSATISFIED
//     (fail-closed) — so a constrained permission does not silently grant.
//   - If a matching PROHIBITION exists and no matching permission → deny.
//   - If a matching PERMISSION exists and no matching prohibition → permit (with
//     any duties reported; gated only if `requireDuties`).
//   - If BOTH a matching permission and a matching prohibition exist → CONFLICT,
//     resolved by the policy's `conflict` strategy:
//       perm     → permit (permission wins)
//       prohibit → deny    (prohibition wins) — ALSO the safe DEFAULT when the
//                  policy specifies no strategy (deny-biased, matching ODRL's
//                  recommended "prohibit" default and a fail-closed posture).
//       invalid  → the whole policy is void → deny (notApplicable would let a
//                  caller fall through to a less-safe default; deny is fail-closed).
//   - If NEITHER matches → notApplicable (the policy says nothing about this
//     request; the caller decides the default — typically deny for usage control).
//   - An otherwise applicable prohibition with indeterminate recipient membership, or
//     with a dateTime that is not an instant, denies before conflict resolution. Only
//     confirmed nonmembership or a readable time outside the constraint (or another
//     unsatisfied conjunct) can rule it out; unavailable evidence cannot grant.

import { safeIri } from "@jeswr/rdf-serialize";
import { compareInstants } from "./instant.js";
import type {
  ActiveDuty,
  Decision,
  DecisionRule,
  EvaluateOptions,
  EvaluationResult,
  OdrlAction,
  OdrlConstraint,
  OdrlDuty,
  OdrlPolicy,
  OdrlRule,
  RequestContext,
} from "./types.js";
import { ACTION_IMPLIED_BY, ACTION_IRI, type OdrlActionName, XSD } from "./vocab.js";

/**
 * Evaluate a {@link RequestContext} against an {@link OdrlPolicy}. Pure +
 * deterministic. See the file header for the exact semantics.
 */
export function evaluate(
  policy: OdrlPolicy,
  request: Omit<RequestContext, "action"> & { readonly action: OdrlAction },
  options: EvaluateOptions = {},
): EvaluationResult {
  if (!Object.hasOwn(ACTION_IRI, request.action))
    return {
      decision: "notApplicable",
      reason: "The request action has no standard ODRL evaluation semantics",
      matchedPermissions: [],
      matchedProhibitions: [],
      duties: [],
      conflict: false,
    };
  return evaluateStandard(policy, request as RequestContext, options);
}

function evaluateStandard(
  policy: OdrlPolicy,
  request: RequestContext,
  options: EvaluateOptions,
): EvaluationResult {
  const now = options.now ?? new Date();

  // Resolve EFFECTIVE rules first: a rule inherits the policy-level assigner /
  // assignee when it omits its own (the documented inheritance — and exactly what
  // policyToRdf writes onto each serialised rule, so in-memory and round-tripped
  // policies evaluate identically). Match on the effective rules.
  const effectiveProhibitions = (policy.prohibitions ?? []).map((r) => effectiveRule(r, policy));

  // Keep the matched effective RULE OBJECTS (not just their trace) so duty
  // collection can match by object identity, never by action-only fallback.
  const matchedPermissionRules = matchingPermissions(policy, request, { ...options, now });
  const prohibitionMatches = effectiveProhibitions.map((rule) => ({
    rule,
    status: ruleMatchStatus(rule, request, now, options),
  }));
  const matchedProhibitionRules = prohibitionMatches
    .filter(({ status }) => status === true)
    .map(({ rule }) => rule);

  const matchedPermissions = matchedPermissionRules.map((r) => toDecisionRule(r, "permission"));
  const matchedProhibitions = matchedProhibitionRules.map((r) => toDecisionRule(r, "prohibition"));

  const hasPermit = matchedPermissions.length > 0;
  const hasProhibit = matchedProhibitions.length > 0;
  const conflict = hasPermit && hasProhibit;

  // Collect the duties the matched permission(s) + policy obligations impose,
  // keyed on the matched effective rule objects (identity, not action).
  const duties = collectDuties(policy, matchedPermissionRules, request, now, options);

  // --- resolve the decision -------------------------------------------------
  if (prohibitionMatches.some(({ status }) => status === undefined)) {
    return result(
      "deny",
      "A potentially applicable prohibition has indeterminate recipient membership or an unreadable dateTime; denying (fail-closed).",
      matchedPermissions,
      matchedProhibitions,
      [],
      false,
    );
  }

  if (!hasPermit && !hasProhibit) {
    return result(
      "notApplicable",
      "No permission or prohibition matches the request.",
      matchedPermissions,
      matchedProhibitions,
      [],
      false,
    );
  }

  if (conflict) {
    const strategy = policy.conflict ?? "prohibit"; // safe default: deny wins.
    if (strategy === "perm") {
      return decidePermit(
        matchedPermissions,
        matchedProhibitions,
        duties,
        options,
        "Conflict resolved by odrl:perm — permission overrides prohibition.",
        true,
      );
    }
    if (strategy === "invalid") {
      return result(
        "deny",
        "Conflict resolved by odrl:invalid — the policy is void; denying (fail-closed).",
        matchedPermissions,
        matchedProhibitions,
        [],
        true,
      );
    }
    // "prohibit" (and the default): prohibition wins.
    return result(
      "deny",
      "Conflict resolved by odrl:prohibit — prohibition overrides permission.",
      matchedPermissions,
      matchedProhibitions,
      [],
      true,
    );
  }

  if (hasProhibit) {
    return result(
      "deny",
      "A prohibition matches the request.",
      matchedPermissions,
      matchedProhibitions,
      [],
      false,
    );
  }

  // hasPermit only.
  return decidePermit(
    matchedPermissions,
    matchedProhibitions,
    duties,
    options,
    "A permission matches the request.",
    false,
  );
}

/**
 * The EFFECTIVE permission rules of `policy` (policy-level assigner/assignee
 * inherited, exactly as {@link evaluate} matches them) that MATCH `request` —
 * action implication + target + assignee + every constraint, fail-closed on a
 * missing context value. This is {@link evaluate}'s own permission-matching step,
 * exposed so a profile walker (the agent-delegation chain evaluator) can inspect
 * the matched RULE OBJECTS (constraints, duties) rather than only the
 * {@link DecisionRule} trace. It reports matching only — it does NOT consider
 * prohibitions, conflict strategy, or duties; use {@link evaluate} for a decision.
 */
export function matchingPermissions(
  policy: OdrlPolicy,
  request: RequestContext,
  options: EvaluateOptions = {},
): OdrlRule[] {
  const now = options.now ?? new Date();
  return (policy.permissions ?? [])
    .map((r) => effectiveRule(r, policy))
    .filter((r) => ruleMatchStatus(r, request, now, options) === true);
}

/** Decide a permit (honour `requireDuties`: an unfulfilled required duty → deny). */
function decidePermit(
  perms: DecisionRule[],
  prohibits: DecisionRule[],
  duties: ActiveDuty[],
  options: EvaluateOptions,
  reason: string,
  conflict: boolean,
): EvaluationResult {
  if (options.requireDuties) {
    const outstanding = duties.filter((d) => !d.fulfilled);
    if (outstanding.length > 0) {
      const names = outstanding.map((d) => d.action).join(", ");
      return result(
        "deny",
        `${reason} But requireDuties is set and these duties are unfulfilled: ${names}.`,
        perms,
        prohibits,
        duties,
        conflict,
      );
    }
  }
  return result("permit", reason, perms, prohibits, duties, conflict);
}

/** Assemble an {@link EvaluationResult}. */
function result(
  decision: Decision,
  reason: string,
  matchedPermissions: DecisionRule[],
  matchedProhibitions: DecisionRule[],
  duties: ActiveDuty[],
  conflict: boolean,
): EvaluationResult {
  return { decision, reason, matchedPermissions, matchedProhibitions, duties, conflict };
}

/**
 * Resolve a rule's EFFECTIVE form: inherit the policy-level `assigner` / `assignee`
 * when the rule omits its own. This mirrors what {@link policyToRdf} writes onto
 * each serialised rule, so an in-memory policy and its serialise→parse round-trip
 * evaluate IDENTICALLY (the bug otherwise: a policy-level assignee with a rule that
 * omits one would permit ANY agent in-memory, yet bind to the assignee once
 * round-tripped). Identity-preserving for the matched-rule duty lookup is fine
 * because we map the SAME source array, so each effective rule is a distinct object
 * the filter keeps by reference.
 */
function effectiveRule(rule: OdrlRule, policy: OdrlPolicy): OdrlRule {
  const assignee = rule.assignee ?? policy.assignee;
  const assigner = rule.assigner ?? policy.assigner;
  if (assignee === rule.assignee && assigner === rule.assigner) {
    return rule;
  }
  return {
    ...rule,
    ...(assignee !== undefined && { assignee }),
    ...(assigner !== undefined && { assigner }),
  };
}

/** Project a rule to its decision-trace form. */
function toDecisionRule(rule: OdrlRule, type: "permission" | "prohibition"): DecisionRule {
  return {
    type,
    // Only standard actions can reach the matched-rule trace.
    action: rule.action as OdrlActionName,
    ...(rule.target !== undefined && { target: rule.target }),
    ...(rule.assignee !== undefined && { assignee: rule.assignee }),
    ...(rule.id !== undefined && { id: rule.id }),
  };
}

/**
 * Does `rule` apply to `request`? `undefined` preserves an indeterminate constraint.
 * A confirmed false conjunct rules out the rule regardless of constraint order.
 */
function ruleMatchStatus(
  rule: OdrlRule,
  request: RequestContext,
  now: Date,
  options: EvaluateOptions,
): boolean | undefined {
  if (!actionApplies(rule.action, request.action)) {
    return false;
  }
  // A rule with a target only applies to that target; a rule with no target is
  // policy-wide (applies to any requested target).
  if (rule.target !== undefined && rule.target !== request.target) {
    return false;
  }
  // A rule with an assignee only applies to that agent; no assignee → any agent.
  if (rule.assignee !== undefined && rule.assignee !== request.agent) {
    return false;
  }
  // ALL constraints must be satisfied (fail-closed on a missing context value).
  let status: boolean | undefined = true;
  for (const c of rule.constraints ?? []) {
    const constraint = constraintStatus(c, request, now, options);
    if (constraint === false) {
      return false;
    }
    if (constraint === undefined) {
      status = undefined;
    }
  }
  return status;
}

/** Does the rule's action concept cover the requested action (odrl:use umbrella)? */
function actionApplies(ruleAction: OdrlAction, requested: OdrlActionName): boolean {
  // The rule's action applies if it is the requested action, or the umbrella `use`.
  return ACTION_IMPLIED_BY[requested].has(ruleAction as OdrlActionName);
}

/**
 * Collect duties (matched-permission duties + policy obligations) into active-duty
 * traces. Takes the matched effective permission RULE OBJECTS and uses them
 * directly — only the duties of a rule that actually matched the request are
 * active. No action-only fallback (the earlier bug: two permissions sharing an
 * action but differing by target/assignee/constraints would leak the non-matching
 * rule's duties, and wrongly deny under `requireDuties`).
 */
function collectDuties(
  policy: OdrlPolicy,
  matchedPermissionRules: readonly OdrlRule[],
  request: RequestContext,
  now: Date,
  options: EvaluateOptions,
): ActiveDuty[] {
  const out: ActiveDuty[] = [];
  for (const rule of matchedPermissionRules) {
    for (const duty of rule.duties ?? []) {
      out.push(toActiveDuty(duty, request, now, options));
    }
  }
  // Policy-level obligations are always active (they are not tied to a permission).
  for (const duty of policy.obligations ?? []) {
    out.push(toActiveDuty(duty, request, now, options));
  }
  return out;
}

/**
 * Project a duty to its active-duty trace, deciding `fulfilled` from the request
 * context: a duty is FULFILLED when the context asserts it has been discharged
 * (`attributes["fulfilled:<action>"] === true`/`"true"`) AND every duty constraint
 * is satisfied. Absent positive evidence, a duty is reported UNFULFILLED (so a
 * `requireDuties` caller fails closed; an advisory caller still sees it).
 */
function toActiveDuty(
  duty: OdrlDuty,
  request: RequestContext,
  now: Date,
  options: EvaluateOptions,
): ActiveDuty {
  const constraintsOk = (duty.constraints ?? []).every((c) =>
    constraintSatisfied(c, request, now, options),
  );
  const key = `fulfilled:${duty.action}`;
  const asserted = request.attributes?.[key];
  const dischargedAsserted = asserted === true || asserted === "true" || asserted === 1;
  return {
    action: duty.action,
    ...(duty.target !== undefined && { target: duty.target }),
    ...(duty.id !== undefined && { id: duty.id }),
    fulfilled: constraintsOk && dischargedAsserted,
  };
}

/**
 * Is a single constraint satisfied by the request context? Fail-closed: a
 * constraint whose left-operand value the context does not supply is UNSATISFIED.
 */
export function constraintSatisfied(
  c: OdrlConstraint,
  request: RequestContext,
  now: Date,
  options: EvaluateOptions = {},
): boolean {
  return constraintStatus(c, request, now, options) === true;
}

/** Internal tri-state result: unavailable membership and unreadable times are indeterminate. */
function constraintStatus(
  c: OdrlConstraint,
  request: RequestContext,
  now: Date,
  options: EvaluateOptions,
): boolean | undefined {
  const supplied = requestValueFor(c, request, now);
  if (c.operator === "isPartOf") {
    // ODRL 2.2 IM §2.5 / Vocabulary PartyCollection: this surface supports
    // membership only for a single recipient IRI and a single collection IRI.
    // Never coerce literals/arrays or normalise lexical RDF identity.
    if (
      c.leftOperand !== "recipient" ||
      c.datatype !== undefined ||
      typeof supplied !== "string" ||
      safeIri(supplied) !== supplied ||
      typeof c.rightOperand !== "string" ||
      safeIri(c.rightOperand) !== c.rightOperand
    ) {
      return undefined;
    }
    try {
      return options.resolvePartyCollection?.(c.rightOperand)?.has(supplied);
    } catch {
      return undefined;
    }
  }
  if (supplied === undefined) {
    return false; // fail-closed: no context value → not satisfied.
  }
  return compare(supplied, c, c.operator);
}

/**
 * The request value for a constraint's left-operand. `dateTime` falls back to the
 * injected `now` when the context does not assert one (so a time-window constraint
 * evaluates against the evaluation instant); every other left-operand must be
 * supplied explicitly in `request.attributes` (else `undefined` → fail-closed).
 */
function requestValueFor(
  c: OdrlConstraint,
  request: RequestContext,
  now: Date,
): string | number | ReadonlyArray<string | number> | undefined {
  const fromAttrs = request.attributes?.[c.leftOperand];
  if (fromAttrs !== undefined) {
    // A boolean attribute is a duty-discharge flag, not a constraint operand —
    // ignore it for constraint evaluation (fail-closed: undefined → unsatisfied).
    if (typeof fromAttrs === "boolean") {
      return undefined;
    }
    return fromAttrs;
  }
  if (c.leftOperand === "dateTime") {
    return now.toISOString();
  }
  return undefined;
}

/**
 * Apply the operator between the request value and the constraint right-operand.
 * `undefined` when a temporal value that is not an instant leaves the result undecided.
 */
function compare(
  requestValue: string | number | ReadonlyArray<string | number>,
  c: OdrlConstraint,
  operator: string,
): boolean | undefined {
  const rights = Array.isArray(c.rightOperand) ? c.rightOperand : [c.rightOperand];
  // The ordering / equality operators are SCALAR — reduce an array request value
  // to its first element (a multi-valued request asserted against `eq`/`gt`/… uses
  // the first value; set membership uses the set operators below).
  const scalar = (Array.isArray(requestValue) ? requestValue[0] : requestValue) as string | number;
  const right0 = rights[0] as string | number;
  const ordered = (holds: (order: number) => boolean): boolean | undefined => {
    const order = compareScalars(scalar, right0, c);
    return order === undefined ? undefined : holds(order);
  };

  switch (operator) {
    case "eq":
      return scalarsEqual(scalar, right0, c);
    case "neq":
      return not(scalarsEqual(scalar, right0, c));
    case "gt":
      return ordered((order) => order > 0);
    case "gteq":
      return ordered((order) => order >= 0);
    case "lt":
      return ordered((order) => order < 0);
    case "lteq":
      return ordered((order) => order <= 0);
    case "isAnyOf":
      return any(asArray(requestValue), (rv) => any(rights, (r) => scalarsEqual(rv, r, c)));
    case "isNoneOf":
      return not(any(asArray(requestValue), (rv) => any(rights, (r) => scalarsEqual(rv, r, c))));
    case "isAllOf": {
      // Every right-operand must be present in the request value set.
      const rvSet = asArray(requestValue);
      return not(any(rights, (r) => not(any(rvSet, (rv) => scalarsEqual(rv, r, c)))));
    }
    default:
      return false;
  }
}

/** Three-valued negation and disjunction: an undecided member decides nothing. */
function not(value: boolean | undefined): boolean | undefined {
  return value === undefined ? undefined : !value;
}

function any<T>(
  values: readonly T[],
  test: (value: T) => boolean | undefined,
): boolean | undefined {
  const results = values.map(test);
  return results.includes(true) || (results.includes(undefined) ? undefined : false);
}

/** Coerce a scalar-or-array to an array (for set operators). */
function asArray(
  v: string | number | ReadonlyArray<string | number>,
): ReadonlyArray<string | number> {
  return Array.isArray(v) ? v : [v as string | number];
}

/** Equality with type-aware coercion (numeric / temporal / lexical). */
function scalarsEqual(
  a: string | number,
  b: string | number,
  c: OdrlConstraint,
): boolean | undefined {
  const order = compareScalars(a, b, c);
  return order === undefined ? undefined : order === 0;
}

/** A 3-way sign compare (-1, 0, +1) over already-typed, comparable primitives. */
function cmp3<T extends string | number>(a: T, b: T): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * A 3-way compare (<0, 0, >0). Temporal when the constraint's left-operand or datatype is
 * dateTime or date: exact instants, and `undefined` when either value is not an instant, so
 * that text order never stands in for time. Otherwise numeric when both sides are finite
 * numbers, else lexical.
 */
function compareScalars(
  a: string | number,
  b: string | number,
  c: OdrlConstraint,
): number | undefined {
  const isTemporal =
    c.leftOperand === "dateTime" || c.datatype === `${XSD}dateTime` || c.datatype === `${XSD}date`;
  if (isTemporal) return compareInstants(a, b);
  // Only treat as numeric when BOTH parse to a finite number and the strings were
  // genuinely numeric (avoid "" → 0). Guard empty/whitespace.
  return isFiniteNumber(a) && isFiniteNumber(b)
    ? cmp3(Number(a), Number(b))
    : cmp3(String(a), String(b));
}

/** True if the value is a number, or a non-empty string that parses to a finite number. */
function isFiniteNumber(v: string | number): boolean {
  if (typeof v === "number") {
    return Number.isFinite(v);
  }
  const s = v.trim();
  if (s === "") {
    return false;
  }
  return Number.isFinite(Number(s));
}
