// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278)
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80g)
/** A presenter supplies a bounded chain. No register or resolver is queried during verification. */
import type { EvidenceItem } from "../core/types.js";
import type { PublicKeyRecord } from "../mechanisms/jws.js";
import { admitEntityStatement } from "../wire/federation.js";
export interface FederationPolicy {
  readonly anchor: string;
  readonly keys: readonly PublicKeyRecord[];
  readonly subject: string;
  readonly purpose: string;
  readonly claimTypes: readonly string[];
  readonly expectedSubjectKey: string;
  /** The most delegations accepted between the anchor and the subject (TF-4). At most six. */
  readonly maxHops?: number;
}
/** One limit for the whole chain, whatever a principal configures. */
const MAX_CHAIN_HOPS = 6;
const HOP_LIMIT_DETAIL =
  "The presented federation chain has more delegations than the principal accepts.";
export async function verifyFederationChain(
  evidence: readonly EvidenceItem[],
  policy: FederationPolicy,
  at: string,
): Promise<{
  ok: boolean;
  reason?: "lookup-failed" | "source-not-authoritative";
  /** Why the chain was not followed, where the reason code alone does not say. */
  detail?: string;
  path: readonly string[];
  expires?: number;
}> {
  const path: string[] = [];
  let expires = Number.POSITIVE_INFINITY;
  try {
    const statements = evidence.filter(
      (e) => e.role === "membership" && e.format === "openid-entity-statement+jwt",
    );
    // The chain opens with the anchor's own statement and closes with the subject's, so every
    // other statement is one delegation. The limit is checked before any delegate is believed.
    const hops = statements.length - 2;
    if (hops > Math.min(policy.maxHops ?? MAX_CHAIN_HOPS, MAX_CHAIN_HOPS))
      return { ok: false, reason: "lookup-failed", detail: HOP_LIMIT_DETAIL, path };
    if (hops < 1) return { ok: false, reason: "lookup-failed", path };
    // The fixture presents anchor -> superior statements -> entity configuration. Each JWT
    // is checked before its subject keys or policy can influence the next verification.
    let keys = policy.keys,
      issuer = policy.anchor;
    const claims: string[][] = [],
      purposes: string[][] = [];
    for (let i = 0; i < statements.length; i++) {
      const admitted = await admitEntityStatement(statements[i]!.value, keys, at);
      if (!admitted) return { ok: false, reason: "lookup-failed", path };
      expires = Math.min(expires, admitted.node.number("exp")!);
      const node = admitted.node,
        iss = node.string("iss")!,
        sub = node.string("sub")!,
        last = i === statements.length - 1;
      if (iss !== issuer || (!last && path.includes(sub)))
        return { ok: false, reason: "lookup-failed", path };
      if (i === 0) {
        if (iss !== policy.anchor || sub !== policy.anchor)
          return { ok: false, reason: "lookup-failed", path };
      } else if (last) {
        if (iss !== policy.subject || sub !== policy.subject)
          return { ok: false, reason: "lookup-failed", path };
      } else if (iss === sub) return { ok: false, reason: "lookup-failed", path };
      const md = node.node("metadata")?.node("answerable");
      if (!md) return { ok: false, reason: "lookup-failed", path };
      if (i > 0) {
        claims.push([...md.strings("claim_types")]);
        purposes.push([...md.strings("purposes")]);
      }
      const restrictions = node.node("metadata_policy")?.node("answerable");
      if (restrictions) {
        const claimPolicy = restrictions.node("claim_types"),
          purposePolicy = restrictions.node("purposes");
        if (!claimPolicy || !purposePolicy) return { ok: false, reason: "lookup-failed", path };
        claims.push([...claimPolicy.strings("subset_of")]);
        purposes.push([...purposePolicy.strings("subset_of")]);
      }
      if (i > 0 && !last) {
        // A superior's statement about a child does not self-assert the child's authority hint.
        // The next JWT verifies with this independently authenticated subject JWKS.
        issuer = sub;
      }
      path.push(sub);
      if (last) {
        if (
          admitted.keys.length !== keys.length ||
          !admitted.keys.every((key) => keys.some((prior) => prior.kid === key.kid))
        )
          return { ok: false, reason: "lookup-failed", path };
        if (!node.strings("authority_hints").includes(path[path.length - 3]!))
          return { ok: false, reason: "lookup-failed", path };
        if (!admitted.keys.some((k) => k.kid === policy.expectedSubjectKey))
          return { ok: false, reason: "lookup-failed", path };
      }
      keys = admitted.keys;
    }
    if (
      !purposes.every((p) => p.includes(policy.purpose)) ||
      !claims.every((c) => policy.claimTypes.every((t) => c.includes(t)))
    )
      return { ok: false, reason: "source-not-authoritative", path };
    return { ok: true, path, expires };
  } catch {
    return { ok: false, reason: "lookup-failed", path };
  }
}

