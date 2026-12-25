// AUTHORED-BY Claude Opus 5.6
/**
 * What happens after a sign-in. The toolbar popup closes as soon as the provider's window takes
 * the focus, so these tests close it there and look at what the person finds next.
 */
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from '../fixtures';
import { completeOidcLogin, openPopup, performLogin, signInAddress, TEST_WEBID } from './helpers';

const SLOW = { timeout: 20_000 };
const NOTHING_SAVED = 'Sign-in was closed before it finished.';

async function sitePage(context: BrowserContext, title = 'Tide times'): Promise<Page> {
  const url = `https://news.example/${crypto.randomUUID()}`;
  await context.route(url, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><title>${title}</title><p>High water at noon.</p>`,
    }),
  );
  const page = await context.newPage();
  await page.goto(url);
  return page;
}

/** Press Sign in, and lose the popup to the provider's window as a person does. */
async function signInFrom(context: BrowserContext, popup: Page, address = TEST_WEBID) {
  await signInAddress(popup).fill(address);
  const opened = context.waitForEvent('page');
  await popup.getByRole('button', { name: 'Sign in', exact: true }).click();
  const provider = await opened;
  await popup.close();
  await provider.locator('#email').waitFor();
  return provider;
}

/** Chrome's own popup would show the answer first; count it instead of opening it. */
const holdPopup = (context: BrowserContext) =>
  context.serviceWorkers()[0].evaluate(() => {
    const opened = { count: 0 };
    Object.assign(globalThis, { opened });
    chrome.action.openPopup = async () => {
      opened.count++;
    };
  });

const savedDrafts = (context: BrowserContext) =>
  context
    .serviceWorkers()[0]
    .evaluate(async () => JSON.stringify(await chrome.storage.session.get(null)));

/** The session ends by itself: the provider no longer renews it. */
async function endSession(context: BrowserContext): Promise<void> {
  await context.serviceWorkers()[0].evaluate(async () => {
    const name = (await indexedDB.databases()).map((db) => db.name!);
    for (const each of name) {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open(each);
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      for (const store of db.objectStoreNames) {
        const objects = db.transaction(store, 'readwrite').objectStore(store);
        await new Promise<void>((resolve) => {
          objects.openCursor().onsuccess = (event) => {
            const cursor = (event.target as IDBRequest<IDBCursorWithValue | null>).result;
            if (!cursor) return resolve();
            if (cursor.value?.session?.expiresAt)
              cursor.update({
                ...cursor.value,
                session: { ...cursor.value.session, expiresAt: 0, refreshToken: 'ended' },
              });
            cursor.continue();
          };
        });
      }
      db.close();
    }
  });
}

test('signing in from the popup goes on to save the page the person was on', async ({
  context,
}) => {
  test.setTimeout(90_000);
  const site = await sitePage(context);
  const popup = await openPopup(context, site);
  await expect(popup.getByLabel('Then save “Tide times”')).toBeChecked();
  const provider = await signInFrom(context, popup);
  const opened = context.waitForEvent('page');
  await completeOidcLogin(provider);
  const save = await opened;
  await save.waitForURL('**/save/save.html?draft=*');
  await expect(save.getByLabel('Title', { exact: true })).toHaveValue('Tide times', SLOW);
  await expect(save.getByText(new URL(site.url()).host)).toBeVisible();
  await save.getByRole('button', { name: 'Save bookmark' }).click();
  await expect(save.getByRole('heading', { name: 'Saved to your bookmarks' })).toBeFocused(SLOW);
  await save.getByRole('button', { name: 'Undo' }).click();
  await expect(save.getByRole('heading', { name: 'Removed from your pod' })).toBeVisible(SLOW);
});

test('a sign-in for its own sake ends with who is signed in, said once', async ({ context }) => {
  test.setTimeout(90_000);
  const site = await sitePage(context);
  await holdPopup(context);
  const popup = await openPopup(context, site);
  await popup.getByLabel('Then save “Tide times”').uncheck();
  const provider = await signInFrom(context, popup);
  const windows = context.pages().length;
  await completeOidcLogin(provider);
  await expect.poll(() => savedDrafts(context), SLOW).toContain('signedIn');
  await expect
    .poll(() =>
      context
        .serviceWorkers()[0]
        .evaluate(() => (globalThis as unknown as { opened: { count: number } }).opened.count),
    )
    .toBe(1);
  const next = await openPopup(context, site);
  await expect(next.getByText('Signed in as Alex Wilder')).toBeInViewport({ ratio: 1 });
  expect(context.pages().filter((page) => page.url().includes('save.html'))).toEqual([]);
  expect(context.pages().length).toBeLessThanOrEqual(windows + 1);
  await next.reload();
  await expect(next.locator('#signed-in')).toBeVisible();
  await expect(next.getByText('Signed in as Alex Wilder')).toBeHidden();
});

test('while signing in, the popup leads to the window or stops it; the address is kept', async ({
  context,
}) => {
  const site = await sitePage(context);
  const provider = await signInFrom(context, await openPopup(context, site));
  let popup = await openPopup(context, site);
  await expect(
    popup.getByRole('heading', { name: 'Finish signing in in the other window' }),
  ).toBeVisible();
  await expect(popup.locator('#login-form')).toBeHidden();
  await popup.getByRole('button', { name: 'Show window' }).click();
  await expect
    .poll(() =>
      context.serviceWorkers()[0].evaluate(async () => {
        const window = await chrome.windows.getLastFocused({ populate: true });
        return window.tabs?.[0]?.url ?? '';
      }),
    )
    .toContain('localhost:3000');
  const closed = provider.waitForEvent('close');
  await popup.getByRole('button', { name: 'Cancel' }).click();
  await closed;
  await expect(signInAddress(popup)).toHaveValue(TEST_WEBID);
  await popup.close();

  // Closing the provider's window comes to the same thing.
  const again = await signInFrom(context, await openPopup(context, site));
  await again.close();
  await expect.poll(() => savedDrafts(context)).toContain(NOTHING_SAVED);
  popup = await openPopup(context, site);
  await expect(popup.getByRole('alert')).toHaveText(NOTHING_SAVED);
  await expect(popup.getByRole('alert')).toBeInViewport({ ratio: 1 });
  await expect(signInAddress(popup)).toHaveValue(TEST_WEBID);
  await expect(signInAddress(popup)).toBeInViewport({ ratio: 1 });
});

test('a save whose session ended goes on with what was typed, after a failed try too', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(120_000);
  await holdPopup(context);
  await performLogin(context, extensionId);
  const site = await sitePage(context);
  let popup = await openPopup(context, site);
  await popup.getByLabel('Title', { exact: true }).fill('Tides for Saturday');
  await endSession(context);
  await context.clearCookies();
  await popup.getByRole('button', { name: 'Save bookmark' }).click();
  const again = popup.getByRole('button', { name: 'Sign in and save' });
  await expect(again).toBeVisible(SLOW);
  await expect(popup.getByLabel('Title', { exact: true })).toHaveValue('Tides for Saturday');

  let opened = context.waitForEvent('page');
  await again.click();
  let provider = await opened;
  await popup.close();
  await provider.locator('#email').waitFor();
  await provider.close();
  await expect.poll(() => savedDrafts(context)).toContain(NOTHING_SAVED);
  popup = await openPopup(context, site);
  await expect(popup.getByText(/^Sign in to go on saving “Tide times”/)).toBeVisible();

  provider = await signInFrom(context, popup);
  opened = context.waitForEvent('page');
  await completeOidcLogin(provider);
  const save = await opened;
  await expect(save.getByLabel('Title', { exact: true })).toHaveValue('Tides for Saturday', SLOW);
  expect(await savedDrafts(context)).toContain('Tides for Saturday');

  popup = await openPopup(context, site);
  await popup.getByRole('button', { name: 'Account menu' }).click();
  await popup.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(popup.locator('#signed-out')).toBeVisible();
  expect(await savedDrafts(context)).not.toContain('Tides for Saturday');
});

test('the side panel keeps a save open while its account signs in again', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(90_000);
  await holdPopup(context);
  await performLogin(context, extensionId);
  const site = await sitePage(context);
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/sidepanel/sidepanel.html`);
  const launch = panel.getByRole('button', { name: 'Save this page' });
  await launch.waitFor();
  await site.bringToFront();
  // The panel is beside the page, so pressing its button leaves the page's tab active.
  await launch.evaluate((button: HTMLButtonElement) => button.click());
  await panel.getByLabel('Title', { exact: true }).fill('Tides for Sunday');
  await endSession(context);
  await context.clearCookies();
  await panel.getByRole('button', { name: 'Save bookmark' }).click();
  const opened = context.waitForEvent('page');
  await panel.getByRole('button', { name: 'Sign in and save' }).click(SLOW);
  const provider = await opened;
  await expect(
    panel.getByRole('heading', { name: 'Finish signing in in the other window' }),
  ).toBeVisible();
  await completeOidcLogin(provider);
  await expect(panel.getByRole('heading', { name: 'Saved to your bookmarks' })).toBeVisible(SLOW);
  await expect(panel.getByText('Tides for Sunday')).toBeVisible();
  await panel.getByRole('button', { name: 'Undo' }).click();
  await expect(panel.getByRole('heading', { name: 'Removed from your pod' })).toBeVisible(SLOW);
});
