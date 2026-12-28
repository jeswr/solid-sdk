// AUTHORED-BY Claude Opus 5.6
/**
 * Chat on the account the extension holds: what goes to other people leaves from the page, without
 * credentials, because the extension answers only for the person's own pod.
 */
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from '../fixtures';
import { HTTPS_POD, startHttpsPod } from '../setup/css-server';
import { suiteServer } from '../setup/suite-server';
import { clickClosingControl, performLogin } from './helpers';

const POD = `${HTTPS_POD}test-pod/`;
const SENDER = `${POD}profile/card#me`;
let SUITE = '';
let pod: Awaited<ReturnType<typeof startHttpsPod>> | undefined;

test.use({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright's fixture-deps signature.
  browserArgs: async ({}, use) => {
    await use(pod?.args ?? []);
  },
});
test.beforeAll(async () => {
  pod = await startHttpsPod();
});
test.afterAll(() => pod?.stop());
suiteServer((origin) => {
  SUITE = origin;
});

/** "Use the Solid extension" on /signin, then the pod itself approved in the consent window. */
async function useExtension(context: BrowserContext, page: Page): Promise<void> {
  const consentPromise = context.waitForEvent('page');
  await page.getByRole('button', { name: 'Use the Solid extension', exact: true }).click();
  const consent = await consentPromise;
  await consent.waitForURL('**/consent/consent.html?*');
  await consent.getByRole('checkbox', { name: POD, exact: true }).check();
  await clickClosingControl(consent, consent.getByRole('button', { name: 'Share', exact: true }));
}

test('an invitation reaches somebody whose account is on another server', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(120_000);
  const bob = 'https://bob.example/profile/card#me';
  const inbox = 'https://inbox.bob.example/messages/';
  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': '*',
    'access-control-allow-methods': '*',
    'access-control-expose-headers': '*',
  };
  const received: { headers: Record<string, string>; body: string | null }[] = [];
  const credentials: string[] = [];
  await context.route(/^https:\/\/(inbox\.)?bob\.example\//, async (route) => {
    const request = route.request();
    const headers = await request.allHeaders();
    for (const name of ['authorization', 'dpop', 'cookie'])
      if (name in headers) credentials.push(`${request.method()} ${request.url()} ${name}`);
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (request.url() === 'https://bob.example/profile/card')
      return route.fulfill({
        headers: { ...cors, 'content-type': 'text/turtle' },
        body: `<${bob}> <http://xmlns.com/foaf/0.1/name> "Bob Elsewhere"; <http://www.w3.org/ns/ldp#inbox> <${inbox}>.`,
      });
    if (request.url() === inbox && request.method() === 'POST') {
      received.push({ headers, body: request.postData() });
      return route.fulfill({ status: 201, headers: { ...cors, location: `${inbox}1` } });
    }
    return route.fulfill({ status: 404, headers: cors });
  });

  await performLogin(context, extensionId, SENDER);
  const page = await context.newPage();
  await page.goto(`${SUITE}/chat`);
  await page.waitForURL(`${SUITE}/signin?next=*`);
  await useExtension(context, page);
  await page.waitForURL(`${SUITE}/chat`);
  await page.goto(`${SUITE}/chat/new?with=${encodeURIComponent(bob)}`);

  const dialog = page.getByRole('dialog', { name: 'New conversation' });
  await expect(dialog.getByText('Bob Elsewhere').first()).toBeVisible({ timeout: 30_000 });
  await dialog.getByRole('button', { name: 'Start direct message', exact: true }).click();
  await expect(page.getByText('Invitation sent', { exact: true })).toBeVisible({ timeout: 30_000 });
  await page.waitForURL(`${SUITE}/chat/r/**`);

  expect(received).toHaveLength(1);
  // The room is in the sender's own pod: the invitation names it and who sent it.
  expect(received[0]?.body).toContain(POD);
  expect(received[0]?.body).toContain(SENDER);
  expect(credentials).toEqual([]);
});
