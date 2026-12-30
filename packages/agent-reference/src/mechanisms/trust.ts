// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38d)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38b)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5 (Brief 60-38)
/**
 * The local trust store: PINNED verification material plus SCOPED source-authority rules.
 *
 * Local keys come from reviewed setup. Each key has exactly ONE role (actor, party, issuer);
 * a party key cannot sign messages as an actor and an actor key cannot sign a mandate.
 *
 * Source authority (A7) is a separate question from key attribution: a rule accepts a
 * source for listed claim types about listed subjects, for a period, under an identified
 * rule version. A valid signature from a source outside its rules is `not-accepted`.
 */
import { z } from "zod";
import { DEFAULT_LIMITS } from "../core/limits.js";
import { instantAtOrBefore, instantBefore, isIsoInstant } from "../core/schema.js";
import type { Iri, SourceAuthorityAssessment } from "../core/types.js";
import { splitTrust, type TrustMaterial } from "../trust/material.js";
import { checkPinnedRecord, type KeyAlg, type PublicKeyRecord, verifyCompact } from "./jws.js";

export type KeyRole = "actor" | "party" | "issuer";

export interface PinnedKey extends PublicKeyRecord {
  readonly role: KeyRole;
  /** The identifier this key is bound to (actor IRI, party IRI or issuer IRI). */
  readonly subject: Iri;
  /** For actor keys: the party the actor is expected to represent (a local expectation). */
  readonly party?: Iri;
  /** Communication endpoints associated with this actor (e.g. `mailto:`), with provenance. */
  readonly endpoints?: readonly string[];
  readonly note?: string;
  /**
   * ID-4: the key's stated window, start inclusive and end exclusive. A rotation is a second
   * entry whose `validFrom` is the old entry's `validUntil`. Introductions need an expiry.
   */
  readonly validFrom?: string;
  readonly validUntil?: string;
}

/** CORE-K-3: a key reported lost or stolen. A blocked key verifies nothing, whatever its window. */
export interface BlockedKey {
  readonly kid: string;
  /** When the key was lost: the rotation's change instant. Recorded, not a window. */
  readonly from: string;
  readonly note?: string;
}

export interface SourceAuthorityRule {
  readonly id: Iri;
  readonly version: string;
  readonly source: Iri;
  /** Exact claim types, or a prefix ending in `.*`. */
  readonly claimTypes: readonly string[];
  /** `any` or an explicit subject list. */
  readonly subjects: "any" | readonly Iri[];
  readonly validFrom?: string;
  readonly validUntil?: string;
  readonly framework?: string;
}

export interface TrustStoreData {
  readonly version: 1;
  /** The local owner's party key (verifies own mandate and approvals). */
  readonly owner: Iri;
  readonly keys: readonly PinnedKey[];
  readonly sourceAuthority: readonly SourceAuthorityRule[];
  readonly controllers?: Readonly<Record<string, string>>;
  /** Record keys are accepted only through a signed delegation by an introduced identity. */
  readonly recordKeys?: readonly {
    readonly identity: Iri;
    readonly key: PublicKeyRecord;
    readonly delegation: string;
    /** Local provisioning instant, independent of the signed delegation's dates. */
    readonly provisionedAt?: string;
  }[];
  readonly blockedKeys?: readonly BlockedKey[];
}

const jwk = z
  .object({
    kty: z.string(),
    crv: z.string().optional(),
    x: z.string().optional(),
    y: z.string().optional(),
  })
  .strict();

const instant = z.string().max(64).refine(isIsoInstant, "expected an ISO-8601 instant with offset");
const pinnedKeySchema = z
  .object({
    role: z.enum(["actor", "party", "issuer"]),
    subject: z.string().min(3).max(512),
    party: z.string().max(512).optional(),
    endpoints: z.array(z.string().max(512)).max(8).optional(),
    note: z.string().max(512).optional(),
    kid: z.string().min(16).max(128),
    alg: z.enum(["EdDSA", "ES256"]),
    publicJwk: jwk,
    validFrom: instant.optional(),
    validUntil: instant.optional(),
  })
  .strict()
  .refine((k) => !k.validFrom || !k.validUntil || instantBefore(k.validFrom, k.validUntil), {
    message: "a pinned key's validFrom must be before its validUntil",
  });
