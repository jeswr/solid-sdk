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
import { POD_ORIGIN, SUITE_ORIGIN } from "./origins";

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
  page.on("pageerror", (error) => pageErrors.push(`${page.url()} ${error.stack ?? error.message}`));
  const active = new Set<Request>();
  pending.set(page, active);
  page.on("request", (request) => {
    if (request.url().startsWith(`${POD_ORIGIN}/`)) active.add(request);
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
  // Tests that run side by side share the computer's clipboard, so one could paste another's link.
  await context.addInitScript(() => {
    const { clipboard } = navigator;
    if (!clipboard) return;
    let copied = "";
    const write = clipboard.writeText.bind(clipboard);
    clipboard.writeText = async (text) => {
      copied = text;
      await write(text);
    };
    clipboard.readText = async () => copied;
  });
  context.on("page", track);
  return context;
}

/** Create an account and a pod through the server's account API, in a throwaway browser context. */
export async function createPerson(browser: Browser, label = "Robin"): Promise<Person> {
  const id = randomUUID().slice(0, 8);
  const slug = `${label.toLowerCase()}-${id}`;
  const person: Person = {
    name: `${label} ${id}`,
    email: `${slug}@example.com`,
    password: `live-${randomUUID()}`,
    storage: `${POD_ORIGIN}/${slug}/`,
    webId: `${POD_ORIGIN}/${slug}/profile/card#me`,
  };
  const context = await newContext(browser);
  try {
    const page = await context.newPage();
    await page.goto(`${POD_ORIGIN}/.account/login/password/register/`);
    await page.evaluate(
      async ({ person, slug }) => {
        const call = async (url: string, body?: unknown) => {
          const response = await fetch(url, {
            headers: { accept: "application/json" },
            ...(body
              ? {
                  method: "POST",
                  headers: { accept: "application/json", "content-type": "application/json" },
                  body: JSON.stringify(body),
                }
              : {}),
          });
          if (!response.ok) throw new Error(`Account API ${response.status}`);
          return response.json();
        };
        await call("/.account/account/", {});
        const { controls } = await call("/.account/");
        await call(controls.password.create, { email: person.email, password: person.password });
        await call(controls.account.pod, {
          name: slug,
          settings: { name: person.name, linkStorage: true },
        });
      },
      { person, slug },
    );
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
  if (await different.isVisible()) {
    // Its buttons do nothing until its script has loaded the account, which then lists the WebIDs.
    await popup.getByRole("radio").first().waitFor();
    await different.click();
  }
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
 * test that reloads straight away would be asking whether an unfinished save survives. Each look
 * first has the page answer: one busy preparing something sends nothing, but has not finished.
 */
export async function settled(page: Page) {
  let quiet = 0;
  await expect
    .poll(
      async () => {
        const answered = await page
          .evaluate(() => new Promise<void>((done) => setTimeout(done)))
          .then(
            () => true,
            // The page was replaced while it was asked: look again.
            () => false,
          );
        quiet = answered && !pending.get(page)?.size ? quiet + 1 : 0;
        return quiet;
      },
      { intervals: [100], timeout: 20_000, message: "the page never stopped using the pod" },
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
      if ([401, 403].includes(response.status()) && response.url().startsWith(me.person.storage))
        problems.push(`${response.status()} ${response.request().method()} ${response.url()}`);
    });
    await use(page);
    await page.close();
    expect.soft(problems.splice(0)).toEqual([]);
  },
});
export { expect };

/**
 * Let anyone read `folder` and whatever is made in it later, as another app or a server's own
 * defaults might. Written with the person's own credentials, by nothing of the suite's.
 */
export async function openToEveryone(browser: Browser, person: Person, folder: string) {
  const context = await newContext(browser);
  try {
    const page = await context.newPage();
    await page.goto(`${POD_ORIGIN}/.account/login/password/`);
    const status = await page.evaluate(
      async ({ person, folder }) => {
        const post = async (url: string, body: unknown) => {
          const response = await fetch(url, {
            method: "POST",
            headers: { accept: "application/json", "content-type": "application/json" },
            body: JSON.stringify(body),
          });
          if (!response.ok) throw new Error(`Account API ${response.status}`);
          return response.json();
        };
        await post("/.account/login/password/", { email: person.email, password: person.password });
        const { controls } = await (
          await fetch("/.account/", { headers: { accept: "application/json" } })
        ).json();
        const client = await post(controls.account.clientCredentials, {
          name: "outside",
          webId: person.webId,
        });
        const encode = (bytes: Uint8Array) =>
          btoa(String.fromCharCode(...bytes))
            .replaceAll("+", "-")
            .replaceAll("/", "_")
            .replaceAll("=", "");
        const text = (value: unknown) =>
          encode(
            new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value)),
          );
        const algorithm = { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" };
        const keys = await crypto.subtle.generateKey(algorithm, true, ["sign"]);
        const { kty, crv, x, y } = await crypto.subtle.exportKey("jwk", keys.publicKey);
        const proof = async (method: string, url: string) => {
          const signed = `${text({ alg: "ES256", typ: "dpop+jwt", jwk: { kty, crv, x, y } })}.${text(
            {
              htm: method,
              htu: url,
              jti: crypto.randomUUID(),
              iat: Math.floor(Date.now() / 1000),
            },
          )}`;
          const signature = await crypto.subtle.sign(
            algorithm,
            keys.privateKey,
            new TextEncoder().encode(signed),
          );
          return `${signed}.${encode(new Uint8Array(signature))}`;
        };
        const tokens = `${location.origin}/.oidc/token`;
        const { access_token } = await (
          await fetch(tokens, {
            method: "POST",
            headers: {
              authorization: `Basic ${btoa(`${encodeURIComponent(client.id)}:${encodeURIComponent(client.secret)}`)}`,
              dpop: await proof("POST", tokens),
              "content-type": "application/x-www-form-urlencoded",
            },
            body: "grant_type=client_credentials&scope=webid",
          })
        ).json();
        const rule = `acl:accessTo <${folder}>; acl:default <${folder}>`;
        const response = await fetch(`${folder}.acl`, {
          method: "PUT",
          headers: {
            authorization: `DPoP ${access_token}`,
            dpop: await proof("PUT", `${folder}.acl`),
            "content-type": "text/turtle",
          },
          body: `@prefix acl: <http://www.w3.org/ns/auth/acl#>.
[] a acl:Authorization; acl:agent <${person.webId}>; ${rule}; acl:mode acl:Read, acl:Write, acl:Control.
[] a acl:Authorization; acl:agentClass <http://xmlns.com/foaf/0.1/Agent>; ${rule}; acl:mode acl:Read.`,
        });
        return response.status;
      },
      { person, folder },
    );
    expect([200, 201, 205]).toContain(status);
  } finally {
    await context.close();
  }
}
