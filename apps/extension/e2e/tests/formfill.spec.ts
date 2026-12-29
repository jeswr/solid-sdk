// AUTHORED-BY Codex GPT-6.1-Sol
import { expect, test } from '../fixtures';
import {
  addDemoProfiles,
  addProfile,
  clickClosingControl,
  performLogin,
  SAI_WEBID,
  TEST_WEBID,
  WORK_WEBID,
} from './helpers';

const site = 'http://localhost:8080/address-form.html';
const phoneSite = 'http://localhost:8080/phone-form.html';
const phoneValues = ['+1 (202) 555-0142', '+1', '(202) 555-0142', 'OX1 1AA'];

test('fills approved categories after preview and remembers consent separately from API access', async ({
  context,
  extensionId,
}) => {
  await performLogin(context, extensionId);
  const page = await context.newPage();
  await page.goto(site);
  await expect(page.getByLabel('Full name', { exact: true })).toHaveValue('');
  // The closed shadow button is reached by clicking its visible host.
  const previewPromise = context.waitForEvent('page');
  await page.locator('[data-solid-formfill]').click();
  const preview = await previewPromise;
  await preview.waitForURL('**/formfill/preview.html?*');
  await expect(preview.getByLabel('Use account')).toBeVisible();
  await expect(preview.locator('dd')).toContainText([
    'Alex Wilder',
    'test@example.com',
    '42 Sample Street',
    'Oxford',
    'OX1 1AA',
    'United Kingdom',
  ]);
  await preview.getByLabel('Contact details', { exact: true }).check();
  await preview.getByLabel('Address', { exact: true }).check();
  await preview.getByLabel('Remember for this site').check();
  // Exercise native keyboard submission.
  await preview.getByRole('button', { name: 'Fill', exact: true }).focus();
  // Fill closes the preview window, which can end the key press before Playwright returns.
  const closed = preview.waitForEvent('close');
  await preview.keyboard.press('Enter').catch((error: Error) => {
    if (!/closed/.test(error.message)) throw error;
  });
  await closed;
  await expect(page.getByLabel('Full name', { exact: true })).toHaveValue('Alex Wilder');
  await expect(page.getByLabel('Street address')).toHaveValue('42 Sample Street');
  await expect(page.getByLabel('Country')).toHaveValue('GB');
  for (const id of ['secret', 'payment', 'code', 'off'])
    await expect(page.locator(`#${id}`)).toHaveValue('');
  expect(page.url()).toBe(site);
  expect(await page.evaluate(() => 'fetch' in (window as unknown as { solid: object }).solid)).toBe(
    false,
  );
  await page.reload();
  const againPromise = context.waitForEvent('page');
  await page.locator('[data-solid-formfill]').click();
  const again = await againPromise;
  await expect(again.getByLabel('Contact details', { exact: true })).toBeChecked();
  await expect(again.getByLabel('Address', { exact: true })).toBeChecked();
  await expect(page.getByLabel('Full name', { exact: true })).toHaveValue('');
  await clickClosingControl(again, again.getByRole('button', { name: 'Cancel' }));
});

test('cancel leaves every field untouched', async ({ context, extensionId }) => {
  await performLogin(context, extensionId);
  const page = await context.newPage();
  await page.goto(site);
  const previewPromise = context.waitForEvent('page');
  await page.locator('[data-solid-formfill]').click();
  const preview = await previewPromise;
  await preview.waitForURL('**/formfill/preview.html?*');
  await clickClosingControl(preview, preview.getByRole('button', { name: 'Cancel' }));
  for (const input of await page.locator('input').all()) await expect(input).toHaveValue('');
});

const shadowSite = 'http://localhost:8080/shadow-form.html';
const shadowRefused = [
  'trap-display',
  'trap-visibility',
  'trap-password',
  'trap-card',
  'trap-code',
  'trap-readonly',
  'unslotted',
  'hidden-slot',
  'disabled-host',
  'hidden-host',
  'collapsed',
];

