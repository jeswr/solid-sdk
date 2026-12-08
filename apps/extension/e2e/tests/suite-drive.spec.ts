// AUTHORED-BY Claude Fable 5.2
/**
 * bwc.2-f, the proof for design decision I5 (BWC2-SUITE-INTEGRATION.md): the suite's Drive on
 * the account the installed extension already holds, against the local Community Solid Server.
 *
 * The suite runs from its PRODUCTION build (`next start`) on a loopback port beside the CSS.
 * The extension path needs no suite-side OIDC, so the development build that the suite's own
 * loopback sign-in needs (apps/suite/playwright.css.config.ts) is not needed here. Build it
 * first: `pnpm --filter @jeswr/app-suite build` (CI does, in extension.yml). The server starts
 * in this file's `beforeAll` and stops in its `afterAll`, so other specs never pay for it.
 *
 * Where this adapts I5's wording, which was written for Drive's interim demo-card session
 * before the shell's session layer existed (the suite now mounts Drive inside the shell):
 *
 * 1. "opens /drive, approves the storage grant": /drive is session-guarded by the shell, so
 *    opening it lands on /signin?next=/drive. The grant is requested by "Use the Solid
 *    extension" there (design I4, the shell bullet), not by the demo card's button.
 * 2. "the demo card ... [is] gone": the shell never falls back to the demo pod for a signed-in
 *    account, so the check is that Drive's footer names the extension session and shows no
 *    demo-pod card.
 * 3. "the suite's own sign-out [is] gone": checked on the shell's account menu, which hides
 *    "Manage your account" and "Sign out" for an extension account (the extension's toolbar avatar
 *    offers them). "Sign out of all accounts" stays: it ends this origin's binding (I6).
 * 4. "revoking ... sends Drive back to the demo pod on next focus": the shell holds no
 *    credential to renew, so a lost grant removes the account and the person lands on
 *    /signin (which offers the extension again). The redirect may already follow the
 *    extension's own state broadcast; focus is the latest moment it can happen.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures';
import { clickClosingControl, performLogin, TEST_WEBID } from './helpers';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SUITE_DIR = path.resolve(__dirname, '../../../suite');
/** Set in `beforeAll`: `SUITE_E2E_PORT` when given, otherwise a port that is free right now. */
let SUITE = '';
const POD = 'http://localhost:3000/test-pod/';

/** A real 1x1 PNG followed by every byte value: a UTF-8 or base64 slip corrupts it. */
const PNG = Buffer.concat([
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a/RsAAAAASUVORK5CYII=',
    'base64',
  ),
  Buffer.from(Array.from({ length: 256 }, (_, value) => value)),
]);

/**
 * What a stored credential looks like, by name or by shape. An entry is one line of
 * `browserStorageText`: `<where> <key> = <value>`.
 * - a token field, anywhere in a name and in any case: access_token, accessToken,
 *   solid_access_token, podAccessToken, refresh_token, myRefreshToken, id_token, IdToken.
 *   `id` must start a word part, so "invalid token" and "valid_token" do not match;
 * - "bearer", a private key by name, or a CryptoKey of type private or secret, which
 *   `browserStorageText` writes out as `CryptoKey:<type>`;
 * - "dpop" or "secret" in a name only: a storage key, a database or object store name, or a
 *   JSON member name. A cached file called `secrets.txt` or a URL with "dpop" in it is data;
 * - a JWT, which every DPoP-bound access token, ID token and DPoP proof is;
 * - a private JWK: one object with both `kty` and the private member `d`.
 * An opaque token under a neutral name cannot be told from other text and is not caught.
 */
const TOKEN_NAME = /(access|refresh)[_-]?token|(?<![a-z])id[_-]?token/i;
/** camelCase `…IdToken`: case decides where the word part starts. */
const CAMEL_ID_TOKEN = /[a-z]IdToken/;
const CREDENTIAL_WORD = /\bbearer\b|private[_-]?key|CryptoKey:(private|secret)/i;
const SENSITIVE_NAME = /dpop|secret/i;
/** A JSON member name, also inside a JSON string (escaped quotes); URLs and paths are not names. */
const MEMBER_NAME = /\\?"([\w$.-]+)\\?"\s*:/g;
const JWT = /eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/;
const JWK_KTY = /\\?"kty\\?"\s*:/;
const JWK_PRIVATE = /\\?"d\\?"\s*:\s*\\?"/;
/** An object with no object inside it. */
const FLAT_OBJECT = /\{[^{}]*\}/g;

