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
import {
  CLIENT_ID_SCOPE,
  isPublishedClientIdReachable,
  PUBLISHED_CLIENT_ID_URL,
} from './client-id';
import { createDpopProof, dpopThumbprint, generateDpopKeyPair } from './core/dpop';
import { sameIssuer, verifyIdToken } from './core/id-token';
import { isLoopbackHost, isSecureUrl } from './core/origin-policy';
import { parseWebIdProfile, selectIssuer, type WebIdProfile } from './core/webid';
import {
  type AuthParams,
  clearAuthParams,
  loadAuthParams,
  loadClientIdMode,
  type StoredSession,
  saveAuthParams,
} from './session-store';
import {
  isBareSite,
  readPublicDocument,
  SignInError,
  signInUrl,
  verifyClaimedAccount,
} from './sign-in-address';

const SCOPE = CLIENT_ID_SCOPE;

interface OidcConfig {
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  registration_endpoint?: string;
  issuer: string;
}

/** The `https:` everywhere / `http:` loopback-only transport guard (RFC 8252 §8.3). */
function assertSecureTransport(value: string): void {
  if (!isSecureUrl(value)) throw new Error(`Refusing to use insecure transport: ${value}`);
}

async function fetchOidcConfig(issuer: string): Promise<OidcConfig> {
  assertSecureTransport(issuer);
  const wellKnown = `${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`;
  const response = await fetch(wellKnown);
  if (!response.ok) {
    throw new Error(`Failed to fetch OIDC configuration (${response.status}) from ${wellKnown}`);
  }
  const config = (await response.json()) as OidcConfig;
  if (typeof config?.issuer !== 'string') throw new Error(`Invalid OIDC configuration: ${issuer}`);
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
  const response = await fetch(jwksUri);
  if (!response.ok) throw new Error(`Failed to fetch the provider's keys (${response.status}).`);
  return (await response.json()) as jose.JSONWebKeySet;
}

/** The fixed redirect URI this extension is registered with (chrome.identity). */
function getRedirectUri(): string {
  return chrome.identity.getRedirectURL();
}

async function fetchProfile(webId: string): Promise<string> {
  assertSecureTransport(webId);
  const response = await fetch(webId, { headers: { Accept: 'text/turtle' } });
  // The profile decides which provider is trusted, so a redirect may not weaken its transport.
  if (response.url) assertSecureTransport(response.url);
  if (!response.ok) {
    throw new Error(`Failed to fetch WebID profile (${response.status}) from ${webId}`);
  }
  return response.text();
}

async function dynamicClientRegistration(
  registrationEndpoint: string,
  redirectUri: string,
): Promise<string> {
  assertSecureTransport(registrationEndpoint);
  const response = await fetch(registrationEndpoint, {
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
  });
  if (!response.ok) {
    throw new Error(`Dynamic client registration failed (${response.status})`);
  }
  const body = (await response.json()) as { client_id: string };
  return body.client_id;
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

  const codeVerifier = randomB64Url(32);
  const codeChallenge = await pkceChallenge(codeVerifier);
  const state = randomB64Url(16);
  const nonce = randomB64Url(16);

  const params: AuthParams = {
    codeVerifier,
    state,
    nonce,
    webId: account?.webId,
    clientId,
    issuer: config.issuer,
    tokenEndpoint: config.token_endpoint,
    jwksUri: config.jwks_uri,
    redirectUri,
  };
  await saveAuthParams(params);

  const authUrl = new URL(config.authorization_endpoint);
  authUrl.search = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: SCOPE,
    state,
    nonce,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    prompt: 'consent',
  }).toString();

  const callbackUrl = await new Promise<string>((resolve, reject) => {
    chrome.identity.launchWebAuthFlow({ url: authUrl.toString(), interactive: true }, (url) => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else if (!url) reject(new Error('Authorization was cancelled.'));
      else resolve(url);
    });
  });

  const credentials = await completeLogin(callbackUrl);
  const { webId, issuer } = credentials.session;
  // The issuer of a requested account was read from that account's own profile. An account that
  // only the provider named has to be checked before the caller can store a session for it.
  const profile = account?.profile ?? (await verifyClaimedAccount(webId, issuer));
  return { ...credentials, name: profile.name, photoUrl: profile.photoUrl };
}

