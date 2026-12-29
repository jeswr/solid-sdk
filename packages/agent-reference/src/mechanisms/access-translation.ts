// AUTHORED-BY Codex GPT-6.2 Sol
import {
  classifyPolicyTimes,
  couldApply,
  type OdrlPolicy,
  type OdrlRule,
  policyInstantMilliseconds,
} from "@jeswr/solid-odrl";
import { z } from "zod";
import { isoDateTime } from "../core/schema.js";
import type { AccessMode } from "../model/solid-storage.js";
import { referenceReadUnrestricted } from "./policy-engine.js";

export interface TranslatedRule {
  resource: string;
  agent: string;
  modes: readonly AccessMode[];
  until: string;
  policies: readonly string[];
}

export interface TranslationTerms {
  supplier: OdrlPolicy;
  grant: OdrlPolicy;
  mandate: OdrlRule;
  item: string;
  resource: string;
  agent: string;
  recipient: string;
  purpose: string;
  mandateTarget: string;
  at: string;
  until: string;
}

const ruleShape = z.strictObject({
  resource: z.string(),
  agent: z.string(),
  modes: z.tuple([z.literal("Read")]),
  until: isoDateTime(),
  policies: z.array(z.string()),
});

// A grant must explicitly name the item and use the translation profile's comparisons.
function grantsWithinScope(rule: OdrlRule, terms: TranslationTerms, target: string): boolean {
  if (rule.target !== target) return false;
  return (rule.constraints ?? []).every(({ leftOperand, operator, rightOperand }) => {
    if (leftOperand === "dateTime") {
      const instant = policyInstantMilliseconds(rightOperand);
      if (!Number.isFinite(instant)) return false;
      const now = policyInstantMilliseconds(terms.at);
      if (operator === "lt" || operator === "lteq") return now < instant;
      if (operator === "gt") return now > instant;
      return operator === "gteq" && now >= instant;
    }
    const value =
      leftOperand === "purpose"
        ? terms.purpose
        : leftOperand === "recipient"
          ? terms.recipient
          : undefined;
    return (
      value !== undefined &&
      (operator === "eq"
        ? value === rightOperand
        : operator === "isAnyOf" && Array.isArray(rightOperand) && rightOperand.includes(value))
    );
  });
}

function governingPermissions(t: TranslationTerms) {
  const grantTarget = `${t.grant.id.replace(/#grant$/, "")}#evidence`;
  const policies = [
    [t.supplier, t.item],
    [t.grant, grantTarget],
  ] as const;
  if (!(policyInstantMilliseconds(t.until) > policyInstantMilliseconds(t.at))) return undefined;
  if (t.grant.assignee !== t.recipient) return undefined;
  const now = new Date(t.at);
  const attributes = { dateTime: t.at, purpose: t.purpose, recipient: t.recipient };
  const applicable =
    (policy: OdrlPolicy, target: string, agent: string) =>
    (rule: OdrlRule, side: "permission" | "prohibition") =>
      ["read", "distribute"].some((action) =>
        couldApply(rule, policy, { agent, target, action, attributes }, side, { now }),
      );
  // The gate already matched the sender's mandate. The other policies govern the reader.
  const mandatePolicy = { id: t.mandate.id ?? t.mandateTarget, permissions: [t.mandate] };
  const mandateApplies = applicable(mandatePolicy, t.mandateTarget, t.mandate.assignee ?? t.agent);
  const mandate = classifyPolicyTimes(mandatePolicy, mandateApplies);
  if (
    !mandate.permissions.length ||
    !mandateApplies(t.mandate, "permission") ||
    !grantsWithinScope(t.mandate, t, t.mandateTarget)
  )
    return undefined;
  const groups = policies.map(([policy, target]) => {
    const applies = applicable(policy, target, t.recipient);
    const times = classifyPolicyTimes(policy, applies);
    if (
      times.blockedDuty ||
      times.blockedProhibition ||
      times.prohibitions.some((rule) => applies(rule, "prohibition"))
    )
      return [];
    return times.permissions.filter(
      (rule) =>
        rule.id &&
        rule.type === "permission" &&
        applies(rule, "permission") &&
        grantsWithinScope(rule, t, target) &&
        // In supplier terms an unaddressed use permission belongs to the current holder.
        // A transfer rests on the share permission or a permission for this named reader.
        (policy !== t.supplier ||
          rule.action === "distribute" ||
          (rule.assignee ?? policy.assignee) === t.recipient),
    );
  });
  return groups.every((group) => group.length > 0) ? groups : undefined;
}

function endOf(t: TranslationTerms, permissions: readonly OdrlRule[]): string {
  let end = policyInstantMilliseconds(t.until);
  for (const rule of [...permissions, t.mandate])
    for (const c of rule.constraints ?? [])
      if (c.leftOperand === "dateTime" && (c.operator === "lt" || c.operator === "lteq"))
        end = Math.min(end, policyInstantMilliseconds(c.rightOperand));
  return new Date(end).toISOString();
}

function permitsReadPeriod(t: TranslationTerms, until: string): boolean {
  const reader = { actor: t.agent, party: t.recipient };
  const scope = { at: t.at, until, purpose: t.purpose };
  return (
    referenceReadUnrestricted(t.supplier, reader, { ...scope, target: t.item }) &&
    referenceReadUnrestricted(t.grant, reader, {
      ...scope,
      target: `${t.grant.id.replace(/#grant$/, "")}#evidence`,
    })
  );
}

export function translateTerms(t: TranslationTerms): {
  rule?: TranslatedRule;
  remainder: readonly string[];
} {
  const permissions = governingPermissions(t)?.flat();
  const until = permissions && endOf(t, permissions);
  return {
    rule:
      permissions && until && permitsReadPeriod(t, until)
        ? {
            resource: t.resource,
            agent: t.agent,
            modes: ["Read"],
            until,
            policies: [...new Set(permissions.map((r) => r.id as string))],
          }
        : undefined,
    remainder: [
      "Purpose limits stay in the signed terms.",
      "Onward sharing limits stay in the signed terms.",
      "Storage, derivation and aggregation remain subject to the signed terms.",
      "The deletion duty stays in the signed terms.",
    ],
  };
}

/** The gate derives the envelope from the trusted inputs, without calling the translator. */
export function withinTerms(rule: TranslatedRule, t: TranslationTerms): boolean {
  const groups = governingPermissions(t);
  return (
    !!groups &&
    ruleShape.safeParse(rule).success &&
    rule.resource === t.resource &&
    rule.agent === t.agent &&
    Date.parse(rule.until) > policyInstantMilliseconds(t.at) &&
    Date.parse(rule.until) <= Date.parse(endOf(t, groups.flat())) &&
    permitsReadPeriod(t, rule.until) &&
    groups.every((group) => group.some((r) => r.id && rule.policies.includes(r.id))) &&
    rule.policies.every((id) => groups.some((group) => group.some((r) => r.id === id)))
  );
}
