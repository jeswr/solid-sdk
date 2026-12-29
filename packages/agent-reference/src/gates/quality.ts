// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43c)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
/**
 * Fitness and item terms: the parts of the gates that read the quality information and the
 * terms of use a statement carries. Fitness applies the reliance profile (method and age per
 * kind of claim); item terms are ODRL policies in the pilot subset, decided by the same policy
 * engine as mandates.
 */
import { policyInstantMilliseconds } from "@jeswr/solid-odrl";
import { z } from "zod";
import { instantBefore, instantClockTick } from "../core/schema.js";
import type { Iri } from "../core/types.js";
import { OUTSIDE_EFFECT_ACTIONS, type PILOT_ODRL_SUBSET } from "../mechanisms/mandate.js";
import {
  type EngineRequest,
  hasUnreadablePolicyTime,
  missingContext,
  type PolicyEngine,
  policyInstants,
  referenceReadUnrestricted,
  solidOdrlEngine,
} from "../mechanisms/policy-engine.js";
import { XSD } from "../model/named-values.js";
import type { QualityInput, StatementQualityNode } from "../model/quality.js";
import type { Namer } from "../trace/packet.js";
import type { ItemTerms, RelianceProfile } from "./common.js";
import { idWords } from "./common.js";

const constraintShape = z
  .object({
    leftOperand: z.string(),
    operator: z.string(),
    rightOperand: z.union([z.string(), z.number(), z.array(z.union([z.string(), z.number()]))]),
  })
  .passthrough();
const ruleShape = z
  .object({ action: z.string(), constraints: z.array(constraintShape).optional() })
  .passthrough();
const termsShape = z
  .object({
    policy: z
      .object({
        id: z.string(),
        permissions: z.array(ruleShape).optional(),
        prohibitions: z.array(ruleShape).optional(),
        obligations: z.array(ruleShape).optional(),
      })
      .passthrough(),
    deleteWithinDays: z.number().nonnegative().optional(),
    recipientMustBe: z.object({ task: z.string(), label: z.string() }).optional(),
    minimumGroup: z.number().int().positive().optional(),
  })
  .passthrough();

/** Legacy ingress type; decisions below use the live RDF metadata view. */
export type QualityClaim = QualityInput;

const DAY = 86_400_000;

/** When the claim speaks of: its `asOf`, else the end of its period, else when it was issued. */
export function claimTime(c: StatementQualityNode): string | undefined {
  if (c.asOf) return c.asOf;
  if (c.period?.end && /^\d{4}-\d{2}$/.test(c.period.end)) {
    const [y, m] = c.period.end.split("-").map((x) => Number.parseInt(x, 10));
    return new Date(Date.UTC(y ?? 0, m ?? 1, 0, 23, 59, 59)).toISOString();
  }
  return c.issuedAt;
}

export interface Fitness {
  readonly verdict: "pass" | "fail" | "indeterminate";
  readonly reason?: string;
  readonly rule?: { readonly id: string; readonly text: string };
  readonly ageDays?: number;
  /** The qualifier that a rule for this kind needs and the statement does not state. */
  readonly missingQualifier?: string;
  /** When a claim that passes stops being fit: its own expiry or its age, whichever is first. */
  readonly until?: string;
}

/**
 * A stated quality `validUntil` must be an explicitly offset instant, or a comparison would
 * read it as local time (sst-ans.113). Certified claims are checked too.
 */
export function qualityTimesWellFormed(c: StatementQualityNode): boolean {
  return c.validUntil === undefined || Number.isFinite(instantClockTick(c.validUntil));
}

/** The reliance rule for a kind of claim: the first that names it or the family it is in. */
export function relianceRuleFor(
  profile: RelianceProfile | undefined,
  claimType: string,
): RelianceProfile["rules"][number] | undefined {
  return profile?.rules.find((r) =>
    r.claimType.endsWith(".*")
      ? claimType.startsWith(r.claimType.slice(0, -1))
      : r.claimType === claimType,
  );
}

/** The instant at a number of milliseconds, or nothing when no date can say it. */
export function instantOf(ms: number): string | undefined {
  const at = new Date(ms);
  return Number.isNaN(at.getTime()) ? undefined : at.toISOString();
}

