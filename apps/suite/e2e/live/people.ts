// AUTHORED-BY Claude Opus 5.6
// People with real accounts and pods on the live harness's Solid server. Nothing here injects a
// session: signing in always goes through the suite's own button and the server's login page.
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  type Browser,
  type BrowserContext,
  test as base,
  expect,
  type Page,
  type Request,
} from "@playwright/test";
import { POD_ORIGIN, podUrl, SUITE_ORIGIN } from "./origins";

export interface Person {
  name: string;
  email: string;
  password: string;
  webId: string;
  storage: string;
}

/** Every uncaught exception since a test last emptied this. */
export const pageErrors: string[] = [];
const pending = new WeakMap<Page, Set<Request>>();
/** Count each page's unfinished pod requests, for `settled`. */
const track = (page: Page) => {
  page.on("pageerror", (error) => pageErrors.push(`${error.name}: ${error.message}`));
  const active = new Set<Request>();
  pending.set(page, active);
  page.on("request", (request) => {
    const { host } = new URL(request.url());
    // The server itself, or a pod on its own hostname there.
    if (`.${host}`.endsWith(`.${new URL(POD_ORIGIN).host}`)) active.add(request);
  });
  for (const event of ["requestfinished", "requestfailed"] as const)
    page.on(event as "requestfinished", (request) => active.delete(request));
};

export async function newContext(browser: Browser, options: { width?: number } = {}) {
  const context = await browser.newContext({
    baseURL: SUITE_ORIGIN,
    permissions: ["clipboard-read", "clipboard-write"],
    ignoreHTTPSErrors: true,
    reducedMotion: "reduce",
    viewport: { width: options.width ?? 1280, height: 900 },
  });
  context.on("page", track);
  return context;
}

/** Runs in a page of the pod server: PUTs with client credentials and DPoP, as the Solid-OIDC spec has it. */
async function writeAs(options: { id: string; secret: string; documents: Record<string, string> }) {
  const algorithm = { name: "ECDSA", namedCurve: "P-256" };
  const key = await crypto.subtle.generateKey(algorithm, false, ["sign", "verify"]);
  const { kty, crv, x, y } = await crypto.subtle.exportKey("jwk", key.publicKey);
  const base64 = (bytes: Uint8Array) =>
    btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=/g, "");
  const json = (value: unknown) => base64(new TextEncoder().encode(JSON.stringify(value)));
  const proof = async (htm: string, htu: string) => {
    const body = `${json({ alg: "ES256", typ: "dpop+jwt", jwk: { kty, crv, x, y } })}.${json({
      ...{ htm, htu, jti: crypto.randomUUID(), iat: Math.floor(Date.now() / 1000) },
    })}`;
    const signature = await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      key.privateKey,
      new TextEncoder().encode(body),
    );
    return `${body}.${base64(new Uint8Array(signature))}`;
  };
  const endpoint = `${location.origin}/.oidc/token`;
  const answer = await fetch(endpoint, {
    method: "POST",
    headers: {
      authorization: `Basic ${btoa(`${encodeURIComponent(options.id)}:${encodeURIComponent(options.secret)}`)}`,
      "content-type": "application/x-www-form-urlencoded",
      dpop: await proof("POST", endpoint),
    },
    body: "grant_type=client_credentials&scope=webid",
  });
  if (!answer.ok) throw new Error(`Token ${answer.status}`);
  const { access_token: token } = await answer.json();
  for (const [url, body] of Object.entries(options.documents)) {
    const response = await fetch(url, {
      method: "PUT",
      headers: {
        authorization: `DPoP ${token}`,
        "content-type": "text/turtle",
        dpop: await proof("PUT", url),
      },
      body,
    });
    if (!response.ok) throw new Error(`PUT ${response.status} ${url}`);
  }
}

/** Creates an account through the server's account API, from a page on the server's own origin. */
export async function register(page: Page, { email, password }: Person) {
  await page.goto(`${POD_ORIGIN}/.account/login/password/register/`);
  const call = (url: string, body?: unknown) =>
    page.evaluate(
      async ({ url, body }: { url: string; body?: unknown }) => {
        const response = await fetch(url, {
          headers: { accept: "application/json" },
          // CSS refuses a content type on a request without a body.
          ...(body !== undefined && {
            method: "POST",
            headers: { accept: "application/json", "content-type": "application/json" },
            body: JSON.stringify(body),
          }),
        });
        return { ok: response.ok, status: response.status, answer: await response.json() };
      },
      { url, body },
    );
  /** The account API's answer; a refusal fails the test with the status alone. */
  const must = async (url: string, body?: unknown) => {
    const { ok, status, answer } = await call(url, body);
    if (!ok) throw new Error(`Account API ${status}`);
    return answer;
  };
  await must("/.account/account/", {});
  const { controls } = await must("/.account/");
  await must(controls.password.create, { email, password });
  return {
    pod: (options: { name: string; settings: object }) => must(controls.account.pod, options),
    /** Links a WebID kept elsewhere, proving it is ours with the statement the server asks for. */
    async webId(webId: string, publish: (proof: string) => Promise<void>) {
      const { answer } = await call(controls.account.webId, { webId });
      await publish(answer.details.quad);
      await must(controls.account.webId, { webId });
    },
    /** Creates documents as the WebID's owner, for state an app should find already there. */
    async put(webId: string, documents: Record<string, string>) {
      const { id, secret } = await must(controls.account.clientCredentials, {
        name: "setup",
        webId,
      });
      await page.evaluate(writeAs, { id, secret, documents });
    },
  };
}