const ruleSchema = z
  .object({
    id: z.string().min(3).max(512),
    version: z.string().max(32),
    source: z.string().min(3).max(512),
    claimTypes: z.array(z.string().max(256)).min(1).max(64),
    subjects: z.union([z.literal("any"), z.array(z.string().max(512)).max(256)]),
    validFrom: instant.optional(),
    validUntil: instant.optional(),
    framework: z.string().max(512).optional(),
  })
  .strict()
  .refine(
    (r) => !r.validFrom || !r.validUntil || Date.parse(r.validFrom) < Date.parse(r.validUntil),
    {
      message: "validFrom must be before validUntil",
    },
  );

const recordDelegation = z.strictObject({
  type: z.literal("RecordKeyDelegation"),
  id: z.string(),
  issuer: z.string(),
  recordKid: z.string(),
  claimTypes: z.array(z.string()).min(1),
  validFrom: instant,
  validUntil: instant,
});
const storeSchema = z
  .object({
    version: z.literal(1),
    owner: z.string().min(3).max(512),
    keys: z.array(pinnedKeySchema).max(1024),
    sourceAuthority: z.array(ruleSchema).max(1024),
    controllers: z.record(z.string(), z.string()).optional(),
    recordKeys: z
      .array(
        z.strictObject({
          identity: z.string(),
          key: z.strictObject({ kid: z.string(), alg: z.enum(["EdDSA", "ES256"]), publicJwk: jwk }),
          delegation: z.string().max(16384),
          provisionedAt: instant.optional(),
        }),
      )
      .max(1024)
      .optional(),
    blockedKeys: z
      .array(
        z.strictObject({
          kid: z.string().min(16).max(128),
          from: instant,
          note: z.string().max(512).optional(),
        }),
      )
      .max(1024)
      .optional(),
  })
  .strict();

// Older introductions have no expiry. Keep their identity binding until the owner pins again.
function needsAcceptance(key: PinnedKey): boolean {
  return key.note === "pinned by introduction" && key.validUntil === undefined;
}

export function insideKeyWindow(key: PinnedKey, at: string): boolean {
  return (
    !needsAcceptance(key) &&
    (key.validFrom === undefined || instantAtOrBefore(key.validFrom, at)) &&
    (key.validUntil === undefined || instantBefore(at, key.validUntil))
  );
}

export function timestampRecordKeyDelegations(data: TrustStoreData, at: string): TrustStoreData {
  if (!data.recordKeys?.some((record) => record.provisionedAt === undefined)) return data;
  return {
    ...data,
    recordKeys: data.recordKeys.map((record) => ({
      ...record,
      provisionedAt: record.provisionedAt ?? at,
    })),
  };
}

export class TrustStore {
  private readonly byKid = new Map<string, PinnedKey>();
  private readonly recordScopes = new Map<string, z.infer<typeof recordDelegation>>();
  private readonly windowed: boolean;

  private constructor(readonly data: TrustStoreData) {
    for (const key of data.keys) this.byKid.set(key.kid, key);
    this.windowed = data.keys.some(
      (key) => key.validFrom !== undefined || key.validUntil !== undefined,
    );
  }

  /**
   * The present data in separate parts. It is read anew each time, because a host may replace a
   * part of `data` while the store is in use. An old file gives no trust roots.
   */
  get material(): TrustMaterial {
    const parts = splitTrust(this.data);
    const { receivedAt } = this;
    return receivedAt ? { ...parts, evidence: { ...parts.evidence, receivedAt } } : parts;
  }

  /**
   * Validate and load. Refuses: a key whose thumbprint does not match its JWK, a private
   * key component, a kid pinned twice, or the same subject pinned in two roles.
   */
  static async load(value: unknown, at = new Date().toISOString()): Promise<TrustStore> {
    const data = timestampRecordKeyDelegations(storeSchema.parse(value), at);
    const seen = new Set<string>();
    const roleOf = new Map<string, KeyRole>();
    for (const key of data.keys) {
      if (seen.has(key.kid)) throw new Error(`kid pinned twice: ${key.kid}`);
      seen.add(key.kid);
      if (!(await checkPinnedRecord(key))) {
        throw new Error(`pinned key ${key.kid} does not match its JWK (or is private)`);
      }
      const prior = roleOf.get(key.subject);
      if (prior && prior !== key.role) {
        throw new Error(`${key.subject} pinned with two roles (${prior}, ${key.role})`);
      }
      roleOf.set(key.subject, key.role);
    }
    const trust = new TrustStore(data);
    for (const record of data.recordKeys ?? []) {
      if (seen.has(record.key.kid)) throw new Error("record key collides with a pinned key");
      seen.add(record.key.kid);
      if (!(await checkPinnedRecord(record.key))) throw new Error("record key thumbprint mismatch");
      const provisionedAt = record.provisionedAt;
      const checked = await verifyCompact(record.delegation, {
        resolve: (kid) =>
          trust.resolver("party", undefined, provisionedAt)(kid) ??
          trust.resolver("issuer", undefined, provisionedAt)(kid),
        typ: "awp-record-key+jws",
        allowedAlgs: ["EdDSA", "ES256"],
        limits: DEFAULT_LIMITS,
      });
      if (checked.outcome !== "valid") continue;
      const parsed = recordDelegation.safeParse(checked.payload);
      if (
        !parsed.success ||
        checked.pinned.subject !== record.identity ||
        parsed.data.issuer !== record.identity ||
        parsed.data.recordKid !== record.key.kid
      )
        continue;
      // A record key cannot delegate another record key: its signer must be an identity key.
      if (!data.keys.some((k) => k.kid === checked.kid)) continue;
      trust.byKid.set(record.key.kid, { ...record.key, role: "issuer", subject: record.identity });
      trust.recordScopes.set(record.key.kid, parsed.data);
    }
    return trust;
  }