/** Is this claim fit for the task under the reliance profile? */
export function fitnessOf(
  c: StatementQualityNode,
  profile: RelianceProfile | undefined,
  at: string,
): Fitness {
  const rule = relianceRuleFor(profile, c.claimType);
  if (!rule) return { verdict: "indeterminate", reason: "missing-context" };
  const ruleRef = { id: rule.id, text: rule.text };
  if (!c.method || !rule.methods.includes(c.method))
    return { verdict: "fail", reason: "method-not-accepted", rule: ruleRef };
  if (!qualityTimesWellFormed(c)) return { verdict: "fail", reason: "malformed", rule: ruleRef };
  if (c.validUntil !== undefined && !instantBefore(at, c.validUntil))
    return { verdict: "fail", reason: "stale-data", rule: ruleRef };
  const when = claimTime(c);
  // The rule is there and the statement is incomplete, so a complete one could pass. Without a
  // rule, above, the code is the same and no statement could.
  if (!when)
    return {
      verdict: "indeterminate",
      reason: "missing-context",
      rule: ruleRef,
      missingQualifier: "the time or the period it speaks of",
    };
  const ageDays = Math.floor((Date.parse(at) - Date.parse(when)) / DAY);
  // The age counts whole days, so the claim is too old from the start of the first day over the maximum.
  const aged = Date.parse(when) + (Math.floor(rule.maxAgeDays) + 1) * DAY;
  if (Date.parse(at) >= aged)
    return { verdict: "fail", reason: "stale-data", rule: ruleRef, ageDays };
  const until = instantOf(Math.min(aged || Infinity, Date.parse(c.validUntil ?? "") || Infinity));
  return {
    verdict: "pass",
    rule: ruleRef,
    ageDays,
    ...(until === undefined ? {} : { until }),
  };
}

export interface TermsVerdict {
  readonly verdict: "pass" | "fail" | "indeterminate";
  readonly reason?: string;
  readonly text: string;
}

/** Validate the entire attached policy before selecting matching rules (UNS-15). */
export function unsupportedTerms(terms: ItemTerms): boolean {
  const p = terms.policy;
  if (
    Object.keys(terms).some(
      (key) =>
        !["policy", "inherited", "deleteWithinDays", "recipientMustBe", "minimumGroup"].includes(
          key,
        ),
    )
  )
    return true;
  const actions = new Set(["pay", "use", "read", "distribute", "compensate", "transfer"]);
  const operands = new Set(["dateTime", "purpose", "recipient"]);
  const operators = new Set(["eq", "neq", "isAnyOf", "isNoneOf", "lt", "lteq", "gt", "gteq"]);
  if (p.conflict && p.conflict !== "prohibit") return true;
  if (p.type && !["Set", "Offer", "Agreement"].includes(p.type)) return true;
  if (
    Object.keys(p).some(
      (key) =>
        ![
          "id",
          "type",
          "assigner",
          "assignee",
          "conflict",
          "permissions",
          "prohibitions",
          "obligations",
        ].includes(key),
    )
  )
    return true;
  for (const r of [...(p.permissions ?? []), ...(p.prohibitions ?? [])]) {
    if (!actions.has(String(r.action))) return true;
    if (r.type && !["permission", "prohibition"].includes(r.type)) return true;
    if (
      Object.keys(r).some(
        (key) =>
          !["id", "type", "action", "target", "assignee", "assigner", "constraints"].includes(key),
      )
    )
      return true;
    for (const c of r.constraints ?? [])
      if (
        !operands.has(c.leftOperand) ||
        !operators.has(c.operator) ||
        Object.keys(c).some(
          (key) => !["leftOperand", "operator", "rightOperand", "datatype"].includes(key),
        ) ||
        ("datatype" in c &&
          (c.leftOperand !== "dateTime" ||
            (c.datatype !== `${XSD}dateTime` && c.datatype !== `${XSD}date`)))
      )
        return true;
  }
  for (const duty of p.obligations ?? []) {
    if (
      duty.action !== "delete" ||
      !duty.constraints?.length ||
      Object.keys(duty).some(
        (key) => !["id", "type", "action", "target", "constraints"].includes(key),
      )
    )
      return true;
    for (const c of duty.constraints)
      if (
        c.leftOperand !== "elapsedTime" ||
        c.operator !== "lteq" ||
        !/^P\d+D$/.test(String(c.rightOperand)) ||
        Object.keys(c).some((key) => !["leftOperand", "operator", "rightOperand"].includes(key))
      )
        return true;
  }
  return false;
}

