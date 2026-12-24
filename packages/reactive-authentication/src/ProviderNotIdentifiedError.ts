// AUTHORED-BY Claude Opus 5.6
import { ReactiveAuthenticationError } from "./ReactiveAuthenticationError.js";

/**
 * A sign-in was stopped because its answer did not prove that it came from the provider the sign-in was started
 * with (RFC 9207). `message` is written for the person signing in and holds nothing from the answer.
 */
export class ProviderNotIdentifiedError extends ReactiveAuthenticationError {
  /** The issuer the sign-in was started with. */
  readonly issuer: string;
  /** The answer named no issuer (`missing`), or one other than {@link issuer} (`different`). */
  readonly reason: "missing" | "different";

  constructor(issuer: string, reason: "missing" | "different") {
    const host = new URL(issuer).host;
    super(
      reason === "missing"
        ? `${host} did not confirm that this answer came from it, so the sign-in was stopped. Choose another sign-in provider, or ask ${host} to update its software.`
        : `A different provider answered this sign-in to ${host}, so it was stopped. Check the provider's address, then try again.`,
    );
    this.name = "ProviderNotIdentifiedError";
    this.issuer = issuer;
    this.reason = reason;
  }
}
