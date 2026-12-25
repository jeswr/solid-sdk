// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import * as oauth from "oauth4webapi";
import { withDPoPNonceRetry } from "./dpopNonce.js";
import { TokenType } from "./lws/constants.js";
import { type AuthorizationServerPolicy, LwsTokenProvider } from "./lws/LwsTokenProvider.js";
import { ReactiveAuthenticationClient } from "./ReactiveAuthenticationClient.js";
import { validateAuthorizationResponse } from "./signInAnswer.js";
import { type HttpOptions, oauthOptions } from "./transport.js";
import { webIdTrustsIssuer } from "./webId.js";

/** Sensitive Node vault envelope. Never use this format for browser persistence. */
export type ServerDpopJwk = JsonWebKey;
export interface ServerDpopKey {
  keys: CryptoKeyPair;
  envelope: ServerDpopJwk;
}
export interface ServerAuthorizationState {
  state: string;
  nonce: string;
  codeVerifier: string;
  redirectUri: string;
}
export interface ServerOidcTokens {
  accessToken: string;
  refreshToken: string;
  idToken?: string;
  expiresIn?: number;
}
export interface ServerOidcOptions {
  issuer: string;
  clientId: string;
  redirectUri: string;
  fetch: typeof fetch;
  dpopKeyPair?: ServerDpopKey;
  /**
   * Profile transport, required unless verifyWebId is false. Must reject private/loopback IPs,
   * pin validated DNS answers, recheck every redirect and honor AbortSignal. Never uses fetch as a fallback.
   */
  profileFetch?: typeof fetch;
  /** Verify the WebID profile lists the validated token issuer. Disable only if the caller verifies the binding. Default true. */
  verifyWebId?: boolean;
  /**
   * Resource URLs that may receive credentials; checked before buffering and before every send.
   * Without this predicate there is no resource boundary: the caller must enforce URL scope.
   * Discovery and token endpoint requests use fetch; WebID profiles use profileFetch independently.
   */
  allows?: (url: URL) => boolean;
  /** Answer LWS challenges with the verified OIDC ID token; credentials stay in memory. */
  lws?: boolean;
  /**
   * Decides which authorization servers may receive the ID token in an LWS exchange.
   * Required when lws is true; construction fails before discovery if absent.
   */
  trustAuthorizationServer?: AuthorizationServerPolicy;
}
export const SERVER_MAX_REPLAY_BODY_BYTES = 10 * 1024 * 1024;

/** Import a sealed server key into non-extractable signing material. */
export async function importServerDpopKey(envelope: ServerDpopJwk): Promise<ServerDpopKey> {
  const algorithm = { name: "ECDSA", namedCurve: "P-256" };
  const { d: _private, ...publicJwk } = envelope;
  const keys = {
    privateKey: await crypto.subtle.importKey("jwk", envelope, algorithm, false, ["sign"]),
    publicKey: await crypto.subtle.importKey(
      "jwk",
      { ...publicJwk, key_ops: ["verify"] },
      algorithm,
      true,
      ["verify"],
    ),
  };
  // Refuse a vault envelope containing unrelated public and private keys.
  const proof = new Uint8Array([1, 2, 3]);
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    keys.privateKey,
    proof,
  );
  if (
    !(await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      keys.publicKey,
      signature,
      proof,
    ))
  )
    throw new Error("Mismatched server DPoP keys");
  return { keys, envelope };
}
export async function exportServerDpopKey(key: ServerDpopKey): Promise<ServerDpopJwk> {
  return structuredClone(key.envelope);
}
async function generateKey(): Promise<ServerDpopKey> {
  // JSON-only encrypted server vaults cannot persist CryptoKeys. Export once at creation,
  // then use a non-extractable key for every signature. Browser keys never use this path.
  const keys = await oauth.generateKeyPair("ES256", { extractable: true });
  return importServerDpopKey(await crypto.subtle.exportKey("jwk", keys.privateKey));
}

/** Split authorization flow for server brokers whose callback may reach another worker.
 * The caller owns single-use state, encrypted envelopes, refresh CAS and credential scope.
 */
