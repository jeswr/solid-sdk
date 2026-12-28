// AUTHORED-BY Claude Opus 5.6 (sst-ans.338)
/**
 * One signed reply of a root or a register (TA-3, TF-5). Replies are OpenID Federation entity
 * statements. The bound of three replies and the status in every answer are what version 0.2 of
 * `register-chain` asks for. When that version has a verifier of its own, it replaces this file.
 */
import { type Digest, digestBytes } from "../../core/canonical.js";
import type { Iri } from "../../core/types.js";
import {
  admitEntityStatement,
  type FederationKey,
  federationKeyCurrent,
  LAST_EXPIRY_SECONDS,
} from "../../wire/federation.js";

export interface ReplyScope {
  readonly purposes: readonly string[];
  readonly claimTypes: readonly string[];
}
export interface Reply {
  readonly issuer: Iri;
  /** The party, or whoever the issuer says answers instead. */
  readonly about: Iri;
  readonly status?: "authorized" | "suspended" | "withdrawn";
  readonly stated: ReplyScope;
  /** What it allows below it: what it states, less what its policy leaves out. */
  readonly allows: ReplyScope;
  readonly keys: readonly FederationKey[];
  readonly signedBy: string;
  readonly evidence: Digest;
  readonly issuedAt: string;
  /** The first end of the reply and of the key that signed it. */
  readonly expiresAt: string;
}

const both = (a: readonly string[], b: readonly string[]) => a.filter((item) => b.includes(item));
export const overlap = (a: ReplyScope, b: ReplyScope): ReplyScope => ({
  purposes: both(a.purposes, b.purposes),
  claimTypes: both(a.claimTypes, b.claimTypes),
});
export const within = (inner: ReplyScope, outer: ReplyScope): boolean =>
  inner.purposes.every((purpose) => outer.purposes.includes(purpose)) &&
  inner.claimTypes.every((type) => outer.claimTypes.includes(type));

const instant = (seconds: number) =>
  new Date(Math.min(seconds, LAST_EXPIRY_SECONDS) * 1000).toISOString();

/** `invalid`: it does not verify or is not this issuer's. `not-current`: it or its key is not. */
export async function readReply(
  jwt: string,
  issuer: Iri,
  keys: readonly FederationKey[],
  at: string,
): Promise<Reply | "invalid" | "not-current"> {
  try {
    const admitted = await admitEntityStatement(jwt, keys, at);
    if ("refused" in admitted) return admitted.refused === "invalid" ? "invalid" : "not-current";
    const { node, kid } = admitted;
    const about = node.string("sub") as Iri;
    // An issuer's word about itself is no answer and no delegation.
    if (node.string("iss") !== issuer || about === issuer) return "invalid";
    const facts = node.node("metadata")?.node("answerable");
    if (!facts) return "invalid";
    const stated: ReplyScope = {
      purposes: [...facts.strings("purposes")],
      claimTypes: [...facts.strings("claim_types")],
    };
    const policy = node.node("metadata_policy")?.node("answerable");
    const allows = policy
      ? overlap(stated, {
          purposes: policy.node("purposes")?.strings("subset_of") ?? [],
          claimTypes: policy.node("claim_types")?.strings("subset_of") ?? [],
        })
      : stated;
    const status = facts.string("status") as Reply["status"];
    const signer = keys.find((key) => key.kid === kid);
    return {
      issuer,
      about,
      ...(status === undefined ? {} : { status }),
      stated,
      allows,
      keys: admitted.keys,
      signedBy: kid,
      evidence: digestBytes(jwt),
      issuedAt: instant(node.number("iat") as number),
      expiresAt: instant(Math.min(node.number("exp") as number, signer?.exp ?? Infinity)),
    };
  } catch {
    return "invalid";
  }
}

export const currentKeys = (reply: Reply, at: string): readonly FederationKey[] =>
  reply.keys.filter((key) => federationKeyCurrent(key, at));
