// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { type BrowserContext, expect, type Locator, type Page } from '@playwright/test';

/** The seeded CSS test WebID (see e2e/setup/seed.json). */
export const TEST_WEBID = 'http://localhost:3000/test-pod/profile/card#me';
export const WORK_WEBID = 'http://localhost:3000/work-pod/profile/card#me';
/** The seeded pod whose profile links an SAI registry set and no matching Type Index entry. */
export const SAI_WEBID = 'http://localhost:3000/sai-pod/profile/card#me';

/**
 * Click a control whose handler closes its own window (Fill, Cancel, Share) and wait
 * for that window to close. The window can close while Playwright is still finishing
 * the click, which rejects with "Target page, context or browser has been closed" even
 * though the click landed. Only that error is tolerated, and the close event is still
 * required, so a click on an already-closed window or a no-op control fails the test.
 */
export async function clickClosingControl(page: Page, target: Locator): Promise<void> {
  await Promise.all([
    page.waitForEvent('close'),
    target.click().catch((error: Error) => {
      if (!/Target page, context or browser has been closed/.test(error.message)) throw error;
    }),
  ]);
}

/**
 * Complete the CSS OIDC login + consent flow on the window
 * `chrome.identity.launchWebAuthFlow` opened. CSS auto-redirects to the password page,
 * then to consent; both have JS-enabled submit buttons we wait on.
 */
export async function completeOidcLogin(
  loginPage: Page,
  email = 'test@example.com',
): Promise<void> {
  await loginPage.waitForLoadState('networkidle');
  await loginPage.waitForSelector('button[type="submit"]:not([disabled])', { timeout: 10_000 });
  await loginPage.fill('#email', email);
  await loginPage.fill('#password', 'test-password-123');
  await loginPage.click('button[type="submit"]');

  await loginPage.waitForURL('**/.account/oidc/consent/**', { timeout: 10_000 });
  await loginPage.waitForLoadState('networkidle');
  await loginPage.waitForSelector('#authorize:not([disabled])', { timeout: 10_000 });
  await loginPage.click('#authorize');
}

/** The sign-in form's own field for a provider or account address. */
export function signInAddress(surface: Page): Locator {
  return surface
    .locator('#login-form')
    .getByRole('textbox', { name: 'Another provider, or your account address', exact: true });
}

/** Account management is folded under the "Accounts" heading. */
export async function openAccounts(surface: Page): Promise<void> {
  const accounts = surface.locator('#profiles');
  await expect(accounts).toBeVisible();
  if ((await accounts.getAttribute('open')) === null)
    await accounts.locator('summary').press('Enter');
}

/**
 * Drive a full login through the extension popup. Opens the popup, enters the WebID,
 * completes the CSS OIDC flow in the launched window, then reopens the popup and waits
 * for the signed-in state.
 */
export async function performLogin(
  context: BrowserContext,
  extensionId: string,
  webId: string = TEST_WEBID,
  email?: string,
): Promise<void> {
  const popupPage = await context.newPage();
  await popupPage.goto(`chrome-extension://${extensionId}/popup/popup.html`);
  await signInAddress(popupPage).fill(webId);

  const loginPagePromise = context.waitForEvent('page');
  await popupPage.getByRole('button', { name: 'Sign in', exact: true }).click();
  await completeOidcLogin(await loginPagePromise, email);

  await popupPage.goto(`chrome-extension://${extensionId}/popup/popup.html`);
  await popupPage.locator('#signed-in').waitFor({ state: 'visible', timeout: 15_000 });
  await popupPage.close();
}

/** Sign in to one more account: the sign-in form for the first, "Add account" after that. */
export async function addProfile(
  context: BrowserContext,
  surface: Page,
  webId: string,
  email: string,
): Promise<void> {
  await expect(surface.locator('#signed-out:visible, #signed-in:visible')).toHaveCount(1);
  const count = await surface.locator('#profile-list > li').count();
  // The IdP cookie must not silently select the account used by the previous login.
  // Extension credentials and grants remain intact in this test's fresh context.
  await context.clearCookies();
  let input = signInAddress(surface);
  if (count > 0) {
    await openAccounts(surface);
    await surface.getByRole('button', { name: 'Add account', exact: true }).click();
    input = surface.getByRole('form', { name: 'Add account' }).getByRole('textbox');
  }
  await input.fill(webId);
  const loginWindow = context.waitForEvent('page');
  await input.press('Enter');
  await completeOidcLogin(await loginWindow, email);
  await expect(surface.locator('#profile-list > li')).toHaveCount(count + 1);
  await openAccounts(surface);
}

