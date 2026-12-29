// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2
import { expect, test } from '../fixtures';
import {
  addDemoProfiles,
  clickClosingControl,
  openAccounts,
  openOriginConsent,
  signInAddress,
} from './helpers';
import {
  checkPermissionAccessibility,
  permissionViewports,
  setPermissionViewport,
} from './permission-a11y';

const containers =
  '.container, .topbar, #pin-nudge, #content, #login-form, .choice, .field-row, ' +
  '.account-card, #profiles, #profile-list li, .profile-identity, .profile-text, .profile-actions, #profiles button, ' +
  '.surface-footer, #open-settings';

for (const surface of ['popup', 'sidepanel']) {
  test(`${surface} sign-in reflows and passes axe in both themes`, async ({
    context,
    extensionId,
  }) => {
    test.setTimeout(90_000);
    await context
      .serviceWorkers()[0]
      .evaluate(() => chrome.storage.local.set({ 'solid:show-pin-nudge': true }));
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/${surface}/${surface}.html`);
    if (surface === 'popup') await expect(page.locator('#pin-nudge')).toBeVisible();
    // One way to add the first account: no empty account list repeats the sign-in form.
    await expect(page.locator('#signed-out')).toBeVisible();
    await expect(page.locator('#profiles')).toBeHidden();
    const panel = page.locator('#login-form');
    const input = signInAddress(page);
    const signIn = panel.getByRole('button', { name: 'Sign in', exact: true });
    for (const { width, theme } of permissionViewports) {
      await test.step(`${width}px in ${theme}`, async () => {
        await setPermissionViewport(page, width, theme);
        await expect(panel.getByRole('button', { name: /^solidcommunity\.net/ })).toBeInViewport();
        await expect(panel.getByText(/\bWebID\b|\bURL\b/i)).toHaveCount(0);
        await expect(input).toBeEditable();
        await expect(input).toBeInViewport();
        await checkPermissionAccessibility(
          page,
          'body',
          containers,
          `${surface}-signed-out-${width}-${theme}`,
        );
      });
    }
    await signIn.click();
    await expect(panel.getByRole('alert')).toHaveText('Enter your provider or account address.');
    await expect(input).toBeFocused();
  });
}

test('the populated profile switcher reflows and passes axe in both themes', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(180_000);
  await context
    .serviceWorkers()[0]
    .evaluate(() => chrome.storage.local.set({ 'solid:show-pin-nudge': true }));
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup/popup.html`);
  async function checkPopup(state: string, exclude?: string) {
    for (const { width, theme } of permissionViewports) {
      await test.step(`${state} at ${width}px in ${theme}`, async () => {
        await setPermissionViewport(popup, width, theme);
        await checkPermissionAccessibility(
          popup,
          'body',
          containers,
          `popup-${state}-${width}-${theme}`,
          exclude,
        );
      });
    }
  }

  await popup.getByRole('button', { name: 'Got it' }).click();
  await addDemoProfiles(context, popup);
  await expect(popup.locator('#signed-in')).toBeVisible();
  await expect(popup.getByRole('button', { name: 'Set Alex Wilder as default' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(popup.getByRole('button', { name: 'Set Morgan Chen as default' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  // Each loaded photo is opaque and covers its fallback initials, so axe cannot measure the
  // initials' contrast there. Prove the cover, leave only those initials out of this scan, and
  // measure them below in the state where they are what the person sees.
  const avatars = popup.locator('.profile-avatar');
  await expect(avatars).toHaveCount(2);
  await expect
    .poll(() =>
      avatars.evaluateAll((nodes) =>
        nodes.map((node) => {
          const image = node.querySelector('img');
          if (!image?.complete || image.naturalWidth === 0) return false;
          const outer = node.getBoundingClientRect();
          const inner = image.getBoundingClientRect();
          return (
            getComputedStyle(image).objectFit === 'cover' &&
            inner.left <= outer.left &&
            inner.top <= outer.top &&
            inner.right >= outer.right &&
            inner.bottom >= outer.bottom
          );
        }),
      ),
    )
    .toEqual([true, true]);
  await checkPopup('two-accounts', '.profile-avatar');

  // Without photos the initials are visible, and their contrast is measured like any other text.
  await context.route('**/profile/photo.jpg', (route) => route.abort());
  await popup.reload();
  await expect(popup.locator('#signed-in')).toBeVisible();
  await openAccounts(popup);
  await expect(avatars).toHaveText(['AW', 'MC']);
  await expect(popup.locator('.profile-avatar img')).toHaveCount(0);
  await checkPopup('two-accounts-initials');

  // The Settings control is keyboard-operable and opens the extension's own options page.
  const settings = popup.getByRole('button', { name: 'Settings', exact: true });
  await settings.focus();
  const [options] = await Promise.all([
    context.waitForEvent('page'),
    popup.keyboard.press('Enter'),
  ]);
  await options.waitForURL(`chrome-extension://${extensionId}/options/options.html`);
  await expect(options.getByRole('heading', { name: 'Settings' })).toBeVisible();
});

test('populated consent reflows and passes axe with the account picker and target list visible', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(120_000);
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup/popup.html`);
  await addDemoProfiles(context, popup);
  const site = await context.newPage();
  await site.goto('http://localhost:8080');
  const consent = await openOriginConsent(context, site);
  await expect(consent.locator('#origin')).toHaveText('http://localhost:8080');
  await expect(consent.getByLabel('Change account')).toBeEnabled();
  await expect(consent.getByRole('checkbox', { name: 'Documents' })).toBeChecked();
  await consent.getByText('See included items', { exact: true }).click();
  await expect(
    consent.getByRole('checkbox', { name: 'http://localhost:3000/test-pod/private/notes' }),
  ).toBeChecked();
  await expect(consent.getByRole('button', { name: 'Share' })).toBeEnabled();

  for (const { width, theme } of permissionViewports) {
    await test.step(`${width}px ${theme}`, async () => {
      await setPermissionViewport(consent, width, theme);
      await checkPermissionAccessibility(
        consent,
        'body',
        '#content, #profile, .data-card, .card-check, .chips, .scope-details, .targets li, .duration-chip, .actions, button',
        `consent-${width}-${theme}`,
      );
    });
  }
  await clickClosingControl(consent, consent.getByRole('button', { name: 'Cancel' }));
  await expect(site.locator('#grant-origin-fixture')).toHaveAttribute('data-approved', 'false');
});
