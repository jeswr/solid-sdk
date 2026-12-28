// AUTHORED-BY Claude Opus 5.6
/** What people do most in a document, each from the start and with as few steps as it needs. */
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

test.beforeEach(async ({ page }) => {
  test.slow();
  await seedDemoSession(page, { story: true });
});

const bodyOf = (page: Page) => page.getByRole("textbox", { name: "Document body", exact: true });
const saved = (page: Page) =>
  expect(page.getByRole("status").filter({ hasText: /^Saved to your pod/ })).toBeVisible({
    timeout: 15_000,
  });

/** From the list to a caret in an empty page. */
async function start(page: Page) {
  await page.goto("/docs");
  await page
    .getByRole("link", { name: "New document", exact: true })
    .filter({ visible: true })
    .last()
    .click();
  await expect(bodyOf(page)).toBeFocused({ timeout: 20_000 });
  return bodyOf(page);
}
async function paste(page: Page, name: string) {
  await bodyOf(page).evaluate(async (editor, file) => {
    const canvas = document.createElement("canvas");
    canvas.width = 300;
    canvas.height = 150;
    canvas.getContext("2d")?.fillRect(0, 0, 300, 150);
    const picture = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
    const data = new DataTransfer();
    data.items.add(new File([picture as Blob], file, { type: "image/png" }));
    editor.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  }, name);
}

