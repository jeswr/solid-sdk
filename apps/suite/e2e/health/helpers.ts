// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

export async function resetHealthDemo(page: Page) {
  // Keep Date deterministic while timers continue to run for autosync and UI waits.
  await page.clock.setFixedTime(new Date("2026-11-01T12:00:00Z"));
  await page.route("**/__health-test-reset", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><title>Reset demo pod</title>",
    }),
  );
  await page.goto("/__health-test-reset");
  await page.evaluate(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase("solid-suite-demo");
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("Demo pod database deletion blocked"));
    });
  });
  await page.unroute("**/__health-test-reset");
}
/** The suite no longer starts in a demo session: sign in to the demo pod explicitly. */
export async function signInDemo(page: Page) {
  // AUTHORED-BY Claude Opus 5.5
  await page.goto("/signin");
  await page.getByRole("button", { name: "Try it with a demo pod", exact: true }).click();
  await expect(page).toHaveURL(/\/home$/);
}
export async function ready(page: Page, path: string, heading: string) {
  await page.goto(path);
  // A cold demo pod can take longer than the default 5s to open on a loaded machine.
  await expect(page.getByRole("heading", { level: 1, name: heading, exact: true })).toBeVisible({
    timeout: 30000,
  });
  // The heading is there at once; what goes under it isn't until Health has opened.
  await expect(page.getByRole("status", { name: /Loading|Preparing/ })).toHaveCount(0, {
    timeout: 30000,
  });
}
export async function accessible(page: Page) {
  await expect(page).toHaveTitle(/Health/);
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(result.violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}