test('fills fields in open shadow roots and refuses hidden, unslotted and closed-root fields', async ({
  context,
  extensionId,
}) => {
  await performLogin(context, extensionId);
  const page = await context.newPage();
  await page.goto(shadowSite);
  // One icon, beside the form's first field (the slotted input, which the form owns).
  await expect(page.locator('[data-solid-formfill]')).toHaveCount(1);
  await expect(page.locator('#postal + [data-solid-formfill]')).toBeVisible();
  const previewPromise = context.waitForEvent('page');
  await page.locator('[data-solid-formfill]').click();
  const preview = await previewPromise;
  await preview.waitForURL('**/formfill/preview.html?*');
  await expect(preview.locator('dd')).toContainText(['Alex Wilder', '42 Sample Street']);
  await preview.getByLabel('Contact details', { exact: true }).check();
  await preview.getByLabel('Address', { exact: true }).check();
  await clickClosingControl(preview, preview.getByRole('button', { name: 'Fill', exact: true }));
  // Playwright's CSS locators pierce open roots, as the extension's walk does.
  await expect(page.locator('#name')).toHaveValue('Alex Wilder');
  await expect(page.locator('#email')).toHaveValue('test@example.com');
  await expect(page.locator('#street')).toHaveValue('42 Sample Street');
  await expect(page.locator('#city')).toHaveValue('Oxford');
  await expect(page.locator('#postal')).toHaveValue('OX1 1AA');
  // autocomplete="country" on a text input takes the ISO 3166-1 alpha-2 code, not the name.
  await expect(page.locator('#country-code')).toHaveValue('GB');
  for (const id of shadowRefused) await expect(page.locator(`#${id}`)).toHaveValue('');
  await expect(page.locator('pod-closed')).toHaveAttribute('data-value', '');
  expect(page.url()).toBe(shadowSite);
});

test('a shadow field hidden or swapped while the preview is open is not written', async ({
  context,
  extensionId,
}) => {
  await performLogin(context, extensionId);
  const page = await context.newPage();
  await page.goto(shadowSite);
  const previewPromise = context.waitForEvent('page');
  await page.locator('[data-solid-formfill]').click();
  const preview = await previewPromise;
  await preview.waitForURL('**/formfill/preview.html?*');
  await expect(preview.locator('dd')).toContainText(['Alex Wilder', '42 Sample Street']);
  await preview.getByLabel('Contact details', { exact: true }).check();
  await preview.getByLabel('Address', { exact: true }).check();
  // After detection: hide one field by a stylesheet rule inside a nested root, turn another
  // into a password field, and attach a slotless shadow root over a third.
  await page.locator('#street').evaluate((street) => {
    const style = document.createElement('style');
    style.textContent = '#street-row { display: none }';
    (street.getRootNode() as ShadowRoot).append(style);
  });
  await page.locator('#city').evaluate((city) => city.setAttribute('type', 'password'));
  await page.locator('#postal').evaluate((postal) => {
    const wrapper = document.createElement('div');
    postal.replaceWith(wrapper);
    wrapper.append(postal);
    wrapper.attachShadow({ mode: 'open' });
  });
  await clickClosingControl(preview, preview.getByRole('button', { name: 'Fill', exact: true }));
  await expect(page.locator('#name')).toHaveValue('Alex Wilder');
  await expect(page.locator('#email')).toHaveValue('test@example.com');
  for (const id of ['street', 'city', 'postal', ...shadowRefused])
    await expect(page.locator(`#${id}`)).toHaveValue('');
});

for (const navigation of ['history', 'hash'] as const) {
  test(`${navigation} changes keep the document and allow its reviewed fill`, async ({
    context,
    extensionId,
  }) => {
    await performLogin(context, extensionId);
    const page = await context.newPage();
    await page.goto(site);
    await page.locator('form').evaluate((form) => form.setAttribute('data-original-document', ''));
    const previewPromise = context.waitForEvent('page');
    await page.locator('[data-solid-formfill]').click();
    const preview = await previewPromise;
    await expect(preview.locator('dd')).toContainText(['Alex Wilder', 'test@example.com']);
    await preview.getByLabel('Contact details', { exact: true }).check();
    await preview.getByLabel('Address', { exact: true }).check();

    const destination =
      navigation === 'history' ? 'http://localhost:8080/checkout?step=2' : `${site}#address`;
    await page.evaluate(
      ({ navigation, destination }) => {
        if (navigation === 'history') history.pushState({ step: 2 }, '', destination);
        else location.hash = new URL(destination).hash;
      },
      { navigation, destination },
    );
    await page.waitForURL(destination);
    await expect(page.locator('form[data-original-document]')).toHaveCount(1);
    await clickClosingControl(preview, preview.getByRole('button', { name: 'Fill', exact: true }));
    await expect(page.getByLabel('Full name', { exact: true })).toHaveValue('Alex Wilder');
    await expect(page.getByLabel('Street address')).toHaveValue('42 Sample Street');
    expect(page.url()).toBe(destination);
  });
}

