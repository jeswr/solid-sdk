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
export type ApprovalState = "pass" | "missing" | "invalid";

export const ORGANISATION_APPROVAL_TYP = "awp-organisation-approval+jws";
export const DESIGNATED_APPROVER_FAILURE =
  "An approver is not a current designated approver or is the requester.";
export function checkOrganisationApprovals(input: {
  intent: ActionIntent;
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
}): ApprovalState {
  if (input.rule.distinctFromRequester && !input.requester) return "invalid";
  const signers = new Set<string>();
  const keys = new Map<string, string>();
  const digest = digestOf(input.intent);
  const roles = input.memory
    .context(input.task)
    .filter(
      (item) =>
        item.accepted === true &&
        item.claimType === "organization.role" &&
        input.memory.facts.get(item.id)?.digest === item.digest,
    );
  const matches = (approval: OrganisationApproval, rule: ApprovalsRule): boolean => {
    if (rule.people?.includes(approval.signer) && input.personKeyBound?.(approval)) return true;
    if (input.roleKeyBound?.(approval) === false) return false;
    const bound = roles.filter(
      ({ statement: s }) => s?.subjectKey === approval.kid && s.organization === input.organization,
    );
    // A later admitted withdrawal prevails even if an older grant remains unexpired.
    return (
      bound.some(
        ({ statement: s }) =>
          s?.subject === approval.signer &&
          rule.roles?.includes(String(s.role)) &&
          s.status === "active" &&
          instantAtOrBefore(s.validFrom, input.at) &&
          instantBefore(input.at, s.validUntil),
      ) && !bound.some(({ statement }) => statement?.status === "withdrawn")
    );
  };
  for (const approval of input.approvals) {
    if (
      approval.actionDigest !== digest ||
      !instantBefore(input.at, approval.validUntil) ||
      !instantAtOrBefore(approval.issuedAt, input.at) ||
      input.blocked?.(approval)
    )
      return "invalid";
    if (!matches(approval, input.rule)) return "invalid";
    if (
      input.rule.distinctFromRequester &&
      (approval.signer === input.requester ||
        approval.kid === input.requester ||
        input.requesterMatches?.(approval))
    )
      return "invalid";
    const previousSigner = keys.get(approval.kid);
    if (previousSigner && previousSigner !== approval.signer) return "invalid";
    signers.add(approval.signer);
    keys.set(approval.kid, approval.signer);
  }
  return signers.size >= input.rule.count ? "pass" : "missing";
}
