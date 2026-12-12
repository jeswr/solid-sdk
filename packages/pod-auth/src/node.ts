// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { createAgentAuth, restoreAgentAuth } from "./agent.js";
import { secureUrl, validateCid } from "./options.js";
import type { AgentConfiguration } from "./providers.js";
import type { CidSubject, KvStore, PodAuth } from "./types.js";

/** Static credential roots for a Node agent. */
export interface AgentOptions {
  boundary: string[];
  /** Trusted pristine transport; captured without changing global fetch. */
  fetch?: typeof fetch;
  allowInsecureLoopback?: boolean;
  clock?: () => number;
}

export interface ClientCredentialsOptions extends AgentOptions {
  issuer: string;
  clientId: string;
  clientSecret: string;
  /**
   * Opt in to keeping the session across processes. The store receives, under a key derived from
   * the issuer and client identifier, the access token, its expiry and the private DPoP key,
   * sealed with a key derived from the client secret; it never receives the secret. A record
   * someone else wrote or changed does not open, but a writer can delete a record or put back an
   * earlier one, and whoever has the record and the secret can use the token until it expires
   * (`logout()` deletes the record; it cannot revoke the token). Protect the store against
   * writers as well as readers (`fileSessionStore` does on POSIX, in a private directory).
   * Without it, tokens and the non-extractable DPoP key stay in memory, as before.
   */
  sessionStore?: KvStore;
  /**
   * Called with the store's own error whenever the session store fails, including a call that
   * has not settled after five seconds. A failed write or removal never fails a login or a
   * request; the session is then simply not restorable.
   */
  onSessionStoreError?: (error: unknown) => void;
}

export interface CidAgentOptions extends AgentOptions, CidSubject {
  privateKey: CryptoKey;
  /** Opt in to a signed, 24-hour login record. The signing key and Bearer tokens stay out of the store. */
  sessionStore?: KvStore;
  /** Reports storage failures, including abandoned calls, as for client credentials. */
  onSessionStoreError?: (error: unknown) => void;
}

function policy(options: ClientCredentialsOptions | CidAgentOptions) {
  if (!Array.isArray(options.boundary) || options.boundary.length === 0)
    throw new TypeError("Agent boundary requires at least one root");
  if (options.fetch !== undefined && typeof options.fetch !== "function")
    throw new TypeError("fetch must be a function");
  if (options.clock !== undefined && typeof options.clock !== "function")
    throw new TypeError("clock must be a function");
  if (options.allowInsecureLoopback === true && process.env.NODE_ENV === "production")
    throw new TypeError("allowInsecureLoopback is for local development only");
  for (const root of options.boundary)
    secureUrl(root, options.allowInsecureLoopback === true, "boundary root");
  const store = options.sessionStore as Partial<KvStore> | null | undefined;
  if (
    store !== undefined &&
    (store === null ||
      typeof store.getItem !== "function" ||
      typeof store.setItem !== "function" ||
      typeof store.removeItem !== "function")
  )
    throw new TypeError("sessionStore must be a key-value store");
  if (
    options.onSessionStoreError !== undefined &&
    typeof options.onSessionStoreError !== "function"
  )
    throw new TypeError("onSessionStoreError must be a function");
  return {
    ...(options.sessionStore === undefined ? {} : { sessionStore: options.sessionStore }),
    ...(options.onSessionStoreError === undefined
      ? {}
      : { onSessionStoreError: options.onSessionStoreError }),
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    boundary: { roots: [...options.boundary], automatic: false },
    ...(options.allowInsecureLoopback === undefined
      ? {}
      : { allowInsecureLoopback: options.allowInsecureLoopback }),
    ...(options.clock === undefined ? {} : { clock: options.clock }),
  };
}

function clientCredentials(options: ClientCredentialsOptions) {
  const boundary = policy(options);
  const issuer = secureUrl(options.issuer, options.allowInsecureLoopback === true, "issuer");
  if (issuer.hash || issuer.search)
    throw new TypeError("issuer must not contain a query or fragment");
  if (
    typeof options.clientId !== "string" ||
    !options.clientId ||
    typeof options.clientSecret !== "string" ||
    !options.clientSecret
  )
    throw new TypeError("Client credentials require a clientId and clientSecret");
  const config: AgentConfiguration = {
    kind: "client-credentials",
    issuer: issuer.href,
    clientId: options.clientId,
    clientSecret: options.clientSecret,
  };
  return { policy: boundary, config };
}

/**
 * Establish a DPoP client-credentials session. Tokens and proof keys stay inside PodAuth; with a
 * `sessionStore` the new token and its DPoP key are also written there, replacing any stored session.
 */
export async function forClientCredentials(options: ClientCredentialsOptions): Promise<PodAuth> {
  const agent = clientCredentials(options);
  const auth = createAgentAuth(agent.policy, agent.config);
  await auth.login();
  return auth;
}

/**
 * Resume the session a previous `forClientCredentials` call left in `sessionStore`, without
 * contacting the token endpoint. Resolves null when the store holds no session for this issuer
 * and client, or holds one that does not open with this client secret, is malformed, has less
 * than 30 seconds or more than 24 hours left, or cannot be used (such records are deleted); it
 * never logs in on its own. A failing store read rejects. The credential boundary and identity
 * come from these options exactly as for a new login.
 */
export async function restoreClientCredentials(
  options: ClientCredentialsOptions & { signal?: AbortSignal },
): Promise<PodAuth | null> {
  const agent = clientCredentials(options);
  if (agent.policy.sessionStore === undefined)
    throw new TypeError("restoreClientCredentials requires a sessionStore");
  return await restoreAgentAuth(agent.policy, agent.config, options.signal);
}

function cidAgent(options: CidAgentOptions) {
  const boundary = policy(options);
  const cid = {
    documentUrl: options.documentUrl,
    keyId: options.keyId,
    privateKey: options.privateKey,
  };
  validateCid(cid);
  return { policy: boundary, config: { kind: "cid" as const, cid } };
}

/** Resolve an existing CID authentication method and establish its self-issued LWS identity. */
export async function forCid(options: CidAgentOptions): Promise<PodAuth> {
  const agent = cidAgent(options);
  const auth = createAgentAuth(agent.policy, agent.config);
  await auth.login();
  return auth;
}

/**
 * Verify a saved CID login against the live document and caller-owned signing key.
 * No usable record resolves null. A store read failure or cancellation rejects.
 * The first authenticated storage request obtains a fresh LWS token.
 */
export async function restoreCid(
  options: CidAgentOptions & { signal?: AbortSignal },
): Promise<PodAuth | null> {
  const agent = cidAgent(options);
  if (agent.policy.sessionStore === undefined)
    throw new TypeError("restoreCid requires a sessionStore");
  return await restoreAgentAuth(agent.policy, agent.config, options.signal);
}

// Split worker-safe OIDC protocol; encrypted persistence and CAS belong to the broker.
export {
  createServerOidcClient as createNodeOidcClient,
  exportServerDpopKey,
  importServerDpopKey,
  SERVER_MAX_REPLAY_BODY_BYTES,
  type ServerAuthorizationState,
  type ServerOidcClient,
} from "@jeswr/reactive-authentication";
export { storageDescriptionRoots } from "./boundary.js";
export { type FileSessionStoreOptions, fileSessionStore } from "./file-session-store.js";
export type { Identity, KvStore, PodAuth } from "./types.js";
