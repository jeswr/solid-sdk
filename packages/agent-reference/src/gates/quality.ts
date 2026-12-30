// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43c)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
/**
 * Fitness and item terms: the parts of the gates that read the quality information and the
 * terms of use a statement carries. Fitness applies the reliance profile (method and age per
 * kind of claim). Item terms use the usage-control profile selected for the exchange.
 */
import { policyInstantMilliseconds } from "@jeswr/solid-odrl";
import { z } from "zod";
import { digestOf } from "../core/canonical.js";
import { instantBefore, instantClockTick, instantNanoseconds } from "../core/schema.js";
import type { AnyMessage, Iri } from "../core/types.js";
import { OUTSIDE_EFFECT_ACTIONS, type PILOT_ODRL_SUBSET } from "../mechanisms/mandate.js";
import {
  checkRetention,
  evaluateTerms,
  isNarrowerPurpose,
  listDuties,
  loadTermsVocabulary,
  rewriteTimeLimits,
  type TermsDecision,
  type TermsVocabulary,
} from "../mechanisms/odrl-rules.js";
import {
  type EngineRequest,
  type PolicyEngine,
  policyInstants,
  policyReason,
  referenceReadUnrestricted,
  solidOdrlEngine,
  termsPriority,
} from "../mechanisms/policy-engine.js";
import { isClaimEvidence, unverifiedEvidenceClaim } from "../mechanisms/selective.js";
import { XSD } from "../model/named-values.js";
import type { QualityInput, StatementQualityNode } from "../model/quality.js";
import { type Configuration, profileVersion } from "../suites/registry.js";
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
  readonly rule?: string;
  readonly failedRecipientRole?: string;
  /** The current profile reports this to the gate as terms-not-acceptable. */
  readonly prohibited?: true;
}

export function termsVerdictPriority(v: TermsVerdict): number {
  return termsPriority(v.prohibited ? "prohibited" : v.reason);
}

function unknownTermsField(terms: ItemTerms): boolean {
  return Object.keys(terms).some(
    (key) =>
      !["policy", "inherited", "deleteWithinDays", "recipientMustBe", "minimumGroup"].includes(key),
  );
}

