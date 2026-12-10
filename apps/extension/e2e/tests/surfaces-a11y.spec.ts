// AUTHORED-BY Codex GPT-6
import { expect, test } from '../fixtures';
import { addDemoProfiles, clickClosingControl, openOriginConsent } from './helpers';
import {
  checkPermissionAccessibility,
  permissionViewports,
  setPermissionViewport,
} from './permission-a11y';

test('popup sign-in and the populated profile switcher reflow and pass axe in both themes', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(120_000);
  await context
    .serviceWorkers()[0]
    .evaluate(() => chrome.storage.local.set({ 'solid:show-pin-nudge': true }));
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup/popup.html`);
  const containers =
    '.container, .topbar, #pin-nudge, #content, #login-panel, [part="panel"], ' +
    '.account-card, #profiles, #profile-list li, .profile-identity, .profile-text, .profile-actions, #profiles button';

  async function checkPopup(state: string) {
    for (const { width, theme } of permissionViewports) {
      await test.step(`${state} at ${width}px in ${theme}`, async () => {
        await setPermissionViewport(popup, width, theme);
        await checkPermissionAccessibility(
          popup,
          'body',
          containers,
          `popup-${state}-${width}-${theme}`,
        );
      });
    }
  }

  await expect(popup.getByLabel('Your WebID')).toBeVisible();
  await expect(popup.locator('#pin-nudge')).toBeVisible();
  await expect(popup.locator('#profiles-empty')).toBeVisible();
  await checkPopup('signed-out');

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
  await checkPopup('two-accounts');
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
