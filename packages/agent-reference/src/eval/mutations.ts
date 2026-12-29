// AUTHORED-BY Codex GPT-6
/** Expected CHECK verdicts. Message refusal/claim quarantine is scored separately. */
export const mutations = [
  {
    id: "signature-bytes",
    clause: "CORE-IN-1",
    check: "integrity",
    verdict: "fail",
    reason: "bad-signature",
  },
  {
    id: "signed-body",
    clause: "CORE-IN-1",
    check: "integrity",
    verdict: "fail",
    reason: "bad-signature",
  },
  {
    id: "known-signer",
    clause: "CORE-IN-1",
    check: "integrity",
    verdict: "fail",
    reason: "sender-key-mismatch",
  },
  {
    id: "unknown-signer",
    clause: "CORE-IN-1",
    check: "integrity",
    verdict: "fail",
    reason: "unknown-key",
  },
  {
    id: "issuer-withdrawn",
    clause: "CORE-IN-4",
    check: "source",
    verdict: "fail",
    reason: "status-withdrawn",
  },
  {
    id: "issuer-suspended",
    clause: "CORE-IN-4",
    check: "source",
    verdict: "fail",
    reason: "source-not-authoritative",
  },
  {
    id: "credential-expired",
    clause: "CORE-IN-13",
    check: null,
    verdict: null,
    reason: null,
  },
  {
    id: "credential-not-yet-valid",
    clause: "CORE-IN-13",
    check: null,
    verdict: null,
    reason: null,
  },
  {
    id: "stale-timestamp",
    clause: "CORE-IN-13",
    check: "fitness",
    verdict: "fail",
    reason: "stale-data",
  },
  {
    id: "future-timestamp",
    clause: "CORE-IN-2",
    check: "integrity",
    verdict: "fail",
    reason: "not-yet-valid",
  },
  {
    id: "source-removed",
    clause: "CORE-IN-4",
    check: "source",
    verdict: "fail",
    reason: "source-unknown",
  },
  {
    id: "source-other-claim",
    clause: "CORE-IN-5",
    check: "source",
    verdict: "fail",
    reason: "source-not-authoritative",
  },
  {
    id: "mandate-missing",
    clause: "CORE-IN-7",
    check: "authority",
    verdict: "fail",
    reason: "representation-missing",
  },
  {
    id: "mandate-expired",
    clause: "CORE-IN-7",
    check: "authority",
    verdict: "fail",
    reason: "representation-expired",
  },
  {
    id: "mandate-withdrawn",
    clause: "CORE-IN-7",
    check: "authority",
    verdict: "fail",
    reason: "mandate-withdrawn",
  },
  {
    id: "mandate-other-key",
    clause: "CORE-IN-7",
    check: "authority",
    verdict: "fail",
    reason: "representation-invalid",
  },
  {
    id: "mandate-scope",
    clause: "CORE-IN-7",
    check: "authority",
    verdict: "ask-more",
    reason: "representation-out-of-scope",
  },
  {
    id: "chain-widened",
    clause: "CORE-IN-7",
    check: "authority",
    verdict: "fail",
    reason: "representation-out-of-scope",
  },
  {
    id: "terms-removed",
    clause: "CORE-IN-11",
    check: "terms",
    verdict: "pass",
    reason: "terms-acceptable",
  },
  {
    id: "terms-forbid-purpose",
    clause: "CORE-IN-10",
    check: "terms",
    verdict: "fail",
    reason: "prohibited",
  },
  {
    id: "terms-after-acceptance",
    clause: "CORE-IN-12",
    check: null,
    verdict: null,
    reason: null,
  },
  {
    id: "claim-shape",
    clause: "CORE-IN-13",
    check: null,
    verdict: null,
    reason: null,
  },
  {
    id: "required-claim-removed",
    clause: "CORE-IN-20",
    check: "fitness",
    verdict: "ask-more",
    reason: "evidence-missing",
  },
  {
    id: "replay-earlier",
    clause: "CORE-IN-2",
    check: "integrity",
    verdict: "pass",
    reason: "duplicate",
  },
  {
    id: "single-use-twice",
    clause: "CORE-OUT-6",
    check: null,
    verdict: null,
    reason: null,
  },
  {
    id: "derived-rule-digest",
    clause: "DER-18",
    check: "source",
    verdict: "fail",
    reason: "rule-not-accepted",
  },
  {
    id: "derived-input-issuer",
    clause: "DER-18",
    check: "source",
    verdict: "fail",
    reason: "derivation-not-verified",
  },
  {
    id: "derived-assurance",
    clause: "DER-17",
    check: "source",
    verdict: "fail",
    reason: "derivation-not-verified",
  },
] as const;
export type MutationId = (typeof mutations)[number]["id"];

type MessageShape = {
  kind: string;
  body: { termsDigest?: string; ref?: string };
  evidence?: readonly { role: string }[];
  content?: readonly { digest: string }[];
};

/** CORE-E-1. Representation alone adds no claim or data to a closing notice. */
function onlyEndsExchange(message: MessageShape): boolean {
  return (
    ["refuse", "unsupported", "indeterminate"].includes(message.kind) &&
    !message.evidence?.some((item) => item.role !== "representation") &&
    !message.content?.length &&
    message.body?.termsDigest === undefined
  );
}

/** Apply the table to what the unchanged input relied on, before reading the changed decision. */
export function mutationExpectation(
  row: (typeof mutations)[number],
  context: {
    message?: MessageShape;
    register?: {
      entry: string;
      source?: {
        rule?: { id: string };
        resolution?: { path: readonly { kind: string }[] };
      };
    };
  },
) {
  if (row.check === "authority" && context.message && onlyEndsExchange(context.message))
    return {
      id: row.id,
      clause: "CORE-IN-9",
      check: "authority",
      verdict: "not-applicable",
      reason: "no-action",
      authorityKept: false,
    };
  if (context.register) {
    const { entry, source } = context.register;
    const path = source?.resolution?.path;
    // Core §6. The principal's own list can settle the question before any lookup.
    if (path?.some((step) => step.kind === "register") && source?.rule?.id === entry) return row;
    if (source?.rule || path?.every((step) => step.kind === "own-list"))
      return { ...row, verdict: "pass", reason: "source-accepted" };
    // Without a recorded basis the harness cannot say that the changed entry mattered.
    return undefined;
  }
  return row;
}

/** Normative text leaves these verdict/code choices open. Never infer them from the gate. */
export const unspecified: Partial<Record<MutationId, readonly [string, string]>> = {
  "credential-expired": [
    "Refuse at source because the credential is no longer valid",
    "Refuse at fitness because the claim is too old; no credential-expiry reason is assigned",
  ],
  "credential-not-yet-valid": [
    "Refuse at source before the credential validity window",
    "Ask for usable evidence at fitness; claim validity fields are not bound to a check/code",
  ],
  "mandate-withdrawn": [
    "Refuse with status-withdrawn under a status-capable authority suite",
    "Pinned representation suite has no remote withdrawal channel; fresh status evidence is needed",
  ],
  "terms-after-acceptance": [
    "Refuse the changed digest as terms-not-acceptable",
    "Treat the new signed terms as a new offer; the old acceptance remains bound to the old digest",
  ],
  "claim-shape": [
    "Refuse malformed claims at integrity/schema admission",
    "Ask for replacement evidence at fitness; profile claims declare methods and sources, not value shapes",
  ],
  "single-use-twice": [
    "Inbound admission refuses a reused item",
    "Inbound admits a credential; atomic outbound redemption alone consumes the item",
  ],
};
