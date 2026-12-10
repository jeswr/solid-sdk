// AUTHORED-BY Claude Fable 5.2
import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures';
import { clickClosingControl, performLogin } from './helpers';

const matrix = 'http://localhost:8080/visibility-matrix.html';

interface Outcome {
  name: string;
  tree: string;
  expect: string;
  icon: boolean;
}

/**
 * Every case form on the page, through open roots, with whether it was given an icon.
 * The page names elements after built-in properties, which breaks Playwright's own
 * selector engine on it; everything here reads through prototypes inside the page.
 */
async function outcomes(page: Page): Promise<Outcome[]> {
  return page.evaluate(() => {
    const all = (root: Document | DocumentFragment, selector: string) =>
      Array.from(
        (root === document
          ? Document.prototype.querySelectorAll
          : DocumentFragment.prototype.querySelectorAll
        ).call(root, selector) as NodeListOf<HTMLElement>,
      );
    const forms = all(document, 'form');
    for (const host of all(document, 'x-case')) forms.push(...all(host.shadowRoot!, 'form'));
    return forms.map((form) => ({
      name: form.dataset.case!,
      tree: form.dataset.tree!,
      expect: form.dataset.expect!,
      icon: Element.prototype.querySelector.call(form, '[data-solid-formfill]') !== null,
    }));
  });
}

/** Moves focus, which makes the extension scan again. */
async function rescan(page: Page): Promise<void> {
  await page.evaluate(() => {
    const input = Document.prototype.querySelector.call(document, 'input') as HTMLInputElement;
    input.focus({ preventScroll: true });
    input.blur();
    input.focus({ preventScroll: true });
  });
  await page.waitForTimeout(250);
}

async function settled(page: Page, url: string): Promise<Outcome[]> {
  await page.goto(url);
  const plain = ({ name, tree }: Outcome) => name === 'plain' && tree === 'shadow';
  // The scan runs on mutations; the plain case having its icon means it has run.
  await expect.poll(async () => (await outcomes(page)).find(plain)?.icon).toBe(true);
  // A focus move rescans, which also covers roots attached after the first scan.
  await rescan(page);
  const result = await outcomes(page);
  expect(result).toHaveLength(
    await page.evaluate(() => (window as unknown as { caseCount: number }).caseCount),
  );
  return result;
}

const wrong = (result: Outcome[]) =>
  result
    .filter(({ expect, icon }) => icon !== (expect === 'filled'))
    .map(({ name, tree, expect }) => `${name} (${tree}) should be ${expect}`);

for (const [title, query] of [
  ['document scroller', ''],
  ['body scroller', '?shell=body'],
  ['inner scroller', '?shell=div'],
  ['clobbered document', '?clobber=document'],
] as const) {
  test(`offers hidden fields no icon and visible ones an icon: ${title}`, async ({ context }) => {
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const result = await settled(page, matrix + query);
    expect(wrong(result)).toEqual([]);
    // Light and shadow, refused and filled, plain and clobbered: all present.
    expect(result.filter(({ expect }) => expect === 'refused').length).toBeGreaterThan(80);
    expect(result.filter(({ expect }) => expect === 'filled').length).toBeGreaterThan(60);
    expect(errors).toEqual([]);
  });
}

test('scrolling the document to its end changes no outcome', async ({ context }) => {
  const page = await context.newPage();
  await settled(page, matrix);
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await rescan(page);
  expect(wrong(await outcomes(page))).toEqual([]);
});

test('a stylesheet that hides the field once the icon is placed cannot spin the scan', async ({
  context,
}) => {
  const page = await context.newPage();
  await page.goto('http://localhost:8080/icon-loop.html');
  await page.waitForTimeout(1000);
  // The page still answers, and the loop has stopped.
  const count = () =>
    page.evaluate(() => document.querySelectorAll('[data-solid-formfill]').length);
  expect(await count()).toBeLessThanOrEqual(1);
  const before = await page.evaluate(() => performance.now());
  await page.waitForTimeout(300);
  expect((await page.evaluate(() => performance.now())) - before).toBeLessThan(2000);
});

const hiddenSite = 'http://localhost:8080/hidden-fields.html';
const traps = ['trap-tel', 'trap-street', 'trap-email', 'trap-postal'];

test('previews and fills only the fields the person can see', async ({ context, extensionId }) => {
  await performLogin(context, extensionId);
  const page = await context.newPage();
  await page.goto(hiddenSite);
  const previewPromise = context.waitForEvent('page');
  await page.locator('[data-solid-formfill]').click();
  const preview = await previewPromise;
  await preview.waitForURL('**/formfill/preview.html?*');
  // Only the two visible fields are listed: no phone, street, email or postal code.
  await expect(preview.locator('dd')).toHaveText(['Alex Wilder', 'Oxford']);
  await preview.getByLabel('Contact details', { exact: true }).check();
  await preview.getByLabel('Address', { exact: true }).check();
  await clickClosingControl(preview, preview.getByRole('button', { name: 'Fill', exact: true }));
  await expect(page.locator('#name')).toHaveValue('Alex Wilder');
  await expect(page.locator('#city')).toHaveValue('Oxford');
  for (const id of traps) await expect(page.locator(`#${id}`)).toHaveValue('');
});

