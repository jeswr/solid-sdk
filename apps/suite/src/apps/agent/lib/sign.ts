// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { type Approval, issueApproval } from "@jeswr/agent-mandate/approval";
import { type ControlStatementClaims, issueControlStatement } from "@jeswr/agent-mandate/control";
import {
  type ActionProposal,
  bindingLimits,
  STANDING_EXPIRY,
  shownProposalDigest,
} from "@jeswr/agent-model";
import { archivePartition } from "./archive";
import type { AgentClient } from "./client";
import { withApprovalKey } from "./keys";
import type { ProfileSession } from "./profile";

/** How long a control counts. A change that only limits an account stands until a later one. */
function controlExpiry(
  kind: ControlStatementClaims["kind"],
  fields: Pick<ControlStatementClaims, "bindingState" | "restrictions">,
  at: Date,
): string {
  const limits = bindingLimits({ kind, ...fields });
  if (
    limits &&
    limits.bindingState === fields.bindingState &&
    !Object.values(fields.restrictions ?? {}).includes(true)
  )
    return STANDING_EXPIRY;
  const days = ["Halt", "Resume", "Archive", "SetBindingState"].includes(kind) ? 365 : 1;
  return new Date(at.getTime() + days * 86400000).toISOString();
}

export function createAgentSigner(
  session: ProfileSession,
  client: AgentClient,
  now = () => new Date(),
) {
  return {
    /** Sign a decision about a memory with this device's key. The caller stores the document. */
    signMemory: (claims: Approval) =>
      withApprovalKey(session, (key) => issueApproval(claims, key, now())),
    async signApproval(proposal: ActionProposal, decision: "approve" | "deny") {
      if (Date.parse(proposal.validUntil) <= now().getTime())
        throw new Error("This proposal has expired.");
      if (decision === "approve" && proposal.intent.parameters.prohibited === true)
        throw new Error("Your permissions never allow this");
      const id = `${client.paths.approvals}${crypto.randomUUID()}.trig`;
      const claims = {
        id,
        approves: proposal.id,
        termsDigest: proposal.intent.termsDigest,
        shownDigest: shownProposalDigest(proposal),
        expires: proposal.validUntil,
        decision,
      };
      const document = await withApprovalKey(session, (key) => issueApproval(claims, key, now()));
      await client.create(id, document, "application/trig");
      return claims;
    },
    async signControl(
      kind: ControlStatementClaims["kind"],
      fields: Pick<
        ControlStatementClaims,
        "target" | "binding" | "bindingState" | "restrictions"
      > = {},
      /** An instant (epoch ms) this statement must be later than, to take effect over another. */
      after = -Infinity,
    ) {
      const at = now();
      const container = kind === "Archive" ? archivePartition(client, at) : client.paths.control;
      const id = `${container}${at.getTime()}-${kind}-${crypto.randomUUID()}.trig`;
      const claims: ControlStatementClaims = {
        ...fields,
        id,
        kind,
        attributedTo: session.webId,
        createdAt: new Date(Math.max(at.getTime(), after + 1)).toISOString(),
        expires: controlExpiry(kind, fields, at),
      };
      const document = await withApprovalKey(session, (key) =>
        issueControlStatement(claims, key, at),
      );
      await client.create(id, document, "application/trig");
      return claims;
    },
  };
}
