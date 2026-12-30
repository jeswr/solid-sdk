// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06e-b)
/**
 * The bounded OWNER MANDATE and the pilot ODRL adapter (framework A4/A5, profile C1 rules).
 *
 * A mandate is an owner-signed statement bounding what ONE software actor may do:
 *  - `autonomous`   — an ODRL policy of actions the actor may take without asking;
 *  - `withApproval` — an ODRL policy of actions it may take only with an owner approval
 *                     bound to the exact action digest;
 *  - a validity window. Anything matching neither policy is denied (no grant = deny).
 *
 * Policy evaluation is delegated to `@jeswr/solid-odrl`'s `evaluate` (the declared ODRL
 * evaluator already in this package). This adapter binds the request context,
 * narrows the accepted input to the PILOT SUBSET and makes the failure modes
 * explicit, as profile C1 requires:
 *  - an action/operand/operator/duty outside the subset → `indeterminate` (never permit);
 *  - a candidate rule constraining an operand the request context lacks → `indeterminate`;
 *  - expired, not-yet-valid or wrongly-issued mandate → `deny` (fail closed).
 * General policy work (duties, conflict strategies, richer operands, audit) belongs in
 * SPARQ; see docs/PILOT-PROFILE.md "SPARQ integration gaps".
 */
import {
  classifyPolicyTimes,
  constraintSatisfied,
  couldApply,
  type OdrlPolicy,
  type OdrlRule,
  unreadablePolicyTime,
} from "@jeswr/solid-odrl";
import { Store } from "n3";
import { z } from "zod";
import { digestOf, isIri } from "../core/canonical.js";
import type { PilotLimits } from "../core/limits.js";
import {
  instantAtOrBefore,
  instantBefore,
  instantNanoseconds,
  isIsoInstant,
} from "../core/schema.js";
import type {
  ActionIntent,
  AuthorisationDecision,
  Iri,
  VerificationResult,
} from "../core/types.js";
import { type ApprovalsRule, approvalsRuleSchema } from "../gates/approvals.js";
import { EmbeddedCredentialNode } from "../model/evidence-item.js";
import { scopedId } from "../model/named-values.js";
import type { LedgerEntry } from "../store/ledger.js";
import type { RuntimeState } from "../store/state.js";
import type { SigningKey } from "./jws.js";
import {
  type EngineRequest,
  type EngineVerdict,
  type PolicyEngine,
  requestContext,
  screenPolicy,
  solidOdrlEngine,
  undecidedPolicy,
} from "./policy-engine.js";
import {
  approvalSchema,
  type OwnerApproval,
  signStatement,
  TYP,
  verifyStatement,
} from "./statements.js";
import { statusKeyOf, statusKeySchema } from "./status-key.js";
import type { TrustStore } from "./trust.js";

/** Identity of the default policy engine (kept for existing importers). */
export { SOLID_ODRL_ENGINE_ID as POLICY_EVALUATOR_ID } from "./policy-engine.js";

/** The ODRL subset this pilot profile accepts. Anything else is `indeterminate`. */
export const PILOT_ODRL_SUBSET = {
  actions: ["pay", "use", "read", "distribute", "compensate", "transfer"],
  leftOperands: ["dateTime", "purpose", "recipient"],
  operators: ["eq", "neq", "isAnyOf", "isNoneOf", "lt", "lteq", "gt", "gteq"],
  conflict: ["prohibit"],
} as const;

/**
 * CORE-OUT-2a: these actions disclose data or move value outside the agent. Permissions
 * must name them; a general permission cannot create an external effect. General
 * prohibitions still apply to every action they include. Shared by mandates and item
 * terms through the policy engine adapter. Extend this when the action subset grows.
 */
export const OUTSIDE_EFFECT_ACTIONS: readonly string[] = [
  "distribute",
  "transfer",
  "compensate",
  "pay",
];