for (const navigation of ['navigation', 'reload', 'phone reload'] as const) {
  test(`same-origin ${navigation} gives the replacement document no values from the old review`, async ({
    context,
    extensionId,
  }) => {
    await performLogin(context, extensionId);
    const page = await context.newPage();
    const phone = navigation === 'phone reload';
    await page.goto(phone ? phoneSite : site);
    await page.locator('form').evaluate((form) => form.setAttribute('data-original-document', ''));
    const previewPromise = context.waitForEvent('page');
    await page.locator('[data-solid-formfill]').click();
    const preview = await previewPromise;
    if (phone) await expect(preview.locator('dd')).toHaveText(phoneValues);
    else await expect(preview.locator('dd')).toContainText(['Alex Wilder', 'test@example.com']);
    const requestId = new URL(preview.url()).searchParams.get('requestId')!;
    await preview.getByLabel('Contact details', { exact: true }).check();
    await preview.getByLabel('Address', { exact: true }).check();

    await preview.getByLabel('Remember for this site').check();
    const response =
      navigation === 'navigation' ? await page.goto(`${site}?replacement=1`) : await page.reload();
    expect(response?.status()).toBe(200);
    await expect(page.locator('form[data-original-document]')).toHaveCount(0);
    await expect(page.locator('[data-solid-formfill]')).toBeVisible();
    await page.evaluate(() => {
      document.documentElement.dataset.formFillEvents = '0';
      for (const type of ['input', 'change'])
        document.addEventListener(type, () => {
          const root = document.documentElement;
          root.dataset.formFillEvents = String(Number(root.dataset.formFillEvents) + 1);
        });
    });

    // Use an actual trusted extension document to observe completion of the old request.
    // The preview can close itself before the worker has finished releasing its response.
    const observer = await context.newPage();
    await observer.goto(`chrome-extension://${extensionId}/formfill/preview.html`);
    await expect(observer.locator('#error')).toHaveText('This fill request is unavailable.');
    await clickClosingControl(preview, preview.getByRole('button', { name: 'Fill', exact: true }));
    await expect
      .poll(() =>
        observer.evaluate(
          (requestId) => chrome.runtime.sendMessage({ type: 'SOLID_FORMFILL_PREVIEW', requestId }),
          requestId,
        ),
      )
      .toBeNull();
    for (const field of await page.locator('input, select').all())
      await expect(field).toHaveValue('');
    await expect(page.locator('html')).toHaveAttribute('data-form-fill-events', '0');

    // The replacement controller is live, but must start a separate review to receive values.
    const freshPromise = context.waitForEvent('page');
    await page.locator('[data-solid-formfill]').click();
    const fresh = await freshPromise;
    if (phone) await expect(fresh.locator('dd')).toHaveText(phoneValues);
    await expect(fresh.getByLabel('Contact details', { exact: true })).not.toBeChecked();
    await expect(fresh.getByLabel('Address', { exact: true })).not.toBeChecked();
    await expect(fresh.getByLabel('Remember for this site')).not.toBeChecked();
    expect(new URL(fresh.url()).searchParams.get('requestId')).not.toBe(requestId);
    await clickClosingControl(fresh, fresh.getByRole('button', { name: 'Cancel' }));
  });
}

