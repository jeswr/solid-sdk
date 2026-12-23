// AUTHORED-BY Claude Fable 5.2
import { expect, test } from '../fixtures';
import {
  checkPermissionAccessibility,
  permissionViewports,
  setPermissionViewport,
} from './permission-a11y';

const KEY = 'solid:client-id-mode';

test('settings page saves clientIdMode by keyboard and only from the settings page', async ({
  context,
  extensionId,
}) => {
  const worker = context.serviceWorkers()[0];
  const stored = () =>
    worker.evaluate(async (key) => (await chrome.storage.local.get(key))[key], KEY);
  const settingsUrl = `chrome-extension://${extensionId}/options/options.html`;
  expect(await worker.evaluate(() => chrome.runtime.getManifest().options_ui?.page)).toBe(
    'options/options.html',
  );

  // Another page of this extension carries the extension's origin but is refused.
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup/popup.html`);
  for (const type of ['SOLID_SETTINGS_SET_CLIENT_ID_MODE', 'SOLID_SETTINGS_GET']) {
    expect(
      await popup.evaluate((message) => chrome.runtime.sendMessage(message), {
        type,
        clientIdMode: 'document',
      }),
    ).toEqual({ error: 'Settings require the extension settings page.' });
  }
  expect(await stored()).toBeUndefined();
  await popup.close();

  const page = await context.newPage();
  await page.goto(settingsUrl);
  const dcr = page.getByRole('radio', { name: /Register with each sign-in server/ });
  const document = page.getByRole('radio', { name: /Use the published Client ID Document/ });
  const form = page.locator('#settings');
  const save = form.getByRole('button', { name: 'Save' });
  // A person's own choices come first; this developer setting is folded under Advanced.
  await expect(page.getByRole('heading', { level: 2 })).toHaveText([
    'Saving pages',
    'Keyboard shortcut',
    'Advanced',
  ]);
  await expect(dcr).toBeHidden();
  const advanced = page.locator('#advanced summary');
  await advanced.click();
  await expect(dcr).toBeChecked();
  await expect(save).toBeDisabled();
  await expect(page.locator('#document-url')).toHaveText(/^https:\/\/.+\/clientid\.jsonld$/);
  await expect(page.locator('#mode-document-warning')).toContainText('Sign-in fails in this mode');

  for (const { width, theme } of permissionViewports) {
    await test.step(`${width}px ${theme}`, async () => {
      await setPermissionViewport(page, width, theme);
      await checkPermissionAccessibility(
        page,
        '#content',
        '#content, .mode-card, .warning',
        `options-${width}-${theme}`,
      );
    });
  }

  // Keyboard only: skip link, then from Advanced the radio group (arrow keys) and Save.
  await page.reload();
  await expect(page.locator('#save-suggest')).toBeEnabled();
  await page.keyboard.press('Tab');
  await expect(page.locator('.permission-skip-link')).toBeFocused();
  await advanced.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(dcr).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(document).toBeFocused();
  await expect(document).toBeChecked();
  expect(await stored()).toBeUndefined();
  await page.keyboard.press('Tab');
  await expect(save).toBeFocused();
  expect(
    await save.evaluate((node) => getComputedStyle(node).outlineStyle !== 'none'),
    'visible focus indicator',
  ).toBe(true);
  await page.keyboard.press('Enter');
  await expect(form.getByRole('status')).toContainText('Saved.');
  expect(await stored()).toBe('document');
  await expect(document).toBeFocused();

  await page.reload();
  await advanced.click();
  await expect(document).toBeChecked();
  await dcr.check();
  await save.click();
  await expect(form.getByRole('status')).toContainText('Saved.');
  expect(await stored()).toBe('dcr');
});
