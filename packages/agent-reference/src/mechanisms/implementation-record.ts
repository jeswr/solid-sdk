// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-31)
import type { JWK } from "jose";
import { digestOf } from "../core/canonical.js";
import type { PilotLimits } from "../core/limits.js";
import type { LedgerRangeEntry } from "../store/ledger.js";
import { checkPinnedRecord, type KeyAlg, type PublicKeyRecord, verifyCompact } from "./jws.js";
import { TYP } from "./statements.js";

/** Verify a V2 activation. Local records can use the inline key. Foreign records need a pin. */
export async function verifiedImplementationRecord(
  entry: LedgerRangeEntry,
  actor: string,
  limits: PilotLimits,
  resolveKey?: (kid: string) => PublicKeyRecord | undefined,
): Promise<boolean> {
  if (
    entry.record?.type !== "implementation-statement" ||
    entry.record.producer === "core" ||
    entry.sealVersion !== 2
  )
    return false;
  const { jws, kid, publicJwk, id, digest } = entry.record;
  if (
    typeof jws !== "string" ||
    typeof kid !== "string" ||
    typeof id !== "string" ||
    typeof digest !== "string" ||
    digest !== entry.statement ||
    !publicJwk ||
    typeof publicJwk !== "object"
  )
    return false;
  const jwk = publicJwk as JWK;
  const alg: KeyAlg | undefined =
    jwk.crv === "Ed25519" ? "EdDSA" : jwk.crv === "P-256" ? "ES256" : undefined;
  if (!alg) return false;
  const inlineKey = { kid, alg, publicJwk: jwk };
  const key = resolveKey ? resolveKey(kid) : inlineKey;
  if (key?.kid !== kid || key.alg !== alg) return false;
  try {
    if (!(await checkPinnedRecord(inlineKey))) return false;
  } catch {
    return false;
  }
  let checked: Awaited<ReturnType<typeof verifyCompact>>;
  try {
    checked = await verifyCompact(jws, {
      typ: TYP.implementation,
      limits,
      allowedAlgs: [alg],
      resolve: (requested) => (requested === kid ? key : undefined),
    });
  } catch {
    // Hostile input must fail the check, never abort the caller.
    return false;
  }
  if (checked.outcome !== "valid" || digestOf(checked.payload) !== digest) return false;
  const statement = checked.payload as { id?: unknown; issuer?: unknown; key?: unknown } | null;
  return statement?.id === id && statement.issuer === actor && statement.key === kid;
}