  /** Associate a runtime's own receipt evidence with its private view of the trust store. */
  withReceipts(receivedAt: (digest: string) => string | undefined): TrustStore {
    const view = new TrustStore(this.data);
    for (const [kid, key] of this.byKid) view.byKid.set(kid, key);
    for (const [kid, scope] of this.recordScopes) view.recordScopes.set(kid, scope);
    view.receivedAt = receivedAt;
    return view;
  }

  private receivedAt?: (digest: string) => string | undefined;

  /**
   * ID-5: when this exact item was first received, or `now`. Only a key with a window needs it: a
   * pinned one, or `discovered`, the key that was looked up for the item.
   */
  receiptTime(digest: string, now: string, discovered?: PinnedKey): string {
    const windowed = this.windowed || discovered?.validFrom || discovered?.validUntil;
    return (windowed ? this.receivedAt?.(digest) : undefined) ?? now;
  }

  /**
   * Whether the store has nothing against this key at this time: not blocked, and inside its
   * window when it is pinned here. True for a key the store does not hold, so it never shows
   * that a key is genuine; each caller proves that separately.
   */
  allowsKeyAt(kid: string, at: string): boolean {
    return !this.keyBlocked(kid) && (!this.byKid.has(kid) || this.keyValidAt(kid, at));
  }

  /** A local pin is authoritative, including when it cannot currently resolve. */
  actorResolver(at: string, fallback?: (kid: string) => PinnedKey | undefined) {
    const pinned = this.resolver("actor", undefined, at);
    return (kid: string) => {
      if (this.byKid.has(kid) || this.keyBlocked(kid)) return pinned(kid);
      const key = fallback?.(kid);
      return key?.kid === kid && insideKeyWindow(key, at) ? key : undefined;
    };
  }

  static empty(owner: Iri): TrustStore {
    return new TrustStore({ version: 1, owner, keys: [], sourceAuthority: [] });
  }

  /**
   * A resolver restricted to one role — the only way verification obtains keys. A blocked key
   * never resolves. A key with a stated window resolves only when `at` falls inside it; without
   * `at` such a key fails closed (ID-4).
   */
  resolver(
    role: KeyRole,
    algs?: readonly KeyAlg[],
    at?: string,
  ): (kid: string) => PinnedKey | undefined {
    const any = this.resolverAnyTime(role, algs);
    return (kid) => {
      const key = any(kid);
      if (!key || (key.validFrom === undefined && key.validUntil === undefined)) return key;
      return at !== undefined && insideKeyWindow(key, at) ? key : undefined;
    };
  }

  /**
   * Resolve a pin before applying its validity window. A blocked key never resolves.
   */
  resolverAnyTime(role: KeyRole, algs?: readonly KeyAlg[]): (kid: string) => PinnedKey | undefined {
    return (kid) => {
      const key = this.byKid.get(kid);
      if (!key || key.role !== role || needsAcceptance(key) || this.keyBlocked(kid))
        return undefined;
      if (algs && !algs.includes(key.alg)) return undefined;
      return key;
    };
  }

  /** CORE-K-3: whether this key was reported lost or stolen. */
  keyBlocked(kid: string): boolean {
    return this.data.blockedKeys?.some((blocked) => blocked.kid === kid) ?? false;
  }

  /**
   * ID-4: whether a pinned key may verify at the local receipt time `at`: unblocked and inside
   * its stated window (start inclusive, end exclusive). A key with no window has no stated
   * lifetime and is valid at any instant.
   */
  keyValidAt(kid: string, at: string): boolean {
    const key = this.byKid.get(kid);
    return key !== undefined && !this.keyBlocked(kid) && insideKeyWindow(key, at);
  }

