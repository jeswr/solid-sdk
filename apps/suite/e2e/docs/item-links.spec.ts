// AUTHORED-BY Claude Opus 5.6
/** Links from a document to other things in the suite: pasted, picked and taken out again. */
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

test.beforeEach(async ({ page }) => {
  test.slow();
  await seedDemoSession(page, { story: true });
});

const bodyOf = (page: Page) => page.getByRole("textbox", { name: "Document body", exact: true });
async function newDocument(page: Page, name: string) {
  await page.goto("/docs/new");
  const title = page.getByRole("textbox", { name: "Document title", exact: true });
  await title.fill(name);
  await title.press("Enter");
  await expect(bodyOf(page)).toBeFocused();
  await expect(page).toHaveURL(/\/docs\/d\//, { timeout: 20_000 });
  return bodyOf(page);
}
const pasteText = (page: Page, text: string) =>
  bodyOf(page).evaluate((editor, value) => {
    const data = new DataTransfer();
    data.setData("text/plain", value);
    editor.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  }, text);

test("turns a pasted link into the item's title, and one undo gives the address back", async ({
  page,
}, info) => {
  await page.goto("/sheets");
  await page.locator('main a[href^="/sheets/s/"]').first().click();
  await expect(page).toHaveURL(/\/sheets\/s\//);
  const address = page.url();
  const body = await newDocument(page, "Pasted link");
  await page.keyboard.type("See ");
  await pasteText(page, address);
  const chip = body.locator('a[data-chip-kind="sheet"]');
  await expect(chip).toBeVisible();
  await expect(chip).not.toContainText("http");
  await page.keyboard.type(" for the costs");
  await expect(body).toContainText("for the costs");
  await page.screenshot({ path: `e2e/screenshots/docs-item-link-${info.project.name}.png` });
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(chip).toHaveCount(0);
  await expect(body).toContainText(address);
});

test("offers items from the / menu, and finds them by name in the Link box", async ({
  page,
}, info) => {
  const body = await newDocument(page, "Picked items");
  await page.keyboard.type("/item");
  await page.getByRole("option", { name: "Link to an item", exact: true }).click();
  const picker = page.getByRole("combobox", { name: "Mention a person or resource" });
  await expect(picker).toBeFocused();
  await picker.fill("Launch plan");
  await page
    .getByRole("option", { name: /Launch plan/ })
    .first()
    .click();
  const chips = body.locator("a[data-chip]");
  await expect(chips).toHaveCount(1);
  await page.keyboard.press("ControlOrMeta+k");
  const address = page.getByRole("combobox", { name: "Link address", exact: true });
  await address.fill("Launch plan");
  await expect(page.getByRole("option", { name: /Launch plan/ }).first()).toBeVisible();
  await page.screenshot({ path: `e2e/screenshots/docs-link-box-${info.project.name}.png` });
  await address.press("ArrowDown");
  await address.press("Enter");
  await expect(chips).toHaveCount(2);
  await expect(body).toBeFocused();
});

test("says that a linked document is gone, and takes the link out but keeps its name", async ({
  page,
}, info) => {
  await newDocument(page, "Old plan");
  await page.keyboard.type("Words");
  await expect(page.getByRole("status").filter({ hasText: /^Saved to your pod/ })).toBeVisible({
    timeout: 15_000,
  });
  const address = page.url();
  const body = await newDocument(page, "Index");
  await pasteText(page, address);
  const chip = body.locator('a[data-chip-kind="doc"]');
  await expect(chip).toHaveText("Old plan");
  await expect(page.getByRole("status").filter({ hasText: /^Saved to your pod/ })).toBeVisible({
    timeout: 15_000,
  });
  const index = page.url();
  await page.goto(address);
  await expect(bodyOf(page)).toHaveText("Words");
  await page.getByRole("menuitem", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: /^(Delete|Move to trash)/i }).click();
  await expect(page).toHaveURL(/\/docs$/, { timeout: 20_000 });
  await page.goto(index);
  await expect(chip).toHaveAttribute("data-unreadable", "true");
  await chip.click();
  await expect(page.getByText("Deleted, or not shared with you")).toBeVisible();
  await page.screenshot({ path: `e2e/screenshots/docs-link-gone-${info.project.name}.png` });
  await page.getByRole("button", { name: "Remove link", exact: true }).click();
  await expect(chip).toHaveCount(0);
  await expect(body).toHaveText("Old plan");
});

test("offers items from the Insert menu too", async ({ page }) => {
  const body = await newDocument(page, "Inserted item");
  await page.getByRole("menuitem", { name: "Insert", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Link to an item/ }).click();
  const picker = page.getByRole("combobox", { name: "Mention a person or resource" });
  await expect(picker).toBeFocused();
  await picker.press("Escape");
  await expect(picker).toBeHidden();
  await expect(body).toBeFocused();
  await expect(body).toHaveText("");
  await page.getByRole("menuitem", { name: "Insert", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Link to an item/ }).click();
  await expect(picker).toBeFocused();
  await picker.fill("Launch plan");
  await page
    .getByRole("option", { name: /Launch plan/ })
    .first()
    .click();
  await expect(body.locator("a[data-chip]")).toHaveCount(1);
  await expect(body).toBeFocused();
});
