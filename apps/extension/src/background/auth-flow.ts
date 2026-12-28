// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 4.8
// AUTHORED-BY Claude Opus 5.6
/**
 * The Solid-OIDC authorization-code + PKCE + DPoP login, adapted for the MV3 service
 * worker (no `window`): the interactive redirect is driven by
 * `chrome.identity.launchWebAuthFlow`, which opens the IdP in a managed window and
 * resolves with the `https://<extension-id>.chromiumapp.org/...` callback URL. The DPoP
 * proofs (token exchange + refresh) go through the shared core/dpop module so the proof
 * discipline matches the rest of the suite (RFC 9449).
 *
 * Login uses a PUBLISHED Solid-OIDC Client Identifier Document URL as the `client_id`
 * (so the consent screen shows a stable name and `token_endpoint_auth_method=none`
 * public-client behaviour is correct). Dynamic registration is used only when the trusted
 * clientIdMode setting is 'dcr'. A page may supply its OWN Client ID
 * Document via `window.solid.setClientId(...)` to identify itself to the pod.
 */

import * as jose from 'jose';
import { readBodyBounded } from '../shared/body-codec';
import {
  CLIENT_ID_SCOPE,
  isPublishedClientIdReachable,
  PUBLISHED_CLIENT_ID_URL,
} from './client-id';
import { authorizationCode } from './core/authorization-response';
import { boundedRequest, REQUEST_LIMIT_MS } from './core/bounded-request';
import { createDpopProof, dpopThumbprint, generateDpopKeyPair } from './core/dpop';
import { sameIssuer, verifyIdToken } from './core/id-token';
import { isLoopbackHost, isSecureUrl } from './core/origin-policy';
import { parseWebIdProfile, selectIssuer, type WebIdProfile } from './core/webid';
import { watchProviderWindow } from './provider-window';
import { loadClientIdMode, type StoredSession } from './session-store';
import {
  isBareSite,
  readPublicDocument,
  SignInError,
  signInUrl,
  verifyClaimedAccount,
} from './sign-in-address';

const SCOPE = CLIENT_ID_SCOPE;

// Bound the amount parsed as well as the time spent reading a provider or profile.
const REPLY_TOO_LARGE = 'The provider reply is too large.';
async function providerText(response: Response, timeout?: AbortSignal): Promise<string> {
  const bytes = await readBodyBounded(response.body, 1_000_000, REPLY_TOO_LARGE, timeout);
  return new TextDecoder().decode(bytes);
}

async function providerJson<T>(response: Response): Promise<T> {
  return JSON.parse(await providerText(response));
}

interface OidcConfig {
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  registration_endpoint?: string;
  issuer: string;
  authorization_response_iss_parameter_supported?: unknown;
}

/**
 * One sign-in, from the provider window to the ID token. It stays in memory with the call that
 * started it, so sign-ins that overlap can't read each other's values.
 */
interface SignIn {
  readonly config: OidcConfig;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly codeVerifier: string;
  readonly state: string;
  readonly nonce: string;
}

/** The `https:` everywhere / `http:` loopback-only transport guard (RFC 8252 §8.3). */
function assertSecureTransport(value: string): void {
  if (!isSecureUrl(value)) throw new Error(`Refusing to use insecure transport: ${value}`);
}

async function fetchOidcConfig(issuer: string): Promise<OidcConfig> {
  assertSecureTransport(issuer);
  const wellKnown = `${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`;
  const config = await boundedRequest(wellKnown, {}, async (response) => {
    if (!response.ok) {
      throw new Error(`Failed to fetch OIDC configuration (${response.status}) from ${wellKnown}`);
    }
    return providerJson<OidcConfig>(response);
  });
  // OIDC Discovery §4.3: the returned issuer must equal the requested one.
  if (!sameIssuer(String(config.issuer), issuer)) {
    throw new Error(`Issuer mismatch: requested ${issuer}, discovery returned ${config.issuer}`);
  }
  // The code and tokens go to these addresses, and the keys come from one of them.
  const local = isLoopbackHost(new URL(issuer).hostname);
  for (const endpoint of [
    config.authorization_endpoint,
    config.token_endpoint,
    config.jwks_uri,
    ...(config.registration_endpoint === undefined ? [] : [config.registration_endpoint]),
  ]) {
    assertSecureTransport(endpoint);
    if (!local && isLoopbackHost(new URL(endpoint).hostname))
      throw new Error(`Refusing a provider endpoint on this computer: ${endpoint}`);
  }
  return config;
}

