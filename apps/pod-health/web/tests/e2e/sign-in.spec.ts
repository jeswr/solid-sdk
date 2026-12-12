// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { expect, test } from "@playwright/test";
import { createAccount } from "../../../../../packages/app-session/test/standalone/account";
import { exerciseSession } from "../../../../../packages/app-session/test/standalone/browser";
import { sessionState } from "../../../../../packages/app-session/test/standalone/traffic";
import { healthDocuments } from "./seed";

test("private Health data survives silent restore and stays gone after logout", async ({
  page,
  request,
  baseURL,
  context,
}, info) => {
  const issuer: string = info.config.metadata.issuer;
  const account = await createAccount(request, issuer, "Alice Health");
  const { url, documents } = await healthDocuments(account.podRoot);
  await account.seed(documents);
  expect((await request.get(url)).status()).toBe(401);
  // Keep all browser traffic local. Routing also disables the HTTP cache.
  const origins = new Set([baseURL, new URL(issuer).origin]);
  await context.route("**/*", (route) =>
    origins.has(new URL(route.request().url()).origin) ? route.continue() : route.abort(),
  );
  await exerciseSession(page, account, url, {
    async expectPrivate() {
      await expect(page.getByRole("heading", { name: "Your health records" })).toBeVisible();
      await expect(page.locator(".pod-health-table tbody tr.pod-health-row")).toHaveCount(13);
      const values = page.locator(".pod-health-row-observation .pod-health-cell-value");
      await expect(values).toHaveCount(12);
      await expect(values.filter({ hasText: /^71$/ })).toBeVisible();
    },
    async expectAccountMenu() {
      const menu = page.getByRole("menu");
      await expect(menu.getByText(account.webId, { exact: true })).toBeVisible();
    },
    async expectSignedOut() {
      await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
      await expect(page.getByRole("group", { name: "Pod Health sign-in" })).toBeEnabled();
      // The gate hides the account before the asynchronous logout has finished.
      await expect.poll(() => page.evaluate(sessionState)).toEqual({ webId: null, remembered: [] });
      await expect(page.getByRole("alert")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Account menu" })).toHaveCount(0);
      await expect(page.locator(".pod-health-records, .pod-health-row")).toHaveCount(0);
      await expect(page.getByText("Your health records")).toHaveCount(0);
      await expect(page.getByText("71", { exact: true })).toHaveCount(0);
    },
  });
});
