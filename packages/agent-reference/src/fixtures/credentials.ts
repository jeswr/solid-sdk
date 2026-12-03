// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43)
// AUTHORED-BY Codex GPT-6.2 Sol
import type { OdrlRule } from "@jeswr/solid-odrl";
import { scopedUrn } from "../core/canonical.js";
import type { Iri } from "../core/types.js";
import type { SigningKey } from "../mechanisms/jws.js";
import type { MandateRule, OwnerMandate, StandingRule } from "../mechanisms/mandate.js";
import { signStatement, TYP } from "../mechanisms/statements.js";
import type { DutyRule } from "../runtime/duties.js";

export type Ids = { owner: Iri; actor: Iri; validFrom: string; validUntil: string };

/**
 * Build a mandate factory from explicit autonomous / with-approval rules. A rule id given as
 * a local label (`"#compare"`) is minted here, where the actor is known, as
 * `scopedUrn("rule", actor, label)` — a relative reference is not a valid rule identifier.
 */
export function mandateOf(
  label: string,
  autonomousRules: MandateRule[],
  withApprovalRules: MandateRule[] = [],
  prohibitionRules: MandateRule[] = [],
  standing: readonly StandingRule[] = [],
  duties: readonly DutyRule[] = [],
) {
  return (ids: Ids): OwnerMandate => {
    const mint = (rules: MandateRule[]): MandateRule[] =>
      rules.map((r) =>
        r.id?.startsWith("#") ? { ...r, id: scopedUrn("rule", ids.actor, r.id.slice(1)) } : r,
      );
    return build(ids, mint(autonomousRules), mint(withApprovalRules), mint(prohibitionRules));
  };
  function build(
    ids: Ids,
    autonomous: MandateRule[],
    withApproval: MandateRule[],
    prohibitions: MandateRule[],
  ): OwnerMandate {
    return {
      type: "OwnerMandate",
      id: scopedUrn("mandate", ids.actor, label),
      version: 1,
      issuer: ids.owner,
      subject: ids.actor,
      validFrom: ids.validFrom,
      validUntil: ids.validUntil,
      ...(standing.length ? { standing: [...standing] } : {}),
      ...(duties.length ? { duties: [...duties] } : {}),
      autonomous: {
        id: scopedUrn("policy", ids.actor, `${label}/autonomous`),
        type: "Set",
        assigner: ids.owner,
        assignee: ids.actor,
        conflict: "prohibit",
        permissions: autonomous,
        prohibitions,
      },
      withApproval: {
        id: scopedUrn("policy", ids.actor, `${label}/with-approval`),
        type: "Set",
        assigner: ids.owner,
        assignee: ids.actor,
        conflict: "prohibit",
        permissions: withApproval,
        prohibitions,
      },
      note: `Synthetic ${label} mandate (pilot subset).`,
    };
  }
}

/** A permission rule in the pilot subset. */
export function permit(
  action: OdrlRule["action"],
  target: Iri,
  purposes: readonly Iri[],
  recipients?: readonly Iri[],
  id?: string,
): OdrlRule {
  return {
    ...(id ? { id } : {}),
    type: "permission",
    action,
    target,
    constraints: [
      { leftOperand: "purpose", operator: "isAnyOf", rightOperand: [...purposes] },
      ...(recipients
        ? [
            {
              leftOperand: "recipient" as const,
              operator: "isAnyOf" as const,
              rightOperand: [...recipients],
            },
          ]
        : []),
    ],
  };
}

export function signClaim(key: SigningKey, statement: object): Promise<string> {
  return signStatement(key, TYP.statement, statement);
}
