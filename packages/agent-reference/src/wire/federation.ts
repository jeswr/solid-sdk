// AUTHORED-BY Codex GPT-6
/** OpenID Federation entity-statement JWT admission. Only authenticated JWKS enter the next hop. */
import { calculateJwkThumbprint, type JWK } from "jose";
import { z } from "zod";
import { DEFAULT_LIMITS } from "../core/limits.js";
import type { PublicKeyRecord } from "../mechanisms/jws.js";
import { verifyCompact } from "../mechanisms/jws.js";
import { SuiteValuesNode } from "../model/suite-values.js";
import { decodeJws } from "./inspect.js";

const jwk = z.strictObject({
  kty: z.literal("OKP"),
  crv: z.literal("Ed25519"),
  x: z.string().min(1),
  kid: z.string().optional(),
  alg: z.literal("EdDSA").optional(),
  use: z.literal("sig").optional(),
  /** The key's window in seconds (ID-4): start inclusive, end exclusive. */
  nbf: z.number().int().nonnegative().optional(),
  exp: z.number().int().positive().optional(),
});
const answerable = z.strictObject({
  claim_types: z.array(z.string()).max(64),
  purposes: z.array(z.string()).max(64),
  /** The issuer's registration status for the subject (TF-5). Absent means it states none. */
  status: z.enum(["authorized", "suspended", "withdrawn"]).optional(),
});
const metadata = z.strictObject({ answerable });
const policy = z.strictObject({
  answerable: z.strictObject({
    claim_types: z.strictObject({ subset_of: z.array(z.string()).max(64) }),
    purposes: z.strictObject({ subset_of: z.array(z.string()).max(64) }),
  }),
});
export const entityStatementSchema = z.strictObject({
  iss: z.string().url(),
  sub: z.string().url(),
  iat: z.number().int().nonnegative(),
  exp: z.number().int().positive(),
  jwks: z.strictObject({ keys: z.array(jwk).min(1).max(8) }),
  authority_hints: z.array(z.string().url()).max(8),
  metadata,
  metadata_policy: policy.optional(),
});

// TF-5 in 0.2: an unrecognized status is a signed refusal. Keep the 0.1 schema strict.
const registerStatementSchema = entityStatementSchema.extend({
  metadata: metadata.extend({
    answerable: answerable.extend({ status: z.string().optional() }),
  }),
});

/** The scope that survives both statements, in the order the first one gave it. */
export function sharedScope(first: readonly string[], second: readonly string[]): string[] {
  return first.filter((item) => second.includes(item));
}

/** A key from an entity statement, with the window its issuer stated for it (in seconds). */
export interface FederationKey extends PublicKeyRecord {
  readonly nbf?: number;
  readonly exp?: number;
}

/** The last second a four-digit year can state. A signed expiry after it means "no stated end". */
export const LAST_EXPIRY_SECONDS = 253_402_300_799;

export function federationKeyCurrent({ nbf, exp }: FederationKey, at: string): boolean {
  const now = Date.parse(at) / 1000;
  return (
    Number.isFinite(now) && !(nbf !== undefined && now < nbf) && !(exp !== undefined && now >= exp)
  );
}

/**
 * Why a statement was not admitted (TA-9). `invalid`: it does not verify, or breaks the format.
 * `unavailable`: it may be genuine, but it or its signer's key is not current.
 */
export type EntityStatementRefusal = "invalid" | "unavailable";

/**
 * Whether a statement that did not verify belongs to another issuer, so the one that is needed is
 * missing. Its name alone proves nothing: under one of the needed issuer's `keys`, it is a bad
 * statement of that issuer.
 */
export function belongsToAnother(
  jwt: string,
  issuer: string,
  keys: readonly FederationKey[],
): boolean {
  const { header, payload } = decodeJws(jwt);
  const { iss } = payload ?? {};
  return typeof iss === "string" && iss !== issuer && !keys.some(({ kid }) => kid === header?.kid);
}

export function admitEntityStatement(jwt: string, keys: readonly FederationKey[], at: string) {
  return admitStatement(jwt, keys, at, entityStatementSchema);
}

export function admitRegisterReply(jwt: string, keys: readonly FederationKey[], at: string) {
  return admitStatement(jwt, keys, at, registerStatementSchema);
}

async function admitStatement(
  jwt: string,
  keys: readonly FederationKey[],
  at: string,
  schema: typeof registerStatementSchema | typeof entityStatementSchema,
): Promise<
  | { node: SuiteValuesNode; keys: readonly FederationKey[]; kid: string }
  | { refused: "invalid"; late?: undefined }
  /** `late`: it verifies, and is not current. */
  | {
      refused: "unavailable";
      late?: { node: SuiteValuesNode; keys: readonly FederationKey[]; kid: string };
    }
> {
  const invalid = { refused: "invalid" } as const;
  // TA-4: a key must be current before anything it signed is judged.
  let outside = false;
  const verified = await verifyCompact(jwt, {
    resolve: (kid) => {
      const key = keys.find((k) => k.kid === kid);
      outside = !!key && !federationKeyCurrent(key, at);
      return outside ? undefined : key;
    },
    typ: "entity-statement+jwt",
    allowedAlgs: ["EdDSA"],
    limits: DEFAULT_LIMITS,
  });
  if (outside) return { refused: "unavailable" };
  if (verified.outcome !== "valid") return invalid;
  const parsed = schema.safeParse(verified.payload);
  if (!parsed.success) return invalid;
  const now = Math.floor(Date.parse(at) / 1000),
    value = parsed.data;
  const admitted: FederationKey[] = [];
  for (const key of value.jwks.keys) {
    const publicJwk: JWK = { kty: key.kty, crv: key.crv, x: key.x };
    const thumb = await calculateJwkThumbprint(publicJwk, "sha256");
    if (key.kid && key.kid !== thumb) return invalid;
    if (admitted.some((k) => k.kid === thumb)) return invalid;
    admitted.push({
      kid: thumb,
      alg: "EdDSA",
      publicJwk,
      ...(key.nbf === undefined ? {} : { nbf: key.nbf }),
      ...(key.exp === undefined || key.exp > LAST_EXPIRY_SECONDS ? {} : { exp: key.exp }),
    });
  }
  const node = SuiteValuesNode.fromSignedPayload(value);
  const read = { node, keys: admitted, kid: verified.kid };
  // One that ends before it starts is never current either.
  return value.iat > now || value.exp <= now ? { refused: "unavailable", late: read } : read;
}
