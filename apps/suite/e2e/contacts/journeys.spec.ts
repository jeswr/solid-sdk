// AUTHORED-BY Claude Opus 5.6
// What people do most, from start to end, and where the keyboard is afterwards.
import { expect, type Page } from "@playwright/test";
import {
  accessible,
  cardAction,
  contactCount,
  contactRow,
  openContacts,
  searchContacts,
  test,
} from "./helpers";

const width = (page: Page) => page.viewportSize()?.width ?? 1280;
const box = (page: Page, name: string) => page.getByRole("textbox", { name, exact: true });
const card = (page: Page) => page.getByRole("region", { name: "Contact details", exact: true });
const title = (page: Page) => page.getByRole("heading", { name: "All contacts", exact: true });
const bar = (page: Page) => page.getByRole("group", { name: "Selected contacts", exact: true });

async function select(page: Page, ...names: string[]) {
  if (width(page) < 640) await page.getByRole("button", { name: "Select", exact: true }).click();
  for (const name of names) await contactRow(page, name).getByRole("checkbox").click();
}
const csv = (people: number) => ({
  name: "contacts.csv",
  mimeType: "text/csv",
  buffer: Buffer.from(
    `First Name,Last Name\n${Array.from({ length: people }, (_, n) => `Imported,Number${n}\n`).join("")}`,
  ),
});
async function importPeople(page: Page, people: number) {
  await page.goto("/contacts/import");
  await page.getByLabel("Choose files", { exact: true }).setInputFiles(csv(people));
  const go = page.getByRole("button", { name: `Import ${people} contacts`, exact: true });
  // In reach without going past everyone in the file.
  await expect(go).toBeInViewport({ ratio: 1 });
  await go.click();
  await expect(page.getByText(`${people} contacts imported.`, { exact: true })).toBeVisible({
    timeout: 30000,
  });
}

test("deleting several leaves the keyboard on the list", async ({ page }) => {
  await openContacts(page);
  await select(page, "Ada Fern", "Amir Vale");
  await bar(page).getByRole("button", { name: "Delete", exact: true }).click();
  await page.getByRole("button", { name: "Delete 2 contacts", exact: true }).click();
  await expect(contactCount(page)).toHaveText("38 contacts");
  await expect(title(page)).toBeFocused();
});

test("deleting an open contact never says that it can't be found", async ({ page }) => {
  await openContacts(page);
  await contactRow(page, "Ada Fern").press("Enter");
  await expect(card(page).getByRole("heading", { name: "Ada Fern", exact: true })).toBeVisible();
  await page.evaluate(() => {
    const seen: string[] = [];
    Object.assign(window, { seen });
    new MutationObserver(() => {
      if (document.body.innerText.includes("Contact not found")) seen.push("missing");
    }).observe(document.body, { childList: true, subtree: true });
  });
  await cardAction(page, "Delete");
  await expect(page.getByText("Deleted 'Ada Fern'", { exact: true })).toBeVisible();
  await expect(contactCount(page)).toHaveText("39 contacts");
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual([]);
});

test("the wrong file can be taken back in one go", async ({ page }) => {
  await openContacts(page);
  await importPeople(page, 30);
  await page.getByRole("button", { name: "Undo import", exact: true }).click();
  await expect(page.getByText(/^Import undone\. 30 contacts moved to Trash/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Import results", exact: true })).toBeFocused();
  await accessible(page);
  await page.getByRole("link", { name: "Done", exact: true }).click();
  await expect(contactCount(page)).toHaveText("40 contacts");
});

test("a book of over 200 people is shown as whole", async ({ page }) => {
  test.slow();
  await page.goto("/contacts?seed=contacts-200");
  await expect(contactCount(page)).toHaveText("200 contacts", { timeout: 30000 });
  await importPeople(page, 10);
  await page.goto("/contacts");
  await expect(contactCount(page)).toHaveText("210 contacts", { timeout: 30000 });
  await expect(page.getByText(/may be missing/)).toHaveCount(0);
});

test("the keyboard never lands behind the bar that holds Save", async ({ page }) => {
  await openContacts(page);
  await page.keyboard.press("c");
  await expect(box(page, "Full name")).toBeFocused();
  await page.keyboard.type("Kay Board");
  const visited: string[] = [];
  const save = page.getByRole("button", { name: "Save contact", exact: true });
  for (let step = 0; step < 40; step++) {
    await page.keyboard.press("Tab");
    if (await save.evaluate((element) => element === document.activeElement)) break;
    visited.push(
      await page.evaluate(() => {
        const active = document.activeElement as HTMLElement;
        const top = document.querySelector(".con-form > .con-form-actions")?.getBoundingClientRect()
          .top as number;
        return active.getBoundingClientRect().bottom > top + 1
          ? `hidden: ${active.id || active.innerText}`
          : "seen";
      }),
    );
  }
  await expect(save).toBeFocused();
  expect(visited.length).toBeGreaterThan(10);
  expect(visited.filter((at) => at !== "seen")).toEqual([]);
  await page.keyboard.press("Enter");
  await expect(card(page).getByRole("heading", { name: "Kay Board", exact: true })).toBeVisible();
});

test("everything a person can do with a contact, or several, is in one row", async ({ page }) => {
  await openContacts(page);
  const tops = (within: string) =>
    page
      .locator(within)
      .evaluateAll((items) => new Set(items.map((item) => item.getBoundingClientRect().top)).size);
  await select(page, "Ada Fern", "Bob Meadow");
  expect(await tops(".con-selection-actions > :is(a, button)")).toBe(1);
  await accessible(page);
  await bar(page).getByRole("button", { name: "Clear selection", exact: true }).click();
  await contactRow(page, "Bob Meadow").press("Enter");
  await expect(card(page).locator(".con-quick a")).toHaveCount(4);
  expect(await tops(".con-quick > a")).toBe(1);
  await accessible(page);
});

test("a search on a phone starts right under its heading", async ({ page }) => {
  await openContacts(page);
  await searchContacts(page, "Ada");
  await expect(contactCount(page)).toContainText("matching “Ada”");
  const list = await page.locator(".con-table").boundingBox();
  const row = await contactRow(page, "Ada Fern").boundingBox();
  if (!list || !row) throw new Error("Nobody is listed");
  // Wide screens have the column headings there.
  if (width(page) < 640) expect(row.y - list.y).toBeLessThan(8);
  expect(list.y + list.height - (row.y + row.height)).toBeLessThan(width(page) < 640 ? 8 : 24);
});

test("a photo goes back to its own button, and prints in black", async ({ page }) => {
  await page.goto("/contacts/new");
  await box(page, "Full name").fill("Photo Person");
  await expect(box(page, "Photo address")).toHaveCount(0);
  await page.getByRole("button", { name: "Use a link to a photo", exact: true }).click();
  await expect(box(page, "Photo address")).toBeFocused();
  const photo = page.getByLabel("Choose a photo", { exact: true });
  await photo.setInputFiles({
    name: "me.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    ),
  });
  await page.getByRole("button", { name: "Use photo", exact: true }).click();
  await expect(page.getByLabel("Change photo", { exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Save contact", exact: true }).click();
  const name = card(page).getByRole("heading", { name: "Photo Person", exact: true });
  await expect(name).toBeVisible();
  await page.emulateMedia({ media: "print" });
  await expect(name).toHaveCSS("color", /^rgb.0, 0, 0.$/);
});
