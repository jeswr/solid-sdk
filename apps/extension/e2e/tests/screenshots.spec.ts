// AUTHORED-BY Codex GPT-6
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import type { BrowserContext, Page } from '@playwright/test';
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

const listing = new URL('../../docs/store-listing/', import.meta.url);
const icons = new URL('../../src/icons/', import.meta.url);
const popupSize = { width: 380, height: 600 };
/** The addresses of the local servers, which mean nothing to a reader, and what stands for them. */
const ADDRESSES = [
  ['http://localhost:8080', 'https://notes.example'],
  ['http://localhost:8081', 'https://planner.example'],
  [TEST_WEBID, 'https://alex.pod.example/profile/card#me'],
  [WORK_WEBID, 'https://morgan.pod.example/profile/card#me'],
  ['localhost:3000/test-pod/profile/card', 'alex.pod.example'],
  ['localhost:3000/work-pod/profile/card', 'morgan.pod.example'],
  ['localhost:3000', 'pod.example'],
] as const;

const dataUrl = async (type: string, file: URL) =>
  `data:${type};base64,${(await readFile(file)).toString('base64')}`;

/** A page of the given size in the extension's own type and colours, for composing a picture. */
async function drawing(
  context: BrowserContext,
  size: { width: number; height: number },
  body: string,
): Promise<Buffer> {
  const page = await context.newPage();
  await page.setViewportSize(size);
  const font = await dataUrl(
    'font/woff2',
    new URL('../../src/shared/fonts/onest-latin-wght-normal.woff2', import.meta.url),
  );
  await page.setContent(`<style>
    @font-face { font-family: Onest; src: url(${font}); font-weight: 100 900; }
    * { box-sizing: border-box; margin: 0; }
    body { width: ${size.width}px; height: ${size.height}px; overflow: hidden; display: flex;
      align-items: center; font-family: Onest; color: #12262b; background: #e4f3f3; }
    h1 { font-weight: 650; letter-spacing: -.02em; line-height: 1.15; text-wrap: balance; }
    p { line-height: 1.45; color: #35535a; text-wrap: pretty; }
  </style>${body}`);
  await page.evaluate(() => document.fonts.ready);
  const png = await page.screenshot({ type: 'png', scale: 'css', omitBackground: true });
  await page.close();
  return png;
}