async function fetchKeys(jwksUri: string): Promise<jose.JSONWebKeySet> {
  return boundedRequest(jwksUri, {}, async (response) => {
    if (!response.ok) throw new Error(`Failed to fetch the provider's keys (${response.status}).`);
    return providerJson<jose.JSONWebKeySet>(response);
  });
}

/** The fixed redirect URI this extension is registered with (chrome.identity). */
function getRedirectUri(): string {
  return chrome.identity.getRedirectURL();
}

async function fetchProfile(webId: string): Promise<string> {
  assertSecureTransport(webId);
  return boundedRequest(webId, { headers: { Accept: 'text/turtle' } }, (response) => {
    // The profile decides which provider is trusted, so a redirect may not weaken its transport.
    if (response.url) assertSecureTransport(response.url);
    if (!response.ok) {
      throw new Error(`Failed to fetch WebID profile (${response.status}) from ${webId}`);
    }
    return providerText(response);
  });
}

async function dynamicClientRegistration(
  registrationEndpoint: string,
  redirectUri: string,
): Promise<string> {
  assertSecureTransport(registrationEndpoint);
  const init = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      application_type: 'web',
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      scope: SCOPE,
      client_name: 'Solid Browser Extension',
    }),
  };
  return boundedRequest(registrationEndpoint, init, async (response) => {
    if (!response.ok) {
      throw new Error(`Dynamic client registration failed (${response.status})`);
    }
    return (await providerJson<{ client_id: string }>(response)).client_id;
  });
}

function randomB64Url(bytes: number): string {
  const array = new Uint8Array(bytes);
  crypto.getRandomValues(array);
  return jose.base64url.encode(array);
}

async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return jose.base64url.encode(new Uint8Array(digest));
}

/** What a sign-in starts from. Only an account's own profile gives a `webId` here. */
interface SignInTarget {
  readonly config: OidcConfig;
  readonly account?: { readonly webId: string; readonly profile: WebIdProfile };
}

type ChooseIssuer = (issuers: string[]) => Promise<string>;

async function accountTarget(
  webId: string,
  turtle: string,
  choose: ChooseIssuer,
): Promise<SignInTarget> {
  const profile = parseWebIdProfile(webId, turtle);
  const issuer = await selectIssuer(profile, webId, choose);
  return { config: await fetchOidcConfig(issuer), account: { webId, profile } };
}

/**
 * A person's own address: a site alone is tried as a provider first, anything longer as an
 * account first. Nothing is guessed beyond those two readings.
 */
async function addressTarget(address: string, choose: ChooseIssuer): Promise<SignInTarget> {
  const url = signInUrl(address);
  const provider = async (): Promise<SignInTarget> => {
    const issuer = new URL(url);
    issuer.hash = '';
    issuer.search = '';
    return { config: await fetchOidcConfig(issuer.href) };
  };
  const account = async (): Promise<SignInTarget> => {
    const { response, text } = await readPublicDocument(url.href, 'text/turtle');
    if (!response.ok) throw new Error(`No account at ${url.href}`);
    return accountTarget(url.href, text, choose);
  };
  for (const attempt of isBareSite(url) ? [provider, account] : [account, provider]) {
    try {
      return await attempt();
    } catch {
      // The other reading may still answer.
    }
  }
  throw new SignInError(
    'We couldn’t find a provider or an account at that address. Check it and try again.',
  );
}

export type InitiateLoginOptions = (
  | { readonly webId: string }
  | {
      /** What a person typed or chose: their provider or their own account address. */
      readonly address: string;
    }
) & {
  /** A Client Identifier Document URL to log in as (page-supplied or the extension's own). */
  readonly clientId?: string;
  /** Resolve a multi-issuer ambiguity (the user picks). Defaults to the first issuer. */
  readonly chooseIssuer?: (issuers: string[]) => Promise<string>;
  /** Stops the sign-in and closes the provider's window. */
  readonly signal?: AbortSignal;
  /** Runs with the id of the provider's window once it is open. */
  readonly onWindow?: (windowId: number) => void;
};