const instant = z.string().max(64).refine(isIsoInstant);
// Identifiers must be valid IRIs (profile 0.1.1): legacy `<iri#frag>#x` ids are rejected, so a
// mandate minted by an earlier pilot version fails to load and the agent must be re-initialised.
const iri = z.string().min(3).max(512).refine(isIri, "not a valid IRI (profile 0.1.1)");
const constraint = z
  .object({
    leftOperand: z.string(),
    operator: z.string(),
    rightOperand: z.union([
      z.string(),
      z.number(),
      z.array(z.union([z.string(), z.number()])).max(64),
    ]),
    datatype: z.string().optional(),
  })
  .strict();
/**
 * An opt-in extension, not part of a published mandate profile: limits on the terms of an offer
 * that this agent accepts (MG-7, MG-8). They cover every acceptance in `operation`. The offer
 * must state each limited term as `{ value, unit }`. An engine without this field refuses the
 * mandate, because the rule schema is strict.
 */
export const termLimitsSchema = z.strictObject({
  operation: iri,
  terms: z
    .array(
      z.strictObject({
        id: iri,
        /** The name of the term in the offer. */
        term: z.string().min(1).max(64),
        label: z.string().min(1).max(64),
        max: z.number().nonnegative(),
        unit: z.string().min(1).max(64),
      }),
    )
    .min(1)
    .max(16),
});
export type TermLimits = z.infer<typeof termLimitsSchema>;

const rule = z
  .object({
    id: iri.optional(),
    type: z.enum(["permission", "prohibition", "obligation"]),
    action: z.string(),
    target: iri.optional(),
    assignee: z.string().optional(),
    assigner: z.string().optional(),
    constraints: z.array(constraint).max(16).optional(),
    duties: z.array(z.unknown()).max(8).optional(),
    approvals: approvalsRuleSchema.optional(),
    limit: z
      .strictObject({
        perAction: z.number().nonnegative(),
        perPeriod: z.number().nonnegative(),
        period: z.literal("calendar-month"),
        currency: z.string().regex(/^[A-Z]{3}$/),
      })
      .optional(),
    termLimits: termLimitsSchema.optional(),
  })
  .strict()
  .refine(
    (r) => !(r.approvals || r.limit || r.termLimits) || !!r.id,
    "rules with approvals or limits need an id",
  )
  .refine((r) => !r.termLimits || r.type === "permission", "only a permission takes term limits");
const policy = z
  .object({
    id: iri,
    type: z.enum(["Set", "Offer", "Agreement"]).optional(),
    profile: z.union([z.string(), z.array(z.string())]).optional(),
    assigner: z.string().optional(),
    assignee: z.string().optional(),
    conflict: z.string().optional(),
    permissions: z.array(rule).max(64).optional(),
    prohibitions: z.array(rule).max(64).optional(),
    obligations: z.array(z.unknown()).max(16).optional(),
  })
  .strict()
  .refine((p) => {
    const ids = [
      ...(p.permissions ?? []),
      ...(p.prohibitions ?? []),
      ...(p.obligations ?? []),
    ].flatMap((rule) =>
      typeof rule === "object" && rule !== null && "id" in rule && typeof rule.id === "string"
        ? [rule.id]
        : [],
    );
    return new Set(ids).size === ids.length;
  }, "duplicate rule ids within a policy");

export const standingRuleSchema = z.strictObject({
  id: iri,
  when: z.strictObject({ requesterRole: z.string(), declared: z.literal("emergency") }),
  allows: z.strictObject({ action: z.literal("read"), items: z.array(z.string()).min(1) }),
  duties: z
    .array(z.strictObject({ notify: z.array(z.string()).min(1), within: z.literal("PT1H") }))
    .min(1),
  expires: instant,
});
export type StandingRule = z.infer<typeof standingRuleSchema>;

import { dutyRuleSchema } from "../runtime/duties.js";

export const mandateSchema = z
  .object({
    type: z.literal("OwnerMandate"),
    id: iri,
    version: z.number().int().min(1),
    issuer: iri,
    subject: iri,
    operator: iri.optional(),
    validFrom: instant,
    validUntil: instant,
    credentialStatus: z
      .array(
        z.strictObject({
          type: z.literal("BitstringStatusListEntry"),
          statusPurpose: z.enum(["suspension", "revocation"]),
          statusListIndex: z.string(),
          statusListCredential: z.string().url(),
        }),
      )
      .length(2)
      .optional(),
    actorKid: z.string().optional(),
    standing: z.array(standingRuleSchema).max(16).optional(),
    duties: z.array(dutyRuleSchema).max(64).optional(),
    autonomous: policy,
    withApproval: policy,
    note: z.string().max(1024).optional(),
  })
  .strict();

