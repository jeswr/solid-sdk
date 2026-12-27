// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// Finding things: a file by the words inside it, and the folder to move it to.
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { historySettled } from "../history";

test.beforeEach(({ page }) => seedDemoSession(page, { story: true }));

const phone = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;
const row = (page: Page, name: string): Locator =>
  page.locator("tr[data-url]").filter({ has: page.getByText(name, { exact: true }) });
const footnote = (page: Page) => page.locator(".drv-footnote");
async function searchBox(page: Page): Promise<Locator> {
  // A phone keeps the search box behind a button.
  if (phone(page)) await page.getByRole("button", { name: "Search in Drive", exact: true }).click();
  return page.getByRole("combobox", { name: "Search in Drive", exact: true });
}
async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.filter(({ impact }) => impact === "serious" || impact === "critical")).toEqual(
    [],
  );
}
async function startMove(page: Page, name: string): Promise<Locator> {
  await row(page, name).press("Shift+F10");
  await page.getByRole("menuitem", { name: /^Move/ }).click();
  const move = page.getByRole("dialog", { name: /^Move/ });
  await expect(move).toBeVisible();
  return move;
}

test("changing a filter keeps the open folder and its menu on the same page", async ({ page }) => {
  await page.goto("/drive/my");
  await row(page, "Harbour Map").press("Enter");
  await expect(page.getByRole("heading", { name: "Harbour Map", exact: true })).toBeVisible();
  const folder = new URL(page.url()).pathname;
  expect(folder).toMatch(/^\/drive\/f\//);
  const opened = await page.evaluate(() => performance.timeOrigin);
  let queries = 0;
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === folder && url.searchParams.has("type")) queries++;
  });
  await page.getByRole("button", { name: "Type", exact: true }).click();
  const documents = page.getByRole("menuitemcheckbox", { name: "Documents", exact: true });
  await documents.click();
  await expect(documents).toBeChecked();
  await expect(page).toHaveURL(
    (url) => url.pathname === folder && url.searchParams.get("type") === "documents",
  );
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(opened);
  await page.keyboard.press("Escape");
  await expect(documents).toHaveCount(0);
  await historySettled(page);
  await expect(page.getByRole("button", { name: "Documents", exact: true })).toBeVisible();
  await expect(page).toHaveURL(
    (url) => url.pathname === folder && url.searchParams.get("type") === "documents",
  );
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(opened);
  expect(queries).toBe(0);
});

test("words inside a PDF find it, and show where they are", async ({ page }) => {
  await page.goto("/drive/my");
  await row(page, "notes.md").waitFor();
  const box = await searchBox(page);
  await box.fill("stone polished");
  await box.press("Enter");
  await expect(page).toHaveURL(/\/drive\/search\?q=stone(\+|%20)polished/);
  const guide = row(page, "Lisbon on foot.pdf");
  await expect(guide).toBeVisible();
  await expect(guide.locator("mark")).toHaveText(["polished", "stone"]);
  // On a phone the line used to end before the words that were found.
  const cut = await guide.locator(".drv-match").evaluate((line) => {
    const [within, mark] = [line, line.querySelector("mark")].map((node) =>
      (node as Element).getBoundingClientRect(),
    ) as [DOMRect, DOMRect];
    return mark.right > within.right + 1 || mark.bottom > within.bottom + 1;
  });
  expect(cut).toBe(false);
  await expect(page.getByText("Inside files", { exact: true })).toBeVisible();
  await expect(footnote(page)).not.toContainText("Still");
  await accessible(page);
  if (phone(page)) await guide.click();
  else await guide.dblclick();
  await expect(page.getByRole("dialog", { name: "Lisbon on foot.pdf" })).toBeVisible();
});

test("names come before contents, and other apps' documents are looked in too", async ({
  page,
}) => {
  await page.goto("/drive/search?q=tomato");
  // The first visit also fills the demo pod with its story.
  await row(page, "First tomatoes.jpg").waitFor();
  await expect(row(page, "Plant stall prices.csv").locator("mark").first()).toHaveText(/tomato/i);
  // A note, found by what it says.
  await expect(row(page, "Weekday soup").locator("mark").first()).toBeVisible();
  const [name, inside] = await Promise.all([
    row(page, "First tomatoes.jpg").boundingBox(),
    row(page, "Planting guide.pdf").boundingBox(),
  ]);
  expect(name?.y).toBeLessThan(inside?.y ?? 0);
  await page.getByRole("button", { name: "Grid view" }).click();
  const card = page.locator(".drv-card").filter({ hasText: "Planting guide.pdf" });
  await expect(card.locator("mark").first()).toBeVisible();
  await accessible(page);
});

test("the search stays in the box, to be changed", async ({ page }) => {
  test.skip(phone(page), "A phone's search box opens empty over the page.");
  await page.goto("/drive/search?q=budget%20harbour");
  await row(page, "Harbour Map budget").waitFor();
  const box = await searchBox(page);
  await expect(box).toHaveValue("budget harbour");
  await box.fill("budget zeppelin");
  await box.press("Enter");
  await expect(page.getByRole("heading", { name: "No results" })).toBeVisible();
  await expect(page.getByText("Try other words, or fewer of them")).toBeVisible();
  await page.goBack();
  await expect(box).toHaveValue("budget harbour");
  await expect(row(page, "Harbour Map budget")).toBeVisible();
});

test("Move starts beside the file, and finds a folder by its name", async ({ page }) => {
  await page.goto("/drive/my");
  if (phone(page)) await row(page, "Harbour Map").click();
  else await row(page, "Harbour Map").dblclick();
  await expect(page.getByRole("heading", { name: "Harbour Map", exact: true })).toBeVisible();
  const move = await startMove(page, "Interview notes.md");
  // It used to start at My Drive, wherever the file was.
  await expect(move.getByRole("treeitem", { name: "Harbour Map", exact: true })).toBeFocused();
  await expect(move.getByRole("button", { name: "Move", exact: true })).toBeDisabled();
  // Typing goes to the field.
  await page.keyboard.type("lant");
  const field = move.getByRole("combobox", { name: "Find a folder" });
  await expect(field).toHaveValue("lant");
  const found = move.getByRole("option", { name: /^Little Lantern/ });
  await expect(found).toBeVisible();
  await accessible(page);
  await page.keyboard.press("Enter");
  await expect(found).toHaveAttribute("aria-selected", "true");
  await expect(move.getByRole("button", { name: "Move", exact: true })).toBeEnabled();
  await page.keyboard.press("Enter");
  await expect(move).toBeHidden();
  await expect(row(page, "Interview notes.md")).toHaveCount(0);
  // The row goes at once; loading a page before the move is done would cut it short.
  await expect(
    page.locator("[data-sonner-toast]").filter({ hasText: /^Moved .*Interview notes/ }),
  ).toBeVisible();
  await page.goto("/drive/search?q=interview%20notes");
  await expect(row(page, "Interview notes.md")).toContainText("Little Lantern");
});

test("a folder that was found can be looked at in the tree", async ({ page }) => {
  await page.goto("/drive/my");
  await row(page, "notes.md").waitFor();
  const move = await startMove(page, "notes.md");
  const field = move.getByRole("combobox", { name: "Find a folder" });
  await field.fill("zeppelin");
  await expect(move.getByText('No folder matches "zeppelin"')).toBeVisible();
  await field.fill("receipts");
  await move.getByRole("option", { name: /^Receipts/ }).click();
  await field.press("Escape");
  await expect(move.getByRole("treeitem", { name: "Receipts" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(move).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(move).toBeHidden();
  await expect(row(page, "notes.md")).toBeVisible();
});
