// AUTHORED-BY Claude Opus 5.5
import { SecureStoreError } from "./errors.js";
import { refreshTokenKey, type SecureStore } from "./secure-store.js";

/**
 * One pod-auth grant (structurally `@jeswr/pod-auth`'s `RefreshTokenGrant`): ADR-004's session
 * identity plus pod-auth's opaque, lowercase-hex SHA-256 grant tag.
 */
export interface RefreshTokenGrant {
  issuer: string;
  webId: string;
  clientId: string;
  grant: string;
}

/** Structurally `@jeswr/pod-auth`'s `RefreshTokenStore`; pass it as `refreshTokens`. */
export interface RefreshTokenStore {
  get(grant: RefreshTokenGrant): Promise<string | null>;
  set(grant: RefreshTokenGrant, token: string): Promise<void>;
  delete(grant: RefreshTokenGrant): Promise<void>;
}

export interface RefreshTokenStoreOptions {
  /** Whether the user turned on unlock. Gating also needs `status().userPresence`. */
  unlock(): boolean | Promise<boolean>;
}

/** The cleared-for-unlock codes: the user stays signed out and may unlock later (MOB-P4 S12). */
const UNLOCK_CODES: ReadonlySet<string> = new Set(["cancelled", "background", "lockout"]);

/**
 * Whether a failure (or the failure it wraps, as pod-auth's storage errors do) is a refused
 * unlock: `cancelled`, `background` or `lockout`. Offer Unlock; never sign the user out for it.
 */
export function isUnlockRefused(error: unknown): boolean {
  for (let current = error, depth = 0; depth < 3; depth++) {
    if (current instanceof SecureStoreError) return UNLOCK_CODES.has(current.code);
    if (!(current instanceof Error)) return false;
    current = current.cause;
  }
  return false;
}

const GRANT = /^[0-9a-f]{64}$/;
const FORMAT = 1;

interface Entry {
  version: number;
  tokens: ReadonlyMap<string, string>;
}

function checkGrant(grant: RefreshTokenGrant): void {
  if (typeof grant !== "object" || grant === null || !GRANT.test(String(grant.grant)))
    throw new SecureStoreError("invalid");
}

/** A value this adapter wrote; anything else reads as holding no tokens (S8: never trusted). */
function parse(value: string | null): Map<string, string> {
  const tokens = new Map<string, string>();
  if (value === null) return tokens;
  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return tokens;
    const { v, tokens: stored } = parsed as { v?: unknown; tokens?: unknown };
    if (v !== FORMAT || typeof stored !== "object" || stored === null || Array.isArray(stored))
      return tokens;
    for (const [grant, token] of Object.entries(stored)) {
      if (!GRANT.test(grant) || typeof token !== "string" || token.length === 0) return new Map();
      tokens.set(grant, token);
    }
  } catch {
    return new Map();
  }
  return tokens;
}

function serialize(tokens: ReadonlyMap<string, string>): string {
  return JSON.stringify({ v: FORMAT, tokens: Object.fromEntries(tokens) });
}

/**
 * pod-auth's refresh-token seam over the `SuiteSecureStore` (MOB-P4 S12). Each account's tokens
 * live under `refreshTokenKey({ issuer, webId, clientId })`, as one value mapping pod-auth's grant
 * tags to refresh tokens, so independent grants of one account never overwrite each other. Only
 * refresh tokens are stored.
 *
 * - S3 versions are threaded here: the version from the last `get` or `set` of a key is kept in
 *   memory with its tokens, so a cold start prompts once and every rotation writes without a
 *   prompt. A `stale` write drops the memory copy and rejects.
 * - A deleted grant can never be written again by this instance, so a refresh that was in flight
 *   when its account signed out cannot bring the token back.
 * - Writes are gated when `status().userPresence` is true and `options.unlock()` says the user
 *   turned unlock on.
 * - Deleting a grant whose key was never read, or whose rewrite fails, deletes the account's
 *   whole key rather than prompting or keeping the token.
 * - Operations on one key run one at a time. Errors are `SecureStoreError`s; none deletes data.
 */
export function createRefreshTokenStore(
  store: SecureStore,
  options: RefreshTokenStoreOptions,
): RefreshTokenStore {
  const entries = new Map<string, Entry>();
  const retired = new Set<string>();
  const queues = new Map<string, Promise<void>>();

  const serial = <T>(key: string, work: () => Promise<T>): Promise<T> => {
    const run = (queues.get(key) ?? Promise.resolve()).then(work);
    const settled = run.then(
      () => {},
      () => {},
    );
    // One settled tail per account key: the map stays as small as the number of accounts.
    queues.set(key, settled);
    return run;
  };
  const keyOf = async (grant: RefreshTokenGrant) => {
    checkGrant(grant);
    return await refreshTokenKey(grant);
  };
  const load = async (key: string): Promise<Entry> => {
    const known = entries.get(key);
    if (known !== undefined) return known;
    const { value, version } = await store.get(key);
    const entry = { version, tokens: parse(value) };
    entries.set(key, entry);
    return entry;
  };
  const write = async (key: string, entry: Entry, tokens: Map<string, string>) => {
    const userPresence = (await store.status()).userPresence && (await options.unlock()) === true;
    try {
      const { version } = await store.set(key, serialize(tokens), {
        userPresence,
        version: entry.version,
      });
      entries.set(key, { version, tokens });
    } catch (error) {
      if (error instanceof SecureStoreError && error.code === "stale") entries.delete(key);
      throw error;
    }
  };

  return {
    async get(grant) {
      const key = await keyOf(grant);
      return await serial(key, async () => (await load(key)).tokens.get(grant.grant) ?? null);
    },

    async set(grant, token) {
      const key = await keyOf(grant);
      if (typeof token !== "string" || token.length === 0) throw new SecureStoreError("invalid");
      await serial(key, async () => {
        if (retired.has(`${key} ${grant.grant}`)) throw new SecureStoreError("stale");
        const entry = await load(key);
        await write(key, entry, new Map(entry.tokens).set(grant.grant, token));
      });
    },

    async delete(grant) {
      const key = await keyOf(grant);
      await serial(key, async () => {
        retired.add(`${key} ${grant.grant}`);
        const entry = entries.get(key);
        const remaining = new Map(entry?.tokens);
        remaining.delete(grant.grant);
        if (entry !== undefined && remaining.size > 0) {
          try {
            return await write(key, entry, remaining);
          } catch {
            // The grant must go: past a failed rewrite, delete the account's whole key.
          }
        }
        entries.delete(key);
        await store.delete(key);
      });
    },
  };
}
