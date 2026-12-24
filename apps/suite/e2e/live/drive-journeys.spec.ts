// AUTHORED-BY Claude Opus 5.6
// Everyday file work in Drive on a real server, where each change is checked and written over
// HTTP: bring files in, rename, move into a new folder, delete and take it back, look around
// without a connection, and delete for good.
import type { Page } from "@playwright/test";
import { expect, settled, test } from "./people";

const row = (page: Page, name: string) =>
  page.locator("tr[data-url]").filter({ has: page.getByText(name, { exact: true }) });
const said = (page: Page, text: string) =>
  page.locator("[data-sonner-toast]").filter({ hasText: text });
async function menu(page: Page, name: string, action: RegExp) {
  await row(page, name).press("Shift+F10");
  await page.getByRole("menuitem", { name: action }).click();
}

test("Drive brings files in, files them away, and takes a deletion back", async ({ page }) => {
  test.slow();
  await page.goto("/drive/my");
  const input = page.getByTestId("drive-upload-input");
  await input.waitFor({ state: "attached", timeout: 25_000 });
  await input.setInputFiles(
    ["seed list.txt", "plan.txt"].map((name) => ({
      name,
      mimeType: "text/plain",
      buffer: Buffer.from(name),
    })),
  );
  await expect(page.getByRole("heading", { name: "2 uploads complete" })).toBeVisible();
  await expect(row(page, "seed list.txt")).toBeVisible();
  await expect(page.locator("[data-uploading]")).toHaveCount(0);

  await row(page, "plan.txt").focus();
  await page.keyboard.press("F2");
  await page.getByRole("textbox", { name: "Name" }).fill("spring plan.txt");
  await page.keyboard.press("Enter");
  await expect(said(page, "spring plan.txt")).toBeVisible();

  await menu(page, "spring plan.txt", /^Move/);
  const move = page.getByRole("dialog", { name: /^Move/ });
  await move.getByRole("button", { name: "New folder", exact: true }).click();
  await move.getByRole("textbox").fill("Allotment");
  await move.getByRole("button", { name: "Create", exact: true }).click();
  await expect(move.getByRole("treeitem", { name: "Allotment" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await move.getByRole("button", { name: "Move", exact: true }).click();
  await expect(move).toBeHidden({ timeout: 30_000 });
  await expect(row(page, "spring plan.txt")).toHaveCount(0);

  await row(page, "seed list.txt").focus();
  await page.keyboard.press("Delete");
  await expect(row(page, "seed list.txt")).toHaveCount(0, { timeout: 30_000 });
  await expect(said(page, "Deleted 'seed list.txt'")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(row(page, "seed list.txt")).toBeVisible({ timeout: 30_000 });

  await settled(page);
  await page.reload();
  await expect(row(page, "seed list.txt")).toBeVisible();
  await row(page, "Allotment").press("Enter");
  await expect(row(page, "spring plan.txt")).toBeVisible();
});

test("Drive finds a file by the words inside it, and a folder by its name", async ({ page }) => {
  test.slow();
  await page.goto("/drive/my");
  const input = page.getByTestId("drive-upload-input");
  await input.waitFor({ state: "attached", timeout: 25_000 });
  await input.setInputFiles({
    name: "letter.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Dear Dana, the greenhouse needs new glass before the frost."),
  });
  await expect(page.getByRole("heading", { name: "1 upload complete" })).toBeVisible();
  await page.getByRole("button", { name: "New folder", exact: true }).first().click();
  const naming = page.getByRole("dialog", { name: "New folder" });
  await naming.getByRole("textbox").fill("House letters");
  await page.keyboard.press("Enter");
  await expect(row(page, "House letters")).toBeVisible({ timeout: 30_000 });

  const search = page.getByRole("searchbox", { name: "Search in Drive", exact: true });
  await search.fill("glass greenhouse");
  await search.press("Enter");
  await expect(row(page, "letter.txt")).toBeVisible({ timeout: 30_000 });
  await expect(row(page, "letter.txt").locator("mark")).toHaveText(["greenhouse", "glass"]);

  await menu(page, "letter.txt", /^Move/);
  const move = page.getByRole("dialog", { name: /^Move/ });
  await move.getByRole("combobox", { name: "Find a folder" }).fill("house");
  await expect(move.getByRole("option", { name: /^House letters/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(move).toBeHidden({ timeout: 30_000 });
  await expect(row(page, "letter.txt")).toContainText("House letters", { timeout: 30_000 });
});

test("Drive shows its folders as they were without a connection", async ({ page, context }) => {
  test.slow();
  await page.goto("/drive/my");
  const input = page.getByTestId("drive-upload-input");
  await input.waitFor({ state: "attached", timeout: 25_000 });
  await input.setInputFiles({
    name: "watering rota.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Monday: Alice"),
  });
  await expect(row(page, "watering rota.txt")).toBeVisible();
  await expect(page.getByRole("heading", { name: "1 upload complete" })).toBeVisible();
  await settled(page);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload();
  await expect(row(page, "watering rota.txt")).toBeVisible();
  // The copy of the listing is written a moment after the folder was read.
  await expect
    .poll(() =>
      page.evaluate(() =>
        Object.entries(localStorage).some(
          ([key, value]) =>
            key.startsWith("suite.drive.listings.") && value.includes("watering rota.txt"),
        ),
      ),
    )
    .toBe(true);
  await context.setOffline(true);
  try {
    await page.reload();
    await expect(row(page, "watering rota.txt")).toBeVisible();
    await expect(
      page
        .getByRole("main")
        .getByText(/You're offline/)
        .first(),
    ).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
});
