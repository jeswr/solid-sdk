// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/**
 * What a person meets day to day, at the size each window really opens: the answer to what they
 * just did, and the button for what comes next, are on screen without scrolling.
 */
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from '../fixtures';
import {
  clickClosingControl,
  completeOidcLogin,
  endSession,
  grantOrigin,
  openOriginConsent,
  openPopup,
  performLogin,
  signInAddress,
  TEST_WEBID,
} from './helpers';

const SLOW = { timeout: 20_000 };
const RECIPE = {
  '@context': 'https://schema.org',
  '@type': 'Recipe',
  name: 'Lentil soup',
  recipeIngredient: ['200 g lentils', '1 onion'],
  recipeInstructions: ['Soften the onion.', 'Simmer.'],
};

async function recipePage(context: BrowserContext): Promise<Page> {
  const url = `https://kitchen.example/${crypto.randomUUID()}`;
  await context.route(url, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><title>Soup</title><script type="application/ld+json">${JSON.stringify(RECIPE)}</script>`,
    }),
  );
  const page = await context.newPage();
  await page.goto(url);
  return page;
}

/** Wholly inside the window, and not covered by anything else in it. */
async function expectOnScreen(page: Page, name: string): Promise<void> {
  const button = page.getByRole('button', { name, exact: true });
  await expect(button).toBeInViewport({ ratio: 1 });
  expect(
    await button.evaluate((node) => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    }),
  ).toBe(true);
}

// The error and "Finish in the window that opens" were below the bottom of the popup.
test('the popup shows how a sign-in is going, and why it failed, without scrolling', async ({
  context,
}) => {
  const site = await recipePage(context);
  const popup = await openPopup(context, site);
  await signInAddress(popup).fill('http://localhost:3000/nobody/profile/card#me');
  await popup.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(popup.getByRole('alert')).not.toBeEmpty(SLOW);
  await expect(popup.getByRole('alert')).toBeInViewport({ ratio: 1 });

  await signInAddress(popup).fill(TEST_WEBID);
  const opened = context.waitForEvent('page');
  await popup.getByRole('button', { name: 'Sign in', exact: true }).click();
  const provider = await opened;
  await provider.locator('#email').waitFor();
  const status = popup.getByRole('heading', { name: 'Finish signing in in the other window' });
  await expect(status).toBeInViewport({ ratio: 1 });
  await provider.close();
  await expect(popup.getByRole('alert')).toHaveText('Sign-in was closed before it finished.');
  await expect(popup.getByRole('alert')).toBeInViewport({ ratio: 1 });
});

// "Save recipe" was below the bottom of the popup, and six Tab presses away.
test('a recipe saves with one key from the popup, and its button is always in view', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(90_000);
  await performLogin(context, extensionId);
  const popup = await openPopup(context, await recipePage(context));
  const name = popup.getByLabel('Name', { exact: true });
  await expect(name).toBeFocused();
  await expectOnScreen(popup, 'Save recipe');
  // A field reached with the keyboard is not hidden behind the button either.
  for (const summary of await popup.locator('.save-more summary').all()) await summary.click();
  await name.focus();
  for (let i = 0; i < 4; i++) {
    await popup.keyboard.press('Tab');
    const covered = await popup.evaluate(() => {
      const bar = document.querySelector('.save-bar')!.getBoundingClientRect();
      const at = document.activeElement!.getBoundingClientRect();
      return !document.activeElement!.closest('.save-bar') && at.bottom > bar.top + 1;
    });
    expect(covered).toBe(false);
  }
  await name.press('Enter');
  await expect(popup.getByRole('heading', { name: 'Saved to your recipes' })).toBeFocused(SLOW);
  await popup.getByRole('button', { name: 'Undo' }).click();
  await expect(popup.getByRole('heading', { name: 'Removed from your pod' })).toBeVisible(SLOW);
});

// Only a right-click on the toolbar icon led to the list, and nothing said a site was on it.
test('the popup says when this site has access and leads to where that is changed', async ({
  context,
  extensionId,
}) => {
  await performLogin(context, extensionId);
  const site = await context.newPage();
  await site.goto('http://localhost:8080');
  let popup = await openPopup(context, site);
  await expect(popup.getByRole('button', { name: 'Sites with access' })).toBeVisible();
  await expect(popup.getByRole('button', { name: 'Manage' })).toBeHidden();
  await popup.close();

  await grantOrigin(context, site);
  popup = await openPopup(context, site);
  await expect(popup.getByText('localhost:8080 has access to data in your pod.')).toBeInViewport({
    ratio: 1,
  });
  await popup.evaluate(() => {
    const opened: unknown[] = [];
    Object.assign(window, { opened });
    window.close = () => {};
    chrome.sidePanel.open = async (options) => {
      opened.push({ window: typeof options.windowId, click: navigator.userActivation.isActive });
    };
  });
  await popup.getByRole('button', { name: 'Manage' }).click();
  await popup.getByRole('button', { name: 'Sites with access' }).click();
  expect(await popup.evaluate(() => (window as unknown as { opened: unknown }).opened)).toEqual([
    { window: 'number', click: true },
    { window: 'number', click: true },
  ]);
});

// The site was refused and the person saw nothing happen.
test('a site that asks while nobody is signed in leads to sign-in, then to the same question', async ({
  context,
}) => {
  const site = await context.newPage();
  await site.goto('http://localhost:8080');
  await site.evaluate(() => {
    const button = document.createElement('button');
    button.textContent = 'Use my pod';
    button.addEventListener('click', () => {
      const { solid } = window as unknown as {
        solid: { requestAccess(request: unknown): Promise<{ ok: boolean }> };
      };
      button.dataset.answer = '';
      solid
        .requestAccess({
          classes: ['https://schema.org/TextDigitalDocument'],
          modes: ['read'],
          duration: 'P1D',
        })
        .then(
          ({ ok }) => {
            button.dataset.answer = String(ok);
          },
          () => {
            button.dataset.answer = 'refused';
          },
        );
    });
    document.body.append(button);
  });
  const ask = site.getByRole('button', { name: 'Use my pod' });
  const askFor = async () => {
    const opened = context.waitForEvent('page');
    await ask.click();
    const window = await opened;
    await window.waitForURL('**/login/sign-in.html?*');
    await expect(
      window.getByRole('heading', { name: 'http://localhost:8080 asks to use your data' }),
    ).toBeVisible();
    return window;
  };

  const declined = await askFor();
  await clickClosingControl(
    declined,
    declined.getByRole('button', { name: 'Cancel', exact: true }),
  );
  await expect(ask).toHaveAttribute('data-answer', 'refused');

  const signIn = await askFor();
  await signInAddress(signIn).fill(TEST_WEBID);
  const provider = context.waitForEvent('page');
  await signIn.getByRole('button', { name: 'Sign in', exact: true }).click();
  const login = await provider;
  const asked = context.waitForEvent('page');
  await completeOidcLogin(login);
  const consent = await asked;
  await consent.waitForURL('**/consent/consent.html?*');
  await expect(consent.locator('#origin')).toHaveText('http://localhost:8080');
  await expect(ask).toHaveAttribute('data-answer', '');
  await clickClosingControl(consent, consent.getByRole('button', { name: 'Share', exact: true }));
  await expect(ask).toHaveAttribute('data-answer', 'true');
});

// "Share" and "Fill" were below the bottom of their windows.
test('the buttons that answer a site’s request are in view as its window opens', async ({
  context,
  extensionId,
}) => {
  await performLogin(context, extensionId);
  const site = await context.newPage();
  await site.goto('http://localhost:8080/address-form.html');
  const consent = await openOriginConsent(context, site);
  // What is left of a 460 by 640 window under its title bar.
  await consent.setViewportSize({ width: 460, height: 600 });
  for (const name of ['Cancel', 'Share']) await expectOnScreen(consent, name);
  await expect(consent.getByText('1 item selected.')).toBeInViewport({ ratio: 1 });
  await clickClosingControl(consent, consent.getByRole('button', { name: 'Cancel', exact: true }));

  const opened = context.waitForEvent('page');
  await site.locator('[data-solid-formfill]').click();
  const preview = await opened;
  await preview.setViewportSize({ width: 480, height: 640 });
  await expect(preview.locator('dd').first()).toBeVisible();
  for (const name of ['Cancel', 'Fill']) await expectOnScreen(preview, name);
  await clickClosingControl(preview, preview.getByRole('button', { name: 'Cancel', exact: true }));
});

async function recipeWindow(context: BrowserContext, extensionId: string): Promise<Page> {
  await performLogin(context, extensionId);
  const page = await recipePage(context);
  await page.bringToFront();
  const opened = context.waitForEvent('page');
  await context.serviceWorkers()[0].evaluate(async (url) => {
    const [tab] = (await chrome.tabs.query({})).filter((open) => open.url === url);
    type Fire = { dispatch(...values: unknown[]): void };
    (chrome.commands.onCommand as unknown as Fire).dispatch('save-page', tab);
  }, page.url());
  const window = await opened;
  const name = window.getByLabel('Name', { exact: true });
  await name.fill('Grandma’s soup');
  return window;
}

test('signing out explicitly clears the open save window too', async ({ context, extensionId }) => {
  const window = await recipeWindow(context, extensionId);
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup/popup.html`);
  await popup.locator('#account-menu').click();
  await popup.locator('#account-menu').getByText('Sign out').click();
  await expect(popup.locator('#signed-out')).toBeVisible();
  await popup.close();
  await expect(window.getByRole('heading', { name: 'Signed out' })).toBeFocused();
  await expect(window.getByRole('form')).toHaveCount(0);
  await expect(window.getByRole('button', { name: 'Save recipe' })).toHaveCount(0);
  await expect(window.locator('body')).not.toContainText('Grandma’s soup');
});

test('a save interrupted by session expiry signs in again and keeps what was typed', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(90_000);
  const window = await recipeWindow(context, extensionId);
  await endSession(context);
  await context.clearCookies();
  await window.getByRole('button', { name: 'Save recipe' }).click();
  const again = window.getByRole('button', { name: 'Sign in and save' });
  await expect(again).toBeFocused(SLOW);
  await expect(window.getByLabel('Name', { exact: true })).toHaveValue('Grandma’s soup');
  const provider = context.waitForEvent('page');
  await again.press('Enter');
  const login = await provider;
  await completeOidcLogin(login);
  await expect(window.getByRole('heading', { name: 'Saved to your recipes' })).toBeVisible(SLOW);
  await expect(window.getByText('Grandma’s soup')).toBeVisible();
  await window.getByRole('button', { name: 'Undo' }).click();
  await expect(window.getByRole('heading', { name: 'Removed from your pod' })).toBeVisible(SLOW);
});