  recordKeyAllowed(kid: string, claimType: string | undefined, at: string): boolean {
    const scope = this.recordScopes.get(kid);
    if (!scope) return true;
    return (
      !!claimType &&
      Date.parse(scope.validFrom) <= Date.parse(at) &&
      Date.parse(at) < Date.parse(scope.validUntil) &&
      scope.claimTypes.some((t) =>
        t.endsWith(".*") ? claimType.startsWith(t.slice(0, -1)) : claimType === t,
      )
    );
  }

  keysFor(subject: Iri, role: KeyRole, at = new Date().toISOString()): PinnedKey[] {
    const resolve = this.resolver(role, undefined, at);
    return this.data.keys.filter((key) => key.subject === subject && resolve(key.kid));
  }

  actorEndpoints(actor: Iri, at = new Date().toISOString()): readonly string[] {
    return this.keysFor(actor, "actor", at).flatMap((k) => k.endpoints ?? []);
  }

  private sourceRulesFor(claimType: string) {
    return this.data.sourceAuthority.filter(({ claimTypes }) =>
      claimTypes.some((t) =>
        t.endsWith(".*") ? claimType.startsWith(t.slice(0, -1)) : t === claimType,
      ),
    );
  }

  /** Every source that a rule of this store names for a kind of claim. */
  sourcesNamedFor(claimType: string): Iri[] {
    return [...new Set(this.sourceRulesFor(claimType).map(({ source }) => source))];
  }

  /** A scoped entry counts even when its subject or validity period excludes the claim. */
  hasSourceRule(input: { source: Iri; claimType: string }): boolean {
    return this.sourceRulesFor(input.claimType).some((rule) => rule.source === input.source);
  }

  /** Assess whether `source` is accepted for `claimType` about `subject` at `at` (A7). */
  assessSource(input: {
    evaluator: Iri;
    source: Iri;
    claimType: string;
    subject?: Iri;
    at: string;
  }): SourceAuthorityAssessment {
    return assessSourceRules(this.data.sourceAuthority, input);
  }
}

/** Assess whether `source` is accepted for `claimType` about `subject` at `at` (A7). */
export function assessSourceRules(
  rules: readonly SourceAuthorityRule[],
  input: {
    evaluator: Iri;
    source: Iri;
    claimType: string;
    subject?: Iri;
    at: string;
  },
): SourceAuthorityAssessment {
  const at = Date.parse(input.at);
  const candidates = rules.filter((r) => r.source === input.source);
  const base = {
    type: "source-authority" as const,
    evaluator: input.evaluator,
    source: input.source,
    claimType: input.claimType,
    ...(input.subject ? { subject: input.subject } : {}),
    at: input.at,
  };
  if (!isIsoInstant(input.at) || !Number.isFinite(at)) {
    return { ...base, outcome: "unresolved", reason: "evaluation time is not a valid instant" };
  }
  if (candidates.length === 0) {
    return { ...base, outcome: "not-accepted", reason: "no rule recognises this source" };
  }
  for (const rule of candidates) {
    const typeOk = rule.claimTypes.some((t) =>
      t.endsWith(".*") ? input.claimType.startsWith(t.slice(0, -1)) : t === input.claimType,
    );
    if (!typeOk) continue;
    if (rule.subjects !== "any") {
      if (!input.subject) {
        return {
          ...base,
          rule: { id: rule.id, version: rule.version },
          outcome: "unresolved",
          reason: "rule is subject-scoped but the claim names no subject",
        };
      }
      if (!rule.subjects.includes(input.subject)) continue;
    }
    // Fail closed on any date that does not parse (load() already rejects these; this
    // guards stores built another way). validFrom is inclusive, validUntil exclusive.
    const from =
      rule.validFrom === undefined ? Number.NEGATIVE_INFINITY : Date.parse(rule.validFrom);
    const until =
      rule.validUntil === undefined ? Number.POSITIVE_INFINITY : Date.parse(rule.validUntil);
    if (Number.isNaN(from) || Number.isNaN(until)) {
      return {
        ...base,
        rule: { id: rule.id, version: rule.version },
        outcome: "unresolved",
        reason: "rule validity dates are malformed",
      };
    }
    if (at < from || at >= until) continue;
    return { ...base, rule: { id: rule.id, version: rule.version }, outcome: "accepted" };
  }
  return {
    ...base,
    outcome: "not-accepted",
    reason: "source is recognised, but not for this claim type/subject/period",
  };
}
