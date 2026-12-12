// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import {
  type ClientCredentialsToken,
  contextKey,
  importServerDpopKey,
  type Stamped,
} from "@jeswr/reactive-authentication";
import { StorageFailure } from "./kv.js";
import type { KvStore } from "./types.js";

/**
 * The protocol engine renews a client-credentials token this long before it expires. A stored
 * token with less than this left is not restored: the engine would replace it at once.
 */
export const SESSION_EXPIRY_MARGIN_MS = 30_000;
/** A token that claims to live longer than this is neither stored nor restored. */
export const MAX_SESSION_LIFETIME_MS = 24 * 60 * 60 * 1000;
/** How long one session store call may take before it is abandoned and reported as failed. */
export const SESSION_STORE_TIMEOUT_MS = 5_000;

/**
 * A shorter client secret is not used to seal a record: the record would let its holder find the
 * secret by guessing offline. Issuer-generated secrets are far longer.
 */
export const MIN_SEALING_SECRET_LENGTH = 16;

/** Longer values are not access tokens this package would send in a header. */
const MAX_ACCESS_TOKEN_LENGTH = 16 * 1024;
/** RFC 6750 `b64token`: the only form an `Authorization` credential may take. */
const ACCESS_TOKEN = /^[A-Za-z0-9._~+/-]+=*$/;
const MAX_SEALED_LENGTH = 64 * 1024;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

/** The private ES256 JWK members that are stored; nothing else from a JWK is written or read. */
interface StoredDpopKey {
  kty: "EC";
  crv: "P-256";
  x: string;
  y: string;
  d: string;
}

/** What is encrypted inside a record. */
export interface AgentSessionSecrets {
  accessToken: string;
  /** Milliseconds since the epoch. Tokens without an expiry are never stored. */
  expiresAt: number;
  dpopKey: StoredDpopKey;
}

/**
 * What a session store holds for one client-credentials agent. `issuer` and `clientId` are
 * compared with the agent's options on restore. The token, its expiry and the private DPoP key are
 * in `sealed`: AES-256-GCM under a key derived from the client secret, with the other members as
 * authenticated data. The client secret itself is never stored. A record that someone without the
 * secret wrote or changed does not open, so it cannot plant a session; the identity and the
 * credential boundary always come from the options, never from this record.
 */
export interface AgentSessionRecord {
  version: 2;
  kind: "client-credentials";
  issuer: string;
  clientId: string;
  /** 96-bit nonce, base64url; new for every write. */
  iv: string;
  /** Ciphertext and tag, base64url. */
  sealed: string;
}

interface SessionStoreOptions {
  store: KvStore;
  clock: () => number;
  /** Told the store's own error on every store failure; its own exceptions are ignored. */
  onError?: ((error: unknown) => void) | undefined;
  /** Defaults to {@link SESSION_STORE_TIMEOUT_MS}. */
  storeTimeoutMs?: number;
}

export interface AgentSessionOptions extends SessionStoreOptions {
  issuer: string;
  clientId: string;
  /** Used only to derive the sealing key; never written anywhere. */
  clientSecret: string;
}

type EngineStore = KvStore<Stamped<ClientCredentialsToken>> & { clear(): Promise<void> };

const encoder = new TextEncoder();
const toBase64Url = (bytes: Uint8Array) =>
  btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
const fromBase64Url = (text: string) =>
  Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));

const storedKey = (jwk: Record<string, unknown>): StoredDpopKey | null =>
  jwk.kty === "EC" &&
  jwk.crv === "P-256" &&
  typeof jwk.x === "string" &&
  typeof jwk.y === "string" &&
  typeof jwk.d === "string"
    ? { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y, d: jwk.d }
    : null;

/** Accept only complete, well-formed secrets; copy just the known members. */
export function parseAgentSessionSecrets(raw: unknown): AgentSessionSecrets | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { accessToken, expiresAt, dpopKey } = raw as Record<string, unknown>;
  if (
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
  return key && { accessToken, expiresAt, dpopKey: key };
}

/**
 * Seals and opens records for one issuer, client and client secret. The key is HKDF-SHA-256 of
 * the secret with a fixed salt and the issuer and client as info, so a record opens only for the
 * agent configuration that wrote it.
 */
