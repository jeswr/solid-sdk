// AUTHORED-BY Claude Opus 5.6
//
// Validates a provider's answer to a sign-in before its code is sent anywhere. The code goes to the
// token endpoint of the issuer the sign-in was started with, so the answer has to name that issuer
// (RFC 9207), even where the issuer's own metadata does not say that it sends `iss`.

import * as oauth from "oauth4webapi";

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
    throw new ProviderNotIdentifiedError(as.issuer, "missing");
  }
  return oauth.validateAuthResponse(as, client, callback, state);
}
