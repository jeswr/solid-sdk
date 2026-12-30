// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.6 (sst-ans.338)
/** One lookup from the accepted roots, without memory: the same inputs give the same answer. */
import { type Authority, earliest, type LookupContext, resolveAuthority } from "./authority.js";
import {
  type Continuity,
  type FoundKey,
  unexplainedChange,
  type VerifiedChange,
} from "./continuity.js";
import type { AcceptedRoot } from "./entry.js";
import { type Identity, resolveIdentity } from "./identity.js";
import type {
  AuthorityAnswer,
  IdentityAnswer,
  Looked,
  ReplyProof,
  RootQuestion,
  RootResolution,
} from "./question.js";
import type { DomainRules } from "./settings.js";

const authorityAnswer = (
  { verdict, reason, path, root }: Authority,
  { party, purpose, subject, claimTypes, actions }: RootQuestion,
): AuthorityAnswer => ({
  question: { party, purpose, ...(subject && { subject }), claimTypes, actions },
  verdict,
  ...(reason && { reason }),
  path,
  ...(root && { root }),
});
const identityAnswer = (
  { verdict, reason, path, method }: Identity,
  { identifier, role, kid }: RootQuestion,
): IdentityAnswer => ({
  question: { identifier, role, kid: method?.kid ?? kid },
  verdict,
  ...(reason && { reason }),
  path,
  ...(method && { method }),
});

/** What a lookup found, before the continuity record has its say. */
export async function lookUp(
  question: RootQuestion,
  context: LookupContext,
  forIntegrity = false,
): Promise<Found> {
  const { at } = context;
  const authority = await resolveAuthority(question, context);
  const { news, backing, downRoot } = authority;
  const found = { news, ...(downRoot && { downRoot }) };
  if (authority.verdict !== "pass") {
    const { verdict, reason, notMade, expires } = authority;
    // TA-11: an unknown sender can be held only after independently proving control.
    if (forIntegrity && reason === "source-unknown") {
      const identity = await resolveIdentity(question, authority, context);
      return {
        ...found,
        backing,
        keys: [],
        resolution: {
          verdict: identity.verdict === "pass" ? "ask-principal" : identity.verdict,
          reason: identity.reason ?? reason,
          authority: authorityAnswer(authority, question),
          identity: identityAnswer(identity, question),
          ...(identity.expires && { expires: identity.expires }),
          checkedAt: at,
        },
      };
    }
    return {
      ...found,
      backing,
      keys: [],
      ...(notMade && { notMade }),
      resolution: {
        verdict,
        ...(reason && { reason }),
        authority: authorityAnswer(authority, question),
        checkedAt: at,
        ...(expires && { expires }),
      },
    };
  }
  const identity = await resolveIdentity(question, authority, context);
  const { verdict, reason, bound, notMade, method } = identity;
  const expires = earliest(authority.expires, identity.expires);
  const { rootKey, root } = authority;
  return {
    ...found,
    backing,
    ...(notMade && { notMade }),
    entry: authority.entry,
    // A register's current signed answer explains the key it lists (TA-18).
    keys: [
      ...(rootKey && root
        ? [
            {
              key: { ...rootKey, identifier: root.id, role: "root" as const },
              explained: authority.entry?.onlyKey !== undefined,
            },
          ]
        : []),
      ...(method ? [{ key: method, explained: bound === true }] : []),
    ],
    resolution: {
      verdict,
      ...(reason && { reason }),
      authority: authorityAnswer(authority, question),
      identity: identityAnswer(identity, question),
      checkedAt: at,
      ...(verdict === "pass" && expires ? { expires } : {}),
    },
  };
}
export interface Found extends Looked {
  /** The exact acceptance that supplied the route, including its scope and approval. */
  readonly entry?: AcceptedRoot;
  /** The signed replies on the path (TA-13). */
  readonly proofs?: readonly ReplyProof[];
  /** The keys whose change the principal may have to hear about. */
  readonly keys: readonly { readonly key: FoundKey; readonly explained: boolean }[];
}

/** Apply the continuity record and the domain profile's say on who may decide. */
export async function judged(
  { resolution, keys }: Pick<Found, "resolution" | "keys">,
  question: RootQuestion,
  record: Continuity,
  { principalDecides }: DomainRules,
  context: Pick<LookupContext, "policy" | "profile" | "at">,
  forIntegrity = false,
  verifiedChanges?: Map<FoundKey, VerifiedChange>,
): Promise<RootResolution> {
  const undecided = principalDecides ? ("ask-principal" as const) : ("fail" as const);
  if (resolution.verdict !== "pass")
    return !question.discover && resolution.reason === "source-unknown"
      ? { ...resolution, verdict: undecided }
      : resolution;
  for (const { key, explained } of keys) {
    const change =
      !explained &&
      (await unexplainedChange(record, key, question.changes ?? [], context, (change) =>
        verifiedChanges?.set(key, change),
      ));
    if (change) {
      if (question.discover)
        return { ...resolution, verdict: "fail", reason: "source-unknown", change };
      if (forIntegrity && principalDecides)
        return { ...resolution, verdict: undecided, reason: "source-unknown", change };
      // The key is left out, so nobody can act on it by mistake. `change` names its thumbprint.
      const { method: _method, ...identity } = resolution.identity as IdentityAnswer;
      return { ...resolution, verdict: undecided, reason: "source-unknown", identity, change };
    }
  }
  return resolution;
}