export function agentSessionSeal(options: {
  issuer: string;
  clientId: string;
  clientSecret: string;
}) {
  const { issuer, clientId } = options;
  const binding = JSON.stringify(["client-credentials", issuer, clientId]);
  const additionalData = encoder.encode(`pod-auth agent session record v2 ${binding}`);
  let derived: Promise<CryptoKey> | undefined;
  const key = () => {
    derived ??= (async () =>
      await crypto.subtle.deriveKey(
        {
          name: "HKDF",
          hash: "SHA-256",
          salt: encoder.encode("pod-auth agent session sealing key v2"),
          info: encoder.encode(binding),
        },
        await crypto.subtle.importKey("raw", encoder.encode(options.clientSecret), "HKDF", false, [
          "deriveKey",
        ]),
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"],
      ))();
    return derived;
  };
  return {
    seal: async (secrets: AgentSessionSecrets): Promise<AgentSessionRecord> => {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const sealed = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv, additionalData },
        await key(),
        encoder.encode(JSON.stringify(secrets)),
      );
      return {
        version: 2,
        kind: "client-credentials",
        issuer,
        clientId,
        iv: toBase64Url(iv),
        sealed: toBase64Url(new Uint8Array(sealed)),
      };
    },
    /** The secrets of a record this configuration sealed, or null for anything else. */
    open: async (raw: unknown): Promise<AgentSessionSecrets | null> => {
      if (typeof raw !== "object" || raw === null) return null;
      const record = raw as Record<string, unknown>;
      const { iv, sealed } = record;
      if (
        record.version !== 2 ||
        record.kind !== "client-credentials" ||
        record.issuer !== issuer ||
        record.clientId !== clientId ||
        typeof iv !== "string" ||
        iv.length !== 16 ||
        !BASE64URL.test(iv) ||
        typeof sealed !== "string" ||
        sealed.length > MAX_SEALED_LENGTH ||
        !BASE64URL.test(sealed)
      )
        return null;
      try {
        const opened = await crypto.subtle.decrypt(
          { name: "AES-GCM", iv: fromBase64Url(iv), additionalData },
          await key(),
          fromBase64Url(sealed),
        );
        return parseAgentSessionSecrets(JSON.parse(new TextDecoder().decode(opened)));
      } catch {
        // Wrong secret, a changed record or one that was never sealed. The error is not surfaced.
        return null;
      }
    },
  };
}

/**
 * A store whose calls reject when they take too long, so a stalled store cannot stall a login,
 * and whose calls reach the underlying store strictly one after another, in the order issued.
 * A call the caller stopped waiting for still runs to its end and later calls wait behind it:
 * a write that is slow to land can therefore never land after a removal issued later, which is
 * what keeps a logout from being undone by the write of the session it ends.
 */
function agentRecords(options: SessionStoreOptions, recordKey: Promise<string>) {
  const { store, storeTimeoutMs: timeoutMs = SESSION_STORE_TIMEOUT_MS } = options;
  let last: Promise<unknown> = Promise.resolve();
  const bounded = <T>(operation: () => Promise<T>) =>
    new Promise<T>((resolve, reject) => {
      // The bound covers the wait behind earlier calls as well as the call itself.
      const timer = setTimeout(() => reject(new Error("Session store timed out")), timeoutMs);
      const settled = last.then(operation);
      last = settled.catch(() => {});
      // A call that settles after the timeout is ignored: its result has nowhere to go.
      settled.then(resolve, reject).finally(() => clearTimeout(timer));
    });
  const report = (error: unknown) => {
    try {
      options.onError?.(error);
    } catch {
      /* Observers cannot interrupt credential policy. */
    }
  };
  const attempt = async (work: () => Promise<void>) => {
    try {
      await bounded(work);
      return undefined;
    } catch (error) {
      report(error);
      return new StorageFailure(error);
    }
  };
  const discard = (tombstone?: object) =>
    attempt(async () => {
      const key = await recordKey;
      try {
        await store.removeItem(key);
      } catch (error) {
        // Keep the fallback in the same queue position, ahead of any subsequent login.
        if (tombstone !== undefined) {
          try {
            await store.setItem(key, tombstone);
          } catch {
            // Report the original removal failure even when the store refuses both operations.
          }
        }
        throw error;
      }
    });
  return {
    report,
    discard,
    read: async () => {
      try {
        return await bounded(async () => await store.getItem(await recordKey));
      } catch (error) {
        report(error);
        throw error;
      }
    },
    // Take the queue position synchronously, before hashing, signing or sealing can yield.
    save: async (build: (key: string) => Promise<object>) => {
      await attempt(async () => {
        const key = await recordKey;
        let value: object;
        try {
          value = await build(key);
        } catch {
          throw new Error("Session record could not be sealed");
        }
        await store.setItem(key, value);
      });
    },
  };
}

/**
 * CID login has no grant or refresh token. Sign a short-lived acknowledgement of that login
 * with the caller's key. The domain and exact configuration are part of the signed bytes.
 * The live document must still authorize that same key on every restart.
 */
