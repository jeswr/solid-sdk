// AUTHORED-BY GPT-6.1-Sol (Codex)
import * as jose from 'jose';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initiateLogin, refreshSession } from '../src/background/auth-flow';
import { profileCredentials } from './profile-fixtures';

const WEBID = 'https://pod.example/alice/profile#me';
const ISSUER = 'https://issuer.example/';
const TOKEN = `${ISSUER}token`;
const CLIENT = 'https://app.example/clientid';
const JWKS = `${ISSUER}jwks`;
let signingKeys: Awaited<ReturnType<typeof jose.generateKeyPair>>;
let claims: Record<string, unknown>;
let mintIdToken: () => Promise<string>;
let discovery: Record<string, unknown>;
let storage: Map<string, unknown>;
let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
let exchangeSucceeds: boolean;
/** The `iss` values in the provider's answer. */
let answeredBy: string[];
let stalled: string | undefined;

beforeAll(async () => {
  signingKeys = await jose.generateKeyPair('ES256');
});

beforeEach(() => {
  claims = {};
  storage = new Map([['solid:session', { accessToken: 'fixture-legacy-unchanged' }]]);
  exchangeSucceeds = true;
  answeredBy = [ISSUER];
  stalled = undefined;
  discovery = {};
  mintIdToken = () =>
    new jose.SignJWT(claims)
      .setProtectedHeader({ alg: 'ES256', kid: 'k1' })
      .sign(signingKeys.privateKey);
  vi.stubGlobal('chrome', {
    runtime: { lastError: undefined },
    storage: {
      local: {
        get: async (key: string) => ({ [key]: storage.get(key) }),
        set: async (entries: Record<string, unknown>) => {
          for (const [key, value] of Object.entries(entries)) storage.set(key, value);
        },
        remove: async (key: string) => {
          storage.delete(key);
        },
      },
    },
    identity: {
      getRedirectURL: () => 'https://fixture.chromiumapp.org/callback',
      launchWebAuthFlow: ({ url }: { url: string }, callback: (url: string) => void) => {
        const query = new URL(url).searchParams;
        const state = query.get('state')!;
        const now = Math.floor(Date.now() / 1000);
        claims = {
          iss: ISSUER,
          aud: CLIENT,
          nonce: query.get('nonce'),
          sub: 'fixture-user',
          webid: WEBID,
          iat: now,
          exp: now + 3600,
          ...claims,
        };
        const answer = new URLSearchParams({ code: 'fixture-code', state });
        for (const iss of answeredBy) answer.append('iss', iss);
        callback(`https://fixture.chromiumapp.org/callback?${answer}`);
      },
    },
  });
  fetchMock = vi.fn(async (input, init) => {
    const url = input.toString();
    if (url === stalled) return new Response(new ReadableStream());
    if (url === WEBID)
      return new Response(`<${WEBID}> <http://www.w3.org/ns/solid/terms#oidcIssuer> <${ISSUER}> .`);
    if (url === `${ISSUER}.well-known/openid-configuration`)
      return Response.json({
        issuer: ISSUER,
        authorization_endpoint: `${ISSUER}authorize`,
        token_endpoint: TOKEN,
        jwks_uri: JWKS,
        ...discovery,
      });
    if (url === JWKS)
      return Response.json({
        keys: [{ ...(await jose.exportJWK(signingKeys.publicKey)), kid: 'k1', alg: 'ES256' }],
      });
    if (url === TOKEN) {
      expect(new URLSearchParams(init?.body as URLSearchParams).get('grant_type')).toBe(
        'authorization_code',
      );
      expect(
        jose.decodeProtectedHeader(new Headers(init?.headers).get('dpop')!).jwk,
      ).not.toHaveProperty('d');
      if (!exchangeSucceeds) return new Response('fixture denied', { status: 401 });
      return Response.json({
        access_token: 'fixture-access',
        refresh_token: 'fixture-refresh',
        id_token: await mintIdToken(),
        expires_in: 3600,
      });
    }
    throw new Error('Unexpected fixture URL');
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('profile-owned auth credentials', () => {
  it('returns the successful token set with its own non-extractable key for one atomic profile commit', async () => {
    const { session, keyPair } = await initiateLogin({ webId: WEBID, clientId: CLIENT });
    expect(session).toMatchObject({
      webId: WEBID,
      issuer: ISSUER,
      accessToken: 'fixture-access',
      refreshToken: 'fixture-refresh',
    });
    expect(keyPair.privateKey.extractable).toBe(false);
    await expect(crypto.subtle.exportKey('jwk', keyPair.privateKey)).rejects.toThrow();
    const tokenCall = fetchMock.mock.calls.find(([url]) => url.toString() === TOKEN)!;
    await expect(
      jose.jwtVerify(new Headers(tokenCall[1]?.headers).get('dpop')!, keyPair.publicKey),
    ).resolves.toBeDefined();
    expect(storage.get('solid:session')).toEqual({ accessToken: 'fixture-legacy-unchanged' });
    expect(storage.has('solid:auth-params')).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('leaves the existing credentials untouched after a failed exchange', async () => {
    exchangeSucceeds = false;
    await expect(initiateLogin({ webId: WEBID, clientId: CLIENT })).rejects.toThrow(
      'Token exchange failed',
    );
    expect(storage.get('solid:session')).toEqual({ accessToken: 'fixture-legacy-unchanged' });
  });

  it('signs in with the token shapes of other providers', async () => {
    // One provider names the account in `sub`; another adds the shared Solid audience.
    claims = { webid: undefined, sub: WEBID, iss: ISSUER.slice(0, -1) };
    await expect(initiateLogin({ webId: WEBID, clientId: CLIENT })).resolves.toMatchObject({
      session: { webId: WEBID },
    });
    claims = { aud: [CLIENT, 'solid'], azp: CLIENT };
    await expect(initiateLogin({ webId: WEBID, clientId: CLIENT })).resolves.toMatchObject({
      session: { webId: WEBID },
    });
  });

  it.each([
    ['names an account whose profile was not checked', { webid: 'https://pod.example/bob#me' }],
    ['belongs to another sign-in', { nonce: 'fixture-other' }],
  ])('rejects an ID token that %s and keeps the stored credentials', async (_name, changed) => {
    claims = changed;
    await expect(initiateLogin({ webId: WEBID, clientId: CLIENT })).rejects.toThrow(
      /ID token|account/,
    );
    expect(storage.get('solid:session')).toEqual({ accessToken: 'fixture-legacy-unchanged' });
  });

  const tokenRequests = () => fetchMock.mock.calls.filter(([url]) => String(url) === TOKEN);

  it.each([
    ['another provider', ['https://other.example/']],
    ['two providers', [ISSUER, 'https://other.example/']],
    ['the right provider twice', [ISSUER, ISSUER]],
  ])('sends no code when the answer names %s', async (_name, issuers) => {
    answeredBy = issuers;
    await expect(initiateLogin({ webId: WEBID, clientId: CLIENT })).rejects.toThrow(
      'Another provider answered',
    );
    expect(tokenRequests()).toHaveLength(0);
  });

  it.each([
    true,
    undefined,
  ])('sends no code and says why when the answer names no provider (advertised: %s)', async (supported) => {
    answeredBy = [];
    discovery = { authorization_response_iss_parameter_supported: supported };
    await expect(initiateLogin({ webId: WEBID, clientId: CLIENT })).rejects.toThrow(
      "issuer.example didn't confirm that this answer came from it",
    );
    expect(tokenRequests()).toHaveLength(0);
  });

  it.each([
    WEBID,
    `${ISSUER}.well-known/openid-configuration`,
    TOKEN,
    JWKS,
  ])('stops waiting for %s when its body never arrives', async (url) => {
    vi.useFakeTimers();
    try {
      stalled = url;
      const settled = vi.fn();
      const failure = initiateLogin({ webId: WEBID, clientId: CLIENT }).then(
        () => 'signed in',
        (error: Error) => {
          settled();
          return error.message;
        },
      );
      // Signing and hashing take real time before the later requests start.
      await vi.waitFor(() =>
        expect(fetchMock.mock.calls.some(([requested]) => String(requested) === url)).toBe(true),
      );
      await vi.advanceTimersByTimeAsync(14_000);
      expect(settled).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(await failure).toContain('took too long to answer');
      const signal = fetchMock.mock.calls.at(-1)?.[1]?.signal;
      expect(signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects an unsigned ID token', async () => {
    mintIdToken = async () => new jose.UnsecuredJWT(claims).encode();
    await expect(initiateLogin({ webId: WEBID, clientId: CLIENT })).rejects.toThrow('not signed');
  });

  it.each([
    'authorization_endpoint',
    'token_endpoint',
    'jwks_uri',
  ])('needs a secure %s before opening the provider', async (endpoint) => {
    const launch = vi.spyOn(chrome.identity, 'launchWebAuthFlow');
    for (const value of ['http://issuer.example/x', undefined]) {
      discovery = { [endpoint]: value };
      await expect(initiateLogin({ webId: WEBID, clientId: CLIENT })).rejects.toThrow(
        'insecure transport',
      );
    }
    expect(launch).not.toHaveBeenCalled();
  });

  it('refuses a cleartext account address without requesting it', async () => {
    await expect(initiateLogin({ webId: 'http://pod.example/alice#me' })).rejects.toThrow(
      'insecure transport',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses refresh with another profile key before any token egress', async () => {
    const a = await profileCredentials();
    const b = await profileCredentials('bob');
    await expect(refreshSession(a.session, b.keyPair)).rejects.toThrow('does not match');
    await expect(refreshSession({ ...a.session, dpopJkt: undefined }, a.keyPair)).rejects.toThrow(
      'does not match',
    );
    await expect(refreshSession({ ...a.session, refreshToken: null }, a.keyPair)).rejects.toThrow(
      'No refresh token',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reuses only the owning key for a nonce retry and returns rotated tokens without global persistence', async () => {
    const a = await profileCredentials();
    fetchMock.mockImplementation(async (_url, init) => {
      const proof = new Headers(init?.headers).get('dpop')!;
      const { payload } = await jose.jwtVerify(proof, a.keyPair.publicKey);
      expect(new URLSearchParams(init?.body as URLSearchParams).get('refresh_token')).toBe(
        a.session.refreshToken,
      );
      if (!payload.nonce)
        return new Response('', { status: 400, headers: { 'dpop-nonce': 'fixture-nonce' } });
      expect(payload.nonce).toBe('fixture-nonce');
      return Response.json({
        access_token: 'fixture-rotated-access',
        refresh_token: 'fixture-rotated-refresh',
        expires_in: 3600,
      });
    });
    const updated = await refreshSession(a.session, a.keyPair);
    expect(updated).toMatchObject({
      webId: a.session.webId,
      dpopJkt: a.session.dpopJkt,
      accessToken: 'fixture-rotated-access',
      refreshToken: 'fixture-rotated-refresh',
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(storage.get('solid:session')).toEqual({ accessToken: 'fixture-legacy-unchanged' });
  });
});
