// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43)
// AUTHORED-BY Codex GPT-6
import { z } from "zod";
import { digestOf } from "../core/canonical.js";
import { instantAtOrBefore, instantBefore, iso } from "../core/schema.js";
import type { ActionIntent } from "../core/types.js";
import type { GateMemory } from "./common.js";
export const organisationApprovalSchema = z.strictObject({
  type: z.literal("OrganisationApproval"),
  id: z.string(),
  signer: z.string(),
  actor: z.string(),
  actionDigest: z.string(),
  conversation: z.string(),
  issuedAt: iso,
  validUntil: iso,
});
export type OrganisationApproval = z.infer<typeof organisationApprovalSchema> & {
  kid: string;
  jws?: string;
  releaseBinding?: import("./approval-release.js").ApprovalReleaseBinding;
};
const approverIdentifierSchema = z
  .string()
  .max(512)
  .regex(/^[A-Za-z][A-Za-z0-9+.-]*:[^\s<>"{}|\\^`#]*(?:#[^\s<>"{}|\\^`#]*)?$/);
export const approvalsRuleSchema = z
  .strictObject({
    count: z.number().int().min(1).max(16),
    roles: z.array(z.string().min(1)).optional(),
    people: z.array(approverIdentifierSchema).optional(),
    distinctFromRequester: z.boolean(),
  })
  .refine((rule) => !!(rule.roles?.length || rule.people?.length), {
    message: "an approval rule must name at least one role or person",
  })
  .meta({
    anyOf: [
      { required: ["roles"], properties: { roles: { minItems: 1 } } },
      { required: ["people"], properties: { people: { minItems: 1 } } },
    ],
  });

export type ApprovalsRule = Readonly<{
  count: number;
  roles?: readonly string[];
  people?: readonly string[];
  distinctFromRequester: boolean;
}>;
export type ApprovalState = "pass" | "missing" | "invalid" | "mismatch";

export interface ApprovalAssessment {
  readonly state: ApprovalState;
  readonly valid: readonly OrganisationApproval[];
  /** The approvals that a pass rests on, one for each person. Empty in every other state. */
  readonly counted: readonly OrganisationApproval[];
  /** Not counted, only because nothing shows whether the signer is one that the rule names. */
  readonly unresolved: readonly OrganisationApproval[];
}

export const ORGANISATION_APPROVAL_TYP = "awp-organisation-approval+jws";
export const DESIGNATED_APPROVER_FAILURE =
  "An approver is not a current designated approver or is the requester.";
type ApprovalInputs = {
  rule: ApprovalsRule;
  approvals: readonly OrganisationApproval[];
  memory: GateMemory;
  task: string;
  organization: string;
  requester: string;
  at: string;
  personKeyBound?: (approval: OrganisationApproval) => boolean;
  blocked?: (approval: OrganisationApproval) => boolean;
  requesterMatches?: (approval: OrganisationApproval) => boolean;
  roleKeyBound?: (approval: OrganisationApproval) => boolean;
  submitted?: OrganisationApproval;
};

export function assessOrganisationApprovals(
  input: ApprovalInputs & { intent: ActionIntent },
): ApprovalAssessment {
  return assessApprovalsForDigest(digestOf(input.intent), input);
}

export function assessApprovalsForDigest(
  digest: string,
  input: ApprovalInputs,
): ApprovalAssessment {
  if (input.approvals.some((approval) => approval.actionDigest !== digest))
    return { state: "mismatch", valid: [], counted: [], unresolved: [] };
  if (input.rule.distinctFromRequester && !input.requester)
    return { state: "invalid", valid: [], counted: [], unresolved: input.approvals };
  const roles = input.memory
    .context(input.task)
    .filter(
      (item) =>
        item.accepted === true &&
        item.claimType === "organization.role" &&
        input.memory.facts.get(item.id)?.digest === item.digest,
    );
  const boundRoles = (approval: OrganisationApproval) =>
    roles.filter(
      ({ statement: s }) => s?.subjectKey === approval.kid && s.organization === input.organization,
    );
  const matches = (approval: OrganisationApproval, rule: ApprovalsRule): boolean => {
    if (rule.people?.includes(approval.signer) && input.personKeyBound?.(approval)) return true;
    if (input.roleKeyBound?.(approval) === false) return false;
    const bound = boundRoles(approval);
    const holdsRole = (at: string) =>
      bound.some(
        ({ statement: s }) =>
          s?.subject === approval.signer &&
          rule.roles?.includes(String(s.role)) &&
          s.status === "active" &&
          instantAtOrBefore(s.validFrom, at) &&
          instantBefore(at, s.validUntil),
      );
    // The signer holds the role when the answer is signed and when it is counted.
    // A later admitted withdrawal prevails even if an older grant remains unexpired.
    return (
      holdsRole(approval.issuedAt) &&
      holdsRole(input.at) &&
      !bound.some(({ statement }) => statement?.status === "withdrawn")
    );
  };
  const allowed = input.approvals.filter(
    (approval) =>
      instantBefore(input.at, approval.validUntil) &&
      instantAtOrBefore(approval.issuedAt, input.at) &&
      !input.blocked?.(approval) &&
      (!input.rule.distinctFromRequester ||
        (approval.signer !== input.requester &&
          approval.kid !== input.requester &&
          !input.requesterMatches?.(approval))),
  );
  const eligible = allowed.filter((approval) => matches(approval, input.rule));
  // Another current role is an answer. No role at that time, or a withdrawal since, is not.
  const unresolved = allowed.filter((approval) => {
    if (eligible.includes(approval)) return false;
    if (input.rule.people?.includes(approval.signer)) return true;
    if (!input.rule.roles?.length) return false;
    const bound = boundRoles(approval);
    return (
      bound.some(({ statement }) => statement?.status === "withdrawn") ||
      !bound.some(
        ({ statement: s }) =>
          s?.status === "active" &&
          instantAtOrBefore(s.validFrom, input.at) &&
          instantBefore(input.at, s.validUntil),
      )
    );
  });
  const signersByKey = new Map<string, Set<string>>();
  for (const { kid, signer } of eligible) {
    const signers = signersByKey.get(kid) ?? new Set();
    signers.add(signer);
    signersByKey.set(kid, signers);
  }
  const valid = eligible.filter(({ kid }) => signersByKey.get(kid)?.size === 1);
  if (input.submitted && !valid.includes(input.submitted))
    return { state: "invalid", valid, counted: [], unresolved };
  const counted = valid.filter(
    ({ signer }, index) => valid.findIndex((other) => other.signer === signer) === index,
  );
  return counted.length >= input.rule.count
    ? { state: "pass", valid, counted: counted.slice(0, input.rule.count), unresolved }
    : { state: "missing", valid, counted: [], unresolved };
}

export function checkOrganisationApprovals(
  input: Parameters<typeof assessOrganisationApprovals>[0],
): ApprovalState {
  return assessOrganisationApprovals(input).state;
}
