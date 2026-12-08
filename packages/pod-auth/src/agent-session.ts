// AUTHORED-BY Claude Fable 5.2
import {
  type ClientCredentialsToken,
  contextKey,
  importServerDpopKey,
  type Stamped,
} from "@jeswr/reactive-authentication";
import { protectStore, type StorageFailure } from "./kv.js";
import type { KvStore } from "./types.js";

/**
 * The protocol engine renews a client-credentials token this long before it expires. A stored
 * token with less than this left is not restored: the engine would replace it at once.
 */
export const SESSION_EXPIRY_MARGIN_MS = 30_000;

/** Longer values are not access tokens this package would send in a header. */
const MAX_ACCESS_TOKEN_LENGTH = 16 * 1024;
/** Visible ASCII only: anything else cannot be a header value and must never reach `Headers`. */
const ACCESS_TOKEN = /^[\x21-\x7e]+$/;

/** The private ES256 JWK members that are stored; nothing else from a JWK is written or read. */
interface StoredDpopKey {
  kty: "EC";
  crv: "P-256";
  x: string;
  y: string;
  d: string;
}

/**
 * What a session store holds for one client-credentials agent. It never contains the client
 * secret. `issuer` and `clientId` are compared with the agent's options on restore; the identity
 * and the credential boundary always come from the options, never from this record.
 */
export interface AgentSessionRecord {
  version: 1;
  kind: "client-credentials";
  issuer: string;
  clientId: string;
  accessToken: string;
  /** Milliseconds since the epoch. Tokens without an expiry are never stored. */
  expiresAt: number;
  dpopKey: StoredDpopKey;
}

export interface AgentSessionOptions {
  store: KvStore;
  issuer: string;
  clientId: string;
  clock: () => number;
  /** Told the store's own error on every store failure; its own exceptions are ignored. */
  onError?: ((error: unknown) => void) | undefined;
}

type EngineStore = KvStore<Stamped<ClientCredentialsToken>> & { clear(): Promise<void> };

const storedKey = (jwk: Record<string, unknown>): StoredDpopKey | null =>
  jwk.kty === "EC" &&
  jwk.crv === "P-256" &&
  typeof jwk.x === "string" &&
  typeof jwk.y === "string" &&
  typeof jwk.d === "string"
    ? { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y, d: jwk.d }
    : null;

/** Accept only a complete record for exactly this issuer and client; copy just the known members. */
export function parseAgentSessionRecord(
  raw: unknown,
  issuer: string,
  clientId: string,
): AgentSessionRecord | null {
  if (typeof raw !== "object" || raw === null) return null;
  const record = raw as Record<string, unknown>;
  const { accessToken, expiresAt, dpopKey } = record;
  if (
    record.version !== 1 ||
    record.kind !== "client-credentials" ||
    record.issuer !== issuer ||
    record.clientId !== clientId ||
    typeof accessToken !== "string" ||
    accessToken.length > MAX_ACCESS_TOKEN_LENGTH ||
    !ACCESS_TOKEN.test(accessToken) ||
    typeof expiresAt !== "number" ||
    !Number.isFinite(expiresAt) ||
    typeof dpopKey !== "object" ||
    dpopKey === null
  )
    return null;
  const key = storedKey(dpopKey as Record<string, unknown>);
  return (
    key && {
      version: 1,
      kind: "client-credentials",
      issuer,
      clientId,
      accessToken,
      expiresAt,
      dpopKey: key,
    }
  );
}

/**
 * Durable client-credentials session for a Node agent that was given a session store.
 *
 * The engine keeps using its own fenced token cache; this supplies that cache and mirrors it to
 * the caller's store. Only this module ever sees the private JWK: it is exported once when a key
 * is generated, the engine receives a non-extractable import, and the JWK is dropped as soon as
 * the token it belongs to has been written (or could not be).
 */
