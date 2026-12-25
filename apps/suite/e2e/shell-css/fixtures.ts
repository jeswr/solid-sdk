// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { forClientCredentials } from "@jeswr/pod-auth/node";
import {
  type APIRequestContext,
  test as base,
  expect,
  type Locator,
  type Page,
} from "@playwright/test";
import { encodeRef } from "../../src/lib/refs";

export type AccountName = "alice" | "bob";
type SignInOptions = { method?: "provider" | "webid"; keyboardOnly?: boolean };

export function cssAccount(name: AccountName) {
  const port = process.env.SUITE_CSS_PORT;
  if (!port) throw new Error("Run shell-css with playwright.css.config.ts");
  const issuer = `http://localhost:${port}/`;
  return {
    issuer,
    webId: `${issuer}${name}/profile/card#me`,
    email: `${name}@example.com`,
    password: "shell-css-password-123!",
    name: name === "alice" ? "Alice" : "Bob",
  };
}

export async function accessible(page: Page) {
  // App routes can redirect again and mount their lazy frame after the URL changes.
  await page.locator("h1").first().waitFor({ state: "visible" });
  // axe's multi-frame path opens an extra renderer to merge results. Shell pages
  // without child frames can run the same rules in place, keeping keyboard focus
  // and leaving memory for Next/CSS. Retain full frame scanning when needed.
  const frameFree = page.frames().length === 1;
  const report = await new AxeBuilder({ page }).setLegacyMode(frameFree).analyze();
  if (frameFree) expect(page.frames()).toHaveLength(1);
  expect(
    report.violations.filter((issue) => issue.impact === "serious" || issue.impact === "critical"),
  ).toEqual([]);
  await expect(page.locator("h1")).toHaveCount(1);
  const dimensions = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth);
}

/**
 * Presses a shortcut until it has worked. The shell listens for its shortcuts a moment after it is
 * drawn, and a fast machine presses the key before that.
 */
export async function pressShortcut(page: Page, key: string, worked: () => Promise<unknown>) {
  await expect(async () => {
    await page.keyboard.press(key);
    await worked();
  }).toPass({ timeout: 60_000 });
}

/** Traverse the real tab order, including in the CSS login form. */
export async function tabTo(page: Page, target: Locator) {
  // axe and OIDC popups can leave another page foregrounded in Chromium.
  await page.bringToFront();
  await expect(target).toBeVisible();
  await expect(target).toBeEnabled();
  // Home alone has some fifty stops once it has read what is in the pod.
  for (let step = 0; step < 120; step++) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
}

async function activate(page: Page, target: Locator, keyboardOnly: boolean) {
  if (keyboardOnly) {
    await tabTo(page, target);
    await page.keyboard.press("Enter");
  } else await target.click();
}

async function typeInto(page: Page, target: Locator, value: string, keyboardOnly: boolean) {
  if (keyboardOnly) {
    await tabTo(page, target);
    await page.keyboard.type(value);
  } else await target.fill(value);
}

/**
 * The next dev overlay (its "issues"/Insight badge, e.g. Next's upgrade advisory) is a fixed,
 * focusable element that intercepts clicks and joins the Tab order. It is tooling, not the app
 * under test, so keep it out of every page that signs in.
 */
async function hideDevOverlay(page: Page) {
  await page.addInitScript(() => {
    // An adopted sheet survives React replacing <head> children during hydration.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync("nextjs-portal { display: none !important; }");
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  });
}

/**
 * In a select just opened with Enter, move to an option by typing its label and pick it with
 * Enter. Radix Select focuses the selected option only once its content is positioned, and moves
 * focus to a typeahead match in a deferred task: keys sent before either lands reach the wrong
 * element, so Enter would re-pick the option that still has focus. Wait for each focus move.
 */