/** Validate the entire attached policy before selecting matching rules (UNS-15). */
export function unsupportedTerms(terms: ItemTerms): boolean {
  const p = terms.policy;
  if (unknownTermsField(terms)) return true;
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
export function acceptsOfferedTerms(
  terms: ItemTerms,
  allowedPurposes: readonly string[],
  configuration?: Configuration,
): boolean {
  const current = profileVersion(configuration, "usage-control") === "0.2";
  for (const r of terms.policy.permissions ?? []) {
    const purposes = (r.constraints ?? []).filter((c) => c.leftOperand === "purpose");
    if (
      !purposes.length ||
      !purposes.some((c) => {
        const values = Array.isArray(c.rightOperand) ? c.rightOperand : [c.rightOperand];
        return (
          ["eq", "isAnyOf"].includes(c.operator) &&
          values.length > 0 &&
          values.every((p) =>
            allowedPurposes.some((allowed) =>
              current && configuration
                ? agreementAllowsPurpose(configuration, String(p), allowed)
                : allowed === String(p),
            ),
          )
        );
      })
    )
      return false;
  }
  return (
    !terms.inherited ||
    terms.inherited.every(
      (i) => !!i.terms && acceptsOfferedTerms(i.terms, allowedPurposes, configuration),
    )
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
    local.reason === "prohibited" ||
    local.prohibited
  )
    return local;
  let result = local;
  for (const input of terms.inherited) {
    if (!validInput(input)) continue;
    const inherited = combineTerms(input.terms ?? undefined, input.target, check);
    result = decisiveTerms([result, inherited]);
    if (result.reason === "prohibited" || result.prohibited) break;
  }
  return result;
}

function decisiveTerms(results: readonly TermsVerdict[], current = false): TermsVerdict {
  const rank = (result: TermsVerdict) => {
    if (result.prohibited || result.reason === "prohibited") return 3;
    if (result.verdict === "pass") return 0;
    if (current) return result.verdict === "fail" ? 2 : 1;
    return result.verdict === "indeterminate" ? 2 : 1;
  };
  let decisive = results[0] ?? { verdict: "pass", text: "The inherited terms permit this use." };
  for (const result of results.slice(1)) {
    if (
      rank(result) > rank(decisive) ||
      (rank(result) === rank(decisive) &&
        termsVerdictPriority(result) > termsVerdictPriority(decisive))
    )
      decisive = result;
  }
  return decisive;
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
  const unsupportedPolicy = !termsShape.safeParse(terms).success || unsupportedTerms(terms);
  const restrictions = {
    id: policy.id,
    assignee: policy.assignee,
    prohibitions: policy.prohibitions?.filter(
      (rule) =>
        ruleShape.safeParse(rule).success &&
        !unsupportedTerms({ policy: { id: policy.id, prohibitions: [rule] } }),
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
  if (verdict?.effect === "indeterminate") {
    const reason = policyReason(verdict.reason);
    return {
      verdict: "indeterminate",
      reason,
      text:
        reason === "missing-context"
          ? "A prohibition needs context the request does not supply."
          : "A prohibition cannot be decided.",
    };
  }
  return { verdict: "pass", text: "" };
}

export function textProhibition(
  terms: ItemTerms | undefined,
  request: EngineRequest & Pick<TermsNeed, "admittedAt" | "party" | "knownParty">,
  engine: PolicyEngine,
  configuration?: Configuration,
): "prohibited" | "indeterminate-policy" | "unsupported-term" | "missing-context" | undefined {
  const result = combineTerms(terms, request.target, (item, target) => {
    if (!item?.policy?.prohibitions) return { verdict: "pass", text: "" };
    if (!Array.isArray(item.policy.prohibitions)) return unsupported;
    if (!item.policy.prohibitions.length) return { verdict: "pass", text: "" };
    if (configuration && profileVersion(configuration, "usage-control") === "0.2") {
      const decision = evaluateTerms(
        item.policy,
        { ...request, target, admittedAt: request.admittedAt ?? "" },
        vocabularyFor(configuration),
        true,
      );
      if (
        decision.result !== "prohibited" &&
        (!termsShape.safeParse(item).success || unknownTermsField(item))
      )
        return unsupported;
      return termsVerdict(decision);
    }
    return checkProhibitions(item, { ...request, target }, engine);
  });
  if (result.prohibited) return "prohibited";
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
 * the data `retentionDays`? The admission clock belongs to the item and can precede the check.
 */
interface TermsNeed {
  readonly name?: Namer;
  readonly agent: Iri;
  readonly party?: Iri;
  readonly knownParty?: (iri: string) => boolean;
  readonly aggregateCount?: number;
  readonly action:
    | (typeof PILOT_ODRL_SUBSET.actions)[number]
    | "derive"
    | "aggregate"
    | "archive"
    | "store"
    | "share";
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
  readonly admittedAt?: string;
  /** The outgoing evidence contains the source's original signed bytes. */
  readonly forwarding?: boolean;
  readonly copyDeleteBy?: string;
  readonly count?: number;
  readonly recipientKinds?: readonly string[];
}

const vocabularies = new Map<string, TermsVocabulary>();
function vocabularyFor(configuration: Configuration): TermsVocabulary {
  const versions = configuration.vocabularies ?? [];
  const key = JSON.stringify(versions);
  const cached = vocabularies.get(key);
  if (cached) return cached;
  const vocabulary = loadTermsVocabulary(versions);
  vocabularies.set(key, vocabulary);
  return vocabulary;
}

export function agreementAllowsPurpose(
  configuration: Configuration,
  purpose: string,
  agreed: unknown,
) {
  return (
    typeof agreed === "string" &&
    (purpose === agreed || isNarrowerPurpose(vocabularyFor(configuration), purpose, agreed))
  );
}

/** The signed bytes stay intact. A missing source policy means the interaction default. */
export function withHolderTerms(
  target: string,
  signed: ItemTerms | undefined,
  holder: ItemTerms,
): ItemTerms {
  return {
    policy: {
      id: `urn:holder-terms:${digestOf({ target, signed: signed ?? null, holder }).slice(8)}`,
    },
    inherited: [
      { target, terms: signed ?? null },
      { target, terms: holder },
    ],
  };
}

/** A copy deadline only represents a maximum storage period or a delete duty. */
export function copyCoversLimits(terms: ItemTerms, admittedAt: string, deleteBy: string): boolean {
  const rewritten = termsForForwarding(terms, admittedAt);
  if (
    terms.inherited?.some(
      ({ terms: input }) => input && !copyCoversLimits(input, admittedAt, deleteBy),
    )
  )
    return false;
  const elapsed = (rule: { constraints?: readonly { leftOperand: string }[] }) =>
    rule.constraints?.some((c) => c.leftOperand === "elapsedTime");
  if (terms.policy.prohibitions?.some(elapsed)) return false;
  for (const rule of terms.policy.permissions ?? []) {
    if (elapsed(rule) && rule.action !== "archive") return false;
  }
  const limits = [
    ...(rewritten.policy.permissions ?? []).filter((r) => r.action === "archive"),
    ...(rewritten.policy.obligations ?? []),
    ...(rewritten.policy.permissions ?? []).flatMap((r) => r.duties ?? []),
  ];
  for (const rule of limits) {
    for (const c of rule.constraints ?? []) {
      if (c.leftOperand !== "dateTime" || !["lt", "lteq"].includes(c.operator)) continue;
      const end = instantNanoseconds(String(c.rightOperand));
      const copy = instantNanoseconds(deleteBy);
      if (
        end === undefined ||
        copy === undefined ||
        copy > end ||
        (copy === end && c.operator === "lt")
      )
        return false;
    }
  }
  return true;
}

export function copyTerms(target: string, signed: ItemTerms, deleteBy: string): ItemTerms {
  return withHolderTerms(target, signed, {
    policy: {
      id: `urn:copy-terms:${digestOf({ target, deleteBy }).slice(8)}`,
      permissions: [
        { type: "permission", action: "use" },
        { type: "permission", action: "distribute" },
      ],
      obligations: [
        {
          action: "delete",
          constraints: [
            {
              leftOperand: "dateTime",
              operator: "lteq",
              rightOperand: deleteBy,
              datatype: "http://www.w3.org/2001/XMLSchema#dateTime",
            },
          ],
        },
      ],
    },
  });
}

/** A signed agreement must remain available in full for its entire life. */
export function carriesDeletableItem(message: AnyMessage, configuration?: Configuration) {
  if (
    (message.kind !== "propose" && message.kind !== "accept") ||
    profileVersion(configuration, "usage-control") !== "0.2"
  )
    return false;
  function deletes(value: unknown, target: string): boolean {
    if (!termsShape.safeParse(value).success) return false;
    const terms = value as ItemTerms;
    const { policy } = terms;
    return (
      terms.deleteWithinDays !== undefined ||
      [
        ...(policy.obligations ?? []),
        ...(policy.permissions?.flatMap((rule) => rule.duties ?? []) ?? []),
      ].some((duty) => duty.action === "delete" && (!duty.target || duty.target === target)) ||
      !!terms.inherited?.some((input) => input && deletes(input.terms, input.target))
    );
  }
  return message.evidence?.some((item) => {
    if (!isClaimEvidence(item)) return false;
    try {
      const claim = unverifiedEvidenceClaim(item);
      const target = String(claim.id ?? digestOf(claim));
      return deletes(claim.terms, target) || deletes(item.terms, target);
    } catch {
      return false; // The evidence check handles unreadable statements.
    }
  });
}

/** Inherited terms address their original target but bind the resulting item too. */
export function* deletionDuties(
  terms: ItemTerms,
  target: string,
  admittedAt: string,
): Generator<{ source: string; due: string }> {
  if (terms.deleteWithinDays !== undefined) {
    const due = instantOf(Date.parse(admittedAt) + terms.deleteWithinDays * DAY);
    if (due) yield { source: terms.policy.id, due };
  }
  for (const duty of listDuties(terms.policy, admittedAt)) {
    if (duty.action === "delete" && duty.dueAt && (!duty.target || duty.target === target))
      yield { source: duty.id ?? terms.policy.id, due: duty.dueAt };
  }
  for (const input of terms.inherited ?? [])
    if (input.terms) yield* deletionDuties(input.terms, input.target, admittedAt);
}

/** A signed item cannot be changed in place. A new statement can carry these terms. */
export function termsForForwarding(terms: ItemTerms, admittedAt: string): ItemTerms {
  const { deleteWithinDays, ...rest } = terms;
  const policy =
    deleteWithinDays === undefined
      ? terms.policy
      : {
          ...terms.policy,
          obligations: [
            ...(terms.policy.obligations ?? []),
            {
              action: "delete" as const,
              constraints: [
                {
                  leftOperand: "elapsedTime" as const,
                  operator: "lteq" as const,
                  rightOperand: `P${deleteWithinDays}D`,
                  datatype: "http://www.w3.org/2001/XMLSchema#duration",
                },
              ],
            },
          ],
        };
  return {
    ...rest,
    policy: rewriteTimeLimits(policy, admittedAt),
    ...(terms.inherited && {
      inherited: terms.inherited.map(({ target, terms: input }) => ({
        target,
        terms: input && termsForForwarding(input, admittedAt),
      })),
    }),
  };
}

function termsVerdict(decision: TermsDecision): TermsVerdict {
  const { rule, term } = decision;
  const subject = [term, rule].filter(Boolean).join(" ");
  switch (decision.result) {
    case "permitted":
      return { verdict: "pass", rule, text: `The terms permit this use (${subject}).` };
    case "prohibited":
      return {
        verdict: "fail",
        rule,
        reason: "terms-not-acceptable",
        ...(term !== "inform" && { prohibited: true }),
        text:
          term === "inform"
            ? "The agent cannot yet inform the assigner on sharing."
            : `The terms prohibit this use (${subject}).`,
      };
    case "not-decided":
      return {
        verdict: "indeterminate",
        rule,
        reason: decision.reason,
        text: `The terms cannot be decided (${subject}): ${decision.reason}.`,
      };
  }
}

function defaultTerms(need: TermsNeed): TermsVerdict {
  if (
    ["distribute", "share", "store", "archive"].includes(need.action) ||
    (need.retentionDays ?? 0) > 0 ||
    need.until
  )
    return {
      verdict: "fail",
      reason: "terms-not-acceptable",
      text: "Default terms permit only this interaction and prohibit onward sharing and storage.",
    };
  return {
    verdict: "pass",
    text: "No terms came with it, so the default applies: use for this interaction only, no onward sharing, delete when it ends.",
  };
}

function decideRules(terms: ItemTerms, need: TermsNeed, vocabulary: TermsVocabulary): TermsVerdict {
  const use = {
    ...need,
    admittedAt: need.admittedAt ?? "",
    count: need.count,
    ...(!("aggregateCount" in need) &&
      need.minimumGroup !== undefined && { aggregateCount: need.minimumGroup }),
  };
  const { policy, inherited } = terms;
  const decision = evaluateTerms(policy, use, vocabulary);
  const local = termsVerdict(decision);
  if (local.prohibited) return local;
  const inputs: TermsVerdict[] = [];
  if (inherited !== undefined) {
    if (!Array.isArray(inherited) || inherited.length === 0 || inherited.length > 128)
      return termsVerdict({ result: "not-decided", reason: "unsupported-term", term: "inherited" });
    for (const input of inherited) {
      const result = validInput(input)
        ? input.terms
          ? decideRules(input.terms, { ...need, target: input.target }, vocabulary)
          : defaultTerms(need)
        : unsupported;
      if (result.prohibited) return result;
      inputs.push(result);
    }
  }
  if (!termsShape.safeParse(terms).success || unknownTermsField(terms))
    return termsVerdict({ result: "not-decided", reason: "unsupported-term", term: "terms" });
  const inheritedOnly =
    inherited &&
    !policy.permissions?.length &&
    !policy.prohibitions?.length &&
    !policy.obligations?.length;
  const results: TermsVerdict[] = [];
  if (
    !inheritedOnly ||
    decision.result !== "not-decided" ||
    decision.reason !== "indeterminate-policy"
  )
    results.push(local);
  results.push(...inputs);
  if (
    ["distribute", "share"].includes(need.action) &&
    terms.minimumGroup !== undefined &&
    (need.minimumGroup ?? 0) < terms.minimumGroup
  )
    results.push({
      verdict: "fail",
      reason: "terms-not-acceptable",
      text: "The minimum group size is not met.",
    });
  if (
    ["distribute", "share"].includes(need.action) &&
    terms.recipientMustBe &&
    !need.recipientAllowed?.(terms.recipientMustBe.task)
  )
    results.push({
      verdict: "fail",
      reason: "terms-not-acceptable",
      text: "The recipient's required registration is missing.",
      failedRecipientRole: terms.recipientMustBe.task,
    });
  if (inheritedOnly || decision.result === "permitted" || (!need.until && !need.retentionDays)) {
    const until = Math.max(
      Date.parse(need.at) + (need.retentionDays ?? 0) * DAY,
      Date.parse(need.until ?? need.at),
    );
    const end =
      need.until && Date.parse(need.until) === until
        ? need.until
        : until === Date.parse(need.at)
          ? need.at
          : instantOf(until);
    if (!end || until < Date.parse(need.at))
      return { verdict: "fail", reason: "terms-not-acceptable", text: "Invalid retention period." };
    if (!Number.isFinite(instantClockTick(end)) || !Number.isFinite(instantClockTick(need.at)))
      return termsVerdict({ result: "not-decided", reason: "missing-context", term: "dateTime" });
    const storing = (need.retentionDays ?? 0) > 0 || need.until !== undefined;
    // A wrapper delegates storage permission to its inputs, but its own deadline still binds.
    const retention = checkRetention(policy, use, end, vocabulary, storing && !inheritedOnly);
    if (!retention.keeps) {
      if ("decision" in retention) results.push(termsVerdict(retention.decision));
      else
        results.push({
          verdict: "fail",
          rule: retention.rule,
          reason: "terms-not-acceptable",
          text: `The duty to delete ${retention.rule ?? ""} by ${retention.dueAt} cannot be kept until ${end}.`,
        });
    }
    if (terms.deleteWithinDays !== undefined && !Number.isFinite(Date.parse(use.admittedAt)))
      results.push(
        termsVerdict({ result: "not-decided", reason: "missing-context", term: "elapsedTime" }),
      );
    if (
      terms.deleteWithinDays !== undefined &&
      until > Date.parse(use.admittedAt) + terms.deleteWithinDays * DAY
    )
      results.push({
        verdict: "fail",
        reason: "terms-not-acceptable",
        text: "The deletion deadline precedes the end of retention.",
      });
  }
  return decisiveTerms(results, true);
}

/** A group size or a row count cannot establish how many people contributed. */
export function distinctSubjects(subjects: readonly (string | undefined)[]) {
  if (subjects.some((subject) => !subject || subject === "unknown")) return undefined;
  return new Set(subjects).size;
}

/** DER-22 checks the actions on each input before checking onward distribution. */
export function evaluateDerivationTerms(
  terms: ItemTerms | undefined,
  need: TermsNeed,
  inputs: number,
  configuration?: Configuration,
): TermsVerdict {
  if (profileVersion(configuration, "usage-control") !== "0.2")
    return evaluateItemTerms(terms, need, undefined, configuration);
  const derive = evaluateItemTerms(terms, { ...need, action: "derive" }, undefined, configuration);
  if (inputs <= 1 || derive.verdict === "fail") return derive;
  const aggregate = evaluateItemTerms(
    terms,
    { aggregateCount: inputs, ...need, action: "aggregate" },
    undefined,
    configuration,
  );
  if (aggregate.verdict === "fail") return aggregate;
  if (derive.verdict === "pass") return derive;
  if (aggregate.verdict === "pass") return aggregate;
  return decisiveTerms([derive, aggregate], true);
}

export function evaluateItemTerms(
  terms: ItemTerms | undefined,
  need: TermsNeed,
  engine: PolicyEngine = solidOdrlEngine,
  configuration?: Configuration,
): TermsVerdict {
  const version = profileVersion(configuration, "usage-control");
  if (
    version !== "0.1" &&
    (version !== "0.2" || configuration?.layers["usage-control"] !== "odrl-rules")
  )
    return {
      verdict: "indeterminate",
      reason: "unsupported-term",
      text: "This usage control version is unavailable.",
    };
  if (version === "0.2" && configuration) {
    if (terms !== undefined) {
      if (!terms || typeof terms !== "object")
        return termsVerdict({ result: "not-decided", reason: "unsupported-term", term: "terms" });
      const result = decideRules(terms, need, vocabularyFor(configuration));
      if (!need.forwarding || result.verdict === "fail" || result.reason === "unsupported-term")
        return result;
      // For data without an evidence item only the pointer can carry a copy deadline.
      try {
        if (
          need.copyDeleteBy
            ? copyCoversLimits(terms, need.admittedAt ?? "", need.copyDeleteBy)
            : digestOf(termsForForwarding(terms, need.admittedAt ?? "")) === digestOf(terms)
        )
          return result;
      } catch {
        // The time constraints cannot be expressed as a single absolute deadline.
      }
      return {
        verdict: "fail",
        reason: "terms-not-acceptable",
        text: "The signed statement cannot carry the required absolute deadline.",
      };
    }
    return defaultTerms(need);
  }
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
    return typeof terms.policy?.id === "string" && Array.isArray(terms.policy.prohibitions)
      ? checkProhibitions(terms, need, engine)
      : unsupported;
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
    action: need.action as (typeof PILOT_ODRL_SUBSET.actions)[number],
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
      reason: policyReason(v.reason),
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