/** The mandate of `mandate-signed` 0.2. Version 0.1 refuses the members it adds. */
export const statusMandateSchema = mandateSchema.extend({
  /** Where the principal publishes the status of this mandate. */
  statusPlace: iri.optional(),
  /** A key that signs status answers about this mandate, held by whom the principal chose. */
  statusKey: statusKeySchema.optional(),
});

export type MandateRule = OdrlRule & {
  readonly approvals?: ApprovalsRule;
  readonly termLimits?: TermLimits;
};
type MandatePolicy = Omit<OdrlPolicy, "permissions" | "prohibitions"> & {
  readonly permissions?: readonly MandateRule[];
  readonly prohibitions?: readonly MandateRule[];
};

export type OwnerMandate = Omit<
  z.infer<typeof statusMandateSchema>,
  "autonomous" | "withApproval"
> & {
  readonly autonomous: MandatePolicy;
  readonly withApproval: MandatePolicy;
};

export interface LoadedMandate {
  readonly mandate: OwnerMandate;
  readonly credential?: EmbeddedCredentialNode;
  readonly digest: string;
  readonly verification: VerificationResult;
}

export function signMandate(ownerKey: SigningKey, mandate: OwnerMandate): Promise<string> {
  return signStatement(ownerKey, TYP.mandate, mandate);
}

/**
 * Verify a mandate JWS against the PINNED owner party key and check it names the
 * expected owner and actor. Fails closed with a reason; never returns a partial mandate.
 */
export async function loadMandate(
  jws: string,
  options: {
    trust: TrustStore;
    actor: Iri;
    limits: PilotLimits;
    at: string;
    /** `mandate-signed` 0.2, when the agent asks for a signed status: the keys it signs with. */
    status?: { readonly kids: readonly string[] };
  },
): Promise<
  | { ok: true; loaded: LoadedMandate }
  | { ok: false; reason: string; verification: VerificationResult }
> {
  const check = await verifyStatement(jws, {
    trust: options.trust,
    typ: TYP.mandate,
    role: "party",
    schema: options.status ? statusMandateSchema : mandateSchema,
    limits: options.limits,
    verifier: options.actor,
    at: options.at,
  });
  if (!check.payload || check.verification.outcome !== "valid") {
    return {
      ok: false,
      reason: `mandate not verified (${check.error ?? "invalid"})`,
      verification: check.verification,
    };
  }
  const credential = EmbeddedCredentialNode.fromJws(
    jws,
    scopedId("urn:awp:mandate", digestOf(check.payload)),
    new Store(),
  );
  const mandate = credential.payload as unknown as OwnerMandate;
  if (
    check.signer?.subject !== options.trust.data.owner ||
    mandate.issuer !== options.trust.data.owner
  ) {
    return {
      ok: false,
      reason: "mandate not issued by the local owner",
      verification: check.verification,
    };
  }
  if (mandate.subject !== options.actor) {
    return {
      ok: false,
      reason: "mandate is for a different actor",
      verification: check.verification,
    };
  }
  if (options.status) {
    const statusKey = await statusKeyOf(mandate, options.status.kids, options.trust);
    if (!statusKey.ok)
      return { ok: false, reason: statusKey.reason, verification: check.verification };
  }
  return {
    ok: true,
    loaded: { mandate, credential, digest: digestOf(mandate), verification: check.verification },
  };
}

type SubsetIssue = { term: string; where: string };