/**
 * Run the interactive authorization-code (DPoP) login for a WebID. The worker commits the
 * returned token set and key together in its ProfileStore, alongside display metadata.
 */
export async function initiateLogin(options: InitiateLoginOptions): Promise<{
  session: StoredSession;
  keyPair: CryptoKeyPair;
  name: string | null;
  photoUrl: string | null;
}> {
  const clientIdMode = await loadClientIdMode();
  const choose = options.chooseIssuer ?? (async (issuers) => issuers[0]);
  const { config, account } =
    'webId' in options
      ? await accountTarget(options.webId, await fetchProfile(options.webId), choose)
      : await addressTarget(options.address, choose);
  const redirectUri = getRedirectUri();

  // A page-declared document keeps precedence. Only the extension's trusted setting can
  // select DCR; document failure must never silently change the client's identity.
  let clientId = options.clientId || '';
  if (!clientId) {
    if (clientIdMode === 'document') {
      if (!(await isPublishedClientIdReachable(PUBLISHED_CLIENT_ID_URL))) {
        throw new SignInError('The published Client ID Document is unavailable or invalid.');
      }
      clientId = PUBLISHED_CLIENT_ID_URL;
    } else {
      if (!config.registration_endpoint) {
        throw new Error('clientIdMode=dcr but the issuer offers no dynamic registration endpoint.');
      }
      clientId = await dynamicClientRegistration(config.registration_endpoint, redirectUri);
    }
  }

  const signIn: SignIn = {
    config,
    clientId,
    redirectUri,
    codeVerifier: randomB64Url(32),
    state: randomB64Url(16),
    nonce: randomB64Url(16),
  };
  const code = authorizationCode(await openProvider(signIn, options), {
    issuer: config.issuer,
    state: signIn.state,
    sendsIssuer: config.authorization_response_iss_parameter_supported === true,
  });
  const credentials = await redeemCode(code, signIn, account?.webId, options.signal);
  if (options.signal?.aborted) throw new Error(CANCELLED);
  // The issuer of a requested account was read from that account's own profile. An account that
  // only the provider named has to be checked before the caller can store a session for it.
  const profile =
    account?.profile ?? (await verifyClaimedAccount(credentials.session.webId, config.issuer));
  if (credentials.session.expiresAt <= Date.now()) throw new Error(UNUSABLE_TOKEN);
  return { ...credentials, name: profile.name, photoUrl: profile.photoUrl };
}

const CANCELLED = 'Authorization was cancelled.';

/** Show the provider's own sign-in window and resolve with the address it answers at. */
async function openProvider(
  signIn: SignIn,
  { signal, onWindow }: Pick<InitiateLoginOptions, 'signal' | 'onWindow'>,
): Promise<string> {
  const authUrl = new URL(signIn.config.authorization_endpoint);
  authUrl.search = new URLSearchParams({
    response_type: 'code',
    client_id: signIn.clientId,
    redirect_uri: signIn.redirectUri,
    scope: SCOPE,
    state: signIn.state,
    nonce: signIn.nonce,
    code_challenge: await pkceChallenge(signIn.codeVerifier),
    code_challenge_method: 'S256',
    prompt: 'consent',
  }).toString();

  if (signal?.aborted) throw new Error(CANCELLED);
  const watch = watchProviderWindow(onWindow, authUrl.href);
  return new Promise<string>((resolve, reject) => {
    const cancel = () => {
      watch.close();
      reject(new Error(CANCELLED));
    };
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      chrome.identity.launchWebAuthFlow({ url: watch.url, interactive: true }, (url) => {
        watch.stop();
        signal?.removeEventListener('abort', cancel);
        if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
        else if (!url) reject(new Error(CANCELLED));
        else resolve(url);
      });
    } catch (error) {
      watch.stop();
      signal?.removeEventListener('abort', cancel);
      reject(error);
    }
  });
}

type TokenReply = {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  error?: unknown;
};
const UNUSABLE_TOKEN = 'The provider did not return a usable token.';

