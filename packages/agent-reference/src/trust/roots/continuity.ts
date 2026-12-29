// AUTHORED-BY Claude Opus 5.6 (sst-ans.338)
/**
 * The keys a gate last verified for a party, by role (TA-18). The record is evidence that a key
 * changed and authenticates nothing: no lookup takes it, and all it can do here is turn a pass into
 * a question. A key found in the record is never handed out from it.
 */
import { z } from "zod";
import { DEFAULT_LIMITS } from "../../core/limits.js";
import { instantAtOrBefore, instantBefore, iso } from "../../core/schema.js";
import type { Iri } from "../../core/types.js";
import {
  type PublicKeyRecord,
  type SigningKey,
  signCompact,
  verifyCompact,
} from "../../mechanisms/jws.js";
import type { KeyRole } from "../../mechanisms/trust.js";
import { type TrustPolicy, vetoOf } from "../material.js";
import type { UnexplainedChange } from "./question.js";
import type { RootProfile } from "./settings.js";

export interface FoundKey extends PublicKeyRecord {
  readonly identifier: Iri;
  readonly role: KeyRole | "root";
  readonly validFrom?: string;
  readonly validUntil?: string;
}
export interface KnownKey extends FoundKey {
  readonly lastVerified: string;
}
export type Continuity = readonly KnownKey[];

const KEY_CHANGE = "awp-key-change+jws";
const MAX_CHANGES = 4;
const changeSchema = z.strictObject({
  identifier: z.string().min(1).max(512),
  role: z.enum(["actor", "party", "issuer", "root"]),
  /** The new key's thumbprint. The key itself still has to be found by a lookup. */
  to: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  signedAt: iso,
});
export type KeyChange = z.infer<typeof changeSchema>;

/** What the owner of an earlier key signs to say which key comes next. */
export const signKeyChange = (earlier: SigningKey, change: KeyChange): Promise<string> =>
  signCompact(earlier, KEY_CHANGE, changeSchema.parse(change));

const DAY = 86_400_000;
const remembered = (record: Continuity, profile: RootProfile, at: string) =>
  record.filter(
    ({ lastVerified }) => Date.parse(at) < Date.parse(lastVerified) + profile.continuityDays * DAY,
  );

/** What the principal must be told, or undefined when the key is not a surprise. */
export async function unexplainedChange(
  record: Continuity,
  found: Pick<FoundKey, "identifier" | "role" | "kid">,
  changes: readonly string[],
  { policy, profile, at }: { policy: TrustPolicy; profile: RootProfile; at: string },
): Promise<UnexplainedChange | undefined> {
  const { identifier, role, kid } = found;
  const known = remembered(record, profile, at).filter(
    (key) => key.identifier === identifier && key.role === role,
  );
  if (!known.length || known.some((key) => key.kid === kid)) return undefined;
  const current = known.filter(
    (key) =>
      !vetoOf(policy, { parties: [identifier], kid: key.kid }, at) &&
      (key.validFrom === undefined || instantAtOrBefore(key.validFrom, at)) &&
      (key.validUntil === undefined || instantBefore(at, key.validUntil)),
  );
  for (const statement of changes.slice(0, MAX_CHANGES)) {
    const verified = await verifyCompact(statement, {
      typ: KEY_CHANGE,
      allowedAlgs: profile.algorithms,
      limits: DEFAULT_LIMITS,
      resolve: (signer) => current.find((key) => key.kid === signer),
    });
    if (verified.outcome !== "valid") continue;
    const { data: change } = changeSchema.safeParse(verified.payload);
    if (
      change?.identifier === identifier &&
      change.role === role &&
      change.to === kid &&
      instantAtOrBefore(change.signedAt, at) &&
      (!verified.pinned.validFrom || instantAtOrBefore(verified.pinned.validFrom, change.signedAt))
    )
      return undefined;
  }
  return {
    identifier,
    role,
    found: kid,
    known: known.map((key) => ({ kid: key.kid, lastVerified: key.lastVerified })),
  };
}

/** The record once an evaluation that used these keys has passed, and not before (TA-18). */
export function withVerified(
  record: Continuity,
  found: readonly FoundKey[],
  profile: RootProfile,
  at: string,
): Continuity {
  const same = (a: FoundKey, b: FoundKey) =>
    a.identifier === b.identifier && a.role === b.role && a.kid === b.kid;
  return [
    ...remembered(record, profile, at).filter((key) => !found.some((next) => same(key, next))),
    ...found.map(({ identifier, role, kid, alg, publicJwk, validFrom, validUntil }) => ({
      identifier,
      role,
      kid,
      alg,
      publicJwk: { ...publicJwk },
      ...(validFrom && { validFrom }),
      ...(validUntil && { validUntil }),
      lastVerified: at,
    })),
  ];
}
