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

type KeyIdentity = Pick<FoundKey, "identifier" | "role" | "kid">;
type CheckContext = { policy: TrustPolicy; profile: RootProfile; at: string };
export type VerifiedChange = { kid: string; signedAt: string };

const forRole = (
  record: Continuity,
  { identifier, role }: KeyIdentity,
  profile: RootProfile,
  at: string,
) =>
  remembered(record, profile, at).filter(
    (key) => key.identifier === identifier && key.role === role,
  );

const canExplain = (
  { identifier, kid, validFrom, validUntil }: KnownKey,
  policy: TrustPolicy,
  at: string,
) =>
  !vetoOf(policy, { parties: [identifier], kid }, at) &&
  (validFrom === undefined || instantAtOrBefore(validFrom, at)) &&
  (validUntil === undefined || instantBefore(at, validUntil));

/** The keys on record for this party and role, as a question about a change shows them. */
export const knownKeys = (
  record: Continuity,
  found: KeyIdentity,
  profile: RootProfile,
  at: string,
): UnexplainedChange["known"] =>
  forRole(record, found, profile, at).map(({ kid, lastVerified }) => ({ kid, lastVerified }));

/** Whether the current record still calls for an explanation of the verified key. */
export function needsExplanation(
  record: Continuity,
  found: KeyIdentity,
  { policy, profile, at }: CheckContext,
  change?: VerifiedChange,
): boolean {
  const known = forRole(record, found, profile, at);
  return (
    known.length > 0 &&
    !known.some(
      (key) =>
        key.kid === found.kid ||
        (key.kid === change?.kid &&
          canExplain(key, policy, at) &&
          instantAtOrBefore(change.signedAt, at) &&
          (!key.validFrom || instantAtOrBefore(key.validFrom, change.signedAt))),
    )
  );
}

/** What the principal must be told, or undefined when the key is not a surprise. */
export async function unexplainedChange(
  record: Continuity,
  found: KeyIdentity,
  changes: readonly string[],
  { policy, profile, at }: CheckContext,
  verifiedChange?: (change: VerifiedChange) => void,
): Promise<UnexplainedChange | undefined> {
  const { identifier, role, kid } = found;
  const known = forRole(record, found, profile, at);
  if (!known.length || known.some((key) => key.kid === kid)) return undefined;
  const current = known.filter((key) => canExplain(key, policy, at));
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
    ) {
      verifiedChange?.({ kid: verified.pinned.kid, signedAt: change.signedAt });
      return undefined;
    }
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