/** The names an entry carries: its storage key, or its database and store, and member names. */
function namesIn(entry: string): string[] {
  const [, where = '', key = ''] = /^(\S+) (.*?)(?: = |$)/s.exec(entry) ?? [];
  // An IndexedDB header is `<database>/<store> <record keys>`; record keys are data.
  const own = where === 'indexedDB' ? (key.split(' ')[0] ?? '') : key;
  return [own, ...Array.from(entry.matchAll(MEMBER_NAME), (match) => match[1] ?? '')];
}

/** True when one object (not merely one entry) has both `kty` and a string `d`. */
function hasPrivateJwk(entry: string): boolean {
  let text = entry;
  for (;;) {
    const objects = text.match(FLAT_OBJECT);
    if (!objects) return false;
    if (objects.some((object) => JWK_KTY.test(object) && JWK_PRIVATE.test(object))) return true;
    // Checked: fold them away so the objects around them become flat in turn.
    text = text.replace(FLAT_OBJECT, 'null');
  }
}

function looksLikeCredential(entry: string): boolean {
  return (
    TOKEN_NAME.test(entry) ||
    CAMEL_ID_TOKEN.test(entry) ||
    CREDENTIAL_WORD.test(entry) ||
    namesIn(entry).some((name) => SENSITIVE_NAME.test(name)) ||
    JWT.test(entry) ||
    hasPrivateJwk(entry)
  );
}

let suite: ChildProcess | undefined;
let suiteLog = '';

/** A port nothing listens on, asked of the system on the wildcard address `next start` binds. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

/**
 * Every place a page can keep a credential, as text: all of localStorage and sessionStorage
 * (keys and values), and each IndexedDB database with its store names, keys and values.
 */
async function browserStorageText(): Promise<string[]> {
  const found: string[] = [];
  for (const [label, storage] of [
    ['localStorage', localStorage],
    ['sessionStorage', sessionStorage],
  ] as const) {
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index) ?? '';
      found.push(`${label} ${key} = ${storage.getItem(key)}`);
    }
  }
  const settled = <T>(request: IDBRequest<T>) =>
    new Promise<T>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  for (const { name } of await indexedDB.databases()) {
    if (!name) continue;
    const db = await settled(indexedDB.open(name));
    try {
      found.push(`indexedDB ${name}`);
      for (const store of Array.from(db.objectStoreNames)) {
        const objects = db.transaction(store, 'readonly').objectStore(store);
        const keys = await settled(objects.getAllKeys());
        const values = await settled(objects.getAll());
        // Binary values (cached files) serialise as empty objects; a token is always text. A
        // CryptoKey would too, so it is written out by type: a private or secret key is a find.
        const text = JSON.stringify(values, (_key, value) =>
          value instanceof CryptoKey ? `CryptoKey:${value.type}` : value,
        );
        found.push(`indexedDB ${name}/${store} ${JSON.stringify(keys)} = ${text}`);
      }
    } finally {
      db.close();
    }
  }
  return found;
}

/**
 * Reads everything the page stores and fails on any entry that looks like a credential.
 * The scan is not vacuous: a signed-in suite writes to all three stores (for example
 * sessionStorage `suite.drive.purged`, and the IndexedDB databases `solid-drive-protection`
 * and the offline outbox), so each must have been read. Cookies and Cache Storage are not
 * scanned: the suite sets no cookie, and its caches hold responses, not session state.
 */
async function expectNoStoredCredential(page: Page): Promise<string[]> {
  let kept: string[] = [];
  // The page writes its stores asynchronously (effects, IndexedDB opens): wait until each has
  // an entry, and at least one IndexedDB object store was opened and read, not only named.
  await expect
    .poll(
      async () => {
        kept = await page.evaluate(browserStorageText);
        return [
          ...['localStorage ', 'sessionStorage ', 'indexedDB '].filter(
            (store) => !kept.some((entry) => entry.startsWith(store)),
          ),
          ...(kept.some((entry) => /^indexedDB \S+\/\S+ \[/.test(entry))
            ? []
            : ['an IndexedDB object store']),
        ];
      },
      { message: 'stores the scan has not seen an entry in', timeout: 15_000 },
    )
    .toEqual([]);
  expect(kept.filter(looksLikeCredential)).toEqual([]);
  return kept;
}

async function reachable(url: string): Promise<boolean> {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(2000) })).ok;
  } catch {
    return false;
  }
}

