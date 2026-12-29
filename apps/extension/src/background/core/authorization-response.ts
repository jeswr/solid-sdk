// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/**
 * Checks a provider's answer to a sign-in before its code is used. The code goes to the token
 * endpoint of the provider that the sign-in was started with, so the answer must come from that
 * same provider (RFC 9207). PURE: no network, no storage.
 */
import { sameIssuer } from './id-token';

/**
 * Exact issuers known to leave `iss` out of the answer. An issuer may be added only after its
 * documentation or the source of the version it runs has been checked, with a link here: leaving
 * a provider out stops sign-in there, while a wrong entry drops the check.
 *
 * Checked on 2026-12-23. Community Solid Server sends `iss` (oidc-provider, all code answers), and
 * so does Node Solid Server from @solid/oidc-op 0.12.1. The NSS 5 entry matches the version
 * checked in [the protocol notes](../../../../../packages/reactive-authentication/docs/protocols.md).
 */
export const ISSUERS_WITHOUT_ISS: readonly string[] = Object.freeze(['https://datapod.igrant.io']);

/** The provider didn't identify itself, so the sign-in can't be finished there. */
export class ProviderNotIdentifiedError extends Error {
  constructor(issuer: string) {
    super(
      `${new URL(issuer).host} didn't confirm that this answer came from it, so the sign-in was stopped. Its software needs an update before you can sign in there with this extension.`,
    );
    this.name = 'ProviderNotIdentifiedError';
  }
}

export interface AuthorizationExpectations {
  /** The provider the sign-in was started with, as its discovery document names it. */
  readonly issuer: string;
  /** The one-time value sent with this sign-in. */
  readonly state: string;
  /** Whether the provider's discovery document says that it sends `iss`. */
  readonly sendsIssuer: boolean;
}

/** The authorization code, or throw with the check that failed. */
export function authorizationCode(
  callbackUrl: string,
  expected: AuthorizationExpectations,
  withoutIss: readonly string[] = ISSUERS_WITHOUT_ISS,
): string {
  const answer = new URL(callbackUrl).searchParams;
  const issuers = answer.getAll('iss');
  // A wrong issuer is refused first: nothing else in such an answer can be believed.
  if (issuers.length > 1 || issuers.some((issuer) => !sameIssuer(issuer, expected.issuer)))
    throw new Error('Another provider answered this sign-in, so it was stopped.');
  const code = answer.get('code');
  if (!code)
    throw new Error(
      `Authorization failed: ${answer.get('error') ?? 'unknown'} - ${answer.get('error_description') ?? ''}`,
    );
  if (answer.get('state') !== expected.state)
    throw new Error('This answer does not belong to this sign-in, so it was stopped.');
  if (
    issuers.length === 0 &&
    (expected.sendsIssuer || !withoutIss.some((issuer) => sameIssuer(issuer, expected.issuer)))
  )
    throw new ProviderNotIdentifiedError(expected.issuer);
  return code;
}
