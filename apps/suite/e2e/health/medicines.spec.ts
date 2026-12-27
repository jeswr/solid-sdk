// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { expect, test } from "@playwright/test";
import { HEALTH_PENDING_PREFIX } from "../../src/apps/health/lib/browser/pending-key";
import { seedDemoSession } from "../demo-session";
import { accessible, ready, resetHealthDemo } from "./helpers";

test.use({ locale: "en-GB", timezoneId: "Europe/London" });
test.beforeEach(async ({ page }) => {
  await resetHealthDemo(page);
  await seedDemoSession(page);
  await ready(page, "/health", "Summary");
});

test("answering last night's Iron still leaves tonight's dose to come", async ({ page }) => {
  await expect(page.getByRole("button", { name: "Taken Iron", exact: true })).toBeVisible();
  await page.clock.setFixedTime(new Date("2026-11-02T00:10:00Z"));
  await ready(page, "/health", "Summary");
  const evening = "Iron, Yesterday, 19:00";
  await page.getByRole("button", { name: `Taken ${evening}` }).press("Enter");
  const undo = page.getByRole("button", { name: `Undo ${evening}` });
  await expect(undo).toBeFocused();
  await undo.press("Enter");
  await page.getByRole("button", { name: `Skip ${evening}` }).press("Enter");
  await expect(undo).toBeFocused();
  await expect(page.getByRole("button", { name: "Taken Iron", exact: true })).toBeVisible();
  await accessible(page);
  await ready(page, "/health", "Summary");
  await expect(page.getByRole("button", { name: /Iron, Yesterday/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Taken Iron", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Taken Vitamin D, Yesterday/ })).toBeVisible();
});

test("log a medicine as needed and see the same time on its card", async ({ page }) => {
  const medicines = page.getByRole("region", { name: "Medicines", exact: true });
  const group = medicines.getByRole("list", { name: "As needed" });
  const log = group.getByRole("button", { name: "Log a dose of Loratadine" });
  await expect(log).toBeVisible();
  const heading = medicines.getByRole("heading", { name: "As needed" });
  const gap = await heading.evaluate(
    (element) =>
      element.getBoundingClientRect().top -
      (element.previousElementSibling?.getBoundingClientRect().bottom ?? 0),
  );
  expect(gap).toBeGreaterThanOrEqual(12);
  if ((page.viewportSize()?.width ?? 0) <= 600) {
    for (const button of [
      log,
      medicines.getByRole("button", { name: "Skip Vitamin D", exact: true }),
      medicines.getByRole("button", { name: "Taken Vitamin D", exact: true }),
    ]) {
      const box = await button.boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(44);
      expect(box?.height).toBeGreaterThanOrEqual(44);
    }
  }
  await log.dblclick();
  await expect(group).toContainText("Last taken just now");
  await group.getByRole("button", { name: "Undo last dose of Loratadine" }).press("Enter");
  await expect(log).toBeFocused();
  await expect(group).not.toContainText("just now");
  await log.press("Enter");
  await expect(group).toContainText("Today, 12:00");
  await accessible(page);
  await page.clock.setFixedTime(new Date("2026-11-01T14:00:00Z"));
  await ready(page, "/health/medications", "Medicines");
  const card = page
    .getByRole("listitem")
    .filter({ has: page.getByRole("button", { name: "Loratadine" }) });
  await expect(card).toContainText("Last taken 2 h ago");
  await expect(card).toContainText("Today, 12:00");
  await page.getByRole("button", { name: "Add medicine", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Add medicine" });
  await expect(form).toContainText("Health doesn't send notifications");
  await expect(form.getByLabel("Dose time", { exact: true })).toBeVisible();
  await accessible(page);
});

test("two tabs reconnect with one dose, then Undo stays undone after reload", async ({
  page,
  context,
}) => {
  const other = await context.newPage();
  await other.clock.setFixedTime(new Date("2026-11-01T12:00:00Z"));
  await ready(other, "/health", "Summary");
  const unsent = (tab: typeof page) => tab.getByRole("region", { name: "Unsent Health entries" });
  const recent = (tab: typeof page) => tab.getByRole("list", { name: "As needed" });
  for (const tab of [page, other])
    await expect(
      recent(tab).getByRole("button", { name: "Log a dose of Loratadine" }),
    ).toBeVisible();
  try {
    await context.setOffline(true);
    await recent(page).getByRole("button", { name: "Log a dose of Loratadine" }).press("Enter");
    await page.getByRole("button", { name: "Keep on this device" }).press("Enter");
    for (const tab of [page, other])
      await expect(unsent(tab)).toContainText("1 entry on this device");
    // Keep the lock until BOTH tabs have requested it, making the race deterministic.
    const name = await page.evaluate((prefix) => {
      const key = Object.keys(localStorage).find((value) => value.startsWith(prefix));
      if (!key) throw new Error("No queued dose");
      const name = `suite.health.sync:${JSON.parse(localStorage.getItem(key) as string).id}`;
      return new Promise<string>((ready) => {
        void navigator.locks.request(
          name,
          () =>
            new Promise<void>((release) => {
              window.addEventListener("releaseDose", () => release(), { once: true });
              ready(name);
            }),
        );
      });
    }, HEALTH_PENDING_PREFIX);
    await context.setOffline(false);
    await expect
      .poll(() =>
        page.evaluate(
          async (key) =>
            (await navigator.locks.query()).pending?.filter((item) => item.name === key).length,
          name,
        ),
      )
      .toBe(2);
  } finally {
    await page.evaluate(() => window.dispatchEvent(new Event("releaseDose")));
    await context.setOffline(false);
  }
  for (const tab of [page, other]) {
    await expect(unsent(tab)).toBeHidden();
    await expect(recent(tab)).toContainText("Last taken just now");
  }
  await recent(page).getByRole("button", { name: "Undo last dose of Loratadine" }).press("Enter");
  await expect(recent(other)).not.toContainText("just now");
  await ready(other, "/health", "Summary");
  await expect(recent(other)).toBeVisible();
  await expect(recent(other)).not.toContainText("just now");
  await expect(unsent(other)).toBeHidden();
});
