// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// Everyday file work in Drive on a real server, where each change is checked and written over
// HTTP: bring files in, rename, move into a new folder, delete and take it back, copy, restore from
// the Trash, and look around without a connection.
import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { expect, newFolder, PHONE, setConnected, settled, test } from "./people";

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
  // The row used to stay until the server had answered hundreds of requests.
  await expect(row(page, "seed list.txt")).toHaveCount(0, { timeout: 2_000 });
  // The first deletion also makes the Trash, about 100 requests in a row.
  await expect(said(page, "Deleted 'seed list.txt'")).toBeVisible({ timeout: 60_000 });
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
    name: "glazier.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Dear Dana, the greenhouse needs new glass before the frost."),
  });
  await expect(page.getByRole("heading", { name: "1 upload complete" })).toBeVisible();
  await newFolder(page);
  const naming = page.getByRole("dialog", { name: "New folder" });
  await naming.getByRole("textbox").fill("House letters");
  await page.keyboard.press("Enter");
  await expect(row(page, "House letters")).toBeVisible({ timeout: 30_000 });

  // A phone shows the box once its button is pressed.
  if (PHONE) await page.getByRole("button", { name: "Search in Drive", exact: true }).click();
  const search = page.getByRole("combobox", { name: "Search in Drive", exact: true });
  await search.fill("glass greenhouse");
  await search.press("Enter");
  await expect(row(page, "glazier.txt")).toBeVisible({ timeout: 30_000 });
  await expect(row(page, "glazier.txt").locator("mark")).toHaveText(["greenhouse", "glass"]);

  await menu(page, "glazier.txt", /^Move/);
  const move = page.getByRole("dialog", { name: /^Move/ });
  await move.getByRole("combobox", { name: "Find a folder" }).fill("house");
  await expect(move.getByRole("option", { name: /^House letters/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(move).toBeHidden({ timeout: 30_000 });
  await expect(row(page, "glazier.txt")).toContainText("House letters", { timeout: 30_000 });
});

// Community Solid Server names neither the version nor the access document of a file it was just
// sent, and answers a conditional read of any type with a hyphen as if the file had not changed.
for (const { name, copy, mimeType } of [
  { name: "harvest.txt", copy: "Copy of harvest.txt", mimeType: "text/plain" },
  {
    name: "harvest.docx",
    copy: "Copy of harvest.docx",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  },
  { name: "harvest.rdf", copy: "Copy of harvest.rdf", mimeType: "application/rdf+xml" },
])
  test(`Drive copies ${name}, moves the copy, and restores it from the Trash with every byte`, async ({
    page,
  }) => {
    test.slow();
    // One person makes all of these, so each has a folder of its own.
    const folder = `Beans ${name.split(".")[1]}`;
    const contents = Buffer.from(`Twelve kilos of beans, in ${name}`);
    const same = async (item: string) => {
      const download = page.waitForEvent("download");
      await menu(page, item, /^Download$/);
      const path = await (await download).path();
      expect(await readFile(path)).toEqual(contents);
    };
    await page.goto("/drive/my");
    const input = page.getByTestId("drive-upload-input");
    await input.waitFor({ state: "attached", timeout: 25_000 });
    await input.setInputFiles({ name, mimeType, buffer: contents });
    await expect(page.getByRole("heading", { name: "1 upload complete" })).toBeVisible();
    await expect(row(page, name)).toBeVisible();
    await expect(page.locator("[data-uploading]")).toHaveCount(0);

    await menu(page, name, /^Make a copy/);
    await expect(row(page, copy)).toBeVisible({ timeout: 30_000 });
    // The copy is listed while it is still being checked, and can't be moved until that is done.
    await expect(said(page, `Created ${copy}`)).toBeVisible({ timeout: 30_000 });
    await expect(row(page, name)).toBeVisible();

    await menu(page, copy, /^Move/);
    const move = page.getByRole("dialog", { name: /^Move/ });
    await move.getByRole("button", { name: "New folder", exact: true }).click();
    await move.getByRole("textbox").fill(folder);
    await move.getByRole("button", { name: "Create", exact: true }).click();
    await expect(move.getByRole("treeitem", { name: folder })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await move.getByRole("button", { name: "Move", exact: true }).click();
    await expect(move).toBeHidden({ timeout: 30_000 });
    await expect(row(page, copy)).toHaveCount(0);

    await row(page, folder).press("Enter");
    await expect(row(page, copy)).toBeVisible();
    await same(copy);
    await row(page, copy).focus();
    await page.keyboard.press("Delete");
    // Drive checks every byte of the copy it keeps. The first deletion can take about 100
    // requests in a row, over 30 seconds on a busy WebKit runner.
    await expect(said(page, `Deleted '${copy}'`)).toBeVisible({ timeout: 60_000 });
    await expect(row(page, copy)).toHaveCount(0);
    await settled(page);

    await page.goto("/drive/trash");
    await row(page, copy)
      .getByRole("button", { name: /^Restore/ })
      .click();
    await expect(said(page, `Restored ${copy}`)).toBeVisible({ timeout: 30_000 });
    await expect(row(page, copy)).toHaveCount(0);
    await settled(page);

    // Back where it was deleted from, and the original never moved.
    await page.goto("/drive/my");
    await expect(row(page, name)).toBeVisible();
    await same(name);
    await row(page, folder).press("Enter");
    await expect(row(page, copy)).toHaveCount(1);
    await same(copy);
  });

test("Drive shows its folders as they were without a connection", async ({ page }) => {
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
  await setConnected(page, false);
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
    await setConnected(page, true);
  }
});

test("Drive keeps a presentation in a folder: started there, renamed, deleted and taken back", async ({
  page,
}) => {
  test.slow();
  await page.goto("/drive/my");
  await newFolder(page);
  await page.getByRole("dialog", { name: "New folder" }).getByRole("textbox").fill("Talks");
  await page.keyboard.press("Enter");
  await expect(row(page, "Talks")).toBeVisible({ timeout: 30_000 });
  await row(page, "Talks").press("Enter");
  await expect(page.getByRole("heading", { name: "Talks", exact: true })).toBeVisible();
  const folder = page.url();

  await page.getByRole("button", { name: "New", exact: true }).first().click();
  await page.getByRole("menuitem", { name: "Presentation" }).click();
  await expect(page).toHaveURL(/\/slides/, { timeout: 30_000 });
  await settled(page);
  await page.goto(folder);
  await menu(page, "Untitled presentation", /^Rename/);
  await page.getByRole("textbox", { name: /name/i }).fill("Seed swap");
  await page.keyboard.press("Enter");
  await expect(said(page, "Renamed to Seed swap")).toBeVisible({ timeout: 30_000 });
  await expect(row(page, "Seed swap")).toBeVisible();

  await row(page, "Seed swap").focus();
  await page.keyboard.press("Delete");
  await expect(row(page, "Seed swap")).toHaveCount(0, { timeout: 2_000 });
  // Some 400 checked requests: about 15 seconds, and twice that beside another journey.
  await expect(said(page, "Deleted 'Seed swap'")).toBeVisible({ timeout: 60_000 });
  await page.keyboard.press("ControlOrMeta+z");
  await expect(row(page, "Seed swap")).toBeVisible({ timeout: 30_000 });

  await settled(page);
  await page.goto("/slides");
  await expect(page.getByText("Seed swap", { exact: true }).first()).toBeVisible();
  await page.goto(folder);
  await expect(row(page, "Seed swap")).toBeVisible();
});
