// AUTHORED-BY Claude Opus 5.6
/** Signing in by provider, against the local server and against a provider that lies. */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import * as jose from 'jose';
import { expect, test } from '../fixtures';
import { completeOidcLogin, openAccounts, signInAddress, TEST_WEBID, WORK_WEBID } from './helpers';

/** A working provider that names whatever account it likes in its ID token. */
async function lyingProvider(claimed: string): Promise<{ server: Server; issuer: string }> {
  // Everything but the account is in order, so only the account can be the reason to refuse.
  const { privateKey, publicKey } = await jose.generateKeyPair('ES256');
  const keys = [{ ...(await jose.exportJWK(publicKey)), alg: 'ES256', kid: 'key' }];
  let nonce = '';
  const idToken = (issuer: string) =>
    new jose.SignJWT({ webid: claimed, nonce })
      .setProtectedHeader({ alg: 'ES256', kid: 'key' })
      .setIssuer(issuer)
      .setAudience('any')
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);
  const server = createServer(async (request, response) => {
    const issuer = `http://localhost:${(server.address() as AddressInfo).port}/`;
    const url = new URL(request.url ?? '/', issuer);
    const json = (value: unknown) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify(value));
    };
    if (url.pathname === '/.well-known/openid-configuration')
      json({
        issuer,
        authorization_endpoint: `${issuer}authorize`,
        token_endpoint: `${issuer}token`,
        jwks_uri: `${issuer}jwks`,
        registration_endpoint: `${issuer}register`,
      });
    else if (url.pathname === '/jwks') json({ keys });
    else if (url.pathname === '/register') json({ client_id: 'any' });
    else if (url.pathname === '/authorize') {
      nonce = url.searchParams.get('nonce') ?? '';
      const back = new URL(url.searchParams.get('redirect_uri') ?? '');
      back.searchParams.set('code', 'any');
      back.searchParams.set('state', url.searchParams.get('state') ?? '');
      back.searchParams.set('iss', issuer);
      response.writeHead(302, { location: back.href });
      response.end();
    } else if (url.pathname === '/token')
      json({
        access_token: 'attacker-token',
        refresh_token: 'attacker-refresh',
        id_token: await idToken(issuer),
        expires_in: 3600,
      });
    else {
      response.writeHead(404);
      response.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, 'localhost', resolve));
  return { server, issuer: `http://localhost:${(server.address() as AddressInfo).port}/` };
}

test('sign in with only a provider, then add a second account the same way', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(90_000);
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 340, height: 600 });
  await popup.goto(`chrome-extension://${extensionId}/popup/popup.html`);
  // One way in: no empty account list below the form.
  await expect(popup.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(popup.getByRole('button', { name: /^solidcommunity\.net/ })).toBeVisible();
  await expect(popup.getByRole('button', { name: 'Add account' })).toBeHidden();

  await signInAddress(popup).fill('localhost:3000');
  const first = context.waitForEvent('page');
  await popup.getByRole('button', { name: 'Sign in', exact: true }).click();
  await completeOidcLogin(await first);
  await expect(popup.locator('#account-menu')).toHaveAttribute('webid', TEST_WEBID);
  await expect(popup.getByRole('link', { name: 'Open my pod' })).toHaveAttribute(
    'href',
    'https://solid-suite.vercel.app/drive',
  );

  await context.clearCookies();
  await openAccounts(popup);
  await popup.getByRole('button', { name: 'Add account' }).click();
  await popup
    .getByRole('form', { name: 'Add account' })
    .getByRole('textbox')
    .fill('localhost:3000');
  const second = context.waitForEvent('page');
  await popup.keyboard.press('Enter');
  await completeOidcLogin(await second, 'work@example.com');
  await expect(popup.locator('#profile-list > li')).toHaveCount(2);
  const { profiles } = await popup.evaluate(() =>
    chrome.runtime.sendMessage({ type: 'SOLID_PROFILES_LIST' }),
  );
  expect(profiles.map(({ webId }: { webId: string }) => webId)).toEqual([TEST_WEBID, WORK_WEBID]);

  // Signed out, the account is offered again by name.
  await popup.getByRole('button', { name: 'Account menu' }).click();
  await popup.getByRole('menuitem', { name: 'Sign out' }).click();
  await popup.getByRole('button', { name: 'Remove Morgan Chen' }).waitFor();
});

test('refuse a provider that claims someone else’s account, and keep nothing', async ({
  context,
  extensionId,
}) => {
  const { server, issuer } = await lyingProvider(TEST_WEBID);
  try {
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup/popup.html`);
    await signInAddress(popup).fill(issuer);
    await popup.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(popup.locator('#login-form').getByRole('alert')).toHaveText(
      'This provider isn’t listed on that account, so we stopped the sign-in. Nothing was saved.',
    );
    const state = await popup.evaluate(() =>
      chrome.runtime.sendMessage({ type: 'SOLID_GET_STATE' }),
    );
    // The toolbar popup closes while the provider's window is open, so the reason is kept once.
    expect(state).toMatchObject({ isActive: false, webId: null, recentAccounts: [] });
    expect(state.signInError).toContain('Nothing was saved');
    const { profiles } = await popup.evaluate(() =>
      chrome.runtime.sendMessage({ type: 'SOLID_PROFILES_LIST' }),
    );
    expect(profiles).toEqual([]);
  } finally {
    server.close();
  }
});

test('a web page can’t start a provider sign-in', async ({ context, extensionId: _ }) => {
  const page = await context.newPage();
  await page.goto('http://localhost:8080');
  // The page's only channel is the content script, which forwards a fixed list of requests.
  const reply = await page.evaluate(
    () =>
      new Promise((resolve) => {
        addEventListener('message', (event) => {
          if (event.data?.requestId === 'forged' && event.data.type !== 'SOLID_SIGN_IN')
            resolve(event.data);
        });
        for (const type of ['SOLID_SIGN_IN', 'SOLID_SAVE_COMMIT', 'SOLID_SAVE_DRAFT'])
          postMessage(
            { channel: 'solid-browser-ext', requestId: 'forged', type, address: 'evil.example' },
            '*',
          );
        setTimeout(() => resolve('no reply'), 1_500);
      }),
  );
  expect(context.pages().every((open) => !open.url().includes('evil.example'))).toBe(true);
  expect(JSON.stringify(reply)).not.toContain('"ok":true');
});
