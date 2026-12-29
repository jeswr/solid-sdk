// AUTHORED-BY Claude Opus 5.6
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProviderNotIdentifiedError } from '../src/background/core/authorization-response';
import {
  isBareSite,
  readPublicDocument,
  signInMessage,
  signInUrl,
  verifyClaimedAccount,
} from '../src/background/sign-in-address';

const VICTIM = 'https://victim.example/card#me';
const GOOD = 'https://good.example/';
const profile = (issuer: string, webId = VICTIM) =>
  `<${webId}> <http://www.w3.org/ns/solid/terms#oidcIssuer> <${issuer}> .`;
const serve = (reply: () => Response | Promise<Response>) => {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => reply());
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

afterEach(() => vi.unstubAllGlobals());

describe('signInUrl', () => {
  it.each([
    ['solidcommunity.net', 'https://solidcommunity.net/'],
    ['  login.inrupt.com ', 'https://login.inrupt.com/'],
    ['alex.solidcommunity.net/profile/card#me', 'https://alex.solidcommunity.net/profile/card#me'],
    ['pods.example:8443', 'https://pods.example:8443/'],
    ['localhost:3000', 'http://localhost:3000/'],
    ['https://a.example/x', 'https://a.example/x'],
  ])('reads %j as %s', (typed, url) => {
    expect(signInUrl(typed).href).toBe(url);
  });
  it.each([
    '',
    'alex',
    'two words.example',
    'javascript:alert(1)',
    'mailto:me@a.example',
    'http://a.example/',
    'ftp://a.example/',
    'https://me:pw@a.example/',
    'me@a.example',
    `a.example/${'x'.repeat(3_000)}`,
    null,
    {},
  ])('refuses %j in plain words', (typed) => {
    expect(() => signInUrl(typed)).toThrow(/Enter your provider|isn’t secure/);
  });
  it('tells a site from an account address', () => {
    expect(isBareSite(new URL('https://a.example/'))).toBe(true);
    expect(isBareSite(new URL('https://a.example/#me'))).toBe(false);
    expect(isBareSite(new URL('https://a.example/card'))).toBe(false);
  });
});

describe('verifyClaimedAccount', () => {
  it('accepts an account whose own profile lists the provider', async () => {
    const fetchMock = serve(() => new Response(profile('https://good.example')));
    expect((await verifyClaimedAccount(VICTIM, GOOD)).issuers).toEqual(['https://good.example']);
    expect(fetchMock.mock.calls[0][1]?.credentials).toBe('omit');
  });

  it.each([
    ['another provider', profile('https://real.example/')],
    ['no provider', `<${VICTIM}> <http://xmlns.com/foaf/0.1/name> "V" .`],
    ['a provider listed for someone else', profile(GOOD, 'https://victim.example/card#other')],
    ['a look-alike path', profile('https://good.example/evil')],
    ['a look-alike host', profile('https://good.example.evil.example/')],
    ['something that is not RDF', '<html>'],
  ])('refuses when the profile lists %s', async (_name, body) => {
    serve(() => new Response(body));
    await expect(verifyClaimedAccount(VICTIM, GOOD)).rejects.toThrow('Nothing was saved');
  });

  it('refuses when the profile cannot be read, moves to http, or is too large', async () => {
    serve(() => new Response('', { status: 500 }));
    await expect(verifyClaimedAccount(VICTIM, GOOD)).rejects.toThrow('Nothing was saved');
    serve(() => Promise.reject(new TypeError('offline')));
    await expect(verifyClaimedAccount(VICTIM, GOOD)).rejects.toThrow('Nothing was saved');
    serve(() =>
      Object.defineProperty(new Response(profile(GOOD)), 'url', {
        value: 'http://victim.example/',
      }),
    );
    await expect(verifyClaimedAccount(VICTIM, GOOD)).rejects.toThrow('Nothing was saved');
    serve(() => new Response(`${profile(GOOD)}#${'x'.repeat(1_000_001)}`));
    await expect(verifyClaimedAccount(VICTIM, GOOD)).rejects.toThrow('Nothing was saved');
  });

  it.each([
    'http://victim.example/card#me',
    'https://a:b@victim.example/card#me',
    'http://localhost:3000/card#me',
    'https://127.0.0.1/card#me',
    'not an address',
    undefined,
    { href: VICTIM },
  ])('never even asks for %j on a remote provider’s word', async (claimed) => {
    const fetchMock = serve(() => new Response(''));
    await expect(verifyClaimedAccount(claimed, GOOD)).rejects.toThrow('Nothing was saved');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

it('reads public documents without credentials', async () => {
  const fetchMock = serve(() => new Response('ok'));
  expect((await readPublicDocument('https://a.example/', 'text/turtle')).text).toBe('ok');
  expect(fetchMock.mock.calls[0][1]).toMatchObject({ credentials: 'omit' });
});

it('never shows a provider’s own error text', () => {
  const text = signInMessage(new Error('Authorization failed: call +1 555 0100 to unlock'));
  expect(text).not.toContain('555');
  expect(signInMessage(new Error('The user did not approve access.'))).toContain('closed');
  expect(signInMessage(new Error('At most 8 profiles.'))).toContain('8 accounts');
  expect(signInMessage(new ProviderNotIdentifiedError('https://old.example/'))).toMatch(
    /^old\.example didn't confirm/,
  );
  const slow = 'old.example took too long to answer. Try again later.';
  expect(signInMessage(new Error(slow))).toBe(slow);
  expect(signInMessage(new Error(`Authorization failed: call 555 ${slow}`))).not.toContain('555');
  expect(
    signInMessage(new Error('The provider signed in a different account from https://a.example/')),
  ).toContain('different account');
});