import { type Resolution, TrustResolver, type TrustResolverOptions } from "../trust/resolver.js";
export class PresentedFederationResolver extends TrustResolver {
  private checked?: Awaited<ReturnType<typeof verifyFederationChain>>;
  constructor(
    options: TrustResolverOptions,
    readonly policy: FederationPolicy,
  ) {
    super(options);
  }
  async present(evidence: readonly EvidenceItem[], at: string) {
    this.checked = await verifyFederationChain(evidence, this.policy, at);
    const block = this.chainBlock("May the agent rely on this presented federation chain?", at);
    return block
      ? { ...this.checked, ok: false, reason: "source-not-authoritative" as const, block }
      : { ...this.checked, block: undefined };
  }

  private chainBlock(question: string, at: string): Resolution | undefined {
    if (!this.checked?.ok) return undefined;
    for (const party of new Set(this.checked.path)) {
      if (party === this.policy.subject) continue; // Source and recipient resolution check the leaf.
      const block = this.blockedBy(party, `${question} Federation party: ${party}.`, at);
      if (block) return block;
    }
  }

  private result(question: string, at: string, scope: boolean): Resolution {
    const ok =
      this.checked?.ok === true && scope && Date.parse(at) < (this.checked.expires ?? 0) * 1000;
    if (ok) {
      const block = this.chainBlock(question, at);
      if (block) return block;
    }
    return {
      question,
      ...(ok ? { authorities: [...new Set(this.checked?.path)] } : {}),
      path: [
        {
          at: "The principal’s federation anchor",
          kind: "own-list",
          says: this.policy.keys.length
            ? "The principal independently holds this federation authority’s key."
            : "The principal has accepted no key for this federation authority.",
        },
        ...(this.checked?.path ?? []).map((_, i) => ({
          at:
            i === 0
              ? "The federation authority"
              : i === 1
                ? "The federation superior"
                : "The fictional lender",
          kind: "federation" as const,
          says: "A presented entity-statement signature, expiry, key and metadata policy were checked.",
        })),
      ],
      answer: ok
        ? "Accepted within the presented federation policy."
        : this.checked?.reason === "source-not-authoritative" || !scope
          ? "The federation policy does not cover this claim or purpose."
          : (this.checked?.detail ?? "The presented federation chain cannot be established."),
      outcome: ok
        ? "accepted"
        : this.checked?.reason === "source-not-authoritative" || !scope
          ? "not-accepted"
          : "unresolved",
      checkedAt: at,
    };
  }
  // CORE-K-3: the principal's own-list block prevails over a verified presented chain.
  override resolveSource(input: Parameters<TrustResolver["resolveSource"]>[0]): Resolution {
    if (input.source !== this.policy.subject) return super.resolveSource(input);
    const question = "Is the presented lender authoritative for this statement?";
    return (
      this.blockedBy(input.source, question, input.at) ??
      this.result(question, input.at, this.policy.claimTypes.includes(input.claimType))
    );
  }
  override resolveRecipient(input: Parameters<TrustResolver["resolveRecipient"]>[0]): Resolution {
    if (input.party !== this.policy.subject || input.registeredRole)
      return super.resolveRecipient(input);
    const question = "Does the presented lender’s federation policy cover this application?";
    return this.blockedBy(input.party, question, input.at) ?? this.result(question, input.at, true);
  }
}