test("starts writing without a click, names the document from its first words and finds it again", async ({
  page,
}) => {
  const body = await start(page);
  await page.keyboard.type("Notes for the harbour walk");
  await saved(page);
  await expect(page).toHaveURL(/\/docs\/d\//);
  await page.goto("/docs");
  const row = page.getByRole("link", { name: /Notes for the harbour walk/ }).first();
  await expect(row).toBeVisible();
  await row.click();
  await expect(body).toHaveText("Notes for the harbour walk");
});

test("lays out a report from the keyboard: headings, contents, a new page, and prints it on two", async ({
  page,
}, info) => {
  const body = await start(page);
  await page.keyboard.type("/contents");
  await page.getByRole("option", { name: "Table of contents" }).click();
  const contents = body.getByRole("navigation", { name: "Table of contents" });
  await expect(contents).toContainText("Headings you add to the document are listed here.");
  await page.keyboard.press("Control+Alt+1");
  await page.keyboard.type("Costs");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Fares and rooms.");
  await page.keyboard.press("Control+Enter");
  await expect(body.getByRole("separator", { name: "Page break" })).toBeVisible();
  await page.keyboard.press("Control+Alt+2");
  await page.keyboard.type("Staff");
  await expect(contents.getByRole("button")).toHaveText(["Costs", "Staff"]);
  await saved(page);
  await page.reload();
  await expect(contents.getByRole("button")).toHaveText(["Costs", "Staff"]);
  await page.screenshot({ path: `e2e/screenshots/docs-parts-${info.project.name}.png` });
  await contents.getByRole("button", { name: "Staff" }).click();
  await page.keyboard.press("End");
  await page.keyboard.type("ing");
  await expect(body.getByRole("heading", { name: "Staffing" })).toBeVisible();
  const pdf = (await page.pdf()).toString("latin1");
  expect(pdf.match(/\/Type\s*\/Page\b/g)).toHaveLength(2);
  // Undo takes the words back, not the page.
  await page.keyboard.press("Control+z");
  await expect(body.getByRole("heading", { name: "Staff", exact: true })).toBeVisible();
  await expect(body.getByRole("separator", { name: "Page break" })).toBeVisible();
});

test("formats with the keys people know from other editors", async ({ page }) => {
  const body = await start(page);
  await page.keyboard.type("Water boils");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+b");
  await expect(body.locator("strong")).toHaveText("Water boils");
  await page.keyboard.press("Alt+Shift+Digit5");
  await expect(body.locator("s")).toHaveText("Water boils");
  await page.keyboard.press("Control+Shift+Period");
  await expect(body.locator("span[style*='font-size: 12pt']")).toHaveText("Water boils");
  await page.keyboard.press("Control+BracketRight");
  await expect(body.locator("p[data-indent='1']")).toHaveText("Water boils");
  await page.keyboard.press("Control+Backslash");
  await expect(body.locator("strong, s, span[style], p[data-indent]")).toHaveCount(0);
});

test("fills in a table without the mouse, with one more row from Tab", async ({ page }, info) => {
  const body = await start(page);
  await page.keyboard.type("/table");
  await page.getByRole("option", { name: "Table", exact: true }).click();
  const table = body.getByRole("table");
  await expect(table).toBeVisible();
  const before = await table.getByRole("row").count();
  const cells = await table.locator("th, td").count();
  await page.keyboard.type("Item");
  for (let cell = 1; cell < cells; cell++) await page.keyboard.press("Tab");
  await page.keyboard.type("last");
  await page.keyboard.press("Tab");
  await expect(table.getByRole("row")).toHaveCount(before + 1);
  await page.keyboard.type("Rope");
  await expect(table.getByRole("row").last()).toContainText("Rope");
  await expect(table.getByRole("row").first()).toContainText("Item");
  await saved(page);
  // The heading we put in the first cell used to become the document's name.
  await expect(page.getByRole("textbox", { name: "Document title", exact: true })).toHaveValue(
    "Untitled document",
  );
  await page.screenshot({ path: `e2e/screenshots/docs-table-${info.project.name}.png` });
  await page.reload();
  await expect(table.getByRole("row").last()).toContainText("Rope");
  await expect(table.getByRole("row")).toHaveCount(before + 1);
});

test("puts a pasted picture in at once, then goes on writing and describes it later", async ({
  page,
}, info) => {
  const body = await start(page);
  await page.keyboard.type("The quay:");
  await saved(page);
  await paste(page, "quay.png");
  const picture = body.getByRole("img", { name: "Image without a description" });
  await expect(picture).toBeVisible();
  const question = page.getByRole("dialog", { name: "Describe the picture", exact: true });
  await expect(question).toBeVisible();
  await expect(body).toBeFocused();
  await page.screenshot({
    animations: "disabled",
    path: `e2e/screenshots/docs-picture-${info.project.name}.png`,
  });
  await page.keyboard.type("It was busy.");
  await expect(question).toBeHidden();
  await expect(body.getByText("It was busy.")).toBeVisible();
  await picture.click();
  await page.getByRole("button", { name: "Alt text", exact: true }).click();
  const details = page.getByRole("dialog", { name: "Image alt text", exact: true });
  await details.getByLabel("Describe this image for people who can't see it").fill("The quay");
  await page.keyboard.press("Enter");
  await expect(body.getByRole("img", { name: "The quay" })).toBeVisible();
  await saved(page);
});

test("describes a new picture beside it, and one undo takes a picture away", async ({ page }) => {
  const body = await start(page);
  await page.keyboard.type("Map");
  await saved(page);
  await page.getByLabel("Upload image", { exact: true }).setInputFiles({
    name: "map.svg",
    mimeType: "image/svg+xml",
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="90"/>'),
  });
  const question = page.getByRole("dialog", { name: "Describe the picture", exact: true });
  await question.getByLabel(/Describe this picture/).fill("Map of the harbour");
  await question.getByRole("button", { name: "Save description", exact: true }).click();
  await expect(body.getByRole("img", { name: "Map of the harbour" })).toBeVisible();
  await expect(body).toBeFocused();
  await paste(page, "second.png");
  await expect(body.locator(".docs-image")).toHaveCount(2);
  await page.keyboard.press("Control+z");
  await expect(body.locator(".docs-image")).toHaveCount(1);
  await expect(question).toBeHidden();
  await expect(body).toContainText("Map");
});

test("shows a pasted picture again after the page is loaded again", async ({ page }) => {
  const body = await start(page);
  await page.keyboard.type("Storm");
  await saved(page);
  await paste(page, "storm.png");
  await expect(body.locator('.docs-image img[data-docs-image-state="loaded"]')).toBeVisible();
  await saved(page);
  await page.reload();
  await expect(body.locator('.docs-image img[data-docs-image-state="loaded"]')).toBeVisible();
});

// With the on-screen keyboard up, half of a phone's screen is left for the page.
test("keeps the caret and the formatting in view in a short window", async ({ page }) => {
  const body = await start(page);
  for (let line = 1; line <= 30; line++) {
    await page.keyboard.insertText(`Line ${line}`);
    await page.keyboard.press("Enter");
  }
  const { width } = page.viewportSize() as { width: number };
  await page.setViewportSize({ width, height: 380 });
  await page.keyboard.type("The last line");
  const last = body.getByText("The last line");
  await expect(last).toBeInViewport({ ratio: 1 });
  const bold = page.getByRole("toolbar", { name: "Formatting" }).getByRole("button", {
    name: "Bold",
    exact: true,
  });
  await expect(bold).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Shift+Home");
  await bold.click();
  await expect(body.locator("strong")).toHaveText("The last line");
  await expect(body).toBeFocused();
});

// Without a connection the list was replaced by an error, though the documents are on the device.
test("shows the last list at once, and keeps it without a connection", async ({ page }) => {
  await page.goto("/docs");
  const plan = page.getByRole("link", { name: /Launch plan/ }).first();
  await expect(plan).toBeVisible({ timeout: 20_000 });
  await expect
    .poll(() =>
      page.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith("suite.docs.list"))),
    )
    .toBe(true);
  await page.context().addInitScript(() => {
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
  });
  await page.reload();
  await expect(plan).toBeVisible();
});