/** Can the principal accept every use the request's offered terms would authorize? */
export function acceptsOfferedTerms(terms: ItemTerms, allowedPurposes: readonly string[]): boolean {
  for (const r of terms.policy.permissions ?? []) {
    const purposes = (r.constraints ?? []).filter((c) => c.leftOperand === "purpose");
    if (
      !purposes.length ||
      !purposes.some((c) => {
        const values = Array.isArray(c.rightOperand) ? c.rightOperand : [c.rightOperand];
        return (
          ["eq", "isAnyOf"].includes(c.operator) &&
          values.length > 0 &&
          values.every((p) => allowedPurposes.includes(String(p)))
        );
      })
    )
      return false;
  }
  return (
    !terms.inherited ||
    terms.inherited.every((i) => !!i.terms && acceptsOfferedTerms(i.terms, allowedPurposes))
  );
}

/** Plain words for an item's terms. */
export function termsSummary(terms: ItemTerms | undefined, name?: Namer): string {
  if (!terms) return "no terms attached";
  if (!termsShape.safeParse(terms).success) return "unsupported terms";
  const uses = new Set<string>();
  const shares = new Set<string>();
  const never = new Set<string>();
  for (const r of terms.policy.permissions ?? []) {
    for (const c of r.constraints ?? [])
      if (c.leftOperand === "purpose") {
        const v = Array.isArray(c.rightOperand) ? c.rightOperand : [c.rightOperand];
        for (const p of v)
          (r.action === "distribute" ? shares : uses).add(idWords(String(p), name));
      }
  }
  for (const r of terms.policy.prohibitions ?? [])
    for (const c of r.constraints ?? []) {
      const v = Array.isArray(c.rightOperand) ? c.rightOperand : [c.rightOperand];
      for (const p of v) never.add(idWords(String(p), name));
    }
  return [
    uses.size > 0 ? `use for ${[...uses].join(" or ")}` : "",
    shares.size > 0
      ? `share${terms.recipientMustBe ? ` with ${terms.recipientMustBe.label}` : ""} for ${[...shares].join(" or ")}`
      : "",
    deletionDays(terms) ? `delete within ${deletionDays(terms)} days` : "",
    never.size > 0 ? `never for ${[...never].join(" or ")}` : "",
  ]
    .filter(Boolean)
    .join("; ");
}

// Within a verdict, report the most specific restriction first.
const reasonOrder = [
  "prohibited",
  "unsupported-term",
  "indeterminate-policy",
  "missing-context",
  "terms-not-acceptable",
  "purpose-not-permitted",
  "not-authorised",
];

export function termsPriority(reason?: string): number {
  const index = reasonOrder.indexOf(reason ?? "");
  return index < 0 ? 0 : reasonOrder.length - index;
}

/** UC-4a applies across the whole tree, even when an earlier input already stops use. */
function combineTerms(
  terms: ItemTerms | undefined,
  target: Iri,
  check: (terms: ItemTerms | undefined, target: Iri) => TermsVerdict,
): TermsVerdict {
  const local = check(terms, target);
  if (
    !Array.isArray(terms?.inherited) ||
    terms.inherited.length > 128 ||
    local.reason === "prohibited"
  )
    return local;
  const priority = (result: TermsVerdict) => {
    if (result.reason === "prohibited") return 4;
    if (result.reason === "unsupported-term") return 3;
    if (result.verdict === "indeterminate") return 2;
    return result.verdict === "fail" ? 1 : 0;
  };
  let result = local;
  for (const input of terms.inherited) {
    if (!validInput(input)) continue;
    const inherited = combineTerms(input.terms ?? undefined, input.target, check);
    if (
      priority(inherited) > priority(result) ||
      (priority(inherited) === priority(result) &&
        termsPriority(inherited.reason) > termsPriority(result.reason))
    )
      result = inherited;
    if (result.reason === "prohibited") break;
  }
  return result;
}

function validInput(input: NonNullable<ItemTerms["inherited"]>[number]): boolean {
  return (
    !!input &&
    typeof input.target === "string" &&
    (input.terms === null || (!!input.terms && typeof input.terms === "object"))
  );
}

const unsupported: TermsVerdict = {
  verdict: "indeterminate",
  reason: "unsupported-term",
  text: "An attached term, prohibition or duty has no supported rule.",
};

/** Check only the readable prohibitions. Unknown limits on one rule must not
 * turn it into a broader ban or hide a separate confirmed match. */
