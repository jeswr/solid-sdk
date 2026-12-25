// AUTHORED-BY Claude Opus 5.6
import * as oauth from "oauth4webapi";
import { ProviderNotIdentifiedError } from "./ProviderNotIdentifiedError.js";
import { mislabelsBoundTokens, omitsResponseIssuer } from "./serverQuirks.js";
import { UnboundTokenError } from "./UnboundTokenError.js";

export interface AuthorizationResponseChecks {
  /** Apply the reviewed exceptions in `serverQuirks.ts`. */
  readonly serverQuirks: boolean;
  /** @see AuthorizationCodeGrantOptions.fixedAuthorizationServer */
  readonly fixedAuthorizationServer: boolean;
}

/**
 * Validates an authorization response before its code is sent anywhere. The code goes to the token endpoint of
 * the issuer the sign-in was started with, so the answer must name that issuer (RFC 9207), even where the issuer's
 * own metadata does not say that it sends `iss`. Errors carry no code, so `iss` may be missing from them.
 */
export function validateAuthorizationResponse(
  as: oauth.AuthorizationServer,
  client: oauth.Client,
  callback: URL,
  state: string,
  checks: AuthorizationResponseChecks,
): URLSearchParams {
  const answer = callback.searchParams;
  const issuers = answer.getAll("iss");
  if (issuers.length > 1 || (issuers.length === 1 && issuers[0] !== as.issuer))
    throw new ProviderNotIdentifiedError(as.issuer, "different");
  // An answer with another state is not for this sign-in at all: oauth4webapi reports that below.
  if (issuers.length === 0 && answer.get("state") === state && !answer.get("error")) {
    const mayOmit =
      as.authorization_response_iss_parameter_supported !== true &&
      (checks.fixedAuthorizationServer || (checks.serverQuirks && omitsResponseIssuer(as.issuer)));
    if (!mayOmit) throw new ProviderNotIdentifiedError(as.issuer, "missing");
  }
  return oauth.validateAuthResponse(as, client, callback, state);
}

/**
 * Refuses a token response that does not bind the access token to `dpop`'s key. The provider has to say so with
 * `token_type: DPoP`; for the reviewed issuers that mislabel bound tokens, the token itself has to name the key.
 */
export async function assertTokenBound(
  issuer: string,
  response: oauth.TokenEndpointResponse,
  dpop: oauth.DPoPHandle,
  serverQuirks: boolean,
): Promise<void> {
  if (response.token_type.toLowerCase() === "dpop") return;
  if (
    serverQuirks &&
    mislabelsBoundTokens(issuer) &&
    confirmationKey(response.access_token) === (await dpop.calculateThumbprint())
  )
    return;
  throw new UnboundTokenError(issuer);
}

/** `cnf.jkt` of a JWT access token (RFC 9449 §6.1), received straight from its issuer's token endpoint. */
function confirmationKey(accessToken: string): unknown {
  try {
    const payload = accessToken.split(".")[1]!.replaceAll("-", "+").replaceAll("_", "/");
    return JSON.parse(atob(payload)).cnf.jkt;
  } catch {
    return undefined;
  }
}
