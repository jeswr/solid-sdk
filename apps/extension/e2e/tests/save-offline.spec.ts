// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/** Saving without a connection, against the local Community Solid Server. */
import { createBookmarkRepository } from '@jeswr/solid-bookmark/pod';
import { createPodClient } from '@jeswr/storage-client';
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from '../fixtures';
import { ownerFetch } from '../setup/owner-fetch';
import {
  completeOidcLogin,
  endSession,
  expireAccessToken,
  openPopup,
  performLogin,
  TEST_WEBID,
} from './helpers';
import { checkPermissionAccessibility, setPermissionViewport } from './permission-a11y';

const SLOW = { timeout: 20_000 };
const OFFLINE = 'You’re offline. We’ll save this when you’re back.';

async function story(context: BrowserContext): Promise<{ page: Page; url: string }> {
  const url = `https://news.example/offline-${crypto.randomUUID()}`;
  await context.route(url, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>A long read</title>' }),
  );
  const page = await context.newPage();
  await page.goto(url);
  return { page, url };
}

/** Playwright's own offline switch doesn't reach an extension's worker, so its network is cut there. */
async function disconnect(context: BrowserContext): Promise<void> {
  await context.serviceWorkers()[0].evaluate(() => {
    const worker = globalThis as unknown as { held?: typeof fetch; fetch: typeof fetch };
    worker.held = worker.fetch;
    worker.fetch = () => Promise.reject(new TypeError('Failed to fetch'));
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
  });
}
async function reconnect(context: BrowserContext, tell = true): Promise<void> {
  await context.serviceWorkers()[0].evaluate((event) => {
    const worker = globalThis as unknown as { held: typeof fetch; fetch: typeof fetch };
    worker.fetch = worker.held;
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    if (event) dispatchEvent(new Event('online'));
  }, tell);
}
async function saved(url: string) {
  const fetch = await ownerFetch(TEST_WEBID, 'test@example.com');
  const { storage } = await createPodClient({
    fetch,
    storage: 'http://localhost:3000/test-pod/',
  });
  const { items } = await createBookmarkRepository({ storage, fetch, profile: TEST_WEBID }).list();
  return items.map(({ data }) => data).filter((bookmark) => bookmark.url === url);
}

test('keeps the account and sends a bookmark once after a sign-in provider outage', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(120_000);
  await performLogin(context, extensionId);
  const { page, url } = await story(context);
  await context.serviceWorkers()[0].evaluate(() => {
    // Fail only the next renewal. The scheduled retry goes to the real local provider.
    const send = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      if (
        init?.body instanceof URLSearchParams &&
        init.body.get('grant_type') === 'refresh_token'
      ) {
        globalThis.fetch = send;
        return new Response(null, { status: 503, headers: { 'Retry-After': '30' } });
      }
      return send(input, init);
    };
  });
  await expireAccessToken(context);
  const popup = await openPopup(context, page);
  const notice = popup.locator('#account-notice');
  await expect(notice).toContainText(/couldn’t reach your sign-in provider.*try again/i);
  await expect(popup.locator('#signed-in')).toBeVisible();
  await popup.getByLabel('Title', { exact: true }).fill('After the outage');
  await popup.getByRole('button', { name: 'Save bookmark' }).press('Enter');
  await expect(
    popup.getByRole('heading', { name: 'Your save was added to the waiting list.' }),
  ).toBeFocused();
  await expect(popup.locator('#waiting summary')).toBeVisible();
  await expect(popup.locator('#waiting')).toContainText(
    /couldn’t reach your sign-in provider.*try again/i,
  );
  expect(await saved(url)).toEqual([]);
  await expect(notice).toBeHidden({ timeout: 65_000 });
  await expect(popup.locator('#signed-in')).toBeVisible();
  await expect(popup.locator('#waiting summary')).toBeHidden(SLOW);
  await expect(popup.getByText(/couldn’t reach your sign-in provider/i)).toHaveCount(0);
  expect(await saved(url)).toMatchObject([{ title: 'After the outage' }]);
});

