// AUTHORED-BY Claude Opus 5.5
import { SecureStoreError, type SecureStoreErrorCode } from "./errors.js";
import type { SecureStore } from "./secure-store.js";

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

/** Structurally `@jeswr/pod-auth`'s `RefreshTokenReadOptions`. */
export interface RefreshTokenReadOptions {
  /** pod-auth's restore cancellation: on abort the read is abandoned and its prompt dismissed. */
  signal?: AbortSignal;
}

/** Structurally `@jeswr/pod-auth`'s `RefreshTokenStore`; pass it as `refreshTokens`. */
export interface RefreshTokenStore {
  get(grant: RefreshTokenGrant, options?: RefreshTokenReadOptions): Promise<string | null>;
  set(grant: RefreshTokenGrant, token: string): Promise<void>;
  delete(grant: RefreshTokenGrant): Promise<void>;
  /** Whether a `get` failure is a declined unlock ({@link isUnlockRefused}), so asking again can work. */
  refused?(error: unknown): boolean;
}

/**
 * The suite's refresh-token store: pod-auth's seam plus {@link NativeRefreshTokenStore.regate}
 * for a changed unlock preference (sst-72th).
 */
export interface NativeRefreshTokenStore extends RefreshTokenStore {
  /**
   * Decide the gating policy again (after the unlock preference changed) and rewrite every token
   * this instance holds in memory under it, so protection starts now rather than at the next
   * cold start's rotation. It never reads, so it never prompts; tokens this run has not read
   * (locked or never needed) keep their mode until they are next written. Every held token is
   * attempted; the first failure rejects afterwards (a `stale` one also drops its memory copy).
   */
  regate(): Promise<void>;
}

export interface RefreshTokenStoreOptions {
  /** Whether the user turned on unlock. Gating also needs `status().userPresence`. */
  unlock(): boolean | Promise<boolean>;
}

/** The cleared-for-unlock codes: the user stays signed out and may unlock later (MOB-P4 S12). */
const UNLOCK_CODES: ReadonlySet<string> = new Set(["cancelled", "background", "lockout"]);

/** A refused unlock's code: the user stays signed out and may unlock later (MOB-P4 S12). */
export type UnlockRefusal = "cancelled" | "background" | "lockout";

/**
 * The secure-store code of a failure, or of the failure it wraps (pod-auth wraps storage errors),
 * looking at most three errors deep; undefined for anything else.
 */
export function secureStoreFailure(error: unknown): SecureStoreErrorCode | undefined {
  for (let current = error, depth = 0; depth < 3; depth++) {
    if (current instanceof SecureStoreError) return current.code;
    if (!(current instanceof Error)) return undefined;
    current = current.cause;
  }
  return undefined;
}

/**
 * The refused-unlock code of a failure (or of the failure it wraps, as pod-auth's storage errors
 * do): `cancelled`, `background` or `lockout`, else undefined. `lockout` means the platform
 * stopped offering biometrics after too many attempts: tell the user to unlock the device itself.
 */
export function unlockRefusal(error: unknown): UnlockRefusal | undefined {
  const code = secureStoreFailure(error);
  return code !== undefined && UNLOCK_CODES.has(code) ? (code as UnlockRefusal) : undefined;
}

/**
 * Whether a failure (or the failure it wraps, as pod-auth's storage errors do) is a refused
 * unlock: `cancelled`, `background` or `lockout`. Offer Unlock; never sign the user out for it.
 */
export function isUnlockRefused(error: unknown): boolean {
  return unlockRefusal(error) !== undefined;
}

const GRANT = /^[0-9a-f]{64}$/;

/**
 * The secure-store key of one grant's refresh token: `pod-auth:refresh:` plus the lowercase hex
 * SHA-256 of `JSON.stringify([issuer, webId, clientId, grant])`, without URL normalisation.
 *
 * A deliberate deviation from S12's literal per-account key (`refreshTokenKey`): with one key per
 * grant a write never has to read (and so unlock) other grants' tokens, deleting a grant never
 * touches its siblings, and no value grows with reauthorizations. Two accounts still never share
 * a key, because the account identity is inside the hash.
 */
export async function refreshTokenGrantKey(grant: RefreshTokenGrant): Promise<string> {
  if (typeof grant !== "object" || grant === null || !GRANT.test(String(grant.grant)))
    throw new SecureStoreError("invalid");
  // JSON.stringify writes undefined, null and functions all as null: never let two incomplete
  // identities share a key.
  for (const field of ["issuer", "webId", "clientId"] as const) {
    if (typeof grant[field] !== "string" || grant[field] === "")
      throw new TypeError(`refreshTokenGrantKey: ${field} must be a non-empty string`);
  }
  const bytes = new TextEncoder().encode(
    JSON.stringify([grant.issuer, grant.webId, grant.clientId, grant.grant]),
  );
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  const hex = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
  return `pod-auth:refresh:${hex}`;
}

interface Entry {
  version: number;
  token: string | null;
}