/** Sign in both seeded accounts, leaving the personal account as the default. */
export async function addDemoProfiles(context: BrowserContext, popup: Page): Promise<void> {
  await addProfile(context, popup, TEST_WEBID, 'test@example.com');
  await addProfile(context, popup, WORK_WEBID, 'work@example.com');
}

interface ConsentProfile {
  label: string;
  webId: string;
  targetUrl: string;
}

const documentAccess = {
  classIRI: 'https://schema.org/TextDigitalDocument',
  modes: ['read'],
  targetUrl: '/private/notes',
};

/** Open the actual gesture-gated consent window and wait for its resolved targets. */
export async function openOriginConsent(
  context: BrowserContext,
  page: Page,
  profile?: ConsentProfile,
  access = documentAccess,
): Promise<Page> {
  await page.waitForFunction(
    () =>
      typeof (window as unknown as { solid?: { requestAccess?: unknown } }).solid?.requestAccess ===
      'function',
  );
  await page.evaluate(({ classIRI, modes }) => {
    const button = document.createElement('button');
    button.id = 'grant-origin-fixture';
    button.textContent = 'Grant origin access';
    button.addEventListener('click', () => {
      const solid = (
        window as unknown as {
          solid: { requestAccess(request: unknown): Promise<{ ok: boolean }> };
        }
      ).solid;
      void solid
        .requestAccess({
          classes: [classIRI],
          modes,
          duration: 'P1D',
        })
        .then((result) => {
          button.dataset.approved = String(result.ok);
        });
    });
    document.body.appendChild(button);
  }, access);
  const consentPromise = context.waitForEvent('page');
  await page.getByRole('button', { name: 'Grant origin access' }).click();
  const consent = await consentPromise;
  await consent.waitForURL('**/consent/consent.html?*');
  await expect(consent.locator('#webid')).not.toBeEmpty();
  if (profile) {
    await consent.getByLabel('Change account').selectOption({
      // The picker names each account by its full address, so two on one site can't be confused.
      label: `${profile.label} (${profile.webId})`,
    });
    // Selecting a different account resolves its own targets asynchronously. Wait for
    // both account and targets so approval cannot race the previous profile's view.
    await expect(consent.locator('#webid')).toHaveText(profile.label);
    await expect(consent.locator('.targets')).toHaveText(profile.targetUrl);
  } else {
    await expect(consent.locator('.targets')).toContainText(access.targetUrl);
  }
  return consent;
}

export async function grantOrigin(
  context: BrowserContext,
  page: Page,
  profile?: ConsentProfile,
  access = documentAccess,
): Promise<void> {
  const consent = await openOriginConsent(context, page, profile, access);
  await clickClosingControl(consent, consent.getByRole('button', { name: 'Share', exact: true }));
  await expect(page.locator('#grant-origin-fixture')).toHaveAttribute('data-approved', 'true');
}

/** Open the toolbar popup's page beside `page`, which stays the active tab as it does for real. */
export async function openPopup(context: BrowserContext, page: Page): Promise<Page> {
  await page.bringToFront();
  const opened = context.waitForEvent('page');
  await context.serviceWorkers()[0].evaluate(async () => {
    await chrome.tabs.create({ url: chrome.runtime.getURL('popup/popup.html'), active: false });
  });
  const popup = await opened;
  await popup.setViewportSize({
    width: Math.min(380, page.viewportSize()?.width ?? 380),
    height: 600,
  });
  return popup;
}

/** The session ends by itself: the provider no longer renews it. */
export async function endSession(context: BrowserContext): Promise<void> {
  await expireAccessToken(context, true);
}

/** Expire the access token without interrupting a real CSS renewal unless requested. */
export async function expireAccessToken(
  context: BrowserContext,
  refuseRefresh = false,
): Promise<void> {
  await context.serviceWorkers()[0].evaluate(async (refused) => {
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
                session: {
                  ...cursor.value.session,
                  expiresAt: 0,
                  ...(refused ? { refreshToken: 'ended' } : {}),
                },
              });
            cursor.continue();
          };
        });
      }
      db.close();
    }
  }, refuseRefresh);
}