test('a page saved offline waits, is listed everywhere, and is sent once when back', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(120_000);
  await performLogin(context, extensionId);
  const { page, url } = await story(context);
  const popup = await openPopup(context, page);
  await disconnect(context);
  await popup.getByLabel('Title').fill('Read on the train');
  await popup.getByRole('button', { name: 'Save bookmark' }).click();
  await expect(popup.getByRole('heading', { name: OFFLINE })).toBeFocused();
  const summary = popup.locator('summary', { hasText: '1 page waiting to be saved' });
  await summary.click();
  await expect(popup.getByText('For Alex Wilder (localhost:3000)')).toBeVisible();

  // Asking while still offline says so and keeps it, with the focus where it was.
  const send = popup.getByRole('button', { name: 'Save now: Read on the train' });
  await send.press('Enter');
  await expect(popup.getByText('You’re still offline.')).toBeVisible();
  await expect(send).toBeFocused();
  for (const width of [320, 1280])
    for (const theme of ['light', 'dark'] as const) {
      await setPermissionViewport(popup, width, theme);
      await checkPermissionAccessibility(
        popup,
        'main',
        'main, #waiting, .save-waiting li, .save-actions',
        `save-waiting-${width}-${theme}`,
      );
    }
  const others: Page[] = [];
  for (const path of ['sidepanel/sidepanel.html', 'save/save.html']) {
    const other = await context.newPage();
    await other.goto(`chrome-extension://${extensionId}/${path}`);
    await expect(other.getByText('1 page waiting to be saved').first()).toBeVisible();
    others.push(other);
  }
  expect(await saved(url)).toEqual([]);

  await reconnect(context);
  for (const surface of [popup, ...others])
    await expect(surface.locator('#waiting summary')).toBeHidden(SLOW);
  await expect(popup.getByText('Nothing is waiting to be saved.')).toBeVisible();
  expect(await saved(url)).toMatchObject([{ title: 'Read on the train' }]);
});

test('opening the popup sends what waits, and signing out removes it', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(120_000);
  await performLogin(context, extensionId);
  const { page, url } = await story(context);
  let popup = await openPopup(context, page);
  await disconnect(context);
  await popup.getByRole('button', { name: 'Save bookmark' }).click();
  await expect(popup.getByRole('heading', { name: OFFLINE })).toBeVisible();
  await popup.close();
  await reconnect(context, false);
  popup = await openPopup(context, page);
  await expect(popup.getByLabel('Title')).toBeVisible();
  await expect.poll(async () => (await saved(url)).length, SLOW).toBe(1);

  await disconnect(context);
  await popup.reload();
  await popup.getByRole('button', { name: /^Save (bookmark|another copy)$/ }).click();
  await expect(popup.getByText('1 page waiting to be saved').first()).toBeVisible();
  await popup.getByRole('button', { name: 'Account menu' }).click();
  await popup.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(popup.locator('#signed-out')).toBeVisible(SLOW);
  await expect(popup.locator('#waiting summary')).toBeHidden();
  const left = await popup.evaluate(async () => JSON.stringify(await chrome.storage.local.get()));
  expect(left).not.toContain(url);
});

test('rechecks an expired offline account on reconnect before any save is requested', async ({
  context,
  extensionId,
}) => {
  await performLogin(context, extensionId);
  const { page } = await story(context);
  await disconnect(context);
  await endSession(context);
  const popup = await openPopup(context, page);
  await expect(popup.getByLabel('Title', { exact: true })).toHaveValue('A long read');
  await expect(popup.locator('#waiting summary')).toBeHidden();
  await reconnect(context);
  await expect(popup.locator('#signed-out')).toBeVisible(SLOW);
  await expect(popup.getByRole('button', { name: 'Save bookmark' })).toBeHidden();
  await expect(popup.locator('#waiting summary')).toBeHidden();
});

test('keeps a page through offline expiry and waits for its owner after a refused refresh', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(120_000);
  await performLogin(context, extensionId);
  const { page, url } = await story(context);
  await disconnect(context);
  await endSession(context);
  const popup = await openPopup(context, page);
  await popup.getByLabel('Title', { exact: true }).fill('Back after the train');
  await popup.getByRole('button', { name: 'Save bookmark' }).press('Enter');
  await expect(popup.getByRole('heading', { name: OFFLINE })).toBeFocused();
  await expect(popup.locator('#waiting summary')).toBeVisible();
  await reconnect(context);
  await expect(popup.locator('#signed-out')).toBeVisible(SLOW);
  const waiting = popup.getByRole('region', { name: 'Waiting to be saved' });
  await expect(waiting.getByText('Sign in to save these.')).toBeVisible();
  await expect(waiting.getByText('Back after the train')).toBeVisible();
  await expect(waiting.getByRole('button', { name: /Save now/ })).toHaveCount(0);
  expect(await saved(url)).toEqual([]);
  await context.clearCookies();
  const provider = context.waitForEvent('page');
  await waiting.getByRole('button', { name: 'Sign in: Alex Wilder' }).press('Enter');
  await completeOidcLogin(await provider);
  await expect(popup.locator('#signed-in')).toBeVisible(SLOW);
  await expect(popup.locator('#waiting summary')).toBeHidden(SLOW);
  expect(await saved(url)).toMatchObject([{ title: 'Back after the train' }]);
});
