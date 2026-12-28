// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.1-Sol (Codex)
import * as jose from 'jose';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initiateLogin, RefreshRefused, refreshSession } from '../src/background/auth-flow';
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
let tokenFields: Record<string, unknown>;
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
  tokenFields = {};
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
        ...tokenFields,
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

  it('answers one token endpoint nonce challenge during sign-in with the same key and code', async () => {
    const provider = fetchMock.getMockImplementation()!;
    const sent: RequestInit[] = [];
    fetchMock.mockImplementation(async (url, init) => {
      if (String(url) === TOKEN && init) {
        sent.push(init);
        if (sent.length === 1)
          return Response.json(
            { error: 'use_dpop_nonce' },
            {
              status: 400,
              headers: { 'DPoP-Nonce': 'provider-challenge' },
            },
          );
      }
      return provider(url, init);
    });
    const { keyPair, session } = await initiateLogin({ webId: WEBID, clientId: CLIENT });
    expect(session.accessToken).toBe('fixture-access');
    expect(sent).toHaveLength(2);
    expect(String(sent[1].body)).toBe(String(sent[0].body));
    const proofs = await Promise.all(
      sent.map((init) => {
        expect(init.redirect).toBe('error');
        return jose.jwtVerify(new Headers(init.headers).get('dpop') ?? '', keyPair.publicKey);
      }),
    );
    expect(proofs[0].payload.nonce).toBeUndefined();
    expect(proofs[1].payload.nonce).toBe('provider-challenge');
    expect(proofs[1].payload.jti).not.toBe(proofs[0].payload.jti);
  });

  it.each([
    'denied',
    'repeated',
    'cancelled',
  ])('stops a %s authorization-code challenge', async (mode) => {
    const provider = fetchMock.getMockImplementation()!;
    const controller = new AbortController();
    let calls = 0;
    fetchMock.mockImplementation(async (url, init) => {
      if (String(url) !== TOKEN) return provider(url, init);
      calls++;
      if (mode === 'cancelled') controller.abort();
      return Response.json(
        { error: mode === 'denied' ? 'invalid_grant' : 'use_dpop_nonce' },
        {
          status: 401,
          headers: { 'DPoP-Nonce': 'challenge' },
        },
      );
    });
    await expect(
      initiateLogin({ webId: WEBID, clientId: CLIENT, signal: controller.signal }),
    ).rejects.toThrow(mode === 'cancelled' ? /cancelled/ : /Token exchange failed/);
    expect(calls).toBe(mode === 'repeated' ? 2 : 1);
    expect(fetchMock.mock.calls.some(([url]) => String(url) === JWKS)).toBe(false);
  });

  it.each([
    { access_token: ' ' },
    { refresh_token: '' },
    { expires_in: -1 },
    { expires_in: '3600' },
    { expires_in: null },
    { error: 'invalid_grant' },
  ])('does not accept unusable initial credentials (%j)', async (fields) => {
    tokenFields = fields;
    await expect(initiateLogin({ webId: WEBID, clientId: CLIENT })).rejects.toThrow(/usable token/);
    expect(storage.get('solid:session')).toEqual({ accessToken: 'fixture-legacy-unchanged' });
  });

  it.each([
    'login',
    'refresh',
  ])('counts time spent waiting for a %s reply against its lifetime', async (mode) => {
    const { session, keyPair } = await profileCredentials();
    tokenFields = { expires_in: 2 };
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    const provider = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input, init) => {
      if (mode === 'refresh') {
        clock.mockReturnValue(now + 3000);
        return Response.json({ access_token: 'expired', expires_in: 2 });
      }
      if (String(input) === JWKS) clock.mockReturnValue(now + 3000);
      return provider(input, init);
    });
    try {
      const pending =
        mode === 'login'
          ? initiateLogin({ webId: WEBID, clientId: CLIENT })
          : refreshSession(session, keyPair);
      await expect(pending).rejects.toThrow(/usable token/);
    } finally {
      clock.mockRestore();
    }
  });

  it('stops reading a provider response that exceeds the sign-in document limit', async () => {
    const { session, keyPair } = await profileCredentials();
    const cancel = vi.fn();
    fetchMock.mockResolvedValueOnce(
      new Response(
        new ReadableStream(
          {
            start(controller) {
              controller.enqueue(
                new TextEncoder().encode(JSON.stringify({ access_token: 'a'.repeat(1_000_000) })),
              );
            },
            pull(controller) {
              controller.close();
            },
            cancel,
          },
          { highWaterMark: 0 },
        ),
      ),
    );
    await expect(refreshSession(session, keyPair)).rejects.toThrow(/usable token/);
    expect(cancel).toHaveBeenCalledOnce();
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

  it.each([
    ['a refused grant', 'invalid_grant', ''],
    ['a refused token', '', 'DPoP error="invalid_token"'],
    ['a refused client', 'invalid_client', 'DPoP error="use_dpop_nonce"'],
  ])('stops on %s even when the provider offered a new nonce', async (_, error, challenge) => {
    const { session, keyPair } = await profileCredentials();
    fetchMock.mockResolvedValueOnce(
      new Response(error ? JSON.stringify({ error }) : null, {
        status: 401,
        headers: { 'DPoP-Nonce': 'fresh', 'WWW-Authenticate': challenge },
      }),
    );
    await expect(refreshSession(session, keyPair)).rejects.toThrow('Token refresh failed');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['rate limit', () => new Response('Try later', { status: 429 })],
    ['provider maintenance', () => Response.json({ message: 'offline' }, { status: 503 })],
    ['unreadable JSON', () => new Response('{', { status: 503 })],
    ['request timeout', () => new Response(null, { status: 408 })],
    ['bad gateway', () => new Response('Unavailable', { status: 502 })],
    ['gateway timeout', () => new Response(null, { status: 504 })],
    ['internal error', () => Response.json({ error: 'server_error' }, { status: 500 })],
    ['other server failure', () => new Response(null, { status: 599 })],
    ['missing endpoint', () => new Response(null, { status: 404 })],
    [
      'gateway describing an error rather than refusing the grant',
      () =>
        new Response(null, {
          status: 503,
          headers: {
            'WWW-Authenticate': 'DPoP error_description="See error=invalid_grant, for example"',
          },
        }),
    ],
    [
      'rate limit with a challenge unrelated to the refresh grant',
      () =>
        new Response(null, {
          status: 429,
          headers: { 'WWW-Authenticate': 'DPoP error="invalid_token"' },
        }),
    ],
  ] as const)('defers a refresh during a %s without an immediate retry', async (_, reply) => {
    const { session, keyPair } = await profileCredentials();
    fetchMock.mockResolvedValueOnce(reply());
    await expect(refreshSession(session, keyPair)).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    [400, 'invalid_request'],
    [401, 'invalid_token'],
    [403, 'forbidden'],
    [408, 'invalid_grant'],
    [429, 'invalid_client'],
    [503, 'invalid_grant'],
    [502, 'invalid_client'],
    [200, 'invalid_grant'],
  ] as const)('treats a conclusive refusal as final (%s, %s)', async (status, error) => {
    const { session, keyPair } = await profileCredentials();
    fetchMock.mockResolvedValueOnce(
      Response.json({ error }, { status, headers: { 'Retry-After': '120', 'DPoP-Nonce': 'next' } }),
    );
    await expect(refreshSession(session, keyPair)).rejects.toBeInstanceOf(RefreshRefused);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not let a retry hint hide an explicit grant refusal in the challenge', async () => {
    const { session, keyPair } = await profileCredentials();
    fetchMock.mockResolvedValueOnce(
      new Response(null, {
        status: 503,
        headers: { 'WWW-Authenticate': 'DPoP error="invalid_grant"', 'Retry-After': '70' },
      }),
    );
    await expect(refreshSession(session, keyPair)).rejects.toBeInstanceOf(RefreshRefused);
  });

  it('waits when the connection drops while reading a nonce challenge', async () => {
    const { session, keyPair } = await profileCredentials();
    fetchMock.mockResolvedValueOnce(
      new Response(
        new ReadableStream({
          start(controller) {
            controller.error(new TypeError('Connection dropped'));
          },
        }),
        {
          status: 401,
          headers: {
            'DPoP-Nonce': 'next',
            'WWW-Authenticate': 'DPoP error="use_dpop_nonce"',
            'Retry-After': '85',
          },
        },
      ),
    );
    await expect(refreshSession(session, keyPair)).resolves.toEqual({ retryAfterMs: 85_000 });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it.each([
    '{',
    'x'.repeat(1_000_001),
  ])('rejects a complete malformed or oversized success body', async (body) => {
    const { session, keyPair } = await profileCredentials();
    fetchMock.mockResolvedValueOnce(new Response(body));
    await expect(refreshSession(session, keyPair)).rejects.toBeInstanceOf(RefreshRefused);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it.each([
    ['75', 75_000],
    ['0', 30_000],
    ['99999999999999999999', 300_000],
    ['Sun, 27 Dec 2026 10:02:00 GMT', 120_000],
    ['Sun, 27 Dec 2026 09:00:00 GMT', 30_000],
    ['Sun, 27 Dec 2026 18:00:00 GMT', 300_000],
    ['-1', undefined],
    ['1.5', undefined],
    ['invalid', undefined],
  ] as const)('bounds a provider Retry-After of %s', async (value, after) => {
    const { session, keyPair } = await profileCredentials();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-27T10:00:00Z'));
    try {
      fetchMock.mockResolvedValueOnce(
        new Response('Busy', { status: 429, headers: { 'Retry-After': value } }),
      );
      await expect(refreshSession(session, keyPair)).resolves.toEqual(
        after === undefined ? null : { retryAfterMs: after },
      );
      expect(fetchMock).toHaveBeenCalledOnce();
    } finally {
      clock.mockRestore();
    }
  });

  it.each([
    'online',
    'nonce retry',
    'interrupted body',
  ])('defers a lost reply (%s)', async (loss) => {
    const { session, keyPair } = await profileCredentials();
    vi.stubGlobal('navigator', { onLine: true });
    if (loss === 'nonce retry')
      fetchMock.mockResolvedValueOnce(
        new Response(null, { status: 401, headers: { 'DPoP-Nonce': 'next' } }),
      );
    if (loss === 'interrupted body')
      fetchMock.mockResolvedValueOnce(
        new Response(
          new ReadableStream({
            start(controller) {
              controller.error(new TypeError('Connection lost'));
            },
          }),
        ),
      );
    else fetchMock.mockRejectedValueOnce(new TypeError('Connection lost'));
    await expect(refreshSession(session, keyPair)).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(loss === 'nonce retry' ? 2 : 1);
  });

  it('preserves cancellation instead of scheduling renewal on a caller abort', async () => {
    const { session, keyPair } = await profileCredentials();
    const caller = new AbortController();
    const reason = new Error('Closed');
    fetchMock.mockImplementationOnce(async () => {
      caller.abort(reason);
      throw new TypeError('network interrupted');
    });
    await expect(refreshSession(session, keyPair, caller.signal)).rejects.toBe(reason);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(['headers', 'body'])('bounds a refresh stalled on response %s', async (stage) => {
    const { session, keyPair } = await profileCredentials();
    const clock = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(clock.signal);
    fetchMock.mockImplementationOnce(async (_input, init) => {
      const { signal } = init!;
      if (stage === 'headers')
        return new Promise<Response>((_, reject) =>
          signal!.addEventListener('abort', () => reject(signal!.reason)),
        );
      return new Response(
        new ReadableStream({
          start: (controller) =>
            signal!.addEventListener('abort', () => controller.error(signal!.reason)),
        }),
      );
    });
    try {
      const caller = new AbortController();
      const pending = refreshSession(
        session,
        keyPair,
        stage === 'headers' ? caller.signal : undefined,
      );
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
      expect(timeout).toHaveBeenCalledWith(15_000);
      clock.abort(new DOMException('Deadline', 'TimeoutError'));
      await expect(pending).resolves.toBeNull();
      expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
      expect(caller.signal.aborted).toBe(false);
    } finally {
      timeout.mockRestore();
    }
  });

  it('answers an explicit nonce challenge once', async () => {
    const { session, keyPair } = await profileCredentials();
    fetchMock
      .mockResolvedValueOnce(
        Response.json(
          { error: 'use_dpop_nonce' },
          { status: 400, headers: { 'DPoP-Nonce': 'fresh' } },
        ),
      )
      .mockResolvedValueOnce(Response.json({ access_token: 'renewed' }));
    await expect(refreshSession(session, keyPair)).resolves.toMatchObject({
      accessToken: 'renewed',
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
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

describe('signing in with only a provider', () => {
  const VICTIM = 'https://victim.example/card#me';
  let profiles: Record<string, string>;
  beforeEach(() => {
    const lists = (webId: string, issuer: string) =>
      `<${webId}> <http://www.w3.org/ns/solid/terms#oidcIssuer> <${issuer}>; <http://xmlns.com/foaf/0.1/name> "Name" .`;
    profiles = { [WEBID]: lists(WEBID, ISSUER), [VICTIM]: lists(VICTIM, 'https://real.example/') };
    const provider = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input, init) => {
      const url = input.toString();
      if (profiles[url]) return new Response(profiles[url]);
      return url.startsWith(ISSUER) ? provider(input, init) : new Response('', { status: 404 });
    });
  });
  const signIn = () => initiateLogin({ address: 'issuer.example', clientId: CLIENT });

  it('takes the account from the provider and checks it against the account’s own profile', async () => {
    const result = await signIn();
    expect(result.session).toMatchObject({ webId: WEBID, issuer: ISSUER });
    expect(result.name).toBe('Name');
    expect(fetchMock.mock.calls.map(([url]) => url.toString())).toContain(WEBID);
  });

  it('refuses a provider that names someone else’s account', async () => {
    claims = { webid: VICTIM };
    await expect(signIn()).rejects.toThrow('This provider isn’t listed on that account');
  });

  it.each([
    [[]],
    [['https://other.example/']],
  ])('sends no code to a provider whose answer names %j', async (named) => {
    answeredBy = named;
    await expect(signIn()).rejects.toThrow(/stopped/);
    expect(fetchMock.mock.calls.map(([url]) => url.toString())).not.toContain(TOKEN);
  });

  it('refuses another account than the one asked for, even when its profile lists the provider', async () => {
    profiles[VICTIM] = profiles[WEBID].replaceAll(WEBID, VICTIM);
    for (const start of [{ webId: WEBID }, { address: WEBID }]) {
      claims = { webid: VICTIM };
      await expect(initiateLogin({ ...start, clientId: CLIENT })).rejects.toThrow(
        'a different account',
      );
    }
  });

  it.each([
    ['is unsigned', async () => new jose.UnsecuredJWT(claims).encode()],
    ['is missing', async () => undefined as unknown as string],
  ])('refuses an ID token that %s', async (_name, mint) => {
    mintIdToken = mint;
    await expect(signIn()).rejects.toThrow('ID token');
    expect(fetchMock.mock.calls.map(([url]) => url.toString())).not.toContain(WEBID);
  });

  it.each([
    { nonce: 'fixture-other' },
    { aud: 'https://other.example/clientid' },
    { webid: undefined },
    { webid: 42 },
  ])('refuses an ID token with %j', async (changed) => {
    claims = changed;
    await expect(signIn()).rejects.toThrow('ID token');
  });

  it.each([
    undefined,
    'https://other.example/',
    `${ISSUER}tenant`,
  ])('refuses an ID token issued by %s', async (issuer) => {
    claims = { iss: issuer };
    await expect(signIn()).rejects.toThrow('ID token');
  });

  it.each([
    [{ issuer: 'https://other.example/' }],
    [{ issuer: undefined }],
    [{ token_endpoint: 'http://issuer.example/token' }],
    [{ authorization_endpoint: 'javascript:alert(1)' }],
    [{ authorization_endpoint: 'http://localhost:8080/' }],
    [{ token_endpoint: 'https://127.0.0.1/token' }],
    [{ registration_endpoint: 'http://issuer.example/register' }],
    [{ token_endpoint: undefined }],
    [{ jwks_uri: undefined }],
    [{ jwks_uri: 'http://localhost:8080/keys' }],
  ])('refuses a provider whose settings say %j before any window opens', async (change) => {
    const launch = vi.spyOn(chrome.identity, 'launchWebAuthFlow');
    discovery = change;
    await expect(signIn()).rejects.toThrow('couldn’t find a provider');
    expect(launch).not.toHaveBeenCalled();
  });
});
