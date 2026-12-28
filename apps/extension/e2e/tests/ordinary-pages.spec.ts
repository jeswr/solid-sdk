// AUTHORED-BY Claude Opus 5.6
import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures';
import { openPopup, performLogin } from './helpers';

const site = 'http://localhost:8080/address-form.html';

/** Where every element of the page's own is, and the size of the page. */
const layout = (page: Page) =>
  page.evaluate(() => ({
    page: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
    boxes: [...document.body.querySelectorAll('*:not([data-solid-formfill])')].map((element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return [element.tagName, x, y, width, height].join(' ');
    }),
  }));
const buttons = (page: Page) => page.locator('[data-solid-formfill]');

test('forms get their button at sign-in and lose it at sign-out, and nothing on the page moves', async ({
  context,
  extensionId,
}) => {
  const page = await context.newPage();
  await page.goto(site);
  await expect(page.locator('html')).toHaveAttribute('data-solid-extension', '1');
  const before = await layout(page);
  // Nobody is signed in, so there is nothing to fill from and no button to say otherwise.
  await page.getByLabel('Full name', { exact: true }).focus();
  await page.waitForTimeout(300);
  await expect(buttons(page)).toHaveCount(0);

  // The page that was already open gets it, without being loaded again.
  await performLogin(context, extensionId);
  await expect(buttons(page)).toHaveCount(1);
  expect(await layout(page)).toEqual(before);
  const field = (await page.getByLabel('Full name', { exact: true }).boundingBox())!;
  const button = (await buttons(page).boundingBox())!;
  expect(button.x).toBeGreaterThan(field.x + field.width / 2);
  expect(button.x + button.width).toBeLessThanOrEqual(field.x + field.width);
  expect(Math.abs(button.y + button.height / 2 - (field.y + field.height / 2))).toBeLessThan(1.5);

  const popup = await openPopup(context, page);
  await popup.locator('#account-menu').getByRole('button').first().click();
  await popup.locator('#account-menu').getByText('Sign out').click();
  await expect(popup.locator('#signed-out')).toBeVisible();
  await expect(buttons(page)).toHaveCount(0);
  expect(await layout(page)).toEqual(before);
});

test('a page that is not used with Solid doesn’t start the worker', async ({
  context,
  extensionId,
}) => {
  const page = await context.newPage();
  await page.goto(site);
  await expect(page.locator('html')).toHaveAttribute('data-solid-extension', '1');
  // What the bridge passes on would be the only thing to wake it.
  const asked = await page.evaluate(async () => {
    const types: string[] = [];
    window.addEventListener('message', ({ data }) => {
      if (data?.dir === 'to-content') types.push(data.type);
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    return types;
  });
  expect(asked).toEqual([]);
  // Still the way in for a site that wants to be used with Solid.
  expect(
    await page.evaluate(() => Object.keys((window as never as { solid: object }).solid)),
  ).toEqual(expect.arrayContaining(['login', 'requestAccess']));
  expect(extensionId).toBeTruthy();
});
