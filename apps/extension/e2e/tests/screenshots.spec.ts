// AUTHORED-BY Codex GPT-6
import { mkdir, writeFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures';
import {
  addDemoProfiles,
  clickClosingControl,
  grantOrigin,
  openOriginConsent,
  openPopup,
  signInAddress,
  TEST_WEBID,
  WORK_WEBID,
} from './helpers';

const output = new URL('../../docs/store-listing/screenshots/', import.meta.url);
const viewport = { width: 1280, height: 800 };

test.describe('store listing', () => {
  test.skip(
    process.env.CAPTURE_STORE_SCREENSHOTS !== '1',
    'Set CAPTURE_STORE_SCREENSHOTS=1 to write the five listing PNGs',
  );

  test('capture the five planned surfaces with the two local demo accounts', async ({
    context,
    extensionId,
  }) => {
    test.setTimeout(120_000);
    // Preserve the previous captures if any of the five UI states fails its assertions.
    const captures = new Map<string, Buffer>();
    async function capture(page: Page, filename: string) {
      expect(page.viewportSize()).toEqual(viewport);
      await page.evaluate(() => document.fonts.ready);
      captures.set(
        filename,
        await page.screenshot({
          type: 'png',
          scale: 'css',
          fullPage: false,
          animations: 'disabled',
        }),
      );
    }
    // The test pods share a portrait. Use generated monograms for the public captures.
    for (const [webId, initials] of [
      [TEST_WEBID, 'AW'],
      [WORK_WEBID, 'MC'],
    ] as const) {
      await context.route(new URL('photo.jpg', webId).href, (route) =>
        route.fulfill({
          contentType: 'image/svg+xml',
          body: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="#493777"/><text x="20" y="26" text-anchor="middle" font-family="sans-serif" font-size="16" fill="white">${initials}</text></svg>`,
        }),
      );
    }
    await context
      .serviceWorkers()[0]
      .evaluate(() => chrome.storage.local.set({ 'solid:show-pin-nudge': true }));
    const popup = await context.newPage();
    await popup.setViewportSize(viewport);
    await popup.goto(`chrome-extension://${extensionId}/popup/popup.html`);
    await expect(signInAddress(popup)).toBeInViewport();
    await expect(popup.getByRole('button', { name: 'Sign in', exact: true })).toBeInViewport();
    await expect(popup.locator('#pin-nudge')).toBeInViewport();
    await capture(popup, '01-sign-in.png');

    await popup.getByRole('button', { name: 'Got it' }).click();
    await addDemoProfiles(context, popup);

    await context.route('https://kitchen.example/lentil-soup', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><title>Lentil soup</title><script type="application/ld+json">${JSON.stringify(
          {
            '@context': 'https://schema.org',
            '@type': 'Recipe',
            name: 'Lentil and lemon soup',
            keywords: 'soup, quick',
            recipeIngredient: ['200 g red lentils', '1 onion', '1 lemon', '1 l vegetable stock'],
            recipeInstructions: ['Soften the onion.', 'Simmer everything.', 'Add the lemon.'],
          },
        )}</script>`,
      }),
    );
    const recipe = await context.newPage();
    await recipe.goto('https://kitchen.example/lentil-soup');
    const saving = await openPopup(context, recipe);
    await saving.setViewportSize(viewport);
    await expect(saving.getByRole('heading', { name: 'Save this recipe' })).toBeInViewport();
    await saving.getByText('4 ingredients, 3 steps').click();
    await expect(saving.getByRole('button', { name: 'Save recipe' })).toBeInViewport();
    await capture(saving, '02-save-page.png');
    await saving.close();
    await recipe.close();

    const personalSite = await context.newPage();
    await personalSite.goto('http://localhost:8080');
    const consent = await openOriginConsent(context, personalSite);
    await consent.setViewportSize(viewport);
    await expect(consent.getByLabel('Change account')).toBeInViewport();
    await expect(consent.locator('#webid')).toHaveText('Alex Wilder');
    await expect(consent.locator('#origin')).toHaveText('http://localhost:8080');
    await expect(consent.getByRole('checkbox', { name: 'Documents' })).toBeChecked();
    await expect(consent.locator('.chips')).toHaveText('Read');
    await expect(consent.locator('#duration-label')).toHaveText(/^Until /);
    const share = consent.getByRole('button', { name: 'Share', exact: true });
    await expect(share).toBeEnabled();
    await expect(share).toBeInViewport();
    await capture(consent, '03-approve-access.png');
    await clickClosingControl(consent, share);
    await expect(personalSite.locator('#grant-origin-fixture')).toHaveAttribute(
      'data-approved',
      'true',
    );

    const workSite = await context.newPage();
    await workSite.goto('http://localhost:8081');
    await grantOrigin(context, workSite, {
      label: 'Morgan Chen',
      webId: WORK_WEBID,
      targetUrl: 'http://localhost:3000/work-pod/private/notes',
    });
    const panel = await context.newPage();
    await panel.setViewportSize(viewport);
    await panel.goto(`chrome-extension://${extensionId}/sidepanel/sidepanel.html`);
    const manager = panel.getByRole('region', { name: 'Sites with access' });
    const rows = manager.getByRole('article');
    await expect(rows).toHaveCount(2);
    for (const [origin, name] of [
      ['http://localhost:8080', 'Alex Wilder'],
      ['http://localhost:8081', 'Morgan Chen'],
    ]) {
      await expect(
        manager
          .getByRole('article', { name: origin, exact: true })
          .locator('.grants-bound-account'),
      ).toContainText(name);
    }
    // Expand the lower row to keep both identities above its details in the frame.
    const expanded = rows.last();
    await expanded.getByRole('button', { name: 'Access details' }).click();
    await manager.evaluate((node) => node.scrollIntoView({ block: 'start' }));
    await expect(rows.first().locator('.grants-bound-account')).toBeInViewport();
    await expect(expanded.locator('.grants-bound-account')).toBeInViewport();
    const details = expanded.getByRole('list', { name: 'Data access' });
    await expect(details).toContainText('Documents');
    await expect(details).toBeInViewport();
    await capture(panel, '04-sites-with-access.png');

    await expanded.getByRole('button', { name: 'Revoke', exact: true }).click();
    const dialog = panel.getByRole('dialog', { name: 'Revoke site access?' });
    await expect(
      dialog.getByRole('button', { name: 'Revoke access', exact: true }),
    ).toBeInViewport();
    await capture(panel, '05-revoke-access.png');
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await mkdir(output, { recursive: true });
    for (const [filename, png] of captures) await writeFile(new URL(filename, output), png);
  });
});
