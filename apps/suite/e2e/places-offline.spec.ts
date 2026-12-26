// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";

const here = "/places?view=places";
const rows = (page: Page) => page.getByRole("list", { name: "Places", exact: true });
const pending = (page: Page) =>
  page.evaluate(
    () => Object.keys(localStorage).filter((key) => key.startsWith("places:changes:")).length,
  );
const details = (page: Page) => page.getByRole("region", { name: "Place details" });
const open = async (page: Page) => {
  const create = page.getByRole("button", { name: "New place", exact: true }).first();
  await create.press("Enter");
  const dialog = page.getByRole("dialog", { name: "New place", exact: true });
  await dialog.getByRole("button", { name: "Set the position another way" }).press("Enter");
  await dialog.getByLabel("Name", { exact: true }).fill("Lakeside bench");
  await dialog.getByLabel("Or paste coordinates or a map link").fill("51.0543, 3.7205");
  await dialog.getByLabel("Notes").fill("Beside the footbridge");
  return dialog;
};
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
  await page.route(/openstreetmap\.org/, (route) => route.abort());
  await page.goto(here);
  await expect(rows(page)).toContainText("Fern & Finch café");
  await page.evaluate(async () => void (await navigator.serviceWorker.ready));
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
});

test("saved places open offline and a newly typed place survives until the pod confirms it", async ({
  page,
  context,
}) => {
  await page.reload();
  await expect(rows(page)).toContainText("Fern & Finch café");
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText(/Showing starred places from this device/)).toBeVisible();
  await expect(rows(page)).not.toContainText("Not visited");
  await rows(page).getByRole("button", { name: "Fern & Finch café", exact: true }).press("Enter");
  await expect(details(page)).toContainText("Market Square");
  await expect(details(page)).toContainText("Visit history needs a connection");
  await expect(details(page).getByRole("button", { name: "Edit place" })).toBeDisabled();
  await page
    .getByRole("button", { name: /close details/i })
    .first()
    .click();
  const dialog = await open(page);
  await expect(dialog.getByText(/offline, so there is no search/)).toBeVisible();
  await dialog.getByRole("button", { name: "Save on this device" }).press("Enter");
  await expect(details(page)).toContainText("Beside the footbridge");
  await expect.poll(() => pending(page)).toBe(1);
  await expect(page.getByText("Added Lakeside bench", { exact: true })).toHaveCount(0);
  await page.reload();
  await expect(details(page)).toContainText("Beside the footbridge");
  await expect(details(page)).toContainText("Lakeside bench");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await context.setOffline(false);
  await expect.poll(() => pending(page)).toBe(0);
  await expect(details(page).getByRole("button", { name: "Edit place" })).toBeEnabled();
  await expect(page).not.toHaveURL(/urn%3Auuid/);
  await page.reload();
  await expect(details(page)).toContainText("Beside the footbridge");
  await page
    .getByRole("button", { name: /close details/i })
    .first()
    .click();
  await expect(rows(page).getByRole("button", { name: "Lakeside bench", exact: true })).toHaveCount(
    1,
  );
});

test("keeps the form when this device refuses a save, then sends the same text on reconnect", async ({
  page,
  context,
}) => {
  await context.setOffline(true);
  const dialog = await open(page);
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("places:changes:")) throw new DOMException("Full", "QuotaExceededError");
      write.call(this, key, value);
    };
  });
  await dialog.getByRole("button", { name: "Save on this device" }).click();
  await expect(page.getByText(/device couldn't keep the place/)).toBeVisible();
  await expect(dialog.getByLabel("Notes")).toHaveValue("Beside the footbridge");
  expect(await pending(page)).toBe(0);
  await context.setOffline(false);
  await dialog.getByRole("button", { name: "Save place", exact: true }).press("Enter");
  await expect(details(page)).toContainText("Beside the footbridge");
  await page.reload();
  await expect(details(page)).toContainText("Lakeside bench");
});
