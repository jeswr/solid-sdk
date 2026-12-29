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
//     left-operand value is not supplied by the context, or cannot be compared
//     with the right operand, never satisfies a permission or a duty.
//   - A PROHIBITION also matches a requested action that covers the prohibited
//     one (a write request includes appending). Where such a prohibition tests a
//     value that is missing or cannot be compared, nobody can say it does not
//     apply, so the request is denied. The one exception is a policy whose
//     `odrl:perm` strategy lets a matching permission win either way.
//   - Every element of a multi-valued request value must satisfy a permission's
//     constraint; one element is enough for a prohibition's.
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
//   - An otherwise applicable prohibition with indeterminate recipient membership
//     denies before conflict resolution. Only confirmed nonmembership (or another
//     unsatisfied conjunct) can rule it out; unavailable evidence cannot grant.

import { safeIri } from "@jeswr/rdf-serialize";
import { compareInstants, missingZone } from "./instant.js";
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
    status: ruleMatchStatus(rule, request, now, options, "prohibition"),
  }));
  const statuses = prohibitionMatches.map(({ status }) => status);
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
  // An unreadable boundary cannot make a duty optional, even under odrl:perm.
  const times = classifyPolicyTimes(
    {
      permissions: matchedPermissionRules,
      prohibitions: prohibitionMatches
        .filter(({ status }) => status !== false)
        .map(({ rule }) => rule),
      obligations: policy.obligations,
    },
    () => true,
  );
  if (times.blockedDuty)
    return result(
      "deny",
      "An active duty has an unreadable time constraint.",
      matchedPermissions,
      matchedProhibitions,
      duties,
      conflict,
    );

  if (
    times.blockedProhibition ||
    statuses.includes(undefined) ||
    (statuses.includes("unsupplied") && !(hasPermit && policy.conflict === "perm"))
  ) {
    return result(
      "deny",
      statuses.includes(undefined)
        ? "A potentially applicable prohibition has indeterminate recipient membership or a constraint that cannot be read; denying (fail-closed)."
        : "A potentially applicable prohibition tests a value the request does not supply in a comparable form; denying (fail-closed).",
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
    .filter((r) => ruleMatchStatus(r, request, now, options, "permission") === true);
}

/**
 * Whether a prohibition of `policy` might apply to `request` but cannot be decided
 * from the values supplied. Internal to the package: the delegation walker denies
 * on this whatever the policy's own conflict strategy says.
 */
export function hasUndecidedProhibition(
  policy: OdrlPolicy,
  request: RequestContext,
  options: EvaluateOptions = {},
): boolean {
  const now = options.now ?? new Date();
  return (policy.prohibitions ?? []).some((rule) => {
    const status = ruleMatchStatus(
      effectiveRule(rule, policy),
      request,
      now,
      options,
      "prohibition",
    );
    return typeof status !== "boolean";
  });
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

/** Which way an unclear constraint must err: a permission is withheld, a prohibition applies. */
export type RuleSide = "permission" | "prohibition";

/**
 * Whether a constraint (or a whole rule) holds. `undefined` is unavailable membership
 * evidence or a constraint that could not be read; `"unsupplied"` is a request value
 * that is missing or not comparable with the right operand.
 */
export type MatchStatus = boolean | "unsupplied" | undefined;

type RuleScope = Pick<OdrlRule, "target" | "assignee" | "constraints"> & {
  readonly action: string;
};
type RuleRequest = Omit<RequestContext, "action"> & { readonly action: string };
type MatchOptions = EvaluateOptions & {
  /** A mandate can treat a request for use as a request for every covered operation. */
  readonly useCoversProhibitions?: boolean;
};

/** A rule stays in scope until the evaluator finds a definite mismatch.
 * Pass the side of the policy the rule came from. Profile actions match exactly.
 */
export function couldApply(
  rule: RuleScope,
  policy: Pick<OdrlPolicy, "assignee">,
  request: RuleRequest,
  side: RuleSide,
  options: MatchOptions = {},
): boolean {
  const effective = { ...rule, assignee: rule.assignee ?? policy.assignee };
  return ruleMatchStatus(effective, request, options.now ?? new Date(), options, side) !== false;
}

/**
 * Does `rule` apply to `request`? A confirmed false conjunct rules out the rule
 * regardless of constraint order; otherwise an undecided conjunct leaves it undecided.
 */
function ruleMatchStatus(
  rule: RuleScope,
  request: RuleRequest,
  now: Date,
  options: MatchOptions,
  side: RuleSide,
): MatchStatus {
  if (!actionApplies(rule.action, request.action, side, options.useCoversProhibitions)) {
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
  const statuses = (rule.constraints ?? []).map((c) =>
    constraintStatus(c, request, now, options, side),
  );
  if (statuses.includes(false)) return false;
  if (statuses.includes(undefined)) return undefined;
  return statuses.includes("unsupplied") ? "unsupplied" : true;
}

/**
 * Does the rule's action concept cover the requested action (odrl:use umbrella)? A
 * prohibition also applies when the requested action covers the prohibited one, unless the
 * request is for `use` itself: that names no single operation, and "use this, but do not
 * distribute it" is a policy that permits use. Distributing is its own request.
 */
function actionApplies(
  ruleAction: string,
  requested: string,
  side: RuleSide,
  useCoversProhibitions = false,
): boolean {
  if (!Object.hasOwn(ACTION_IMPLIED_BY, requested)) return ruleAction === requested;
  const action = requested as OdrlActionName;
  if (ACTION_IMPLIED_BY[action].has(ruleAction as OdrlActionName)) return true;
  return (
    side === "prohibition" &&
    (requested !== "use" || useCoversProhibitions) &&
    Object.hasOwn(ACTION_IMPLIED_BY, ruleAction) &&
    ACTION_IMPLIED_BY[ruleAction as OdrlActionName].has(action)
  );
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
 * Is a single constraint of a permission or duty satisfied by the request context?
 * Fail-closed: a constraint whose left-operand value the context does not supply, or
 * supplies in a form that cannot be compared, is UNSATISFIED. Every element of a
 * multi-valued request value must satisfy it.
 */
export function constraintSatisfied(
  c: OdrlConstraint,
  request: RequestContext,
  now: Date,
  options: EvaluateOptions = {},
): boolean {
  return constraintStatus(c, request, now, options, "permission") === true;
}

/** {@link constraintSatisfied} for either kind of rule. Internal to the package. */
export function constraintStatus(
  c: OdrlConstraint,
  request: RuleRequest,
  now: Date,
  options: EvaluateOptions,
  side: RuleSide,
): MatchStatus {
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
  if (unreadablePolicyTime(c)) return undefined;
  if (supplied === undefined) return "unsupplied";
  return compare(supplied, c, side);
}

/**
 * The request value for a constraint's left-operand. `dateTime` falls back to the
 * injected `now` when the context does not assert one (so a time-window constraint
 * evaluates against the evaluation instant); every other left-operand must be
 * supplied explicitly in `request.attributes` (else `undefined`).
 */
function requestValueFor(
  c: OdrlConstraint,
  request: RuleRequest,
  now: Date,
): string | number | ReadonlyArray<string | number> | undefined {
  const fromAttrs = request.attributes?.[c.leftOperand];
  if (fromAttrs !== undefined) {
    // A boolean attribute is a duty-discharge flag, not a constraint operand.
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

/** `some` over three-valued results: a definite `true` decides, else an undecided one. */
function anyHolds(results: readonly MatchStatus[]): MatchStatus {
  if (results.includes(true)) return true;
  return results.includes("unsupplied") ? "unsupplied" : false;
}

/** `every` over three-valued results: a definite `false` decides, else an undecided one. */
function allHold(results: readonly MatchStatus[]): MatchStatus {
  if (results.includes(false)) return false;
  return results.includes("unsupplied") ? "unsupplied" : true;
}

function not(status: MatchStatus): MatchStatus {
  return typeof status === "boolean" ? !status : status;
}

/**
 * Apply the constraint's operator. A permission takes the reading in which every
 * request value complies, a prohibition the one in which any request value is caught.
 */
function compare(
  requestValue: string | number | ReadonlyArray<string | number>,
  c: OdrlConstraint,
  side: RuleSide,
): MatchStatus {
  const values = asArray(requestValue);
  const rights = asArray(c.rightOperand);
  // Nothing to compare: `every` over an empty list would hold for any request.
  if (values.length === 0 || rights.length === 0) return "unsupplied";
  const over = side === "permission" ? allHold : anyHolds;
  const equal = (a: string | number, b: string | number): MatchStatus => {
    const order = compareTyped(a, b, c);
    return order === undefined ? "unsupplied" : order === 0;
  };

  switch (c.operator) {
    case "isAnyOf":
      return over(values.map((v) => anyHolds(rights.map((r) => equal(v, r)))));
    case "isNoneOf":
      return over(values.map((v) => allHold(rights.map((r) => not(equal(v, r))))));
    case "isAllOf":
      // Every right-operand must be present in the request value set.
      return allHold(rights.map((r) => anyHolds(values.map((v) => equal(v, r)))));
  }

  // The equality and ordering operators take ONE value on each side.
  const [right] = rights;
  if (right === undefined || rights.length !== 1) return "unsupplied";
  if (side === "permission" && values.length !== 1) return "unsupplied";
  return over(
    values.map((v) => {
      switch (c.operator) {
        case "eq":
          return equal(v, right);
        case "neq":
          return not(equal(v, right));
        default:
          return ordered(c.operator, compareOrdered(v, right, c));
      }
    }),
  );
}

/** Apply an ordering operator to a 3-way compare (`undefined` = not comparable). */
function ordered(operator: string, order: number | undefined): MatchStatus {
  if (order === undefined) return "unsupplied";
  switch (operator) {
    case "gt":
      return order > 0;
    case "gteq":
      return order >= 0;
    case "lt":
      return order < 0;
    case "lteq":
      return order <= 0;
    default:
      return "unsupplied";
  }
}

/** Coerce a scalar-or-array to an array. */
function asArray(
  v: string | number | ReadonlyArray<string | number>,
): ReadonlyArray<string | number> {
  return Array.isArray(v) ? v : [v as string | number];
}

/** A 3-way sign compare (-1, 0, +1) over already-typed, comparable primitives. */
function cmp3<T extends string | number>(a: T, b: T): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Whether the constraint compares instants (by its left operand or its datatype). */
type TemporalOperand = Pick<OdrlConstraint, "datatype" | "rightOperand"> & { leftOperand: string };

function isTemporal(c: TemporalOperand): boolean {
  return (
    c.leftOperand === "dateTime" || c.datatype === `${XSD}dateTime` || c.datatype === `${XSD}date`
  );
}

/** A policy boundary without a readable instant cannot be overridden by a permission. */
export function unreadablePolicyTime(c: TemporalOperand): boolean {
  return isTemporal(c) && asArray(c.rightOperand).some(missingZone);
}

/** Sort rules before checking missing context or sending a policy to another evaluator.
 * The caller supplies its scope and comparison rules. Only a definite non-match
 * rules out a prohibition or a duty. A dropped permission never activates duties.
 */
export function classifyPolicyTimes<
  R extends {
    readonly constraints?: readonly TemporalOperand[];
    readonly duties?: readonly OdrlDuty[];
  },
>(
  policy: {
    readonly permissions?: readonly R[];
    readonly prohibitions?: readonly R[];
    readonly obligations?: readonly OdrlDuty[];
  },
  couldApply: (rule: R, side: RuleSide) => boolean,
) {
  const unreadable = (rule: { constraints?: readonly TemporalOperand[] }) =>
    rule.constraints?.some(unreadablePolicyTime);
  const permissions: R[] = [];
  const prohibitions: R[] = [];
  const dropped: R[] = [];
  let blockedDuty = !!policy.obligations?.some(unreadable);
  let blockedProhibition = false;
  for (const rule of policy.permissions ?? []) {
    if (unreadable(rule)) {
      dropped.push(rule);
    } else if (rule.duties?.some(unreadable)) {
      if (couldApply(rule, "permission")) blockedDuty = true;
    } else {
      permissions.push(rule);
    }
  }
  for (const rule of policy.prohibitions ?? []) {
    if (unreadable(rule)) {
      const constraints = rule.constraints?.filter((c) => !unreadablePolicyTime(c));
      if (couldApply({ ...rule, constraints }, "prohibition")) blockedProhibition = true;
    } else {
      prohibitions.push(rule);
    }
  }
  return { permissions, prohibitions, dropped, blockedDuty, blockedProhibition };
}

/** The XSD numeric datatypes. */
const NUMERIC_DATATYPES: ReadonlySet<string> = new Set(
  [
    "integer",
    "decimal",
    "double",
    "float",
    "long",
    "int",
    "short",
    "byte",
    "nonNegativeInteger",
    "positiveInteger",
    "nonPositiveInteger",
    "negativeInteger",
    "unsignedLong",
    "unsignedInt",
    "unsignedShort",
    "unsignedByte",
  ].map((name) => `${XSD}${name}`),
);

/** The left operands that name an amount: text there has no order a policy can mean. */
const QUANTITIES: ReadonlySet<string> = new Set(["count", "elapsedTime", "delegationDepth"]);
/** The datatypes whose values are plain text. */
const TEXT_DATATYPES: ReadonlySet<string> = new Set([`${XSD}string`, `${XSD}anyURI`]);

/**
 * Order needs two instants or two numbers. Only plain text on both sides of an operand
 * that is not an amount has a text order; a number against text, a duration or any other
 * datatype has none.
 */
function compareOrdered(
  a: string | number,
  b: string | number,
  c: OdrlConstraint,
): number | undefined {
  if (!isTemporal(c)) {
    const numbers = [a, b].filter((v) => typeof v === "number" || isFiniteNumber(v)).length;
    const text =
      !QUANTITIES.has(c.leftOperand) &&
      (c.datatype === undefined || TEXT_DATATYPES.has(c.datatype));
    if (numbers === 1 || (numbers === 0 && !text)) return undefined;
  }
  return compareTyped(a, b, c);
}

/**
 * A 3-way compare: as instants for a temporal constraint, as numbers when both sides
 * are numbers, else as text. `undefined` when the
 * constraint calls for instants or numbers and a side is not one.
 */
function compareTyped(
  a: string | number,
  b: string | number,
  c: OdrlConstraint,
): number | undefined {
  if (isTemporal(c)) return compareInstants(a, b);
  if (isFiniteNumber(a) && isFiniteNumber(b)) return cmp3(Number(a), Number(b));
  if (typeof b === "number" || (c.datatype !== undefined && NUMERIC_DATATYPES.has(c.datatype))) {
    return undefined;
  }
  return cmp3(String(a), String(b));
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
