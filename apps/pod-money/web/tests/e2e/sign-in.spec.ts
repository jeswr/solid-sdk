// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { expect, test } from "@playwright/test";
import { createAccount } from "../../../../../packages/app-session/test/standalone/account";
import { exerciseSession } from "../../../../../packages/app-session/test/standalone/browser";
import { sessionState } from "../../../../../packages/app-session/test/standalone/traffic";
import { moneyDocuments } from "./seed";

test("private Money data survives silent restore and stays gone after logout", async ({
  page,
  request,
  baseURL,
  context,
}, info) => {
  const issuer: string = info.config.metadata.issuer;
  const account = await createAccount(request, issuer, "Alice Money");
  const { ledger, documents } = await moneyDocuments(account.podRoot);
  await account.seed(documents);
  expect((await request.get(ledger)).status()).toBe(401);
  // Keep all browser traffic local. Routing also disables the HTTP cache.
  const origins = new Set([baseURL, new URL(issuer).origin]);
  await context.route("**/*", (route) =>
    origins.has(new URL(route.request().url()).origin) ? route.continue() : route.abort(),
  );
  await exerciseSession(page, account, ledger, {
    async expectPrivate() {
      await expect(page.getByRole("heading", { name: "Your accounts" })).toBeVisible();
      await page.getByRole("button", { name: "Everyday Current", exact: true }).click();
      const rows = page.locator(".pod-money-transaction-row");
      await expect(rows).toHaveCount(12);
      await expect(rows.first()).toContainText("2026-01-12");
      await expect(rows.first()).toContainText("£18.00");
    },
    async expectAccountMenu() {
      const menu = page.getByRole("menu");
      await expect(menu.getByText(account.webId, { exact: true })).toBeVisible();
    },
    async expectSignedOut() {
      await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
      await expect(page.getByRole("group", { name: "Pod Money sign-in" })).toBeEnabled();
      // The gate hides the account before the asynchronous logout has finished.
      await expect.poll(() => page.evaluate(sessionState)).toEqual({ webId: null, remembered: [] });
      await expect(page.getByRole("alert")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Account menu" })).toHaveCount(0);
      await expect(page.locator(".pod-money-accounts, .pod-money-transaction-row")).toHaveCount(0);
      await expect(page.getByText("Everyday Current")).toHaveCount(0);
      await expect(page.getByText("£18.00")).toHaveCount(0);
    },
  });
});
