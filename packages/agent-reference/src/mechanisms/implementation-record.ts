// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-31)
import type { JWK } from "jose";
import { digestOf } from "../core/canonical.js";
import type { PilotLimits } from "../core/limits.js";
import type { LedgerRangeEntry } from "../store/ledger.js";
import { checkPinnedRecord, type KeyAlg, type PublicKeyRecord, verifyCompact } from "./jws.js";
import { TYP } from "./statements.js";

/** The verified payload of a V2 activation row. */
export interface ImplementationRecordPayload {
  readonly id: string;
  readonly issuer: string;
  readonly key: string;
  readonly description: { readonly describes: string; readonly onBehalfOf?: unknown };
}

/** Verify a V2 activation. Local records can use the inline key. Foreign records need a pin. */
export async function verifiedImplementationRecord(
  entry: LedgerRangeEntry,
  actor: string,
  limits: PilotLimits,
  resolveKey?: (kid: string) => PublicKeyRecord | undefined,
): Promise<boolean> {
  return (await readImplementationRecord(entry, limits, resolveKey))?.issuer === actor;
}

/**
 * Read a V2 activation row and return its verified payload, whoever issued it. The statement
 * must describe the agent that issued it. `allowsKeyAt` lets the caller refuse a key outside its local validity window at the row's own instant.
 */
export async function readImplementationRecord(
  entry: LedgerRangeEntry,
  limits: PilotLimits,
  resolveKey?: (kid: string) => PublicKeyRecord | undefined,
  allowsKeyAt?: (kid: string, at: string) => boolean,
): Promise<ImplementationRecordPayload | undefined> {
  if (
    entry.record?.type !== "implementation-statement" ||
    entry.record.producer === "core" ||
    entry.sealVersion !== 2
  )
    return undefined;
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
    return undefined;
  const jwk = publicJwk as JWK;
  const alg: KeyAlg | undefined =
    jwk.crv === "Ed25519" ? "EdDSA" : jwk.crv === "P-256" ? "ES256" : undefined;
  if (!alg) return undefined;
  if (allowsKeyAt && !allowsKeyAt(kid, entry.at)) return undefined;
  const inlineKey = { kid, alg, publicJwk: jwk };
  const key = resolveKey ? resolveKey(kid) : inlineKey;
  if (key?.kid !== kid || key.alg !== alg) return undefined;
  try {
    if (!(await checkPinnedRecord(inlineKey))) return undefined;
  } catch {
    return undefined;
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
    return undefined;
  }
  if (checked.outcome !== "valid" || digestOf(checked.payload) !== digest) return undefined;
  const statement = checked.payload as Partial<ImplementationRecordPayload> | null;
  return statement?.id === id &&
    statement.key === kid &&
    typeof statement.issuer === "string" &&
    statement.description?.describes === statement.issuer
    ? (statement as ImplementationRecordPayload)
    : undefined;
}
