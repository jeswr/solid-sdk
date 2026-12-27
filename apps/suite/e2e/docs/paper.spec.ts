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
  await expect(left).toHaveAttribute("aria-invalid", "true");
  await expect(dialog.getByLabel(/^Top \(/)).not.toHaveAttribute("aria-invalid", "true");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(left).toBeFocused();
  await expect(left).toHaveAccessibleDescription(/Type each margin as a number/);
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

test.describe("Egyptian Arabic number formatting", () => {
  test.use({ locale: "ar-EG" });
  test("saves custom margins using the digits in the page setup example", async ({
    page,
  }, info) => {
    await page.keyboard.insertText("Travel notes");
    await expect(page).toHaveURL(/\/docs\/d\//);
    await setup(page);
    const dialog = layout(page);
    await choose(page, dialog.getByRole("combobox", { name: "Margins" }), "Your own");
    const left = dialog.getByLabel("Left (cm)", { exact: true });
    const top = dialog.getByLabel("Top (cm)", { exact: true });
    await left.fill("٢٫٣٫٤");
    await expect(left).toHaveAccessibleDescription(/such as ٢\./);
    await left.fill("٢");
    await top.fill("١٫٢٧");
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    // The preview represents physical sides of the paper in every writing direction.
    const ratio = await dialog.locator(".docs-page-setup-sheet").evaluate((sheet) => {
      const { paddingLeft, paddingRight } = getComputedStyle(sheet);
      return Number.parseFloat(paddingLeft) / Number.parseFloat(paddingRight);
    });
    expect.soft(ratio).toBeCloseTo(20 / 25.4, 2);
    const titleRight = await dialog
      .getByRole("heading", { name: "Page setup" })
      .evaluate((title) => {
        const range = document.createRange();
        range.selectNodeContents(title);
        return range.getBoundingClientRect().right;
      });
    const close = await dialog.getByRole("button", { name: "Close", exact: true }).boundingBox();
    if (!close) throw new Error("Expected a visible close button");
    expect(titleRight).toBeLessThanOrEqual(close.x);
    await page.screenshot({ path: `e2e/screenshots/docs-margin-ar-${info.project.name}.png` });
    expect(seriousViolations(await new AxeBuilder({ page }).analyze())).toEqual([]);
    await dialog.getByRole("button", { name: "Save", exact: true }).press("Enter");
    await expect(body(page)).toBeFocused();
    await expect(page.locator(".docs-save")).toContainText("Saved to your pod", {
      timeout: 15_000,
    });
    await page.reload();
    await expect(body(page)).toContainText("Travel notes");
    await setup(page);
    await expect(left).toHaveValue("٢");
    await expect(top).toHaveValue("١٫٢٧");
  });
});

test.describe("On a touch screen", () => {
  test.use({ hasTouch: true });
  test("page setup keeps Cancel and Save within reach when entering custom margins", async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: page.viewportSize()?.width ?? 375, height: 640 });
    await setup(page);
    const dialog = layout(page);
    await choose(page, dialog.getByRole("combobox", { name: "Margins" }), "Your own");
    await choose(page, dialog.getByRole("combobox", { name: "Page numbers" }), "Bottom centre");
    const save = dialog.getByRole("button", { name: "Save", exact: true });
    const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
    for (const label of ["Header", "Footer"]) {
      await dialog.getByLabel(label, { exact: true }).fill("A line for this page");
      await expect(save).toBeInViewport({ ratio: 1, timeout: 1200 });
      await expect(cancel).toBeInViewport({ ratio: 1, timeout: 1200 });
    }
    if ((page.viewportSize()?.width ?? 0) < 768) {
      expect(await page.evaluate(() => window.matchMedia("(pointer: coarse)").matches)).toBe(true);
      // Some browsers put the keyboard over the bottom of a full-height page.
      await page.evaluate(() => {
        const viewport = window.visualViewport as VisualViewport;
        Object.defineProperty(viewport, "height", { configurable: true, value: 360 });
        viewport.dispatchEvent(new Event("resize"));
      });
      await expect(page.locator("html")).toHaveAttribute("data-phone-keyboard", "");
      const footer = dialog.getByLabel("Footer", { exact: true });
      for (const item of [footer, cancel, save]) {
        await expect
          .poll(() => item.evaluate((el) => el.getBoundingClientRect().bottom))
          .toBeLessThanOrEqual(360);
      }
      await expect(footer).toBeInViewport({ ratio: 1 });
      await page.screenshot({
        path: `e2e/screenshots/docs-paper-keyboard-${info.project.name}.png`,
      });
      await page.evaluate(() => {
        const viewport = window.visualViewport as VisualViewport;
        Reflect.deleteProperty(viewport, "height");
        viewport.dispatchEvent(new Event("resize"));
      });
    }
    await dialog.getByRole("combobox", { name: "Paper size" }).focus();
    await expect(save).toBeInViewport({ ratio: 1, timeout: 1200 });
    await expect(cancel).toBeInViewport({ ratio: 1, timeout: 1200 });
    await cancel.click();
    await expect(body(page)).toBeFocused();
  });
});

