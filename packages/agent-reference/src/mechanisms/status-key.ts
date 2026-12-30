// AUTHORED-BY Claude Opus 5.6
/**
 * The status key of `mandate-signed` 0.2: a public key that a mandate gives in full and that
 * signs status answers about that mandate, and nothing else. It is read from the verified
 * mandate only. It never enters a trust store, so no other check can resolve it.
 */
import { calculateJwkThumbprint } from "jose";
import { z } from "zod";
import type { Iri } from "../core/types.js";
import type { OwnerMandate } from "./mandate.js";
import type { PinnedKey, TrustStore } from "./trust.js";

/** 32 bytes in base64url, in the one form that has no unused bits set. */
const coordinate = z.string().regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/);

/** A public JWK for one of the two signature algorithms in use. Nothing else may be in it. */
export const statusKeySchema = z.discriminatedUnion("kty", [
  z.strictObject({ kty: z.literal("OKP"), crv: z.literal("Ed25519"), x: coordinate }),
  z.strictObject({
    kty: z.literal("EC"),
    crv: z.literal("P-256"),
    x: coordinate,
    y: coordinate,
  }),
]);

export const OWN_STATUS_KEY = "representation-invalid: the status key is the agent's own key";

/**
 * The key a verified mandate names for its status, or a refusal when it is a key of the agent:
 * an agent that answered for itself could hide its own withdrawal. `kids` are the keys the
 * agent is seen to use; those pinned for it count as well, whether or not they still verify.
 */
export async function statusKeyOf(
  mandate: OwnerMandate,
  kids: readonly string[],
  trust: TrustStore,
): Promise<{ ok: true; key?: PinnedKey } | { ok: false; reason: string }> {
  const { statusKey, subject } = mandate;
  if (!statusKey) return { ok: true };
  const kid = await calculateJwkThumbprint(statusKey);
  const { keys, recordKeys = [] } = trust.data;
  const agentKids = [
    ...kids,
    mandate.actorKid,
    ...keys.filter((key) => key.subject === subject).map((key) => key.kid),
    ...recordKeys.filter(({ identity }) => identity === subject).map(({ key }) => key.kid),
  ];
  if (agentKids.includes(kid)) return { ok: false, reason: OWN_STATUS_KEY };
  return {
    ok: true,
    key: {
      role: "party",
      // The key speaks for the mandate, not for the principal, so a record names the key itself.
      subject: `urn:ietf:params:oauth:jwk-thumbprint:sha-256:${kid}` as Iri,
      kid,
      alg: statusKey.kty === "OKP" ? "EdDSA" : "ES256",
      publicJwk: statusKey,
    },
  };
}