function checkProhibitions(
  terms: ItemTerms,
  request: EngineRequest,
  engine: PolicyEngine,
): TermsVerdict {
  const policy = terms.policy;
  const unsupportedPolicy = unsupportedTerms(terms);
  const restrictions = {
    id: policy.id,
    assignee: policy.assignee,
    prohibitions: policy.prohibitions?.filter(
      (rule) => !unsupportedTerms({ policy: { id: policy.id, prohibitions: [rule] } }),
    ),
  };
  const verdict = restrictions.prohibitions?.length
    ? engine.evaluate(restrictions, request)
    : undefined;
  if (verdict?.effect === "prohibited")
    return {
      verdict: "fail",
      reason: "prohibited",
      text: `Its terms forbid this (${termsSummary(terms)}).`,
    };
  if (unsupportedPolicy) return unsupported;
  if (verdict && hasUnreadablePolicyTime(verdict))
    return {
      verdict: "indeterminate",
      reason: "indeterminate-policy",
      text: "A prohibition has an unreadable time.",
    };
  if (verdict && missingContext(restrictions, request).length)
    return {
      verdict: "indeterminate",
      reason: "missing-context",
      text: "A prohibition needs context the request does not supply.",
    };
  return { verdict: "pass", text: "" };
}

export function textProhibition(
  terms: ItemTerms | undefined,
  request: EngineRequest,
  engine: PolicyEngine,
): "prohibited" | "indeterminate-policy" | "unsupported-term" | "missing-context" | undefined {
  const result = combineTerms(terms, request.target, (item, target) => {
    if (!item?.policy?.prohibitions?.length) return { verdict: "pass", text: "" };
    if (!termsShape.safeParse(item).success) return unsupported;
    return checkProhibitions(item, { ...request, target }, engine);
  });
  if (
    result.reason === "prohibited" ||
    result.reason === "unsupported-term" ||
    result.reason === "missing-context" ||
    result.reason === "indeterminate-policy"
  )
    return result.reason;
  return undefined;
}

/**
 * Can the holder keep these terms for what it needs: use (or share) for `purpose`, keeping
 * the data `retentionDays`? Terms are decided by the policy engine; the deletion duty is
 * compared with the retention needed.
 */
export function evaluateItemTerms(
  terms: ItemTerms | undefined,
  need: {
    readonly name?: Namer;
    readonly agent: Iri;
    readonly action: (typeof PILOT_ODRL_SUBSET.actions)[number];
    readonly target: Iri;
    readonly purpose?: Iri;
    readonly recipient?: Iri;
    readonly retentionDays?: number;
    readonly minimumGroup?: number;
    readonly at: string;
    /** End-exclusive period for an ongoing release authorized by these terms. */
    readonly until?: string;
    readonly reader?: { actor: Iri; party: Iri };
    readonly recipientAllowed?: (task: string) => boolean;
  },
  engine: PolicyEngine = solidOdrlEngine,
): TermsVerdict {
  return combineTerms(terms, need.target, (item, target) =>
    evaluateLocalTerms(item, { ...need, target }, engine),
  );
}