test("says in the share dialog that earlier versions are shared too", async ({ page }) => {
  await page.goto("/docs");
  await page
    .getByRole("link", { name: /Launch plan/ })
    .first()
    .click();
  await expect(bodyOf(page)).toBeVisible();
  await page
    .getByRole("button", { name: /^Share/ })
    .first()
    .click();
  await expect(page.getByText(/can also see earlier versions of this document/)).toBeVisible();
});

test("starts from a template above the list, and folds the templates away for good", async ({
  page,
}, info) => {
  await page.goto("/docs");
  const fold = page.getByRole("button", { name: "Start from a template", exact: true });
  const templates = page.getByRole("region", { name: "Start from a template", exact: true });
  // On a phone the documents come first, and the templates are one press away.
  if (info.project.name.startsWith("375")) {
    await expect(fold).toHaveAttribute("aria-expanded", "false");
    await fold.click();
  }
  await expect(fold).toHaveAttribute("aria-expanded", "true");
  await expect(templates.getByRole("listitem")).toHaveText([
    "Blank document",
    ...[
      "Meeting notes",
      "Project plan",
      "Letter",
      "CV",
      "Report",
      "Weekly update",
      "Event plan",
      "Recipe",
    ].map((name) => new RegExp(`${name}$`)),
  ]);
  await expect(page.getByRole("link", { name: /Trip|Walk|Plan|Notes/i }).first()).toBeVisible();
  await page.screenshot({ path: `e2e/screenshots/docs-templates-${info.project.name}.png` });
  await templates.getByRole("button", { name: "Weekly update", exact: true }).click();
  const body = bodyOf(page);
  await expect(body.getByRole("heading", { name: "Weekly update", exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await expect(body.getByRole("table")).toContainText("This week");
  await expect(body.getByRole("checkbox")).toHaveCount(2);
  await expect(page.getByRole("textbox", { name: "Document title", exact: true })).toHaveValue(
    "Weekly update",
  );
  await page.goto("/docs");
  await expect(fold).toHaveAttribute("aria-expanded", "true");
  await fold.press("Enter");
  await expect(templates.getByRole("listitem")).toHaveCount(0);
  await page.reload();
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  await expect(templates.getByRole("listitem")).toHaveCount(0);
});