/** List every term in `p` outside the pilot subset. */
export function subsetIssues(p: OdrlPolicy, label: string): SubsetIssue[] {
  const issues: SubsetIssue[] = [];
  if (p.conflict && !(PILOT_ODRL_SUBSET.conflict as readonly string[]).includes(p.conflict)) {
    issues.push({ term: `conflict=${p.conflict}`, where: label });
  }
  if (p.profile) issues.push({ term: `profile=${String(p.profile)}`, where: label });
  if ((p.obligations ?? []).length > 0) issues.push({ term: "obligation", where: label });
  const rules: OdrlRule[] = [...(p.permissions ?? []), ...(p.prohibitions ?? [])];
  for (const r of rules) {
    const where = `${label}/${r.id ?? r.action}`;
    if (!(PILOT_ODRL_SUBSET.actions as readonly string[]).includes(r.action)) {
      issues.push({ term: `action=${r.action}`, where });
    }
    if ((r.duties ?? []).length > 0) issues.push({ term: "duty", where });
    if (r.type === "permission" && !r.target) issues.push({ term: "untargeted permission", where });
    for (const c of r.constraints ?? []) {
      if (!(PILOT_ODRL_SUBSET.leftOperands as readonly string[]).includes(c.leftOperand)) {
        issues.push({ term: `leftOperand=${c.leftOperand}`, where });
      }
      if (!(PILOT_ODRL_SUBSET.operators as readonly string[]).includes(c.operator)) {
        issues.push({ term: `operator=${c.operator}`, where });
      }
    }
  }
  return issues;
}

function engineRequest(intent: ActionIntent, agent: Iri, at: string): EngineRequest {
  return {
    agent,
    action: intent.action,
    target: intent.target,
    ...(intent.purpose ? { purpose: intent.purpose } : {}),
    ...(intent.recipient ? { recipient: intent.recipient } : {}),
    at,
  };
}

const originalPayeeRule = Symbol("original payee rule");
type RuleSide = "permission" | "prohibition";

/** Unsupported terms leave the policy undecided unless a readable prohibition decides it. */
export function evaluateMandatePolicy(
  engine: PolicyEngine,
  policy: OdrlPolicy,
  request: EngineRequest,
  verifiedPayee?: Iri,
): ReturnType<PolicyEngine["evaluate"]> {
  const issues = subsetIssues(policy, "mandate");
  if (!issues.length) return evaluateScopedPolicy(engine, policy, request, verifiedPayee);
  const prohibitions = policy.prohibitions?.filter(
    (rule) => !subsetIssues({ id: policy.id, prohibitions: [rule] }, "mandate").length,
  );
  if (prohibitions?.length) {
    const verdict = evaluateScopedPolicy(
      engine,
      { id: policy.id, assignee: policy.assignee, prohibitions },
      request,
      verifiedPayee,
    );
    if (verdict.effect === "prohibited") return verdict;
  }
  return {
    effect: "indeterminate",
    reason: `unsupported-term: ${issues
      .map((i) => i.term)
      .sort()
      .join("; ")}`,
  };
}