/**
 * pod-auth's refresh-token seam over the `SuiteSecureStore` (MOB-P4 S12). Each grant's refresh
 * token is the whole value of its own key ({@link refreshTokenGrantKey}). Only refresh tokens are
 * stored.
 *
 * - S3 versions are threaded here: the version from the last `get` or `set` of a key is kept in
 *   memory with its token, so a cold start prompts once per grant read and a rotation writes
 *   without a prompt. A `stale` write drops the memory copy and rejects.
 * - A write never reads first unless this instance has never seen the key, and then the read is
 *   of the grant's own key, which holds no value for a new grant (no prompt). pod-auth only
 *   writes a grant it read or created.
 * - `delete` removes the grant's key without reading it, and a grant it deleted can never be
 *   written again by this instance, so a refresh in flight at sign-out cannot bring it back.
 * - The gating policy (`status().userPresence && unlock()`) is decided once per instance, on the
 *   first `get` or `set`, and reused; a failed decision is retried on the next call. A rotation
 *   therefore makes no extra bridge call after the issuer has already rotated the token.
 *   `regate()` decides it again and rewrites the tokens held in memory under it.
 * - Operations on one key run one at a time. Errors are `SecureStoreError`s; none deletes data.
 * - `get`'s `options.signal` (pod-auth passes its restore's) abandons the read when it aborts: a
 *   read still waiting behind another for its key rejects `cancelled` and never reaches native
 *   code; one already asking to unlock dismisses that prompt (`SecureStore.get`'s signal) and
 *   rejects `cancelled`. Nothing is wiped or remembered for an abandoned read: the stored token
 *   stays, and the next read asks again.
 */
export function createRefreshTokenStore(
  store: SecureStore,
  options: RefreshTokenStoreOptions,
): NativeRefreshTokenStore {
  const entries = new Map<string, Entry>();
  const retired = new Set<string>();
  const queues = new Map<string, Promise<void>>();
  let gating: Promise<boolean> | undefined;

  const policy = () => {
    gating ??= (async () =>
      (await store.status()).userPresence && (await options.unlock()) === true)();
    gating.catch(() => {
      gating = undefined;
    });
    return gating;
  };
  const serial = <T>(key: string, work: () => Promise<T>): Promise<T> => {
    const run = (queues.get(key) ?? Promise.resolve()).then(work);
    // One settled tail per grant key: the map stays as small as the number of grants seen.
    queues.set(
      key,
      run.then(
        () => {},
        () => {},
      ),
    );
    return run;
  };
  const write = async (key: string, token: string, userPresence: boolean, version: number) => {
    try {
      const result = await store.set(key, token, { userPresence, version });
      entries.set(key, { version: result.version, token });
    } catch (error) {
      if (error instanceof SecureStoreError && error.code === "stale") entries.delete(key);
      throw error;
    }
  };
  const load = async (key: string, signal?: AbortSignal): Promise<Entry> => {
    const known = entries.get(key);
    if (known !== undefined) return known;
    const { value, version } = await store.get(key, signal);
    // Anything but a non-empty token reads as none (S8: native values are never trusted).
    const entry = { version, token: value === "" ? null : value };
    entries.set(key, entry);
    return entry;
  };

  return {
    refused: isUnlockRefused,

    async get(grant, options) {
      const signal = options?.signal;
      const key = await refreshTokenGrantKey(grant);
      if (signal?.aborted) throw new SecureStoreError("cancelled");
      // Decide the gating policy before any refresh can need it.
      void policy().catch(() => {});
      const read = serial(key, async () => {
        // Abandoned while it waited for its turn: never prompt for it.
        if (signal?.aborted) throw new SecureStoreError("cancelled");
        return (await load(key, signal)).token;
      });
      if (!signal) return await read;
      // Stop waiting at once on abort, also while queued behind another read of this key. The
      // queued work then sees the abort and makes no native call; it never cancels another
      // read's prompt.
      let stop!: () => void;
      const aborted = new Promise<never>((_resolve, reject) => {
        stop = () => reject(new SecureStoreError("cancelled"));
        signal.addEventListener("abort", stop, { once: true });
      });
      try {
        return await Promise.race([read, aborted]);
      } finally {
        signal.removeEventListener("abort", stop);
        // The abandoned read settles on its own; its outcome is nobody's to observe now.
        read.catch(() => undefined);
      }
    },

    async set(grant, token) {
      const key = await refreshTokenGrantKey(grant);
      if (typeof token !== "string" || token.length === 0) throw new SecureStoreError("invalid");
      await serial(key, async () => {
        if (retired.has(key)) throw new SecureStoreError("stale");
        const userPresence = await policy();
        const entry = await load(key);
        await write(key, token, userPresence, entry.version);
      });
    },

    async regate() {
      gating = undefined;
      const userPresence = await policy();
      const results = await Promise.allSettled(
        [...entries.keys()].map((key) =>
          serial(key, async () => {
            // Read under the key's queue: a write or delete before this turn wins.
            const entry = entries.get(key);
            if (entry?.token == null || retired.has(key)) return;
            await write(key, entry.token, userPresence, entry.version);
          }),
        ),
      );
      const failed = results.find((result) => result.status === "rejected");
      if (failed) throw failed.reason;
    },

    async delete(grant) {
      const key = await refreshTokenGrantKey(grant);
      await serial(key, async () => {
        retired.add(key);
        entries.delete(key);
        await store.delete(key);
      });
    },
  };
}
