// AUTHORED-BY GPT-6.3 Astra
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { seriousViolations } from "../axe-results";
import { seedDemoSession } from "../demo-session";
import { choose } from "./controls";
import { pdfPages } from "./pdf-text";

const body = (page: Page) => page.getByRole("textbox", { name: "Document body", exact: true });
const layout = (page: Page) => page.getByRole("dialog", { name: "Page setup", exact: true });
const item = (page: Page, name: string) => page.getByRole("menuitem", { name, exact: true });
const setup = async (page: Page) => {
  await item(page, "File").click();
  await item(page, "Page setup…").click();
  await expect(layout(page)).toBeVisible();
};
const view = async (page: Page, name: "Pages" | "Pageless") => {
  await item(page, "View").click();
  await page.getByRole("menuitemradio", { name, exact: true }).click();
};

test.beforeEach(async ({ page }) => {
  test.slow();
  await seedDemoSession(page);
  await page.goto("/docs/new");
  await expect(body(page)).toBeFocused({ timeout: 30_000 });
});

test("landscape paper, margins and page numbers agree on screen and in print", async ({
  page,
}, info) => {
  await page.keyboard.insertText("Hill walk");
  await page.keyboard.press("Control+Enter");
  await page.keyboard.insertText("Canal walk");
  await expect(page).toHaveURL(/\/docs\/d\//);
  await setup(page);
  const dialog = layout(page);
  const paper = dialog.getByRole("combobox", { name: "Paper size" });
  await paper.click();
  await page.getByRole("option", { name: /^A5 / }).click();
  await dialog.getByText("Landscape", { exact: true }).click();
  await expect(dialog.getByRole("radio", { name: "Landscape" })).toBeChecked();
  await choose(page, dialog.getByRole("combobox", { name: "Margins" }), "Your own");
  const left = dialog.getByLabel(/^Left \(/);
  await left.fill("100");
  await expect(dialog.getByRole("alert")).toContainText("leave no room");
  await left.fill("abc");
  await expect(dialog.getByRole("alert")).toContainText("Type each margin as a number");
  await left.fill("1,25");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await dialog.getByLabel("Header", { exact: true }).fill("Walking routes");
  await dialog.getByLabel("Footer", { exact: true }).fill("Summer");
  await choose(page, dialog.getByRole("combobox", { name: "Page numbers" }), "Bottom centre");
  await dialog.getByRole("checkbox", { name: "Show how many pages there are" }).check();
  await paper.focus();
  await page.screenshot({ path: `e2e/screenshots/docs-paper-${info.project.name}.png` });
  expect(seriousViolations(await new AxeBuilder({ page }).analyze())).toEqual([]);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(body(page)).toBeFocused();
  await expect(page.locator(".docs-save")).toContainText("Saved to your pod", { timeout: 15_000 });
  await page.reload();
  await expect(body(page)).toContainText("Canal walk");
  const pdf = await page.pdf({ preferCSSPageSize: true });
  const pages = pdfPages(pdf);
  expect(pages).toHaveLength(2);
  for (const [index, title] of ["Hill walk", "Canal walk"].entries()) {
    for (const phrase of [title, "Walking routes", "Summer", `${index + 1} of 2`])
      expect(pages[index]).toContain(phrase);
  }
  const media = /\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/.exec(pdf.toString("latin1"));
  expect(Math.abs(Number(media?.[1]) - (210 * 72) / 25.4)).toBeLessThan(2);
  expect(Math.abs(Number(media?.[2]) - (148 * 72) / 25.4)).toBeLessThan(2);
  await setup(page);
  await expect(paper).toHaveText(/^A5 /);
  await expect(dialog.getByRole("radio", { name: "Landscape" })).toBeChecked();
  await expect(left).toHaveValue("1.25");
  await page.keyboard.press("Escape");
  const sheets = page.locator(".docs-sheet");
  if ((page.viewportSize()?.width ?? 0) < 768) {
    await expect(sheets).toHaveCount(0);
    await view(page, "Pages");
  }
  await expect(sheets).toHaveCount(2);
  await expect(page.locator(".docs-page-count")).toContainText(/Page [12] of 2/);
  await page.screenshot({ path: `e2e/screenshots/docs-sheets-${info.project.name}.png` });
  const scale = page.locator(".docs-page-scale");
  expect(await scale.evaluate((el) => el.getBoundingClientRect().right)).toBeLessThanOrEqual(
    page.viewportSize()?.width ?? 0,
  );
  for (const n of [1, 2]) {
    const sheet = sheets.nth(n - 1);
    await expect(sheet).toContainText("Walking routes");
    const number = sheet.getByText(`${n} of 2`, { exact: true });
    const centre = await number.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const line = (element.parentElement as HTMLElement).getBoundingClientRect();
      return Math.abs(box.left + box.right - (line.left + line.right)) / 2;
    });
    expect(centre).toBeLessThanOrEqual(1);
    const line = body(page).getByText(n === 1 ? "Hill walk" : "Canal walk", { exact: true });
    const box = await sheet.boundingBox();
    const words = await line.boundingBox();
    if (!words || !box) throw new Error("The printed lines and their sheets are visible");
    expect(words.y).toBeGreaterThan(box.y);
    expect(words.y + words.height).toBeLessThan(box.y + box.height);
  }
  await view(page, "Pageless");
  await expect(sheets).toHaveCount(0);
  await page.reload();
  await expect(body(page)).toContainText("Hill walk");
  await expect(sheets).toHaveCount(0);
  expect(pdfPages(await page.pdf({ preferCSSPageSize: true }))).toEqual(pages);
});

test("viewing a blank sheet and cancelling page setup keeps the document a draft", async ({
  page,
}) => {
  await setup(page);
  const dialog = layout(page);
  await dialog.getByText("Landscape", { exact: true }).click();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await body(page).press("Control+s");
  await setup(page);
  await expect(dialog.getByRole("radio", { name: "Portrait" })).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/docs\/new/);
});