export async function createServerOidcClient(options: ServerOidcOptions) {
  const lwsPolicy = options.lws ? requireLwsPolicy(options.trustAuthorizationServer) : undefined;
  const verifyWebId = options.verifyWebId !== false;
  if (verifyWebId && typeof options.profileFetch !== "function")
    throw new Error("verifyWebId requires an SSRF-guarded profileFetch transport");
  const http: HttpOptions = { fetch: options.fetch };
  const profileHttp =
    options.profileFetch === undefined ? undefined : { fetch: options.profileFetch };
  const allows = options.allows ?? (() => true);
  const assertAllowed = (url: string) => {
    if (!allows(new URL(url))) throw new Error("Resource URL is outside the allowed boundary");
  };
  const resourceFetch: typeof fetch = (input, init) => {
    assertAllowed(input instanceof Request ? input.url : input.toString());
    return options.fetch(input, init);
  };
  const issuer = new URL(options.issuer);
  const as = await oauth.processDiscoveryResponse(
    issuer,
    await oauth.discoveryRequest(issuer, oauthOptions(http)),
  );
  const client: oauth.Client = {
    client_id: options.clientId,
    token_endpoint_auth_method: "none",
  };
  const dpopKeyPair = options.dpopKeyPair ?? (await generateKey());
  const dpop = oauth.DPoP(client, dpopKeyPair.keys);
  let current: ServerOidcTokens | undefined;
  let webId: string | undefined;
  let idTokenExpiresAt = 0;
  let idTokenSubject = "";
  let idTokenClient: unknown;
  const lws = lwsPolicy
    ? new LwsTokenProvider(
        {
          id: JSON.stringify([options.issuer, options.clientId]),
          async getCredential({ signal }) {
            signal.throwIfAborted();
            if (!current?.idToken || idTokenExpiresAt <= Date.now())
              throw new Error("A current verified ID token is required for LWS");
            if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\S+$/.test(idTokenSubject))
              throw new Error("LWS requires an ID token with a URI subject");
            if (idTokenClient !== options.clientId)
              throw new Error("LWS requires an ID token with the client azp claim");
            return {
              token: current.idToken,
              tokenType: TokenType.idToken,
              clientId: options.clientId,
              expiresAt: idTokenExpiresAt,
            };
          },
        },
        {
          http,
          trustAuthorizationServer: lwsPolicy,
        },
      )
    : undefined;
  const resourceHttp: HttpOptions =
    lws === undefined
      ? { fetch: resourceFetch }
      : {
          fetch: async (input, init) => {
            const request = new Request(input, init);
            const headers = new Headers(request.headers);
            headers.delete("authorization");
            headers.delete("dpop");
            let first = true;
            const reactive = new ReactiveAuthenticationClient({
              providers: [lws],
              boundary: { allows: (url) => allows(new URL(url)) },
              fence: lws.fence,
              maxReplayBodyBytes: SERVER_MAX_REPLAY_BODY_BYTES,
              fetch: (attempt) => {
                // Preserve the initial Solid attempt. LWS retries carry only exchanged Bearer tokens.
                const outgoing = first
                  ? new Request(attempt, { headers: request.headers })
                  : attempt;
                first = false;
                return resourceFetch(outgoing);
              },
            });
            return reactive.fetch(new Request(request, { headers }));
          },
        };
  const tokens = async (
    response: Response,
    authorization?: ServerAuthorizationState,
    refreshToken = "",
  ) => {
    const processed =
      authorization === undefined
        ? await oauth.processRefreshTokenResponse(as, client, response)
        : await oauth.processAuthorizationCodeResponse(as, client, response, {
            expectedNonce: authorization.nonce,
            requireIdToken: true,
          });
    if (processed.token_type.toLowerCase() !== "dpop") throw new Error("DPoP tokens required");
    const claims = oauth.getValidatedIdTokenClaims(processed);
    if (claims !== undefined) {
      await oauth.validateApplicationLevelSignature(as, response, oauthOptions(http));
      const id = claims.webid ?? claims.sub;
      if (typeof id !== "string" || !id) throw new Error("Missing verified WebID");
      const parsed = new URL(id);
      if (parsed.protocol !== "https:" || parsed.username || parsed.password)
        throw new Error("Invalid verified WebID");
      if (verifyWebId && !(await webIdTrustsIssuer(parsed, claims.iss, undefined, profileHttp)))
        throw new Error("WebID profile does not trust the configured issuer");
      webId = id;
    } else webId = undefined;
    // Retire cached exchanges and fence in-flight LWS requests before replacing OIDC credentials.
    await lws?.forget();
    idTokenExpiresAt = (claims?.exp ?? 0) * 1000;
    idTokenSubject = claims?.sub ?? "";
    idTokenClient = claims?.azp;
    current = {
      accessToken: processed.access_token,
      // Only refresh grants retain the token supplied to that operation.
      refreshToken: processed.refresh_token ?? refreshToken,
      ...(processed.id_token === undefined ? {} : { idToken: processed.id_token }),
      ...(processed.expires_in === undefined ? {} : { expiresIn: processed.expires_in }),
    };
    return current;
  };
  return {
    dpopKeyPair,
    async authorizationUrl() {
      const state: ServerAuthorizationState = {
        state: oauth.generateRandomState(),
        nonce: oauth.generateRandomNonce(),
        codeVerifier: oauth.generateRandomCodeVerifier(),
        redirectUri: options.redirectUri,
      };
      if (!as.authorization_endpoint) throw new Error("Missing authorization endpoint");
      const url = new URL(as.authorization_endpoint);
      if (url.protocol !== "https:") throw new Error("Unsafe authorization endpoint");
      for (const [name, value] of Object.entries({
        client_id: options.clientId,
        redirect_uri: options.redirectUri,
        response_type: "code",
        scope: "openid webid offline_access",
        state: state.state,
        nonce: state.nonce,
        code_challenge_method: "S256",
        code_challenge: await oauth.calculatePKCECodeChallenge(state.codeVerifier),
        prompt: "consent",
        dpop_jkt: await dpop.calculateThumbprint(),
      })) {
        url.searchParams.set(name, value);
      }
      return { url: url.href, state };
    },
    async handleCallback(input: { url: string }, state: ServerAuthorizationState) {
      const url = new URL(input.url);
      if (
        url.origin + url.pathname !== options.redirectUri ||
        url.hash ||
        url.username ||
        url.password ||
        state.redirectUri !== options.redirectUri
      )
        throw new Error("Pod callback mismatch");
      const parameters = validateAuthorizationResponse(as, client, url, state.state, {
        serverQuirks: false,
        fixedAuthorizationServer: false,
      });
      const result = await withDPoPNonceRetry(async () =>
        tokens(
          await oauth.authorizationCodeGrantRequest(
            as,
            client,
            oauth.None(),
            parameters,
            options.redirectUri,
            state.codeVerifier,
            { ...oauthOptions(http), DPoP: dpop },
          ),
          state,
        ),
      );
      return { webId: webId as string, issuer: options.issuer, tokens: result };
    },
    async refresh(refreshToken: string) {
      return withDPoPNonceRetry(async () =>
        tokens(
          await oauth.refreshTokenGrantRequest(as, client, oauth.None(), refreshToken, {
            ...oauthOptions(http),
            DPoP: dpop,
          }),
          undefined,
          refreshToken,
        ),
      );
    },
    currentWebId: () => webId,
    async fetch(input: RequestInfo | URL, init?: RequestInit) {
      const request = new Request(input, { ...init, duplex: "half" } as RequestInit);
      assertAllowed(request.url);
      const body = await replayBody(request);
      if (!current) throw new Error("No pod credentials");
      // protectedResourceRequest retains nonce state on the handle and generates new proofs.
      let attempts = 0;
      const send = async () => {
        attempts++;
        try {
          return await oauth.protectedResourceRequest(
            current!.accessToken,
            request.method,
            new URL(request.url),
            new Headers(request.headers),
            body,
            { ...oauthOptions(resourceHttp, request.signal), DPoP: dpop },
          );
        } catch (error) {
          if (error instanceof oauth.WWWAuthenticateChallengeError)
            await error.response.body?.cancel();
          throw error;
        }
      };
      const response = await withDPoPNonceRetry(send);
      // Retain header-only challenges within the same two-attempt budget.
      if (attempts === 1 && response.status === 401 && response.headers.has("dpop-nonce")) {
        await response.body?.cancel();
        return send();
      }
      return response;
    },
  };
}
export type ServerOidcClient = Awaited<ReturnType<typeof createServerOidcClient>>;

function requireLwsPolicy(
  policy: AuthorizationServerPolicy | undefined,
): AuthorizationServerPolicy {
  if (typeof policy !== "function")
    throw new Error("lws: true requires trustAuthorizationServer to protect the ID token");
  return policy;
}

/** Own and bound the body once, including cancellation before/while reading. */
async function replayBody(request: Request): Promise<Uint8Array<ArrayBuffer> | null> {
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  const abort = () => {
    void reader?.cancel(request.signal.reason).catch(() => {});
  };
  request.signal.addEventListener("abort", abort, { once: true });
  try {
    request.signal.throwIfAborted();
    if (!reader) return null;
    for (;;) {
      const { done, value } = await reader.read();
      request.signal.throwIfAborted();
      if (done) break;
      size += value.byteLength;
      if (size > SERVER_MAX_REPLAY_BODY_BYTES)
        throw new Error("Request body exceeds replay buffer cap");
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return bytes;
  } catch (error) {
    if (!request.signal.aborted) await reader?.cancel(error);
    else if (reader && request.signal.aborted) abort();
    throw error;
  } finally {
    request.signal.removeEventListener("abort", abort);
    reader?.releaseLock();
  }
}
