// AUTHORED-BY Claude Opus 5.6 (sst-ans.337)
/**
 * What a gate holds about trust, in separate parts (document 21, section 2). One old trust file
 * mixes three of them. Splitting it changes no answer: joined again, the parts give the same file.
 *
 * - `roots`: the starting points the principal accepts. An old file never gives one (TA-15).
 * - `policy`: blocks of keys and parties, and the rules on sources. They sit beside the roots.
 * - `localKeys`: keys the operator reviewed and pinned here.
 * - `evidence`: what is kept to check recorded items later. It decides nothing new (TA-7).
 *
 * The fifth part, the cache of what was looked up, is only ever in memory: no file can fill it.
 */
import type { Iri } from "../core/types.js";
import type {
  BlockedKey,
  PinnedKey,
  SourceAuthorityRule,
  TrustStoreData,
} from "../mechanisms/trust.js";
import { type OwnListEntry, ownListBlock } from "./resolver.js";
import type { AcceptedRoot, RootStoreData } from "./roots/entry.js";

export interface TrustPolicy {
  readonly blockedKeys?: readonly BlockedKey[];
  /** The principal's own list. Here only its blocks count (CORE-K-3). */
  readonly ownList: readonly OwnListEntry[];
  readonly sourceAuthority: readonly SourceAuthorityRule[];
  readonly controllers?: TrustStoreData["controllers"];
}

export interface HistoricalEvidence {
  readonly recordKeys?: TrustStoreData["recordKeys"];
  /** When this gate first received an item, by its digest (ID-5). */
  readonly receivedAt?: (digest: string) => string | undefined;
}

export interface TrustMaterial {
  readonly owner: Iri;
  readonly roots: readonly AcceptedRoot[];
  readonly policy: TrustPolicy;
  readonly localKeys: readonly PinnedKey[];
  readonly evidence: HistoricalEvidence;
}

/** A pin is a local key and nothing more, whatever its note says. */
export function splitTrust(
  { owner, keys, sourceAuthority, controllers, recordKeys, blockedKeys }: TrustStoreData,
  ownList: readonly OwnListEntry[] = [],
): TrustMaterial {
  return {
    owner,
    roots: [],
    policy: {
      ownList,
      sourceAuthority,
      ...(controllers && { controllers }),
      ...(blockedKeys && { blockedKeys }),
    },
    localKeys: keys,
    evidence: { ...(recordKeys && { recordKeys }) },
  };
}

/** The old trust file again. Roots and the own list have files of their own. */
export function joinTrust({ owner, policy, localKeys, evidence }: TrustMaterial): TrustStoreData {
  const { sourceAuthority, controllers, blockedKeys } = policy;
  const { recordKeys } = evidence;
  return {
    version: 1,
    owner,
    keys: localKeys,
    sourceAuthority,
    ...(controllers && { controllers }),
    ...(recordKeys && { recordKeys }),
    ...(blockedKeys && { blockedKeys }),
  };
}

/** Roots belong to one principal, so another's are refused (CORE-K-4, TA-1). */
export function withRoots(material: TrustMaterial, store: RootStoreData): TrustMaterial {
  if (store.principal !== material.owner)
    throw new Error("these trust roots belong to another principal");
  return { ...material, roots: store.roots };
}

/** The principal's block of one of these parties, or of this key. A block prevails everywhere. */
export function vetoOf(
  { ownList, blockedKeys }: TrustPolicy,
  { parties = [], kid }: { readonly parties?: readonly Iri[]; readonly kid?: string },
  at?: string,
): OwnListEntry | BlockedKey | undefined {
  for (const party of parties) {
    const entry = ownListBlock(ownList, party, at);
    if (entry) return entry;
  }
  return kid === undefined ? undefined : blockedKeys?.find((blocked) => blocked.kid === kid);
}
