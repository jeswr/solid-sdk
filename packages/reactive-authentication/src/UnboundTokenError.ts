// AUTHORED-BY Claude Opus 5.6
import { ReactiveAuthenticationError } from "./ReactiveAuthenticationError.js";

/**
 * A provider answered a request for a DPoP-bound access token with one that is not bound to this client's key.
 * The token is dropped. `message` is written for the person signing in.
 */
export class UnboundTokenError extends ReactiveAuthenticationError {
  readonly issuer: string;

  constructor(issuer: string) {
    const host = new URL(issuer).host;
    super(
      `${host} does not support the protected sign-in (DPoP) that this app needs, so the sign-in was stopped. Choose another sign-in provider, or ask ${host} to turn DPoP on.`,
    );
    this.name = "UnboundTokenError";
    this.issuer = issuer;
  }
}