/** Count the request and body read against the lifetime, including on nonce retry. */
function tokenExpiry(tokens: TokenReply, requestedAt: number): number {
  const lifetime = tokens?.expires_in === undefined ? 600 : tokens.expires_in;
  if (!Number.isFinite(lifetime) || lifetime <= 0) return 0;
  const expiresAt = requestedAt + lifetime * 1000;
  if (
    !tokens ||
    tokens.error !== undefined ||
    typeof tokens.access_token !== 'string' ||
    !tokens.access_token.trim() ||
    (tokens.refresh_token !== undefined &&
      (typeof tokens.refresh_token !== 'string' || !tokens.refresh_token.trim())) ||
    !Number.isFinite(expiresAt) ||
    expiresAt <= Date.now()
  )
    return 0;
  return expiresAt;
}

/** Exchange the authorization code for a DPoP-bound token set, for `webId` if one was requested. */
async function redeemCode(
  code: string,
  { config, clientId, redirectUri, codeVerifier, nonce }: SignIn,
  webId: string | undefined,
  signal?: AbortSignal,
): Promise<{ session: StoredSession; keyPair: CryptoKeyPair }> {
  // Generate the keypair EARLY (needed to sign the token-exchange DPoP proof itself), but do
  // return it only after the exchange succeeds. The worker commits it with its token set;
  // a failed login never overwrites any existing profile's key.
  const keyPair = await generateDpopKeyPair();
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    client_id: clientId,
    code_verifier: codeVerifier,
  });
  const exchange = async (proofNonce?: string) => {
    const proof = await createDpopProof({
      keyPair,
      htm: 'POST',
      htu: config.token_endpoint,
      nonce: proofNonce,
    });
    if (signal?.aborted) throw new Error(CANCELLED);
    const requestedAt = Date.now();
    return boundedRequest(
      config.token_endpoint,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', DPoP: proof },
        body,
        redirect: 'error',
      },
      async (response) => {
        if (!response.ok) {
          const challenge = !proofNonce && (await requestedNonce(response));
          if (challenge) return { challenge };
          throw new Error(`Token exchange failed (${response.status}).`);
        }
        const tokens = await providerJson<TokenReply & { id_token: string }>(response);
        return { tokens, requestedAt };
      },
    );
  };
  const first = await exchange();
  if (signal?.aborted) throw new Error(CANCELLED);
  const { tokens, requestedAt } = first.challenge ? await exchange(first.challenge) : first;
  if (!tokens) throw new Error(UNUSABLE_TOKEN);
  if (signal?.aborted) throw new Error(CANCELLED);
  const expiresAt = tokenExpiry(tokens, requestedAt);
  if (!expiresAt) throw new Error(UNUSABLE_TOKEN);

  // When an account was requested, its profile named this provider, so the provider has to vouch
  // for exactly that account. Otherwise the caller checks the account named here.
  const account = await verifyIdToken(tokens.id_token, {
    keys: await fetchKeys(config.jwks_uri),
    issuer: config.issuer,
    clientId,
    nonce,
    webId,
  });

  // The worker persists this key and its token set atomically under the owning profile id.
  const session: StoredSession = {
    webId: account,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token ?? null,
    dpopJkt: await dpopThumbprint(keyPair.publicKey),
    issuer: config.issuer,
    tokenEndpoint: config.token_endpoint,
    clientId,
    expiresAt,
  };

  return { session, keyPair };
}

/** A provider reply which still counts if the last caller has gone away. */
export class RefreshRefused extends Error {}