function evaluateLocalTerms(
  terms: ItemTerms | undefined,
  need: Parameters<typeof evaluateItemTerms>[1],
  engine: PolicyEngine,
): TermsVerdict {
  if (terms && !termsShape.safeParse(terms).success)
    return {
      verdict: "indeterminate",
      reason: "indeterminate-policy",
      text: "The attached terms are not understood.",
    };
  if (terms && unsupportedTerms(terms)) return checkProhibitions(terms, need, engine);
  if (!terms && OUTSIDE_EFFECT_ACTIONS.includes(need.action))
    return {
      verdict: "fail",
      reason: "purpose-not-permitted",
      text: "Default terms permit this interaction only and prohibit onward sharing.",
    };
  if (!terms)
    return {
      verdict: "pass",
      text: "No terms came with it, so the default applies: use for this interaction only, no onward sharing, delete when it ends.",
    };
  if (
    need.action === "distribute" &&
    terms.minimumGroup !== undefined &&
    (need.minimumGroup === undefined || need.minimumGroup < terms.minimumGroup)
  )
    return {
      verdict: "fail",
      reason: "prohibited",
      text: "The source permits only an aggregate meeting its minimum group size.",
    };
  if (terms.inherited) {
    if (
      !Array.isArray(terms.inherited) ||
      terms.inherited.length === 0 ||
      terms.inherited.length > 128 ||
      !terms.inherited.every(validInput)
    )
      return { verdict: "fail", reason: "indeterminate-policy", text: "Invalid inherited terms." };
  }
  // The rules decide whether this use is allowed; the duties (deletion) are what the receiver
  // takes on, checked below against how long it would keep the data (CORE-IN-10).
  const { obligations: _duties, ...rules } = terms.policy;
  const request = {
    agent: need.agent,
    action: need.action,
    target: need.target,
    ...(need.purpose ? { purpose: need.purpose } : {}),
    ...(need.recipient ? { recipient: need.recipient } : {}),
    at: need.at,
  };
  const v = engine.evaluate(rules, request);
  const summary = termsSummary(terms, need.name);
  if (v.effect === "prohibited")
    return { verdict: "fail", reason: "prohibited", text: `Its terms forbid this (${summary}).` };
  if (
    need.action === "distribute" &&
    terms.recipientMustBe &&
    !need.recipientAllowed?.(terms.recipientMustBe.task)
  )
    return {
      verdict: "fail",
      reason: "not-authorised",
      text: "The recipient does not satisfy the source's registration requirement.",
    };
  if (v.effect === "indeterminate")
    return {
      verdict: "indeterminate",
      reason:
        !hasUnreadablePolicyTime(v) && missingContext({ ...rules, permissions: [] }, request).length
          ? "missing-context"
          : "indeterminate-policy",
      text: `Its terms cannot be decided (${summary}).`,
    };
  if (v.effect !== "permit" && !(terms.inherited && !terms.policy.permissions?.length)) {
    const generalUseOnly =
      OUTSIDE_EFFECT_ACTIONS.includes(need.action) &&
      engine.evaluate(rules, { ...request, action: "use" }).effect === "permit";
    return {
      verdict: "fail",
      reason: generalUseOnly ? "not-authorised" : "purpose-not-permitted",
      text: generalUseOnly
        ? `Its terms permit use but do not name this outside-effect action (${summary}).`
        : `Its terms do not allow this purpose (${summary}).`,
    };
  }
  let keep = deletionDays(terms);
  let retentionDays = need.retentionDays;
  if (need.until !== undefined) {
    const start = policyInstantMilliseconds(need.at);
    const end = policyInstantMilliseconds(need.until);
    if (!(end > start))
      return { verdict: "fail", reason: "terms-not-acceptable", text: "Invalid release period." };
    retentionDays = Math.max(retentionDays ?? 0, (end - start) / DAY);
    keep = Math.min(terms.deleteWithinDays ?? Infinity, ...policyDeletionDays(terms));
    if (
      need.reader &&
      !referenceReadUnrestricted(rules, need.reader, { ...request, until: need.until })
    )
      return {
        verdict: "fail",
        reason: "prohibited",
        text: "Its terms restrict this reader during the release period.",
      };
    for (const at of policyInstants(rules, need.at, need.until).slice(1)) {
      const effect = engine.evaluate(rules, { ...request, at }).effect;
      if (
        effect !== "permit" &&
        !(effect === "not-applicable" && terms.inherited && !rules.permissions?.length)
      )
        return {
          verdict: "fail",
          reason: "terms-not-acceptable",
          text: "Its terms do not permit the full release period.",
        };
    }
  }
  if (keep !== undefined && (retentionDays ?? 0) > keep)
    return {
      verdict: "fail",
      reason: "terms-not-acceptable",
      text: `Its terms say delete within ${keep} days; this needs ${retentionDays}.`,
    };
  return { verdict: "pass", text: `Its terms allow this: ${summary}.` };
}

/**
 * The deletion duty of a statement's terms, in days: an ODRL obligation to `delete` with an
 * `elapsedTime` constraint (`P<n>D`) inside the policy, else the older side field.
 */
export function deletionDays(terms: ItemTerms): number | undefined {
  return policyDeletionDays(terms).next().value ?? terms.deleteWithinDays;
}

function* policyDeletionDays(terms: ItemTerms): Generator<number, undefined> {
  for (const duty of terms.policy.obligations ?? []) {
    if (duty.action !== "delete") continue;
    for (const c of duty.constraints ?? []) {
      const m = c.leftOperand === "elapsedTime" ? /^P(\d+)D$/.exec(String(c.rightOperand)) : null;
      if (m) yield Number(m[1]);
    }
  }
}