test.beforeAll(async () => {
  if (!fs.existsSync(path.join(SUITE_DIR, '.next/BUILD_ID'))) {
    throw new Error(
      'The suite has no production build. Run `pnpm --filter @jeswr/app-suite build` first.',
    );
  }
  const port = process.env.SUITE_E2E_PORT ? Number(process.env.SUITE_E2E_PORT) : await freePort();
  SUITE = `http://localhost:${port}`;
  // A server left on a requested port would answer the probe with some other build.
  if (await reachable(`${SUITE}/signin`)) {
    throw new Error(`Port ${port} is already in use; stop the server holding it first.`);
  }
  // Run Next's entry point directly (not through pnpm) so SIGTERM reaches the server itself.
  const next = createRequire(path.join(SUITE_DIR, 'package.json')).resolve('next/dist/bin/next');
  const child = spawn(process.execPath, [next, 'start', '-p', String(port)], {
    cwd: SUITE_DIR,
    env: { ...process.env, NODE_ENV: 'production' },
    stdio: 'pipe',
  });
  suite = child;
  for (const stream of [child.stdout, child.stderr]) {
    stream?.on('data', (chunk: Buffer) => {
      suiteLog += chunk.toString();
    });
  }
  const deadline = Date.now() + 60_000;
  while (!(await reachable(`${SUITE}/signin`))) {
    if (child.exitCode !== null || Date.now() > deadline) {
      throw new Error(`The suite did not start on ${SUITE}:\n${suiteLog}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
});

test.afterAll(async () => {
  const child = suite;
  suite = undefined;
  if (!child || child.exitCode !== null) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  child.kill('SIGTERM');
  await exited;
});

test('the credential scan knows a credential when it sees one', () => {
  for (const credential of [
    'localStorage session = {"access_token":"opaque-value"}',
    'localStorage session = {"refreshToken":"opaque-value"}',
    'sessionStorage oidc = {"id_token":"opaque-value"}',
    'localStorage auth = Bearer opaque-value',
    'localStorage dpopKey = 1',
    'localStorage client = {"client_secret":"s3"}',
    'localStorage proof = eyJhbGciOiJFUzI1NiJ9.eyJodHUiOiJodHRwczovL3BvZC5leGFtcGxlLyJ9.c2lnbmF0dXJlLWJ5dGVz',
    'indexedDB keys/pair [1] = [{"kty":"EC","crv":"P-256","x":"eA","y":"eQ","d":"cHJpdmF0ZQ"}]',
    'localStorage jwk = "{\\"kty\\":\\"EC\\",\\"d\\":\\"cHJpdmF0ZQ\\"}"',
    'indexedDB keys/pair [1] = [{"publicKey":"CryptoKey:public","privateKey":"CryptoKey:private"}]',
    'indexedDB keys/hmac [1] = ["CryptoKey:secret"]',
    // A token name with a prefix, joined by `_` or by case.
    'localStorage solid_access_token = opaque-value',
    'localStorage session = {"oauth_refresh_token":"opaque-value"}',
    'localStorage podAccessToken = opaque-value',
    'sessionStorage session = {"myRefreshToken":"opaque-value"}',
    'localStorage session = {"solid_id_token":"opaque-value"}',
    'localStorage session = {"podIdToken":"opaque-value"}',
    'localStorage ID-TOKEN = opaque-value',
    // "dpop" and "secret" as names: storage key, database, object store, member.
    'sessionStorage app.secret = 1',
    'indexedDB dpop-keys/pairs [1] = [{}]',
    'indexedDB auth/secrets [1] = [{}]',
    'localStorage client = "{\\"clientSecret\\":\\"s3\\"}"',
    'indexedDB auth/state [1] = [{"dpopJkt":"thumbprint"}]',
    // A private JWK inside another object, and next to a public one.
    'indexedDB keys/pair [1] = [{"id":1,"key":{"kty":"EC","d":"cHJpdmF0ZQ","ext":{}}}]',
    'indexedDB keys/pair [1,2] = [{"kty":"EC","x":"eA"},{"kty":"EC","x":"eA","d":"cHJpdmF0ZQ"}]',
  ]) {
    expect(looksLikeCredential(credential), credential).toBe(true);
  }
  for (const harmless of [
    'localStorage suite.accounts.v1 = {"accounts":[{"kind":"extension"}],"activeId":null}',
    'localStorage last-error = The server said: invalid token',
    'localStorage note = valid_token_count 3',
    'indexedDB keys/public [1] = [{"kty":"EC","crv":"P-256","x":"eA","y":"eQ"},"CryptoKey:public"]',
    'indexedDB shapes/d [1] = [{"d":"M0 0L1 1"}]',
    'localStorage last-error = Invalid token',
    'localStorage note = {"grid_tokens":3,"paidTokenCount":1}',
    // "dpop" and "secret" in data, not in a name: file names, URLs, record keys, text.
    'indexedDB drive/files ["https://pod.example/secrets.txt"] = [{"name":"secrets.txt"}]',
    'localStorage recent = ["https://pod.example/notes/dpop-explained.md"]',
    'localStorage note = {"title":"The secret garden","url":"https://example.org/dpop?secret=1"}',
    // A public JWK and an unrelated string `d` in the same store, but not the same object.
    'indexedDB mixed/all [1,2] = [{"kty":"EC","crv":"P-256","x":"eA","y":"eQ"},{"d":"M0 0L1 1"}]',
    'indexedDB mixed/all [1] = [{"key":{"kty":"EC","x":"eA"},"d":"M0 0L1 1"}]',
  ]) {
    expect(looksLikeCredential(harmless), harmless).toBe(false);
  }
});

test('the suite opens Drive on the extension account: list, binary upload, preview, no second sign-out, revoke', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(120_000);
  await performLogin(context, extensionId);

  // --- /drive needs a session; /signin offers the extension (adaptation 1) ---------------
  const page = await context.newPage();
  await page.goto(`${SUITE}/drive`);
  await page.waitForURL(`${SUITE}/signin?next=%2Fdrive*`);
  const useExtension = page.getByRole('button', { name: 'Use the Solid extension', exact: true });
  await expect(useExtension).toBeVisible();

  // --- The storage grant, approved in the extension's own consent window ------------------
  const consentPromise = context.waitForEvent('page');
  await useExtension.click();
  const consent = await consentPromise;
  await consent.waitForURL('**/consent/consent.html?*');
  await expect(consent.locator('#webid')).not.toBeEmpty();
  await expect(consent.getByText('Full access to your pod')).toBeVisible();
  await expect(
    consent.getByText('This site can read and change everything in this pod'),
  ).toBeVisible();
  await expect(consent.locator('.targets')).toContainText(POD);
  // Whole-pod access is never preselected: the person ticks the pod itself.
  const podBox = consent.getByRole('checkbox', { name: POD, exact: true });
  await expect(podBox).not.toBeChecked();
  await podBox.check();
  await clickClosingControl(consent, consent.getByRole('button', { name: 'Share', exact: true }));

  // --- Drive lists the seeded pod through window.solid.fetch ------------------------------
  await page.waitForURL(`${SUITE}/drive/**`);
  await expect(
    page.getByRole('heading', { level: 2, name: 'My Drive', exact: true }),
  ).toBeVisible();
  const grid = page.getByRole('grid', { name: 'My Drive', exact: true });
  await expect(grid).toBeVisible();
  for (const seeded of ['profile', 'private', 'registries']) {
    await expect(grid.getByText(seeded, { exact: true }).first()).toBeVisible();
  }
  // Adaptation 2: an extension session, never the demo pod.
  await expect(page.getByText('Using your pod through the Solid extension as')).toBeVisible();
  await expect(page.getByText("You're using a demo pod stored in this browser")).toHaveCount(0);

  // The grant's root is the account's storage, and the page holds no credential.
  const session = await page.evaluate(() => {
    const solid = (window as unknown as { solid: { webId?: string } }).solid;
    return { webId: solid.webId, stored: localStorage.getItem('suite.accounts.v1') };
  });
  expect(session.webId).toBe(TEST_WEBID);
  const stored = JSON.parse(session.stored ?? '{}') as {
    accounts: { kind: string; webId: string; storageUrl: string }[];
  };
  expect(stored.accounts).toEqual([
    expect.objectContaining({ kind: 'extension', webId: TEST_WEBID, storageUrl: POD }),
  ]);
  expect(session.stored).not.toMatch(/token|dpop|secret/i);
  // Nor anywhere else the page can keep one: no storage entry names or looks like a credential.
  const kept = await expectNoStoredCredential(page);
  expect(kept.some((entry) => entry.startsWith('localStorage suite.accounts.v1 '))).toBe(true);

  const name = `every-byte-${Date.now()}.png`;
  const url = `${POD}${name}`;
  try {
    // --- A binary upload round-trips byte-exact -------------------------------------------
    await page.getByTestId('drive-upload-input').setInputFiles({
      name,
      mimeType: 'image/png',
      buffer: PNG,
    });
    await expect(
      page
        .getByRole('region', { name: 'Uploads', exact: true })
        .getByRole('heading', { name: '1 upload complete', exact: true }),
    ).toBeVisible({ timeout: 30_000 });
    const uploaded = await page.evaluate(async (target) => {
      const solid = (window as unknown as { solid: { fetch: typeof fetch } }).solid;
      const response = await solid.fetch(target);
      return {
        status: response.status,
        contentType: response.headers.get('content-type'),
        bytes: Array.from(new Uint8Array(await response.arrayBuffer())),
      };
    }, url);
    expect(uploaded.status).toBe(200);
    expect(uploaded.contentType).toContain('image/png');
    expect(uploaded.bytes).toEqual(Array.from(PNG));
    // The read above proves the extension's credential, not a public pod.
    expect([401, 403]).toContain((await context.request.get(url)).status());

    // --- The image preview renders from those bytes ---------------------------------------
    const row = grid.getByRole('row').filter({ hasText: name });
    await expect(row).toBeVisible();
    await row.dblclick();
    const image = page.getByRole('img', { name, exact: true });
    await expect(image).toBeVisible();
    await expect
      .poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth))
      .toBe(1);
    await page.keyboard.press('Escape');
    await expect(image).toBeHidden();

    // --- No second profile or sign-out for the extension account (adaptation 3) -----------
    await page.getByRole('button', { name: /^Account: / }).click();
    const menu = page.getByRole('dialog', { name: 'Account menu' });
    await expect(menu.getByText('Signed in through the Solid browser extension')).toBeVisible();
    await expect(menu.getByRole('link', { name: 'Manage your account', exact: true })).toHaveCount(
      0,
    );
    await expect(menu.getByRole('button', { name: 'Sign out', exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');
  } finally {
    const removed = await page.evaluate(async (target) => {
      const solid = (window as unknown as { solid: { fetch?: typeof fetch } }).solid;
      return solid.fetch ? (await solid.fetch(target, { method: 'DELETE' })).status : 0;
    }, url);
    // 404 when the upload itself failed; anything else would leave state for other specs.
    expect([200, 204, 205, 404]).toContain(removed);
  }

  // The same holds after Drive has listed, uploaded, previewed and deleted.
  await expectNoStoredCredential(page);

  // --- Revoking in the side panel sends the suite to /signin (adaptation 4) ----------------
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/sidepanel/sidepanel.html`);
  const manager = panel.getByRole('region', { name: 'Sites with access' });
  const site = manager.getByRole('article', { name: SUITE });
  await site.getByRole('button', { name: 'Revoke', exact: true }).click();
  await panel
    .getByRole('dialog', { name: 'Revoke site access?' })
    .getByRole('button', { name: 'Revoke access', exact: true })
    .click();
  await expect(manager.getByRole('status')).toContainText('Access revoked');

  await page.bringToFront();
  await page.waitForURL(`${SUITE}/signin?next=*`);
  await expect(useExtension).toBeVisible();
  const after = await page.evaluate(() => ({
    granted:
      typeof (window as unknown as { solid: { fetch?: unknown } }).solid.fetch === 'function',
    stored: localStorage.getItem('suite.accounts.v1'),
  }));
  expect(after.granted).toBe(false);
  expect(JSON.parse(after.stored ?? '{}')).toMatchObject({ accounts: [], activeId: null });
});