export async function pick(page: Page, option: string) {
  const listbox = page.getByRole("listbox");
  await expect(listbox.locator('[role="option"]:focus')).toHaveCount(1);
  await page.keyboard.type(option);
  await expect(listbox.getByRole("option", { name: option, exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
}

/** Interactive OIDC only: never inject a demo account, stub OAuth, or bypass issuer checks. */
export async function signIn(page: Page, name: AccountName, options: SignInOptions = {}) {
  await hideDevOverlay(page);
  const account = cssAccount(name);
  const keyboardOnly = options.keyboardOnly ?? false;
  await page.goto("/signin");
  await accessible(page);
  // Require hydration/restore to finish before starting provider-navigation waiters.
  await expect(page.getByRole("button", { name: "Other provider", exact: true })).toBeEnabled({
    timeout: 30_000,
  });
  const submit = async () => {
    if (options.method === "webid") {
      await typeInto(
        page,
        page.getByRole("textbox", { name: "Account ID", exact: true }),
        account.webId,
        keyboardOnly,
      );
      await activate(
        page,
        page.getByRole("button", { name: "Continue", exact: true }),
        keyboardOnly,
      );
    } else {
      // The configured provider list requires HTTPS. Use its real Other provider button
      // for this disposable HTTP issuer, without relaxing the production env schema.
      await activate(
        page,
        page.getByRole("button", { name: "Other provider", exact: true }),
        keyboardOnly,
      );
      await typeInto(
        page,
        page.getByRole("combobox", { name: "Provider address" }),
        account.issuer,
        keyboardOnly,
      );
      await page.keyboard.press("Enter");
    }
  };
  const waitForForm = async (candidate: Page) => {
    await candidate.waitForURL((url) => url.origin === new URL(account.issuer).origin);
    // Local logout preserves the OP's cookie. CSS then offers consent for the old
    // identity; use its real account switch before entering the requested account.
    const different = candidate.getByRole("button", {
      name: "Use a different account",
      exact: true,
    });
    const switchAccount = await Promise.race([
      candidate
        .locator("#email")
        .waitFor({ state: "visible" })
        .then(() => false),
      different.waitFor({ state: "visible" }).then(() => true),
    ]);
    if (switchAccount) await activate(candidate, different, keyboardOnly);
    await candidate.locator("#email").waitFor({ state: "visible" });
    return candidate;
  };
  // Accept full-page auth or an interactive popup. Ignore silent prompt=none popups
  // that close before a login form appears. Surface app errors instead of hiding a timeout.
  const form = Promise.race([
    waitForForm(page),
    page.context().waitForEvent("page", {
      predicate: async (popup) => {
        try {
          await waitForForm(popup);
          return true;
        } catch {
          return false;
        }
      },
    }),
    page
      .getByRole("alert")
      .filter({ hasText: /\S/ })
      .waitFor({ state: "visible" })
      .then(async () => {
        throw new Error(
          `CSS sign-in stopped in the suite before the CSS login form: ${await page.getByRole("alert").filter({ hasText: /\S/ }).innerText()}`,
        );
      }),
  ]);
  const [login] = await Promise.all([form, submit()]);
  // Observe the actual provider redirect, including for popups that close immediately
  // after posting their callback. Do not replace it with injected shell/session state.
  const appOrigin = new URL(page.url()).origin;
  const callback = login.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      request.isNavigationRequest() &&
      url.origin === appOrigin &&
      url.pathname === "/auth/callback.html"
    );
  });
  await typeInto(login, login.locator("#email"), account.email, keyboardOnly);
  await typeInto(login, login.locator("#password"), account.password, keyboardOnly);
  await activate(login, login.getByRole("button", { name: "Log in", exact: true }), keyboardOnly);
  const authorize = login.getByRole("button", { name: "Authorize", exact: true });
  const needsConsent = await Promise.race([
    authorize.waitFor({ state: "visible" }).then(() => true),
    page.waitForURL(/\/home\/?$/).then(() => false),
  ]);
  if (needsConsent) await activate(login, authorize, keyboardOnly);
  const returned = new URL((await callback).url());
  expect(returned.searchParams.has("code")).toBe(true);
  expect(returned.searchParams.has("state")).toBe(true);
  // The callback request precedes token exchange and loading the destination's modules.
  // Wait for that navigation once, within the test budget, before asserting the result.
  await page.waitForURL(/\/home\/?$/);
  await expect(page).toHaveURL(/\/home\/?$/);
  await page
    .getByRole("heading", { level: 1, name: /^Good (morning|afternoon|evening)/ })
    .waitFor();
  await expect(
    page
      .getByRole("button", { name: `Account: ${account.name}`, exact: true })
      .filter({ visible: true }),
  ).toBeVisible();
}

export const signedOutTest = base;

// Playwright's JSON storage state cannot round-trip the non-extractable CryptoKeys in
// pod-auth's IndexedDB. Sign in in each test's own context; reloads retain the real keys.
export const test = base.extend<{ account: AccountName }>({
  account: ["alice", { option: true }],
  page: async ({ page, account }, use) => {
    await signIn(page, account);
    await use(page);
  },
});

export { expect };

/**
 * Cold next-dev route compilation can reload another worker's active OIDC flow, so specs
 * warm the routes they visit before signing in (browser authentication is not bypassed).
 */
export async function warmLiveRoutes(request: APIRequestContext) {
  // `next dev` compiles each route the first time, which takes a busy machine over a minute.
  base.setTimeout(180_000);
  expect((await request.get("/missing-shell-page")).status()).toBe(404);
  for (const path of [
    "/settings/appearance",
    "/settings/storage",
    "/drive/recent",
    `/drive/p/${encodeRef(new URL("alice/README", cssAccount("alice").issuer).href)}`,
  ]) {
    expect((await request.get(path)).status()).toBe(200);
  }
}

/** Arrange through CSS's account API; browser tests still use interactive OIDC. */
export async function accountAuth(
  name: AccountName,
  boundary = new URL("alice/", cssAccount("alice").issuer).href,
) {
  const account = cssAccount(name);
  let cookie = "";
  const json = async (path: string, body?: unknown) => {
    const url = new URL(path, account.issuer);
    expect(url.origin).toBe(new URL(account.issuer).origin);
    const response = await fetch(url, {
      method: body === undefined ? "GET" : "POST",
      redirect: "error",
      headers: {
        Accept: "application/json",
        Cookie: cookie,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    cookie = response.headers.get("set-cookie")?.split(";")[0] ?? cookie;
    // Account responses contain credentials: assert only status, never response bodies.
    expect(response.ok).toBe(true);
    return response.json();
  };
  const before = await json(".account/");
  await json(before.controls.password.login, {
    email: account.email,
    password: account.password,
  });
  const after = await json(".account/");
  const credentials = await json(after.controls.account.clientCredentials, {
    name: `shell-e2e-${randomUUID()}`,
    webId: account.webId,
  });
  return forClientCredentials({
    issuer: account.issuer,
    clientId: credentials.id,
    clientSecret: credentials.secret,
    // Enforcement checks may explicitly name the other fixture user's pod.
    boundary: [boundary],
    allowInsecureLoopback: true,
  });
}
