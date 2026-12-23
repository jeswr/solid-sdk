// AUTHORED-BY Claude Opus 5.6
// People with real accounts and pods on the live harness's Solid server. Nothing here injects a
// session: signing in always goes through the suite's own button and the server's login page.
import { randomUUID } from "node:crypto";
import { type Browser, type BrowserContext, test as base, expect, type Page } from "@playwright/test";
import { POD_ORIGIN, SUITE_ORIGIN } from "./origins";

export interface Person {
  name: string;
  email: string;
  password: string;
  webId: string;
  storage: string;
}

export const newContext = (browser: Browser, options: { width?: number } = {}) =>
  browser.newContext({
    baseURL: SUITE_ORIGIN,
    ignoreHTTPSErrors: true,
    reducedMotion: "reduce",
    viewport: { width: options.width ?? 1280, height: 900 },
  });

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
            method: body ? "POST" : "GET",
            headers: { accept: "application/json", "content-type": "application/json" },
            ...(body ? { body: JSON.stringify(body) } : {}),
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
    const problems: string[] = [];
    page.on("pageerror", (error) => problems.push(`${error.name}: ${error.message}`));
    page.on("response", (response) => {
      if ([401, 403].includes(response.status()) && response.url().startsWith(me.person.storage))
        problems.push(`${response.status()} ${response.request().method()} ${response.url()}`);
    });
    await use(page);
    await page.close();
    expect.soft(problems).toEqual([]);
  },
});
export { expect };
