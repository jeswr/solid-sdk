// AUTHORED-BY Claude Opus 5.6
/**
 * sign-in-answer.ts — the two checks on what a provider answers during sign-in:
 *
 *  - the redirect back must name, in `iss` (RFC 9207), the issuer the sign-in was
 *    started with, because the code in it is sent to that issuer;
 *  - the access token must be bound to this app's DPoP key.
 *
 * Both hold whatever the provider's own metadata says. The errors are shown to the
 * person as they are, so they say what to do next.
 */
import * as oauth from "oauth4webapi";

/**
 * Exact issuers known to leave `iss` out of a successful answer: NSS 5, whose source
 * has no `iss` support. Add one only after checking the documentation or source of the
 * version it runs. An issuer whose metadata announces `iss` must still send it.
 */
const WITHOUT_RESPONSE_ISSUER = new Set(["https://datapod.igrant.io"]);

/** Exact issuers known to label a DPoP-bound access token `Bearer` (NSS, and ESS in older releases). */
const MISLABELLED_BOUND_TOKENS = new Set([
  "https://datapod.igrant.io",
  "https://solidweb.org",
  "https://login.inrupt.com",
]);

/** Issuer identifiers compare exactly, except for the trailing slash of an origin. */
function listedIn(issuers: ReadonlySet<string>, issuer: string): boolean {
  return issuers.has(issuer.replace(/\/$/, ""));
}

/** The sign-in was stopped: its answer did not name the provider it was started with. */
export class ProviderNotIdentifiedError extends Error {
  readonly issuer: string;
  /** The answer named no issuer (`missing`), or another one (`different`). */
  readonly reason: "missing" | "different";
  constructor(issuer: string, reason: "missing" | "different") {
    const host = new URL(issuer).host;
    super(
      reason === "missing"
        ? `${host} did not confirm that this answer came from it, so the sign-in was stopped. ` +
            `Choose another sign-in provider, or ask ${host} to update its software.`
        : `A different provider answered this sign-in to ${host}, so it was stopped. ` +
            "Check the provider's address, then try again.",
    );
    this.name = "ProviderNotIdentifiedError";
    this.issuer = issuer;
    this.reason = reason;
  }
}

/** The sign-in was stopped: the provider did not tie the access token to this app's key. */
export class UnboundTokenError extends Error {
  readonly issuer: string;
  constructor(issuer: string) {
    const host = new URL(issuer).host;
    super(
      `${host} does not support the secure kind of sign-in that Solid apps need, so the sign-in was stopped. ` +
        `Choose another sign-in provider, or ask ${host} to update its software.`,
    );
    this.name = "UnboundTokenError";
    this.issuer = issuer;
  }
}

/** `oauth.validateAuthResponse`, with `iss` required. An error answer carries no code and may omit it. */
export function validateSignInAnswer(
  as: oauth.AuthorizationServer,
  client: oauth.Client,
  callback: URL,
  state: string,
): URLSearchParams {
  const answer = callback.searchParams;
  const issuers = answer.getAll("iss");
  if (issuers.length > 1 || (issuers.length === 1 && issuers[0] !== as.issuer)) {
    throw new ProviderNotIdentifiedError(as.issuer, "different");
  }
  // An answer with another state is not for this sign-in at all: oauth4webapi reports that below.
  if (issuers.length === 0 && answer.get("state") === state && !answer.get("error")) {
    const mayOmit =
      as.authorization_response_iss_parameter_supported !== true &&
      listedIn(WITHOUT_RESPONSE_ISSUER, as.issuer);
    if (!mayOmit) throw new ProviderNotIdentifiedError(as.issuer, "missing");
  }
  return oauth.validateAuthResponse(as, client, callback, state);
}

/**
 * Refuses a token response that does not bind the access token to `dpop`'s key. The provider
 * says so with `token_type: DPoP`; for the issuers that mislabel bound tokens, the token
 * itself has to name the key.
 */
export async function assertTokenBound(
  issuer: string,
  response: oauth.TokenEndpointResponse,
  dpop: oauth.DPoPHandle,
): Promise<void> {
  if (response.token_type.toLowerCase() === "dpop") return;
  if (
    listedIn(MISLABELLED_BOUND_TOKENS, issuer) &&
    confirmationKey(response.access_token) === (await dpop.calculateThumbprint())
  ) {
    return;
  }
  throw new UnboundTokenError(issuer);
}

/** `cnf.jkt` of a JWT access token (RFC 9449 §6.1), received straight from its issuer's token endpoint. */
function confirmationKey(accessToken: string): unknown {
  try {
    const payload = accessToken.split(".")[1]!.replaceAll("-", "+").replaceAll("_", "/");
    return (JSON.parse(atob(payload)) as { cnf: { jkt: unknown } }).cnf.jkt;
  } catch {
    return undefined;
  }
}