/** Scope pay rules before invoking the selected policy engine. */
function evaluateScopedPolicy(
  engine: PolicyEngine,
  policy: OdrlPolicy,
  request: EngineRequest,
  verifiedPayee?: Iri,
): ReturnType<PolicyEngine["evaluate"]> {
  if (request.action !== "pay") return engine.evaluate(policy, request);
  // RDF-backed policies return fresh rule objects on each read. Use the same
  // objects when classifying and scoping the rules.
  const permissions = [...(policy.permissions ?? [])];
  const prohibitions = [...(policy.prohibitions ?? [])];
  if (![...permissions, ...prohibitions].some(isPayeeScopedRule))
    return engine.evaluate(policy, request);
  const payeeContext = requestContext({ ...request, recipient: verifiedPayee });
  const now = new Date(request.at);
  const applies = (rule: OdrlRule, side: RuleSide) =>
    couldApply(rule, policy, payeeContext, side, { now });
  // Check payee rules before removing recipient constraints. Other rules keep
  // their original request context, including a general prohibition on use.
  const times = classifyPolicyTimes(
    {
      permissions: permissions.filter(isPayeeScopedRule),
      prohibitions: prohibitions.filter(isPayeeScopedRule),
    },
    applies,
  );
  const scope = (rules: readonly OdrlRule[] | undefined, side: RuleSide) =>
    rules?.flatMap((rule) => {
      if (!isPayeeScopedRule(rule)) return [rule];
      const constraints = rule.constraints ?? [];
      if (side === "prohibition") {
        // An unreadable prohibition can still need context after the payee is resolved.
        if (!applies(rule, side)) return [];
      } else if (
        !times.permissions.includes(rule) ||
        !verifiedPayee ||
        constraints.some(
          (c) => c.leftOperand === "recipient" && !constraintSatisfied(c, payeeContext, now),
        )
      )
        return [];
      // With no verified payee, the recipient cannot narrow an otherwise applicable prohibition.
      return [
        {
          ...rule,
          [originalPayeeRule]: rule,
          constraints: constraints.filter(
            (c) => c.leftOperand !== "recipient" || unreadablePolicyTime(c),
          ),
        },
      ];
    });
  const scoped = {
    ...policy,
    permissions: scope(permissions, "permission"),
    prohibitions: scope(prohibitions, "prohibition"),
  };
  if (times.blockedProhibition || times.blockedDuty) {
    const screened = screenPolicy(scoped, request, true);
    if ("verdict" in screened) return screened.verdict;
  }
  const verdict = engine.evaluate(scoped, request);
  const matched = verdict.matchedPermission;
  return matched && originalPayeeRule in matched
    ? { ...verdict, matchedPermission: matched[originalPayeeRule] as OdrlRule }
    : verdict;
}

export function isPayeeScopedRule(rule?: OdrlRule): boolean {
  return (
    String(rule?.action) === "pay" &&
    rule?.constraints?.some((c) => c.leftOperand === "recipient") === true
  );
}

export function actionDigest(intent: ActionIntent): string {
  return digestOf(intent);
}

/** Payments and bound effects need their own action approval. */
export function canCombineReplyApproval(intent: ActionIntent): boolean {
  return (
    intent.action !== "pay" &&
    intent.effectAdapter === undefined &&
    intent.effectParametersDigest === undefined
  );
}

export const NO_MANDATE_GRANT = "no applicable grant in the mandate (deny by default)";

export function mandateWindowFailure(mandate: OwnerMandate, at: string): string | undefined {
  if (!instantAtOrBefore(mandate.validFrom, at)) return "mandate-invalid: not yet valid";
  if (!instantBefore(at, mandate.validUntil)) return "mandate-invalid: expired";
}

export type SavedMandateVersions = Readonly<Record<Iri, { version: number; digest: string }>>;

/** The saved-state entry that names the mandate installed last. */
export const CURRENT_MANDATE_KEY = "_currentMandate";

/**
 * The saved mandate that was installed last. Earlier code did not name it, and the order of its
 * entries does not tell, so for its states the record does.
 */
export function currentSavedMandate(
  { mandateVersions, domain }: Pick<RuntimeState, "mandateVersions" | "domain">,
  entries: () => readonly LedgerEntry[],
): Iri | undefined {
  const savedId = (value: unknown): Iri | undefined => {
    const { id, digest } = (value ?? {}) as { id?: Iri; digest?: string };
    return id && digest && mandateVersions?.[id]?.digest === digest ? id : undefined;
  };
  return (
    savedId(domain[CURRENT_MANDATE_KEY]) ??
    savedId(
      entries().findLast(
        ({ record }) =>
          record.type === "grant" &&
          record.kind === "owner-mandate" &&
          record.producer !== "core" &&
          savedId(record),
      )?.record,
    )
  );
}

/**
 * Why a mandate cannot follow the versions this agent has saved. The floor covers every saved
 * mandate, because a new version may carry a new id. Only the exact current mandate may stand at
 * the floor or, as earlier code kept a floor for each id, below it.
 */
export function savedVersionFailure(
  saved: SavedMandateVersions | undefined,
  mandate: Pick<OwnerMandate, "id" | "version">,
  digest: string,
  current: Iri | undefined,
): string | undefined {
  const floor = Math.max(0, ...Object.values(saved ?? {}).map(({ version }) => version));
  const same = saved?.[mandate.id];
  const exact = same?.version === mandate.version && same.digest === digest;
  if (exact && current === mandate.id) return;
  if (mandate.version < floor) return "mandate version is below the saved version";
  if (saved && mandate.version === floor && (!exact || current !== undefined))
    return `different mandate at saved version ${floor}; use the saved mandate or a higher version`;
}