/** Exchange the authorization code (from the callback URL) for a DPoP-bound token set. */
async function completeLogin(
  callbackUrl: string,
): Promise<{ session: StoredSession; keyPair: CryptoKeyPair }> {
  const callback = new URL(callbackUrl).searchParams;
  const code = callback.get('code');
  const returnedState = callback.get('state');
  const returnedIss = callback.get('iss');

  const params = await loadAuthParams();
  if (!params) throw new Error('Login flow not initiated (no auth params).');

  if (!code) {
    const error = callback.get('error') ?? 'unknown';
    throw new Error(`Authorization failed: ${error} - ${callback.get('error_description') ?? ''}`);
  }
  if (returnedState !== params.state) {
    throw new Error('State mismatch — possible CSRF; aborting login.');
  }
  // RFC 9207 authorization-server issuer identification — defends against IdP mix-up: if the
  // AS returned an `iss`, it MUST equal the issuer we started the flow with.
  if (returnedIss !== null && !sameIssuer(returnedIss, params.issuer)) {
    throw new Error('Issuer mismatch in the authorization response — aborting login.');
  }

  // Generate the keypair EARLY (needed to sign the token-exchange DPoP proof itself), but do
  // return it only after the exchange succeeds. The worker commits it with its token set;
  // a failed login never overwrites any existing profile's key.
  const keyPair = await generateDpopKeyPair();
  const dpopProof = await createDpopProof({
    keyPair,
    htm: 'POST',
    htu: params.tokenEndpoint,
  });

  const response = await fetch(params.tokenEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', DPoP: dpopProof },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: params.redirectUri,
      client_id: params.clientId,
      code_verifier: params.codeVerifier,
    }),
  });

  if (!response.ok) {
    throw new Error(`Token exchange failed (${response.status}).`);
  }
  const tokens = (await response.json()) as {
    access_token: string;
    refresh_token?: string;
    id_token: string;
    expires_in?: number;
  };

  // When an account was requested, its profile named this provider, so the provider has to vouch
  // for exactly that account. Otherwise the caller checks the account named here.
  const webId = await verifyIdToken(tokens.id_token, {
    keys: await fetchKeys(params.jwksUri),
    issuer: params.issuer,
    clientId: params.clientId,
    nonce: params.nonce,
    webId: params.webId,
  });

  // The worker persists this key and its token set atomically under the owning profile id.
  const session: StoredSession = {
    webId,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token ?? null,
    dpopJkt: await dpopThumbprint(keyPair.publicKey),
    issuer: params.issuer,
    tokenEndpoint: params.tokenEndpoint,
    clientId: params.clientId,
    expiresAt: Date.now() + (tokens.expires_in ?? 600) * 1000,
  };

  await clearAuthParams();
  return { session, keyPair };
}

/** Refresh only the supplied profile's token set using its own persisted DPoP key. */
export async function refreshSession(
  session: StoredSession,
  keyPair: CryptoKeyPair,
  signal?: AbortSignal,
): Promise<StoredSession> {
  signal?.throwIfAborted();
  if (!session.refreshToken) throw new Error('No refresh token; re-login required.');
  if (!session.dpopJkt || session.dpopJkt !== (await dpopThumbprint(keyPair.publicKey))) {
    throw new Error('Session does not match the profile DPoP key.');
  }

  const grant = async (nonce?: string): Promise<Response> => {
    const proof = await createDpopProof({
      keyPair,
      htm: 'POST',
      htu: session.tokenEndpoint,
      nonce,
    });
    signal?.throwIfAborted();
    return fetch(session.tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', DPoP: proof },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: session.refreshToken as string,
        client_id: session.clientId,
        scope: SCOPE,
      }),
      signal,
    });
  };

  let response = await grant();
  if (response.status === 400 || response.status === 401) {
    const nonce = response.headers.get('dpop-nonce');
    if (nonce) {
      void response.body?.cancel().catch(() => {});
      response = await grant(nonce);
    }
  }
  if (!response.ok) {
    throw new Error(`Token refresh failed (${response.status}).`);
  }

  const tokens = (await response.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in?: number;
  };
  signal?.throwIfAborted();

  const updated: StoredSession = {
    ...session,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token ?? session.refreshToken,
    expiresAt: Date.now() + (tokens.expires_in ?? 600) * 1000,
  };
  return updated;
}