export function createAgentSession(options: AgentSessionOptions) {
  const { issuer, clientId, clock } = options;
  const store = protectStore(options.store);
  // Two agents sharing a store never collide: the key is a hash of the issuer and client.
  const recordKey = contextKey("pod-auth-agent-session", ["client-credentials", issuer, clientId]);
  const tokens = new Map<string, Stamped<ClientCredentialsToken>>();
  const generated = new WeakMap<CryptoKeyPair, StoredDpopKey>();
  let logoutFailure: StorageFailure | undefined;
  const pendingLogoutFailure = () => logoutFailure;
  /** As elsewhere in this package, callers see the store's own error, not the internal wrapper. */
  const unwrap = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch (failure) {
      throw (failure as StorageFailure).cause;
    }
  };

  /** Store failures never interrupt authentication; the failure is reported and returned. */
  const attempt = async (operation: () => Promise<void>): Promise<StorageFailure | undefined> => {
    try {
      await operation();
      return undefined;
    } catch (failure) {
      try {
        options.onError?.((failure as StorageFailure).cause);
      } catch {
        /* Observers cannot interrupt credential policy. */
      }
      return failure as StorageFailure;
    }
  };
  const discard = () => attempt(async () => await store.removeItem(await recordKey));

  const tokenStore: EngineStore = {
    getItem: async (key) => tokens.get(key) ?? null,
    setItem: async (key, stamped) => {
      tokens.set(key, stamped);
      const token = stamped.value;
      const dpopKey = generated.get(token.dpopKey);
      generated.delete(token.dpopKey);
      // A token with no expiry cannot be checked on restore, so it stays in memory.
      if (dpopKey === undefined || token.expiresAt === undefined) return;
      const record: AgentSessionRecord = {
        version: 1,
        kind: "client-credentials",
        issuer,
        clientId,
        accessToken: token.accessToken,
        expiresAt: token.expiresAt,
        dpopKey,
      };
      await attempt(async () => await store.setItem(await recordKey, record));
    },
    // The engine removes a token it found expired or that a server rejected.
    removeItem: async (key) => {
      tokens.delete(key);
      await discard();
    },
    // Logout: runs inside the engine's fence supersession, ordered against token commits.
    clear: async () => {
      tokens.clear();
      logoutFailure = await discard();
    },
  };

  return {
    tokenStore,
    /** An ES256 pair for the engine: generated extractable, exported once, used non-extractable. */
    generateDpopKey: async (): Promise<CryptoKeyPair> => {
      const exportable = await crypto.subtle.generateKey(
        { name: "ECDSA", namedCurve: "P-256" },
        true,
        ["sign", "verify"],
      );
      const jwk = storedKey(
        (await crypto.subtle.exportKey("jwk", exportable.privateKey)) as Record<string, unknown>,
      )!;
      const { keys } = await importServerDpopKey(jwk);
      generated.set(keys, jwk);
      return keys;
    },
    /**
     * The stored token and its key, or null. A record that is malformed, for another issuer or
     * client, too close to expiry or whose key does not import is deleted. A failing store read
     * rejects with the store's own error.
     */
    load: async (): Promise<ClientCredentialsToken | null> => {
      const raw = await unwrap(async () => await store.getItem(await recordKey));
      if (raw === null) return null;
      const record = parseAgentSessionRecord(raw, issuer, clientId);
      if (record === null || !(clock() < record.expiresAt - SESSION_EXPIRY_MARGIN_MS)) {
        await discard();
        return null;
      }
      try {
        const { keys } = await importServerDpopKey(record.dpopKey);
        return { accessToken: record.accessToken, expiresAt: record.expiresAt, dpopKey: keys };
      } catch {
        // The import error may describe key material; it is never surfaced.
        await discard();
        return null;
      }
    },
    /** Place a loaded token where the engine will find it, without writing the store again. */
    seed: (key: string, generation: number, value: ClientCredentialsToken) => {
      tokens.set(key, { generation, value });
    },
    /** Drop in-memory tokens only; the stored record is left as it is. */
    unseed: () => tokens.clear(),
    /** Run a logout and reject afterwards if the stored record could not be removed. */
    logout: async (logout: () => Promise<void>) => {
      logoutFailure = undefined;
      await logout();
      const failure = pendingLogoutFailure();
      if (failure !== undefined) throw failure.cause;
    },
  };
}

export type AgentSession = ReturnType<typeof createAgentSession>;
