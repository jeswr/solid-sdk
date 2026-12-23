// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from 'vitest';
import {
  authorizationCode,
  ISSUERS_WITHOUT_ISS,
  ProviderNotIdentifiedError,
} from '../src/background/core/authorization-response';

const ISSUER = 'https://issuer.example/';
const expected = { issuer: ISSUER, state: 's', sendsIssuer: false };
const answer = (fields: Record<string, string>) =>
  `https://fixture.chromiumapp.org/?${new URLSearchParams(fields)}`;

describe('the provider’s answer to a sign-in', () => {
  it('gives the code when the answer names the provider, with or without a last slash', () => {
    for (const iss of [ISSUER, 'https://issuer.example'])
      expect(authorizationCode(answer({ code: 'c', state: 's', iss }), expected)).toBe('c');
  });

  it('accepts an answer without a name only from a listed issuer that does not say it sends one', () => {
    const unnamed = answer({ code: 'c', state: 's' });
    const listed = ['https://issuer.example'];
    expect(authorizationCode(unnamed, expected, listed)).toBe('c');
    expect(() => authorizationCode(unnamed, expected)).toThrow(ProviderNotIdentifiedError);
    expect(() => authorizationCode(unnamed, expected, ['https://other.example/'])).toThrow(
      ProviderNotIdentifiedError,
    );
    expect(() => authorizationCode(unnamed, { ...expected, sendsIssuer: true }, listed)).toThrow(
      ProviderNotIdentifiedError,
    );
    // A listed issuer's answer is still refused when it names another provider.
    const other = answer({ code: 'c', state: 's', iss: 'https://other.example/' });
    expect(() => authorizationCode(other, expected, listed)).toThrow('Another provider');
  });

  it('lists only secure issuers', () => {
    for (const issuer of ISSUERS_WITHOUT_ISS) expect(new URL(issuer).protocol).toBe('https:');
  });

  it('reports a refusal and an answer from another sign-in', () => {
    const refused = answer({ error: 'access_denied', error_description: 'No', state: 's' });
    expect(() => authorizationCode(refused, expected)).toThrow('access_denied - No');
    expect(() => authorizationCode(answer({ state: 's' }), expected)).toThrow(
      'Authorization failed: unknown - ',
    );
    const stale = answer({ code: 'c', state: 'old', iss: ISSUER });
    expect(() => authorizationCode(stale, expected)).toThrow('does not belong to this sign-in');
  });
});