test('cross-origin iframe refuses icons and a worker-routed trigger', async ({
  context,
  extensionId,
}) => {
  await performLogin(context, extensionId);
  const page = await context.newPage();
  await page.goto('http://localhost:8080/');
  await page.evaluate(() => {
    const frame = document.createElement('iframe');
    frame.src = 'http://127.0.0.1:8080/address-form.html';
    document.body.append(frame);
  });
  const frame = page.frameLocator('iframe');
  await expect(frame.getByLabel('Full name', { exact: true })).toBeVisible();
  await expect(frame.locator('[data-solid-formfill]')).toHaveCount(0);
  const name = frame.getByLabel('Full name', { exact: true });
  await name.evaluate((node) =>
    node.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      node.setAttribute('data-menu', String(event.isTrusted));
    }),
  );
  await name.click({ button: 'right' });
  await expect(name).toHaveAttribute('data-menu', 'true');
  // Browser context menus are outside Playwright's page surface; exercise the worker delivery seam.
  await context.serviceWorkers()[0].evaluate(async () => {
    const tabs = await chrome.tabs.query({ url: 'http://localhost:8080/*' });
    if (tabs.length !== 1 || tabs[0].id === undefined) throw new Error('No unique test tab');
    await chrome.tabs.sendMessage(tabs[0].id, { type: 'SOLID_FORMFILL_TRIGGER' });
  });
  await expect(frame.getByLabel('Full name', { exact: true })).toHaveValue('');
  expect(context.pages().some((p) => p.url().includes('/formfill/preview.html'))).toBe(false);
});

test('telephone parts need an explicit contact choice and stay with the selected account', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(120_000);
  for (const webId of [TEST_WEBID, WORK_WEBID, SAI_WEBID]) {
    const anonymous = await context.request.get(new URL('../private/address', webId).href);
    expect([401, 403]).toContain(anonymous.status());
  }
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup/popup.html`);
  await addDemoProfiles(context, popup);
  await addProfile(context, popup, SAI_WEBID, 'sai@example.com');
  const page = await context.newPage();
  const phone = page.getByLabel('Phone', { exact: true });
  const calling = page.getByLabel('Calling code');
  const national = page.getByLabel('National number');
  const postal = page.getByLabel('Postal code');
  async function review() {
    await page.goto(phoneSite);
    const opened = context.waitForEvent('page');
    await page.locator('[data-solid-formfill]').click();
    const preview = await opened;
    await expect(preview.locator('dt')).toHaveText([
      'Phone',
      'Phone country code',
      'Phone (national)',
      'Postal code',
    ]);
    await expect(preview.locator('dd')).toHaveText(phoneValues);
    await expect(preview.getByRole('button', { name: 'Fill', exact: true })).toBeDisabled();
    return preview;
  }
  const addressOnly = await review();
  await addressOnly.getByLabel('Address', { exact: true }).check();
  await clickClosingControl(
    addressOnly,
    addressOnly.getByRole('button', { name: 'Fill', exact: true }),
  );
  await expect(postal).toHaveValue('OX1 1AA');
  for (const field of [phone, calling, national]) await expect(field).toHaveValue('');

  const personal = await review();
  await personal.getByLabel('Contact details', { exact: true }).check();
  await clickClosingControl(personal, personal.getByRole('button', { name: 'Fill', exact: true }));
  await expect(national).toHaveValue('(202) 555-0142');
  await expect(calling).toHaveValue('+1');
  await expect(phone).toHaveValue(phoneValues[0]);
  await expect(postal).toHaveValue('');

  for (const [label, number, code] of [
    ['Morgan Chen', '(+44) 20 7946 0000', '+44'],
    ['Riley Sato', '011 44 20 7946 0001', ''],
  ]) {
    const preview = await review();
    const contact = preview.getByLabel('Contact details', { exact: true });
    await contact.check();
    await preview.getByLabel('Use account').selectOption({ label });
    await expect(preview.locator('dd')).toHaveText(
      code ? [number, code, 'OX1 1AA'] : [number, 'OX1 1AA'],
    );
    await expect(contact).not.toBeChecked();
    const fill = preview.getByRole('button', { name: 'Fill', exact: true });
    await expect(fill).toBeDisabled();
    await contact.check();
    await clickClosingControl(preview, fill);
    await expect(phone).toHaveValue(number);
    await expect(calling).toHaveValue(code);
    await expect(national).toHaveValue('');
    await expect(postal).toHaveValue('');
    expect(page.url()).toBe(phoneSite);
  }
});