export interface TermLimitFailure {
  readonly reason: "limit-exceeded" | "indeterminate-policy";
  readonly rule: { readonly id: Iri; readonly text: string };
  readonly detail: string;
}

/** A failure bound to the offer whose terms were read, by the digest of those terms. */
export interface AcceptedTermFailure extends TermLimitFailure {
  readonly termsDigest: string;
}

/**
 * The first limit that the terms of an offer exceed, or else the first that cannot be checked. A
 * limited term that is missing, that is not a number, or that is in another unit cannot be
 * compared, so it never passes, but it does not hide another term that is over its limit.
 */
export function termLimitFailure(
  limits: TermLimits,
  terms: Readonly<Record<string, unknown>> | undefined,
): TermLimitFailure | undefined {
  let unread: TermLimitFailure | undefined;
  for (const { id, term, label, max, unit } of limits.terms) {
    const rule = { id, text: `The ${label} is at most ${max} ${unit}.` };
    const offered = z
      .strictObject({ value: z.number().nonnegative(), unit: z.literal(unit) })
      .safeParse(terms && Object.hasOwn(terms, term) ? terms[term] : undefined);
    if (!offered.success)
      unread ??= {
        reason: "indeterminate-policy",
        rule,
        detail: `The offer does not state the ${label} in ${unit}, so the limit cannot be checked.`,
      };
    else if (offered.data.value > max)
      return {
        reason: "limit-exceeded",
        rule,
        detail: `The offer's ${label} is ${offered.data.value} ${unit}. The mandate allows at most ${max}.`,
      };
  }
  return unread;
}

export type MatchedMandatePermission = { rule: MandateRule; withApproval: boolean };

export interface EvaluateInput {
  readonly loaded: (Pick<LoadedMandate, "mandate" | "digest"> & Partial<LoadedMandate>) | undefined;
  readonly loadFailure?: string;
  readonly withdrawn?: boolean;
  readonly intent: ActionIntent;
  readonly verifiedPayee?: Iri;
  readonly decider: Iri;
  readonly at: string;
  /** Verified, unexpired owner approvals keyed by action digest. */
  readonly approvals?: ReadonlyMap<string, { id: Iri; decision: "approve" | "deny" }>;
  /** The declared policy module (default: `@jeswr/solid-odrl`). Never falls back. */
  readonly engine?: PolicyEngine;
  readonly requiresPerson?: boolean;
  readonly onMatchedPermission?: (match: MatchedMandatePermission) => void;
  /** The prohibition that decided, where one of the mandate's rules alone also decides so. */
  readonly onMatchedProhibition?: (rule: MandateRule) => void;
}

/** A permission without an id is named by its digest, so that a decision always says which. */
function namedRule({ matchedRule, matchedPermission }: EngineVerdict): { matchedRule?: string } {
  const rule = matchedRule ?? (matchedPermission && digestOf(matchedPermission));
  return rule ? { matchedRule: rule } : {};
}

/**
 * Evaluate one action intent against the owner mandate. Deterministic given `at` (and a
 * deterministic engine). The mandate layering — validity, the pilot subset, autonomous vs
 * with-approval policies and owner approvals — is decided here; each policy is decided by
 * the selected engine.
 */