/** Create an account and a pod through the server's account API, in a throwaway browser context. */
export async function createPerson(browser: Browser, label = "Robin"): Promise<Person> {
  const id = randomUUID().slice(0, 8);
  const slug = `${label.toLowerCase()}-${id}`;
  const person: Person = {
    name: `${label} ${id}`,
    email: `${slug}@example.com`,
    password: `live-${randomUUID()}`,
    storage: podUrl(slug),
    webId: `${podUrl(slug)}profile/card#me`,
  };
  const context = await newContext(browser);
  try {
    const page = await context.newPage();
    const account = await register(page, person);
    await account.pod({ name: slug, settings: { name: person.name, linkStorage: true } });
  } finally {
    await context.close();
  }
  return person;
}

/** Complete the server's own login page, and its consent page when it asks. */
export async function logIn(page: Page, start: () => Promise<void>, person: Person) {
  const [popup] = await Promise.all([page.context().waitForEvent("page"), start()]);
  // A browser the server remembers offers its last account first.
  const different = popup.getByRole("button", { name: "Use a different account", exact: true });
  await popup.locator("#email").or(different).first().waitFor();
  if (await different.isVisible()) await different.click();
  await popup.locator("#email").fill(person.email);
  await popup.locator("#password").fill(person.password);
  await popup.getByRole("button", { name: "Log in", exact: true }).click();
  const authorize = popup.getByRole("button", { name: "Authorize", exact: true });
  await Promise.race([authorize.click().catch(() => {}), popup.waitForEvent("close")]);
}

export async function signIn(page: Page, person: Person) {
  await page.goto("/signin");
  const provider = page.getByRole("button", { name: /Test pods/ }).first();
  await expect(provider).toBeEnabled();
  await logIn(page, () => provider.click(), person);
  await page.waitForURL((url) => !/^\/(signin|auth)/.test(url.pathname));
}

export interface SignedIn {
  person: Person;
  context: BrowserContext;
}

export async function signedIn(browser: Browser, label?: string): Promise<SignedIn> {
  const person = await createPerson(browser, label);
  const context = await newContext(browser);
  const page = await context.newPage();
  await signIn(page, person);
  await page.close();
  return { person, context };
}

/**
 * Wait until the page has stopped talking to the pod. Apps show a change before it is saved, so a
 * test that reloads straight away would be asking whether an unfinished save survives.
 */
export async function settled(page: Page) {
  let quiet = 0;
  await expect
    .poll(
      () => {
        quiet = pending.get(page)?.size ? 0 : quiet + 1;
        return quiet;
      },
      { intervals: [100], timeout: 45_000, message: "the page never stopped using the pod" },
    )
    .toBeGreaterThan(6);
}

/** The open spreadsheet as the CSV a person can download: its cells are drawn on a canvas. */
export async function sheetCsv(page: Page): Promise<string> {
  await page.locator('canvas[id^="univer-sheet-main-canvas"]').first().waitFor();
  await page.getByRole("button", { name: "File", exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("menuitem", { name: "Download current sheet as CSV", exact: true }).click(),
  ]);
  return (await readFile(await download.path(), "utf8")).trim();
}

/**
 * One signed-in person per worker, starting from an empty pod. Tests in a worker share that pod,
 * as one person's apps do, so each names what it creates. A page that throws, or that asks its own
 * pod for something it is refused, fails its test.
 */
export const test = base.extend<{ page: Page }, { me: SignedIn }>({
  me: [
    async ({ browser }, use) => {
      const me = await signedIn(browser);
      await use(me);
      await me.context.close();
    },
    { scope: "worker" },
  ],
  page: async ({ me }, use) => {
    const page = await me.context.newPage();
    const problems = pageErrors;
    problems.length = 0;
    page.on("response", (response) => {
      // On an ACP pod the privacy check asks, as a stranger, for a name that does not exist.
      const probe = response
        .url()
        .slice(me.person.storage.length)
        .match(/^[0-9a-f-]{36}$/);
      if (
        [401, 403].includes(response.status()) &&
        response.url().startsWith(me.person.storage) &&
        !(probe && response.request().method() === "HEAD")
      )
        problems.push(`${response.status()} ${response.request().method()} ${response.url()}`);
    });
    await use(page);
    await page.close();
    expect.soft(problems.splice(0)).toEqual([]);
  },
});
export { expect };
