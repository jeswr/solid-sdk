// AUTHORED-BY Claude Opus 5.5
// 02-suite-shell §12 scenario 3 against a real CSS 7 account API: /signup creates the
// account, pod and WebID, pauses for the Sign in click, signs in through the provider's
// own login page, and lands on onboarding; skipping it reaches Home and it never returns.
import { randomUUID } from "node:crypto";
import { accessible, cssAccount, expect, signedOutTest as test } from "./fixtures";

// next dev compiles a route on its first visit; the hand-off to /onboarding is a client
// navigation that otherwise waits on that cold compile inside the test's budget.
test.beforeAll(async ({ request }) => {
  for (const path of ["/signup", "/onboarding"])
    expect((await request.get(path)).status()).toBe(200);
});

test("scenario 3: signup creates a real account and reaches onboarding", async ({ page }) => {
  // Account creation, a provider login popup, two axe checks and three navigations.
  test.setTimeout(180_000);
  const { issuer } = cssAccount("alice");
  const username = `new-${randomUUID().slice(0, 8)}`;
  const password = "signup-css-password-123!";
  await page.goto(`/signup?provider=${encodeURIComponent(issuer)}`);
  await expect(
    page.getByText(`Your account and pod are created at ${new URL(issuer).host}.`),
  ).toBeVisible({
    timeout: 30_000,
  });
  await accessible(page);
  await page.getByRole("textbox", { name: "Your name", exact: true }).fill("Robin Ash");
  await page.getByRole("textbox", { name: "Username", exact: true }).fill(username);
  await page.getByRole("textbox", { name: "Email", exact: true }).fill(`${username}@example.com`);
  await expect(page.getByText(`Your pod will be at ${issuer}${username}/`)).toBeVisible();
  await expect(page.getByText(`${username} is available.`)).toBeVisible();
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create my account", exact: true }).click();

  const signIn = page.getByRole("button", { name: "Sign in", exact: true });
  await expect(signIn).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(`${username}@example.com`)).toBeVisible();
  await accessible(page);
  const [popup] = await Promise.all([page.context().waitForEvent("page"), signIn.click()]);
  await popup.locator("#email").waitFor({ state: "visible" });
  await popup.locator("#email").fill(`${username}@example.com`);
  await popup.locator("#password").fill(password);
  await popup.getByRole("button", { name: "Log in", exact: true }).click();
  const authorize = popup.getByRole("button", { name: "Authorize", exact: true });
  const consent = await Promise.race([
    authorize.waitFor({ state: "visible" }).then(() => true),
    page.waitForURL(/\/onboarding\/?$/).then(() => false),
  ]);
  if (consent) await authorize.click();

  await page.waitForURL(/\/onboarding\/?$/, { timeout: 60_000 });
  await expect(page.getByRole("heading", { level: 1, name: "This is your pod" })).toBeVisible();
  await expect(page.getByRole("figure")).toContainText("Robin Ash");
  await accessible(page);
  await page.getByRole("button", { name: "Skip setup" }).click();
  await page.waitForURL(/\/home\/?$/);
  await page.goto("/onboarding");
  await page.waitForURL(/\/home\/?$/);
});

test("scenario 3: a production-only provider address is not taken from the link", async ({
  page,
}) => {
  await page.goto("/signup?provider=https%3A%2F%2Fattacker.example%2F");
  // No configured HTTPS provider in this harness, so signup is unavailable.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Get your pod", {
    timeout: 30_000,
  });
  await expect(page.locator('a[href*="attacker.example"]')).toHaveCount(0);
});