export function evaluateIntent(input: EvaluateInput): AuthorisationDecision {
  const engine = input.engine ?? solidOdrlEngine;
  const digest = actionDigest(input.intent);
  let policyRef = {
    id: input.loaded?.mandate.id ?? "urn:awp:mandate:none",
    digest: input.loaded?.digest ?? "none",
    evaluator: engine.id,
  };
  const base = {
    type: "authorisation-decision" as const,
    decider: input.decider,
    actionDigest: digest,
    action: input.intent,
    policy: policyRef,
    at: input.at,
  };
  if (!input.loaded) {
    return {
      ...base,
      outcome: "deny",
      reason: `mandate-invalid: ${input.loadFailure ?? "absent"}`,
    };
  }
  if (input.withdrawn) return { ...base, outcome: "deny", reason: "mandate-withdrawn" };
  const m = input.loaded.mandate;
  const windowFailure = mandateWindowFailure(m, input.at);
  if (windowFailure) return { ...base, outcome: "deny", reason: windowFailure };
  if (!(PILOT_ODRL_SUBSET.actions as readonly string[]).includes(input.intent.action)) {
    return {
      ...base,
      outcome: "indeterminate",
      reason: `unsupported-term: action ${input.intent.action}`,
    };
  }
  const request = engineRequest(input.intent, m.subject, input.at);
  const auto = evaluateMandatePolicy(engine, m.autonomous, request, input.verifiedPayee);
  const withApproval = evaluateMandatePolicy(engine, m.withApproval, request, input.verifiedPayee);
  const evaluator = auto.evaluator ?? withApproval.evaluator;
  if (evaluator) {
    policyRef = { ...policyRef, evaluator };
    base.policy = policyRef;
  }
  if (input.onMatchedProhibition) {
    const policy =
      auto.effect === "prohibited"
        ? m.autonomous
        : withApproval.effect === "prohibited"
          ? m.withApproval
          : undefined;
    const rule = policy?.prohibitions?.find(
      (one) =>
        evaluateMandatePolicy(
          engine,
          { ...policy, permissions: [], prohibitions: [one] },
          request,
          input.verifiedPayee,
        ).effect === "prohibited",
    );
    if (rule) input.onMatchedProhibition(rule);
  }
  if (auto.effect === "prohibited") {
    return { ...base, outcome: "deny", reason: `prohibited (autonomous policy): ${auto.reason}` };
  }
  if (withApproval.effect === "prohibited") {
    return {
      ...base,
      outcome: "deny",
      reason: `prohibited (with-approval policy): ${withApproval.reason}`,
    };
  }
  // A confirmed prohibition in either policy decides before an unreadable rule.
  const undecided = undecidedPolicy([auto, withApproval]);
  if (undecided) return { ...base, outcome: "indeterminate", reason: undecided.reason };
  // An evaluator must identify the permission before its local approval or limit can be enforced.
  // Limits on an offer's terms need no match: the outbound gate finds them by operation.
  if (
    (
      [
        [auto, m.autonomous],
        [withApproval, m.withApproval],
      ] as const
    ).some(
      ([verdict, policy]) =>
        verdict.effect === "permit" &&
        !verdict.matchedPermission &&
        policy.permissions?.some((rule) => rule.approvals || "limit" in rule),
    )
  )
    return {
      ...base,
      outcome: "indeterminate",
      reason: "the evaluator did not identify the matched permission",
    };
  if (
    auto.effect === "permit" &&
    (!input.requiresPerson || (auto.matchedPermission as MandateRule | undefined)?.approvals)
  ) {
    if (auto.matchedPermission)
      input.onMatchedPermission?.({ rule: auto.matchedPermission, withApproval: false });
    return {
      ...base,
      outcome: "permit",
      basis: "autonomous",
      ...namedRule(auto),
      reason: auto.reason,
    };
  }
  if (withApproval.effect === "permit") {
    const rule = withApproval.matchedPermission as MandateRule | undefined;
    if (rule) input.onMatchedPermission?.({ rule, withApproval: true });
    const approval = rule?.approvals ? undefined : input.approvals?.get(digest);
    if (approval?.decision === "approve") {
      return {
        ...base,
        outcome: "permit",
        basis: "owner-approval",
        approval: approval.id,
        ...namedRule(withApproval),
        reason: "permitted with owner approval bound to this action digest",
      };
    }
    if (approval?.decision === "deny") {
      return {
        ...base,
        outcome: "deny",
        approval: approval.id,
        reason: "approval-denied by owner",
      };
    }
    return {
      ...base,
      outcome: "approval-required",
      ...namedRule(withApproval),
      reason: "action is within the with-approval policy; no approval for this exact action",
    };
  }
  return {
    ...base,
    outcome: "deny",
    reason:
      auto.effect === "permit" && input.requiresPerson ? "approval-required" : NO_MANDATE_GRANT,
  };
}