export function createCidSession(
  options: SessionStoreOptions,
  cid: {
    documentUrl: string;
    keyId: string;
    privateKey: CryptoKey;
  },
) {
  const key = contextKey("pod-auth-agent-session", ["cid", cid.documentUrl, cid.keyId]);
  const records = agentRecords(options, key);
  const algorithm = { name: "ECDSA", hash: "SHA-256" };
  const message = (binding: string, expiresAt: number) =>
    encoder.encode(JSON.stringify(["pod-auth CID login v1", binding, expiresAt]));
  const usable = (expiresAt: number) => {
    const left = expiresAt - options.clock();
    return left > 0 && left <= MAX_SESSION_LIFETIME_MS;
  };
  return {
    save: () => {
      const expiresAt = options.clock() + MAX_SESSION_LIFETIME_MS;
      return records.save(async (binding) => {
        const signed = await crypto.subtle.sign(
          algorithm,
          cid.privateKey,
          message(binding, expiresAt),
        );
        return {
          version: 1,
          kind: "cid",
          expiresAt,
          signature: toBase64Url(new Uint8Array(signed)),
        };
      });
    },
    restore: async (resolve: () => Promise<CryptoKey>, signal: AbortSignal) => {
      const raw = await records.read();
      signal.throwIfAborted();
      if (raw === null) return false;
      const { version, kind, expiresAt, signature } = raw as Record<string, unknown>;
      if (
        version === 1 &&
        kind === "cid" &&
        typeof expiresAt === "number" &&
        usable(expiresAt) &&
        typeof signature === "string" &&
        // A raw ES256 signature is 64 bytes, with two significant bits in its last digit.
        /^[A-Za-z0-9_-]{85}[AQgw]$/.test(signature)
      ) {
        try {
          const publicKey = await resolve();
          const valid = await crypto.subtle.verify(
            algorithm,
            publicKey,
            fromBase64Url(signature),
            message(await key, expiresAt),
          );
          signal.throwIfAborted();
          if (valid && usable(expiresAt)) return true;
        } catch {
          signal.throwIfAborted();
          // A resolution or key failure may be transient. No new login and no deletion.
          return false;
        }
      }
      // Verification may have raced a fresh login in another process. Never delete
      // its record on the strength of an older read. The next save replaces this slot.
      return false;
    },
    logout: async (logout: () => Promise<void>) => {
      await logout();
      const failure = await records.discard({ version: 1, kind: "cid-logout" });
      if (failure !== undefined) throw failure.cause;
    },
  };
}

/**
 * Durable client-credentials session for a Node agent that was given a session store.
 *
 * The engine keeps using its own fenced token cache; this supplies that cache and mirrors it to
 * the caller's store. Only this module ever sees the private JWK: it is exported once when a key
 * is generated, the engine receives a non-extractable import, and this module's copy is dropped
 * as soon as the token it belongs to has been written (or could not be).
 */
export function createAgentSession(options: AgentSessionOptions) {
  const { issuer, clientId, clock } = options;
  const seal = agentSessionSeal(options);
  const sealable = options.clientSecret.length >= MIN_SEALING_SECRET_LENGTH;
  // Two agents sharing a store never collide: the key is a hash of the issuer and client.
  const recordKey = contextKey("pod-auth-agent-session", ["client-credentials", issuer, clientId]);
  const { read, save, discard, report } = agentRecords(options, recordKey);
  const tokens = new Map<string, Stamped<ClientCredentialsToken>>();
  const generated = new WeakMap<CryptoKeyPair, StoredDpopKey>();
  let logoutFailure: StorageFailure | undefined;
  const pendingLogoutFailure = () => logoutFailure;
  /** Restorable now: past neither the engine's renewal margin nor the longest lifetime accepted. */
  const usable = (expiresAt: number) => {
    const left = expiresAt - clock();
    return left > SESSION_EXPIRY_MARGIN_MS && left <= MAX_SESSION_LIFETIME_MS;
  };

  const tokenStore: EngineStore = {
    getItem: async (key) => tokens.get(key) ?? null,
    setItem: async (key, stamped) => {
      tokens.set(key, stamped);
      const token = stamped.value;
      const dpopKey = generated.get(token.dpopKey);
      generated.delete(token.dpopKey);
      // A token with no expiry, or an implausible one, cannot be checked on restore: memory only.
      if (dpopKey === undefined || token.expiresAt === undefined || !usable(token.expiresAt))
        return;
      const secrets = { accessToken: token.accessToken, expiresAt: token.expiresAt, dpopKey };
      // Nor is a token stored that a restore would refuse (too long, or not a `b64token`).
      if (parseAgentSessionSecrets(secrets) === null) {
        report(new Error("Access token cannot be stored"));
        return;
      }
      if (!sealable) {
        report(new Error("The client secret is too short to seal a stored session"));
        return;
      }
      await save(() => seal.seal(secrets));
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
     * The stored token and its key, or null. A record that does not open with this client secret
     * (planted, changed, for another issuer or client, or malformed), is too close to expiry,
     * claims too long a life, or whose key does not import is deleted. A failing store read
     * rejects with the store's own error.
     */
    load: async (signal?: AbortSignal): Promise<ClientCredentialsToken | null> => {
      // Nothing was stored under such a secret, and a record must not become a way to guess it.
      if (!sealable) return null;
      const raw = await read();
      signal?.throwIfAborted();
      if (raw === null) return null;
      const secrets = await seal.open(raw);
      signal?.throwIfAborted();
      if (secrets === null || !usable(secrets.expiresAt)) {
        await discard();
        return null;
      }
      try {
        const { keys } = await importServerDpopKey(secrets.dpopKey);
        return { accessToken: secrets.accessToken, expiresAt: secrets.expiresAt, dpopKey: keys };
      } catch {
        signal?.throwIfAborted();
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
