// AUTHORED-BY Claude Opus 5.6
/**
 * Checks the ID token that ends a sign-in. The account it names is stored with the tokens
 * and shown to the user, so it is accepted only when the provider that the account's own
 * profile lists signed it, for this client and for this sign-in. PURE: the caller fetches
 * the provider's keys.
 */
import * as jose from 'jose';

/** Public-key signatures only: a keyless or shared-secret token proves nothing here. */
const ALGORITHMS = [
  ...['ES256', 'ES384', 'ES512', 'EdDSA'],
  ...['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512'],
];

const CLOCK_TOLERANCE_SECONDS = 60;

export interface IdTokenExpectations {
  /** The provider's published keys. */
  readonly keys: jose.JSONWebKeySet;
  /** The provider that the requested account's profile lists. */
  readonly issuer: string;
  readonly clientId: string;
  /** The one-time value sent with this sign-in. */
  readonly nonce: string;
  /**
   * The account the sign-in was started for. Without one, the caller must check the returned
   * account's own profile before trusting it: here only the provider vouches for it.
   */
  readonly webId?: string;
}

const withoutSlash = (value: string): string => value.replace(/\/$/, '');

/** Issuers are compared with one trailing slash ignored; providers disagree about it. */
export function sameIssuer(a: string, b: string): boolean {
  return withoutSlash(a) === withoutSlash(b);
}

function sameUrl(a: string, b: string): boolean {
  return URL.canParse(a) && URL.canParse(b) && new URL(a).href === new URL(b).href;
}

async function verified(token: string, keys: jose.JSONWebKeySet): Promise<jose.JWTPayload> {
  const options = {
    algorithms: ALGORITHMS,
    clockTolerance: CLOCK_TOLERANCE_SECONDS,
    requiredClaims: ['exp', 'iss', 'aud'],
  };
  try {
    return (await jose.jwtVerify(token, jose.createLocalJWKSet(keys), options)).payload;
  } catch (error) {
    // A token without a key id can match several published keys; try each of them.
    if (!(error instanceof jose.errors.JWKSMultipleMatchingKeys)) throw error;
    for await (const key of error) {
      try {
        return (await jose.jwtVerify(token, key, options)).payload;
      } catch (reason) {
        if (!(reason instanceof jose.errors.JWSSignatureVerificationFailed)) throw reason;
      }
    }
    throw new jose.errors.JWSSignatureVerificationFailed();
  }
}

/** Resolve with the signed-in account, or throw with the check that failed. */
export async function verifyIdToken(
  token: unknown,
  expected: IdTokenExpectations,
): Promise<string> {
  if (typeof token !== 'string') throw new Error('The provider returned no ID token.');
  let claims: jose.JWTPayload;
  try {
    claims = await verified(token, expected.keys);
  } catch {
    throw new Error("The ID token is expired or not signed with the provider's keys.");
  }
  if (!sameIssuer(String(claims.iss), expected.issuer))
    throw new Error('The ID token comes from another provider.');
  // Some providers add the shared audience `solid` beside the client.
  const audience = [claims.aud].flat();
  if (
    !audience.includes(expected.clientId) ||
    (claims.azp !== undefined && claims.azp !== expected.clientId)
  )
    throw new Error('The ID token is for another client.');
  if (claims.nonce !== expected.nonce)
    throw new Error('The ID token does not belong to this sign-in.');
  // Solid-OIDC puts the account in `webid`; older providers put it in `sub`.
  const account = claims.webid ?? claims.sub;
  if (expected.webId === undefined) {
    if (typeof account !== 'string' || !URL.canParse(account))
      throw new Error('The ID token names no account.');
    return account;
  }
  if (typeof account !== 'string' || !sameUrl(account, expected.webId))
    throw new Error(`The provider signed in a different account from ${expected.webId}.`);
  return expected.webId;
}
