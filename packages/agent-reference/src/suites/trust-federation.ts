// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278)
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80g)
/** A presenter supplies a bounded chain. No register or resolver is queried during verification. */
import type { EvidenceItem } from "../core/types.js";
import type { PublicKeyRecord } from "../mechanisms/jws.js";
import {
  admitEntityStatement,
  belongsToAnother,
  type FederationKey,
  federationKeyCurrent,
  LAST_EXPIRY_SECONDS,
} from "../wire/federation.js";
export interface FederationPolicy {
  readonly anchor: string;
  readonly keys: readonly PublicKeyRecord[];
  readonly subject: string;
  /** Every purpose the chain is relied on for. Each statement in the chain must cover them all. */
  readonly purpose: string | readonly string[];
  readonly claimTypes: readonly string[];
  readonly expectedSubjectKey: string;
  /** The most delegations accepted between the anchor and the subject (TF-4). At most six. */
  readonly maxHops?: number;
}
/** One limit for the whole chain, whatever a principal configures. */
const MAX_CHAIN_HOPS = 6;
const HOP_LIMIT_DETAIL =
  "The presented federation chain has more delegations than the principal accepts.";
/** What one verified statement in the chain said, and how fresh it is (TF-6). Times in seconds. */
export interface FederationAnswer {
  readonly issuer: string;
  readonly subject: string;
  readonly issuedAt: number;
  readonly expires: number;
  readonly status?: string;
  /** The key that signed it. */
  readonly signedBy: string;
  /** The subject's keys it lists, by thumbprint, that are usable now (ID-4). */
  readonly keys: readonly string[];
  /** The asked claims and purposes that it covers and every issuer above it allows (TA-3, TF-4). */
  readonly claims: readonly string[];
  readonly purposes: readonly string[];
  /** Whether its issuer was authorised to say it: it is about something the policy asks for. */
  readonly inScope: boolean;
}
/** The subject's key, inside the window the register and the subject both state (ID-4). */
export interface FederationSubjectKey extends PublicKeyRecord {
  readonly validFrom?: string;
  readonly validUntil?: string;
}
const withdrawn = ({ status }: { readonly status?: string }) =>
  status !== undefined && status !== "authorized";
export type FederationReason =
  /** A statement that is needed is not there, or is not current. */
  | "lookup-failed"
  /** A statement is there and does not verify, or contradicts the chain it is in (TA-9). */
  | "evidence-invalid"
  /** The verified chain lists no key under the asked thumbprint, or none usable now. */
  | "unknown-key"
  /** The register does not vouch for the party: its status, claims or purposes (TF-5). */
  | "source-not-authoritative"
  /** An issuer withdrew the delegation the chain rests on (TA-9). */
  | "status-withdrawn";