test("flows text and a footnote across sheets without adding manual breaks", async ({
  page,
}, info) => {
  await page.keyboard.insertText("Reading list");
  await setup(page);
  const dialog = layout(page);
  await dialog.getByRole("combobox", { name: "Paper size" }).click();
  await page.getByRole("option", { name: /^A5 / }).click();
  await dialog.getByLabel("Header", { exact: true }).fill("This month");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  if ((page.viewportSize()?.width ?? 0) < 768) await view(page, "Pages");
  await body(page).press("Control+End");
  for (let index = 1; index <= 40; index++) {
    await page.keyboard.press("Enter");
    await page.keyboard.insertText(`Chapter ${String(index).padStart(2, "0")}`);
  }
  await page.keyboard.press("Control+Alt+f");
  const footnote = page.getByRole("textbox", { name: "Footnote 1", exact: true });
  await expect(footnote).toBeFocused();
  await page.keyboard.insertText("For next time");
  await expect(footnote).toBeInViewport({ ratio: 1 });
  const sheets = page.locator(".docs-sheet");
  await expect.poll(() => sheets.count()).toBeGreaterThan(1);
  const count = await sheets.count();
  await expect(sheets.last()).toContainText("This month");
  await expect(page.locator(".docs-page-count")).toContainText(`Page ${count} of ${count}`);
  const spans = await sheets.evaluateAll((rows) =>
    rows.map((sheet) => {
      const { top, bottom } = sheet.getBoundingClientRect();
      return { top, bottom };
    }),
  );
  const lines = body(page).locator("p");
  await expect(lines).toHaveCount(41);
  const boxes = await lines.evaluateAll((rows) =>
    rows.map((row) => {
      const { top, bottom } = row.getBoundingClientRect();
      return { top, bottom };
    }),
  );
  for (const line of boxes)
    expect(spans.some((sheet) => sheet.top < line.top && sheet.bottom > line.bottom)).toBe(true);
  const last = await footnote.boundingBox();
  const sheet = spans.at(-1);
  if (!sheet || !last) throw Error("The note belongs on a sheet");
  expect(last.y).toBeGreaterThan(sheet.top);
  expect(last.y + last.height).toBeLessThan(sheet.bottom);
  await page.screenshot({ path: `e2e/screenshots/docs-flow-${info.project.name}.png` });
  const printed = pdfPages(await page.pdf({ preferCSSPageSize: true }));
  expect(printed.length).toBeGreaterThan(1);
  for (const paper of printed) expect(paper).toContain("This month");
  expect(printed.join(" ")).toMatch(/Reading list.*Chapter 01.*Chapter 40.*For next time/);
  await page.keyboard.press("Escape");
  await expect(body(page)).toBeFocused();
  await expect(page.locator(".docs-save")).toContainText("Saved to your pod", { timeout: 15_000 });
  await page.reload();
  await expect(footnote).toHaveText("For next time");
  await expect(sheets).toHaveCount(count);
  await expect(body(page).locator(".docs-page-break")).toHaveCount(0);
});