export interface GrantRequest {
  /** The assignee identity the grant is matched against (e.g. the recipient organisation). */
  readonly assignee: Iri;
  readonly action: string;
  readonly target: Iri;
  readonly purpose?: Iri;
  readonly recipient?: Iri;
}

/**
 * Evaluate a data-use grant (an ODRL policy derived from agreed terms) for one concrete
 * request, with the same pilot-subset rules as mandates: unsupported terms or missing
 * context → `indeterminate`; prohibition → `deny`; no matching permission → `deny`.
 */
export function evaluateGrantPolicy(
  policy: OdrlPolicy,
  request: GrantRequest,
  at: string,
  engine: PolicyEngine = solidOdrlEngine,
): {
  outcome: "permit" | "deny" | "indeterminate";
  reason: string;
  matchedRule?: string;
  evaluator: string;
} {
  const issues = subsetIssues(policy, "grant");
  if (issues.length > 0) {
    return {
      outcome: "indeterminate",
      reason: `unsupported-term: ${issues.map((i) => i.term).join("; ")}`,
      evaluator: engine.id,
    };
  }
  const v = engine.evaluate(policy, {
    agent: request.assignee,
    action: request.action,
    target: request.target,
    ...(request.purpose ? { purpose: request.purpose } : {}),
    ...(request.recipient ? { recipient: request.recipient } : {}),
    at,
  });
  const evaluator = v.evaluator ?? engine.id;
  switch (v.effect) {
    case "permit":
      return {
        outcome: "permit",
        reason: v.reason,
        evaluator,
        ...(v.matchedRule ? { matchedRule: v.matchedRule } : {}),
      };
    case "prohibited":
      return { outcome: "deny", reason: v.reason, evaluator };
    case "not-applicable":
      return { outcome: "deny", reason: "no applicable permission in the grant", evaluator };
    case "indeterminate":
      return { outcome: "indeterminate", reason: v.reason, evaluator };
  }
}

/** Sign an owner approval for one exact action digest. */
export function signApproval(ownerKey: SigningKey, approval: OwnerApproval): Promise<string> {
  return signStatement(ownerKey, TYP.approval, approval);
}

/** Verify an owner approval against the pinned owner key and the expected actor. */
export async function verifyApproval(
  jws: string,
  options: {
    trust: TrustStore;
    actor: Iri;
    limits: PilotLimits;
    at: string;
  },
): Promise<
  | { ok: true; approval: OwnerApproval; verification: VerificationResult }
  | { ok: false; reason: string; verification: VerificationResult; expiredApproval?: OwnerApproval }
> {
  const check = await verifyStatement(jws, {
    trust: options.trust,
    typ: TYP.approval,
    role: "party",
    schema: approvalSchema,
    limits: options.limits,
    verifier: options.actor,
    at: options.at,
  });
  if (!check.payload || check.verification.outcome !== "valid") {
    return { ok: false, reason: check.error ?? "invalid", verification: check.verification };
  }
  const a = check.payload;
  if (check.signer?.subject !== options.trust.data.owner || a.issuer !== options.trust.data.owner) {
    return {
      ok: false,
      reason: "approval not issued by the local owner",
      verification: check.verification,
    };
  }
  if (a.actor !== options.actor) {
    return {
      ok: false,
      reason: "approval is for a different actor",
      verification: check.verification,
    };
  }
  const now = instantNanoseconds(options.at);
  const issued = instantNanoseconds(a.issuedAt);
  const expires = instantNanoseconds(a.validUntil);
  if (now === undefined || issued === undefined || expires === undefined) {
    return { ok: false, reason: "malformed", verification: check.verification };
  }
  if (issued > now) {
    return { ok: false, reason: "approval not yet issued", verification: check.verification };
  }
  if (expires <= now) {
    return {
      ok: false,
      reason: "approval expired",
      verification: check.verification,
      expiredApproval: a,
    };
  }
  return { ok: true, approval: a, verification: check.verification };
}