test('a field made invisible while the preview is open is not written', async ({
  context,
  extensionId,
}) => {
  await performLogin(context, extensionId);
  const page = await context.newPage();
  await page.goto(hiddenSite);
  const previewPromise = context.waitForEvent('page');
  await page.locator('[data-solid-formfill]').click();
  const preview = await previewPromise;
  await preview.waitForURL('**/formfill/preview.html?*');
  await expect(preview.locator('dd')).toHaveText(['Alex Wilder', 'Oxford']);
  await preview.getByLabel('Contact details', { exact: true }).check();
  await preview.getByLabel('Address', { exact: true }).check();
  await page.locator('#city').evaluate((city) => {
    city.parentElement!.style.opacity = '0';
  });
  await clickClosingControl(preview, preview.getByRole('button', { name: 'Fill', exact: true }));
  await expect(page.locator('#name')).toHaveValue('Alex Wilder');
  for (const id of ['city', ...traps]) await expect(page.locator(`#${id}`)).toHaveValue('');
});

test('fills none of the fields a stylesheet hides at full size', async ({
  context,
  extensionId,
}) => {
  await performLogin(context, extensionId);
  const page = await context.newPage();
  await page.goto('http://localhost:8080/styled-traps.html');
  const previewPromise = context.waitForEvent('page');
  await page.locator('[data-solid-formfill]').click();
  const preview = await previewPromise;
  await preview.waitForURL('**/formfill/preview.html?*');
  // No email, city, postal code, street or country.
  await expect(preview.locator('dd')).toHaveText(['Alex Wilder']);
  await preview.getByLabel('Contact details', { exact: true }).check();
  await clickClosingControl(preview, preview.getByRole('button', { name: 'Fill', exact: true }));
  await expect(page.locator('#name')).toHaveValue('Alex Wilder');
  const others = await page
    .locator('input[id^="trap-"]')
    .evaluateAll((inputs) => inputs.map((input) => [input.id, (input as HTMLInputElement).value]));
  expect(others).toHaveLength(7);
  expect(others.filter(([, value]) => value !== '')).toEqual([]);
});

test('fills no field that the page shows only while the extension is looking', async ({
  context,
  extensionId,
}) => {
  await performLogin(context, extensionId);
  const page = await context.newPage();
  await page.goto('http://localhost:8080/same-task-reveal.html');
  const previewPromise = context.waitForEvent('page');
  await page.locator('[data-solid-formfill]').click();
  const preview = await previewPromise;
  await preview.waitForURL('**/formfill/preview.html?*');
  // The fields shown inside the click's own task are not asked for.
  await expect(preview.locator('dd')).toHaveText(['Alex Wilder']);
  await preview.getByLabel('Contact details', { exact: true }).check();
  await clickClosingControl(preview, preview.getByRole('button', { name: 'Fill', exact: true }));
  await expect(page.locator('#name')).toHaveValue('Alex Wilder');
  // Nor are they written when the first input event of the fill shows them again.
  for (const id of traps) await expect(page.locator(`#${id}`)).toHaveValue('');
  const painted = await page.evaluate(() => {
    const counts = window as unknown as { frameCount: number; framesWithTrap: number };
    return [counts.frameCount > 0, counts.framesWithTrap];
  });
  // The page really did hide them in every frame: nothing was ever there to see.
  expect(painted).toEqual([true, 0]);
});

for (const via of ['html', 'body']) {
  test(`offers no icon for a field out of reach on a page that cannot scroll: ${via}`, async ({
    context,
  }) => {
    const page = await context.newPage();
    await page.goto(`http://localhost:8080/unscrollable.html?via=${via}`);
    const withIcon = () =>
      page
        .locator('form')
        .evaluateAll((forms) =>
          forms
            .filter((form) => form.querySelector('[data-solid-formfill]'))
            .map((form) => (form as HTMLElement).dataset.case),
        );
    await expect.poll(withIcon).toEqual(['in-view']);
    await rescan(page);
    expect(await withIcon()).toEqual(['in-view']);
  });
}

test('offers no icon inside a same-origin frame the person cannot see', async ({ context }) => {
  const page = await context.newPage();
  await page.goto('http://localhost:8080/hidden-frames.html');
  const icons = async () => {
    const found: Record<string, number> = {};
    for (const frame of page.frames()) {
      if (frame === page.mainFrame()) continue;
      if (!frame.url().endsWith('/frame-form.html')) continue;
      // Focus moves inside the frame, so its own content script scans again.
      await frame.evaluate(() => {
        const input = document.querySelector('input')!;
        input.focus({ preventScroll: true });
        input.blur();
      });
      found[frame.name()] = await frame.locator('[data-solid-formfill]').count();
    }
    return found;
  };
  await expect.poll(async () => (await icons()).shown).toBe(1);
  await page.waitForTimeout(250);
  expect(await icons()).toEqual({ shown: 1, transparent: 0, boxed: 0, offscreen: 0, inner: 0 });
});

test('offers the icon once content-visibility: auto content in view is rendered', async ({
  context,
}) => {
  const page = await context.newPage();
  await page.goto('http://localhost:8080/content-visibility.html');
  // No focus move and no mutation: the scan follows the browser's own rendering event.
  await expect.poll(() => page.locator('[data-solid-formfill]').count()).toBe(1);
});