export async function verifyFederationChain(
  evidence: readonly EvidenceItem[],
  policy: FederationPolicy,
  at: string,
): Promise<{
  ok: boolean;
  reason?: FederationReason;
  /** Why the chain was not followed, where the reason code alone does not say. */
  detail?: string;
  path: readonly string[];
  /** The statements verified, in order, up to where the check stopped. */
  answers: readonly FederationAnswer[];
  /** The verified statement whose signed status refused the chain. */
  withdrawal?: FederationAnswer;
  expires?: number;
  key?: FederationSubjectKey;
}> {
  const path: string[] = [];
  const answers: FederationAnswer[] = [];
  let subjectKey: FederationSubjectKey | undefined;
  let expires = LAST_EXPIRY_SECONDS;
  const missing = { ok: false, reason: "lookup-failed", path, answers } as const;
  const invalid = { ok: false, reason: "evidence-invalid", path, answers } as const;
  try {
    const statements = evidence.filter(
      (e) => e.role === "membership" && e.format === "openid-entity-statement+jwt",
    );
    // The chain opens with the anchor's own statement and closes with the subject's, so every
    // other statement is one delegation. The limit is checked before any delegate is believed.
    const hops = statements.length - 2;
    if (hops > Math.min(policy.maxHops ?? MAX_CHAIN_HOPS, MAX_CHAIN_HOPS))
      return { ok: false, reason: "lookup-failed", detail: HOP_LIMIT_DETAIL, path, answers };
    if (hops < 1) return missing;
    // The fixture presents anchor -> superior statements -> entity configuration. Each JWT
    // is checked before its subject keys or policy can influence the next verification.
    let keys: readonly FederationKey[] = policy.keys,
      issuer = policy.anchor;
    const claims: string[][] = [],
      purposes: string[][] = [];
    // TA-3: what the policy asks for and every issuer so far may answer.
    let scope = { claims: policy.claimTypes, purposes: [policy.purpose].flat() };
    const within = (
      allowed: typeof scope,
      claims: readonly string[],
      purposes: readonly string[],
    ) => ({
      claims: allowed.claims.filter((type) => claims.includes(type)),
      purposes: allowed.purposes.filter((purpose) => purposes.includes(purpose)),
    });
    for (let i = 0; i < statements.length; i++) {
      const { value } = statements[i]!;
      const admitted = await admitEntityStatement(value, keys, at);
      if ("refused" in admitted) {
        // With no accepted key of the anchor there is nothing to judge its statement with.
        const other = !keys.length || belongsToAnother(value, issuer, keys);
        return admitted.refused === "invalid" && !other ? invalid : missing;
      }
      const signer = keys.find(({ kid }) => kid === admitted.kid);
      expires = Math.min(expires, admitted.node.number("exp")!, signer?.exp ?? Infinity);
      const node = admitted.node,
        iss = node.string("iss")!,
        sub = node.string("sub")!,
        last = i === statements.length - 1;
      if (iss !== issuer || (!last && path.includes(sub))) return invalid;
      if (i === 0) {
        if (iss !== policy.anchor || sub !== policy.anchor) return missing;
      } else if (last) {
        if (iss !== policy.subject || sub !== policy.subject) return missing;
      } else if (iss === sub || (i === statements.length - 2 && sub !== policy.subject))
        return missing;
      const md = node.node("metadata")?.node("answerable");
      if (!md) return invalid;
      const status = md.string("status");
      const stated = {
        claims: [...md.strings("claim_types")],
        purposes: [...md.strings("purposes")],
      };
      // A withdrawal that names no claims or no purposes is about all that its issuer covers.
      const everything = withdrawn({ status });
      const about = (["claims", "purposes"] as const).map((kind) =>
        i === 0 || (everything && !stated[kind].length) ? scope[kind] : stated[kind],
      ) as [readonly string[], readonly string[]];
      const answered = within(scope, ...about);
      const answer: FederationAnswer = {
        issuer: iss,
        subject: sub,
        issuedAt: node.number("iat")!,
        expires: Math.min(node.number("exp")!, LAST_EXPIRY_SECONDS),
        ...(status === undefined ? {} : { status }),
        signedBy: admitted.kid,
        keys: admitted.keys.flatMap((key) => (federationKeyCurrent(key, at) ? [key.kid] : [])),
        claims: answered.claims,
        purposes: answered.purposes,
        inScope:
          answered.purposes.length > 0 &&
          (answered.claims.length > 0 || policy.claimTypes.length === 0),
      };
      answers.push(answer);
      scope = answered;
      if (i > 0) {
        claims.push(stated.claims);
        purposes.push(stated.purposes);
      }
      const restrictions = node.node("metadata_policy")?.node("answerable");
      if (restrictions) {
        const claimPolicy = restrictions.node("claim_types"),
          purposePolicy = restrictions.node("purposes");
        if (!claimPolicy || !purposePolicy) return invalid;
        claims.push([...claimPolicy.strings("subset_of")]);
        purposes.push([...purposePolicy.strings("subset_of")]);
        scope = within(scope, claims.at(-1) ?? [], purposes.at(-1) ?? []);
      }
      if (i > 0 && !last) {
        // A superior's statement about a child does not self-assert the child's authority hint.
        // The next JWT verifies with this independently authenticated subject JWKS.
        issuer = sub;
      }
      path.push(sub);
      // TA-3: beyond the scope its superiors gave it, an issuer's word says nothing.
      if (withdrawn(answer) && !answer.inScope)
        return { ok: false, reason: "source-not-authoritative", path, answers };
      // An issuer's signed word stands whichever key was asked for and whatever comes after it.
      // About the party it is the registration's status; about anyone else, a delegation's.
      if (withdrawn(answer))
        return {
          ok: false,
          reason: sub === policy.subject ? "source-not-authoritative" : "status-withdrawn",
          path,
          answers,
          withdrawal: answer,
        };
      // So does its answer that lists no such key, or none usable now, even when the party signed
      // its own statement with that key and it can no longer be checked.
      const usable = (set: readonly FederationKey[]) =>
        set.find((key) => key.kid === policy.expectedSubjectKey && federationKeyCurrent(key, at));
      const unusable = { ok: false, reason: "unknown-key", path, answers } as const;
      if (i === statements.length - 2 && !usable(admitted.keys)) return unusable;
      if (last) {
        if (
          admitted.keys.length !== keys.length ||
          !admitted.keys.every((key) => keys.some((prior) => prior.kid === key.kid))
        )
          return invalid;
        if (!node.strings("authority_hints").includes(path[path.length - 3]!)) return invalid;
        const [listed, own] = [usable(keys), usable(admitted.keys)];
        if (!listed || !own) return unusable;
        const nbf = Math.max(listed.nbf ?? 0, own.nbf ?? 0);
        const exp = Math.min(listed.exp ?? Infinity, own.exp ?? Infinity);
        expires = Math.min(expires, exp);
        subjectKey = {
          kid: listed.kid,
          alg: listed.alg,
          publicJwk: listed.publicJwk,
          ...(nbf > 0 ? { validFrom: new Date(nbf * 1000).toISOString() } : {}),
          ...(exp < Infinity ? { validUntil: new Date(exp * 1000).toISOString() } : {}),
        };
      }
      keys = admitted.keys;
    }
    if (
      !purposes.every((p) => [policy.purpose].flat().every((purpose) => p.includes(purpose))) ||
      !claims.every((c) => policy.claimTypes.every((t) => c.includes(t)))
    )
      return { ok: false, reason: "source-not-authoritative", path, answers };
    return { ok: true, path, answers, expires, ...(subjectKey ? { key: subjectKey } : {}) };
  } catch {
    return missing;
  }
}