test.describe('store listing', () => {
  test.skip(
    process.env.CAPTURE_STORE_SCREENSHOTS !== '1',
    'Set CAPTURE_STORE_SCREENSHOTS=1 to write the listing pictures and icons',
  );

  test('capture the five planned surfaces with the two local demo accounts', async ({
    context,
    extensionId,
  }) => {
    test.setTimeout(120_000);
    // Preserve the previous captures if any of the five UI states fails its assertions.
    const captures = new Map<string, Buffer>();
    /** The real surface at twice its size in dots, beside what it is for. */
    async function capture(page: Page, filename: string, title: string, text: string) {
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate((addresses) => {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode())
          for (const [local, shown] of addresses)
            node.nodeValue = node.nodeValue!.replaceAll(local, shown);
        // The round marks hold the first letter of the address.
        const marks = [...document.querySelectorAll('*')].filter(
          (element) => !element.children.length && element.textContent?.trim() === 'L',
        );
        for (const [index, mark] of marks.entries()) mark.textContent = ['N', 'P'][index] ?? 'N';
        for (const option of document.querySelectorAll('option')) option.label = option.text;
      }, ADDRESSES);
      if (filename === '01-save-page.png') {
        // Include the entire save card and its margins, without part of the following account menu.
        const save = page.locator('#save');
        const height = await save.evaluate((node) =>
          Math.ceil(node.getBoundingClientRect().height),
        );
        expect(height).toBeLessThanOrEqual(popupSize.height);
        await page.setViewportSize({ width: popupSize.width, height: height + 20 });
        // scrollIntoView centres within the space reserved for keyboard focus above the sticky bar.
        await save.evaluate((node) => {
          window.scrollBy({ top: node.getBoundingClientRect().top - 10, behavior: 'instant' });
        });
        await expect(save).toBeInViewport({ ratio: 1 });
      } else if (filename === '03-sites-with-access.png') {
        // Include the duration controls below the expanded grant, with both site names in view.
        await page.setViewportSize({ width: 536, height: 800 });
        const manager = page.getByRole('region', { name: 'Sites with access' });
        const height = await manager.evaluate((node) =>
          Math.ceil(node.getBoundingClientRect().height),
        );
        await page.setViewportSize({ width: 536, height: height + 16 });
        await manager.evaluate((node) =>
          window.scrollBy({ top: node.getBoundingClientRect().top - 4, behavior: 'instant' }),
        );
        await expect(manager).toBeInViewport({ ratio: 1 });
      }
      const { width, height } = page.viewportSize()!;
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: 2,
        mobile: false,
      });
      const surface = await page.screenshot({
        type: 'png',
        scale: 'device',
        animations: 'disabled',
      });
      await cdp.detach();
      const scale = Math.min(720 / height, 640 / width);
      captures.set(
        filename,
        await drawing(
          context,
          { width: 1280, height: 800 },
          `<div style="width:480px;margin-left:72px"><h1 style="font-size:52px">${title}</h1>
          <p style="font-size:24px;margin-top:24px">${text}</p></div>
          <div style="flex:1;display:flex;justify-content:center"><img
            src="data:image/png;base64,${surface.toString('base64')}"
            style="width:${width * scale}px;height:${height * scale}px;border-radius:12px;box-shadow:0 12px 48px #12262b40"></div>`,
        ),
      );
      return surface;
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
    await popup.setViewportSize(popupSize);
    await popup.goto(`chrome-extension://${extensionId}/popup/popup.html`);
    await expect(signInAddress(popup)).toBeInViewport();
    await expect(popup.getByRole('button', { name: 'Sign in', exact: true })).toBeInViewport();
    await expect(popup.locator('#pin-nudge')).toBeInViewport();

    await popup.getByRole('button', { name: 'Got it' }).click();
    await capture(
      popup,
      '05-sign-in.png',
      'Bring your own pod',
      'Sign in with the provider you already use, or get a free pod. No other account needed.',
    );
    await popup.reload();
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
    await saving.setViewportSize(popupSize);
    await expect(saving.getByRole('heading', { name: 'Save this recipe' })).toBeInViewport();
    await saving.locator('#save').evaluate((node) => node.scrollIntoView({ block: 'start' }));
    await expect(saving.getByRole('button', { name: 'Save recipe' })).toBeInViewport();
    const recipePicture = await capture(
      saving,
      '01-save-page.png',
      'Save it somewhere that’s yours',
      'Keep pages, recipes and events in your own Solid pod, where any app you choose can use them.',
    );
    await saving.close();
    await recipe.close();

    const personalSite = await context.newPage();
    await personalSite.goto('http://localhost:8080');
    const consent = await openOriginConsent(context, personalSite);
    await consent.setViewportSize({ width: 520, height: 780 });
    await expect(consent.getByLabel('Change account')).toBeInViewport();
    await expect(consent.locator('#webid')).toHaveText('Alex Wilder');
    await expect(consent.locator('#origin')).toHaveText('http://localhost:8080');
    await expect(consent.getByRole('checkbox', { name: 'Documents' })).toBeChecked();
    await expect(consent.locator('.chips')).toHaveText('Read');
    await expect(consent.locator('#duration-label')).toHaveText(/^Until /);
    const share = consent.getByRole('button', { name: 'Share', exact: true });
    await expect(share).toBeEnabled();
    await expect(share).toBeInViewport();
    await capture(
      consent,
      '02-approve-access.png',
      'You decide what a site sees',
      'See who is asking, what for and until when. Nothing is shared until you say so.',
    );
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
    await panel.setViewportSize({ width: 440, height: 800 });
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
    await capture(
      panel,
      '03-sites-with-access.png',
      'Every site, in one place',
      'Look up what each site can use and which of your accounts it knows.',
    );

    await expanded.getByRole('button', { name: 'Revoke', exact: true }).click();
    const dialog = panel.getByRole('dialog', { name: 'Revoke site access?' });
    await expect(
      dialog.getByRole('button', { name: 'Revoke access', exact: true }),
    ).toBeInViewport();
    await capture(
      panel,
      '04-revoke-access.png',
      'Change your mind any time',
      'Take a site’s access away and its next request is refused.',
    );
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    const screenshots = new URL('screenshots/', listing);
    await mkdir(screenshots, { recursive: true });
    for (const [filename, png] of captures) await writeFile(new URL(filename, screenshots), png);
    const images = new URL('images/', listing);
    await mkdir(images, { recursive: true });
    const mark = await dataUrl('image/svg+xml', new URL('mark.svg', icons));
    await writeFile(
      new URL('promo-large-1400x560.png', images),
      await drawing(
        context,
        { width: 1400, height: 560 },
        `<div style="width:680px;margin-left:112px"><img width="96" height="96" src="${mark}">
        <h1 style="font-size:60px;margin-top:24px">Save it to your own pod</h1>
        <p style="font-size:26px;margin-top:20px">Keep pages, recipes and events in your Solid pod. Choose which apps can use them.</p></div>
        <div style="flex:1;display:flex;justify-content:center"><img
          src="data:image/png;base64,${recipePicture.toString('base64')}"
          style="height:496px;border-radius:12px;box-shadow:0 12px 48px #12262b40"></div>`,
      ),
    );
  });

  test('draw the icons and the promotional pictures from the mark', async ({ context }) => {
    const mark = await readFile(new URL('mark.svg', icons), 'utf8');
    const image = (width: number, markup = mark) =>
      `<img width="${width}" height="${width}" src="data:image/svg+xml;base64,${Buffer.from(markup).toString('base64')}">`;
    const icon = (size: number, drawn: number, markup = mark) =>
      drawing(
        context,
        { width: size, height: size },
        `<style>html, body { background: transparent !important; justify-content: center; }</style>${image(drawn, markup)}`,
      );
    // Small icons fill their square, and the smallest gets a heavier key.
    const close = mark.replace('viewBox="0 0 40 40"', 'viewBox="1 1 38 38"');
    const heavy = close.replace('stroke-width="2.2"', 'stroke-width="3"');
    await writeFile(new URL('icon16.png', icons), await icon(16, 16, heavy));
    await writeFile(new URL('icon32.png', icons), await icon(32, 32, close));
    await writeFile(new URL('icon48.png', icons), await icon(48, 48, close));
    // Chrome asks for clear space around the artwork of the large one.
    await writeFile(new URL('icon128.png', icons), await icon(128, 112));

    const images = new URL('images/', listing);
    await mkdir(images, { recursive: true });
    await writeFile(new URL('edge-logo-300.png', images), await icon(300, 264));
    await writeFile(
      new URL('promo-small-440x280.png', images),
      await drawing(
        context,
        { width: 440, height: 280 },
        `<div style="margin:auto;text-align:center">${image(112)}
        <h1 style="font-size:30px;margin-top:16px">Save it to your own pod</h1></div>`,
      ),
    );
  });
});
