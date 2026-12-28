// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { expect, test } from "@playwright/test";
import { HEALTH_QUEUE_LOCK } from "../../src/apps/health/lib/browser/entry-lock";
import { seedDemoSession } from "../demo-session";
import { ready, resetHealthDemo } from "./helpers";

test("without Web Locks a dose waits until the tab holding the queue closes", async ({
  page,
  context,
}) => {
  await resetHealthDemo(page);
  await seedDemoSession(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "locks", { value: undefined });
  });
  await ready(page, "/health", "Summary");
  const recent = page.getByRole("list", { name: "As needed" });
  const unsent = page.getByRole("region", { name: "Unsent Health entries" });
  await expect(recent.getByRole("button", { name: "Log a dose of Loratadine" })).toBeVisible();

  // Hold the real database connection in another tab. A blocked delete signals
  // that the sender reached the lock. Closing the tab bypasses normal cleanup.
  const owner = await context.newPage();
  await owner.route("**/__health-owner", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Owner</title>" }),
  );
  await owner.goto("/__health-owner");
  await owner.evaluateHandle(
    (key) =>
      new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open(key);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          open.result.onversionchange = () => {
            document.title = "Waiting";
          };
          resolve(open.result);
        };
      }),
    HEALTH_QUEUE_LOCK,
  );
  try {
    await context.setOffline(true);
    await recent.getByRole("button", { name: "Log a dose of Loratadine" }).press("Enter");
    await page.getByRole("button", { name: "Keep on this device" }).press("Enter");
    await expect(unsent).toContainText("1 entry on this device");
  } finally {
    await context.setOffline(false);
  }
  await expect(owner).toHaveTitle("Waiting");
  await expect(unsent).toContainText("Sending to your pod");
  await owner.close();
  await expect(unsent).toBeHidden();
  await expect(recent).toContainText("Last taken just now");
  await expect
    .poll(() => page.evaluate(async () => (await indexedDB.databases()).map(({ name }) => name)))
    .not.toContain(HEALTH_QUEUE_LOCK);
  await recent.getByRole("button", { name: "Undo last dose of Loratadine" }).press("Enter");
  await expect(page.getByText("Saving to your pod…")).toHaveCount(0);
  await ready(page, "/health", "Summary");
  await expect(recent).toBeVisible();
  await expect(recent).not.toContainText("just now");
  await expect(unsent).toBeHidden();
});