/** Read whole challenge parameters. A quoted description can itself mention error=... */
function challengeErrors(response: Response): string[] {
  const challenge = response.headers.get('www-authenticate') ?? '';
  const params = /(?:^|[\s,])([\w-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^,\s"]+))/g;
  const errors = [];
  for (const [, name, quoted, token] of challenge.matchAll(params)) {
    if (name.toLowerCase() === 'error') errors.push(quoted ?? token);
  }
  return errors;
}

function unusableBody(error: unknown): boolean {
  return (
    error instanceof SyntaxError || (error instanceof Error && error.message === REPLY_TOO_LARGE)
  );
}

/** A provider can send the next nonce on any reply, including an explicit denial.
 * Null means the challenge was interrupted before we could tell which it was. */
async function requestedNonce(
  response: Response,
  timeout?: AbortSignal,
): Promise<string | null | undefined> {
  if (response.status !== 400 && response.status !== 401) return;
  const nonce = response.headers.get('dpop-nonce');
  if (!nonce) return;
  if (challengeErrors(response).some((error) => error !== 'use_dpop_nonce')) return;
  try {
    const body = (await providerText(response, timeout)).trim();
    // Some providers give the challenge in the headers alone.
    if (!body || JSON.parse(body)?.error === 'use_dpop_nonce') return nonce;
  } catch (error) {
    if (!unusableBody(error)) return null;
  }
}

/** A gateway or a busy provider may return HTML, a broken body or no reply.
 * Only the grant's own refusal or a definitive HTTP denial ends the session. */
async function refused(response: Response, timeout: AbortSignal): Promise<boolean> {
  const denial = (error: unknown) => error === 'invalid_grant' || error === 'invalid_client';
  if ([400, 401, 403].includes(response.status) || challengeErrors(response).some(denial)) {
    void response.body?.cancel().catch(() => {});
    return true;
  }
  try {
    const reply = JSON.parse(await providerText(response, timeout));
    return denial(reply?.error);
  } catch {
    return false;
  }
}

export const REFRESH_RETRY_MS = 30_000;
export const MAX_REFRESH_RETRY_MS = 300_000;

/** Retry-After is either a number of seconds or an HTTP date. */
function retryAfter(response: Response): { retryAfterMs: number } | null {
  const value = response.headers.get('retry-after')?.trim();
  if (!value) return null;
  const delay = /^\d+$/.test(value)
    ? Number(value) * 1000
    : /^[a-z]{3}, /i.test(value)
      ? Date.parse(value) - Date.now()
      : Number.NaN;
  if (Number.isNaN(delay)) return null;
  return { retryAfterMs: Math.min(MAX_REFRESH_RETRY_MS, Math.max(REFRESH_RETRY_MS, delay)) };
}

/** Null defers renewal for the usual interval. Neither deferred result grants access. */
export async function refreshSession(
  session: StoredSession,
  keyPair: CryptoKeyPair,
  signal?: AbortSignal,
): Promise<StoredSession | { retryAfterMs: number } | null> {
  signal?.throwIfAborted();
  if (!session.refreshToken) throw new RefreshRefused('No refresh token; re-login required.');
  if (!session.dpopJkt || session.dpopJkt !== (await dpopThumbprint(keyPair.publicKey))) {
    throw new RefreshRefused('Session does not match the profile DPoP key.');
  }

  const grant = async (nonce?: string) => {
    const proof = await createDpopProof({
      keyPair,
      htm: 'POST',
      htu: session.tokenEndpoint,
      nonce,
    });
    signal?.throwIfAborted();
    // A toolbar refresh has no page request deadline. Bound the headers and body,
    // preserving cancellation when the last caller leaves.
    const timeout = AbortSignal.timeout(REQUEST_LIMIT_MS);
    const requestedAt = Date.now();
    const response = await fetch(session.tokenEndpoint, {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', DPoP: proof },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: session.refreshToken as string,
        client_id: session.clientId,
        scope: SCOPE,
      }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    }).catch(() => {
      signal?.throwIfAborted();
      // The provider may have rotated the token before we lost its reply.
      // A later attempt can still succeed or conclusively return invalid_grant.
      return null;
    });
    return { response, timeout, requestedAt };
  };

  const first = await grant();
  if (!first.response) return null;
  const nonce = await requestedNonce(first.response, first.timeout);
  if (nonce === null) {
    signal?.throwIfAborted();
    return retryAfter(first.response);
  }
  const { response, timeout, requestedAt } = nonce ? await grant(nonce) : first;
  if (!response) return null;
  if (!response.ok) {
    if (await refused(response, timeout))
      throw new RefreshRefused(`Token refresh failed (${response.status}).`);
    signal?.throwIfAborted();
    return retryAfter(response);
  }

  let tokens: TokenReply;
  try {
    tokens = JSON.parse(await providerText(response, timeout));
  } catch (error) {
    // A complete but invalid success reply is conclusive. A connection
    // interrupted while reading it tells us nothing about the grant.
    if (unusableBody(error)) throw new RefreshRefused(UNUSABLE_TOKEN);
    signal?.throwIfAborted();
    return retryAfter(response);
  }
  const expiresAt = tokenExpiry(tokens, requestedAt);
  if (!expiresAt) throw new RefreshRefused(UNUSABLE_TOKEN);
  signal?.throwIfAborted();

  const updated: StoredSession = {
    ...session,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token ?? session.refreshToken,
    expiresAt,
  };
  return updated;
}
