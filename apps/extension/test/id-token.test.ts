// AUTHORED-BY Claude Opus 5.6
import * as jose from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { sameIssuer, verifyIdToken } from '../src/background/core/id-token';

const expected = {
  issuer: 'https://issuer.example/',
  clientId: 'https://app.example/clientid',
  nonce: 'fixture-nonce',
  webId: 'https://pod.example/alice/profile#me',
};
let key: Awaited<ReturnType<typeof jose.generateKeyPair>>;
let other: Awaited<ReturnType<typeof jose.generateKeyPair>>;
let keys: jose.JSONWebKeySet;

beforeAll(async () => {
  key = await jose.generateKeyPair('ES256');
  other = await jose.generateKeyPair('ES256');
  keys = { keys: [await jose.exportJWK(other.publicKey), await jose.exportJWK(key.publicKey)] };
});

const token = (claims: Record<string, unknown> = {}, signer = key.privateKey) => {
  const now = Math.floor(Date.now() / 1000);
  return new jose.SignJWT({
    iss: expected.issuer,
    aud: expected.clientId,
    nonce: expected.nonce,
    sub: 'user',
    webid: expected.webId,
    exp: now + 600,
    ...claims,
  })
    .setProtectedHeader({ alg: 'ES256' })
    .sign(signer);
};

describe('verifyIdToken', () => {
  it('accepts a token signed by any of the published keys', async () => {
    await expect(verifyIdToken(await token(), { ...expected, keys })).resolves.toBe(expected.webId);
    await expect(
      verifyIdToken(await token(), { ...expected, keys: { keys: [keys.keys[1]] } }),
    ).resolves.toBe(expected.webId);
  });

  it.each([
    ['expired', { exp: 1 }, 'expired'],
    ['without an expiry', { exp: undefined }, 'expired'],
    ['from another issuer', { iss: 'https://other.example/' }, 'another provider'],
    ['for another client', { aud: 'https://other.example/id' }, 'another client'],
    ['authorised for another client', { azp: 'https://other.example/id' }, 'another client'],
    ['with another nonce', { nonce: 'other' }, 'this sign-in'],
    ['without a nonce', { nonce: undefined }, 'this sign-in'],
    ['for another account', { webid: 'https://pod.example/bob#me' }, 'different account'],
    ['with an account that is not text', { webid: 5 }, 'different account'],
    ['naming no account URL', { webid: undefined }, 'different account'],
  ])('rejects a token %s', async (_name, claims, message) => {
    // One key and several keys take different paths through the signature check.
    for (const published of [keys, { keys: [keys.keys[1]] }])
      await expect(
        verifyIdToken(await token(claims), { ...expected, keys: published }),
      ).rejects.toThrow(message);
  });

  it('rejects a missing, unsigned or shared-secret token and an unpublished key', async () => {
    const stranger = await jose.generateKeyPair('ES256');
    const secret = await new jose.SignJWT({ webid: expected.webId })
      .setProtectedHeader({ alg: 'HS256' })
      .sign(new TextEncoder().encode('x'.repeat(32)));
    for (const value of [
      undefined,
      new jose.UnsecuredJWT({ webid: expected.webId }).encode(),
      secret,
      await token({}, stranger.privateKey),
    ])
      await expect(verifyIdToken(value, { ...expected, keys })).rejects.toThrow('ID token');
  });
});

it('ignores one trailing slash when comparing issuers', () => {
  expect(sameIssuer('https://a.example', 'https://a.example/')).toBe(true);
  expect(sameIssuer('https://a.example', 'https://a.example/realm')).toBe(false);
});