import {
  type Resolution,
  type SourceQuery,
  type StatementKey,
  TrustResolver,
  type TrustResolverOptions,
} from "../trust/resolver.js";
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
    const refused = !!this.checked?.reason && this.checked.reason !== "lookup-failed";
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
        : this.checked?.withdrawal
          ? "The federation states that this registration, or a delegation behind it, is suspended or withdrawn."
          : this.checked?.reason === "unknown-key"
            ? "The federation lists no key for this party that is usable now."
            : this.checked?.reason === "evidence-invalid"
              ? "The presented federation chain is not valid."
              : refused || !scope
                ? "The federation policy does not cover this claim or purpose."
                : (this.checked?.detail ?? "The presented federation chain cannot be established."),
      outcome: ok ? "accepted" : refused || !scope ? "not-accepted" : "unresolved",
      checkedAt: at,
    };
  }
  /** The chain was verified for stated purposes only: another, or none stated, is outside it. */
  private covers(purpose: string | undefined): boolean {
    return purpose !== undefined && [this.policy.purpose].flat().includes(purpose);
  }
  protected override registerStatement(input: SourceQuery): StatementKey | undefined {
    const { key, expires } = this.checked ?? {};
    if (
      !key ||
      expires === undefined ||
      input.source !== this.policy.subject ||
      !this.policy.claimTypes.includes(input.claimType)
    )
      return undefined;
    const resolution = this.federationSource(input);
    return {
      key: { ...key, subject: input.source, role: "issuer" },
      resolution: { ...resolution, expires: new Date(expires * 1000).toISOString() },
    };
  }

  override resolveSource(input: Parameters<TrustResolver["resolveSource"]>[0]): Resolution {
    if (this.pinnedOnly || input.source !== this.policy.subject || this.hasSourceRule(input))
      return super.resolveSource(input);
    return this.federationSource(input);
  }

  // A presented chain can verify a key while the principal's rules decide reliance.
  private federationSource(input: SourceQuery): Resolution {
    const question = "Is the presented lender authoritative for this statement?";
    const covered = this.policy.claimTypes.includes(input.claimType) && this.covers(input.purpose);
    return (
      this.blockedBy(input.source, question, input.at) ?? this.result(question, input.at, covered)
    );
  }
  override resolveRecipient(input: Parameters<TrustResolver["resolveRecipient"]>[0]): Resolution {
    if (input.party !== this.policy.subject || input.registeredRole)
      return super.resolveRecipient(input);
    const question = "Does the presented lender’s federation policy cover this application?";
    // Some messages, such as `describe`, state no purpose. One that states another is refused.
    const covered = input.purpose === undefined || this.covers(input.purpose);
    return (
      this.blockedBy(input.party, question, input.at) ?? this.result(question, input.at, covered)
    );
  }
}
