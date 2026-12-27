// AUTHORED-BY GPT-6.3 Astra
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { seriousViolations } from "../axe-results";
import { seedDemoSession } from "../demo-session";
import { pdfPages } from "./pdf-text";

const body = (page: Page) => page.getByRole("textbox", { name: "Document body", exact: true });
const note = (page: Page, number: number) =>
  page.getByRole("textbox", { name: `Footnote ${number}`, exact: true });
const saved = (page: Page) =>
  expect(page.locator(".docs-save")).toContainText("Saved to your pod", { timeout: 15_000 });

test.beforeEach(async ({ page }) => {
  test.slow();
  await seedDemoSession(page);
  await page.goto("/docs/new");
  await expect(body(page)).toBeFocused({ timeout: 30_000 });
});

test("footnotes follow their signs through keyboard editing, search, print and a copy", async ({
  page,
}, info) => {
  page.on("pageerror", (err) => console.log(err.message));
  await page.keyboard.insertText("Public transport survey");
  await page.keyboard.press("Control+Alt+f");
  const first = note(page, 1);
  await expect(first).toBeFocused();
  await page.keyboard.insertText("Evening journeys");
  await expect(first).toHaveText("Evening journeys");
  await page.screenshot({ path: `e2e/screenshots/docs-footnote-focus-${info.project.name}.png` });
  // A short note stays close to the end of the text, even when it has an editor of its own.
  await expect
    .poll(() =>
      first.evaluate((box) => {
        const last = document.querySelector(".docs-footnote-mark") as HTMLElement;
        return box.getBoundingClientRect().top - last.getBoundingClientRect().bottom;
      }),
    )
    .toBeLessThan(100);
  await page.keyboard.press("Escape");
  await expect(body(page)).toBeFocused();
  await page.keyboard.insertText(".");
  await expect(body(page)).toContainText("survey");
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("Control+ArrowRight");
  console.log(
    "after Ctrl Right",
    await body(page).evaluate((el) => [
      el.textContent,
      document.getSelection()?.focusOffset,
      (el as any).editor?.state?.selection?.from,
    ]),
  );
  await page.getByRole("menuitem", { name: "Insert", exact: true }).press("ArrowDown");
  console.log(
    "before",
    await page.evaluate(() => [
      document.getSelection()?.focusOffset,
      document.activeElement?.outerHTML.slice(0, 150),
    ]),
  );
  await page.getByRole("menuitem", { name: "Footnote Ctrl+Alt+F", exact: true }).press("Enter");
  await expect(body(page).locator('[role="doc-noteref"]'))
    .toHaveCount(2)
    .finally(async () => {
      console.log(
        "after selection",
        await body(page).evaluate((el) => [
          el.textContent,
          document.activeElement?.outerHTML.slice(0, 150),
          (el as any).editor?.state?.selection?.from,
          document.querySelectorAll('[role="menu"]').length,
          document.querySelector("[role=status]")?.textContent,
        ]),
      );
    });
  console.log(
    "after",
    await page.evaluate(() => [
      ...Array.from(document.querySelectorAll(".tiptap")).map((box) => [
        box.outerHTML.slice(0, 500),
        box === document.activeElement,
      ]),
      document.activeElement?.outerHTML.slice(0, 150),
    ]),
  );
  await expect(first).toBeFocused();
  await page.keyboard.insertText("Morning journeys");
  const second = note(page, 2);
  await expect(second).toHaveText("Evening journeys");
  await page.keyboard.press("Escape");
  await expect(body(page)).toBeFocused();
  await page.keyboard.press("Control+Alt+Shift+f");
  await expect(first).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/docs\/d\//);
  await saved(page);
  await page.reload();
  await expect(first).toHaveText("Morning journeys");
  await expect(second).toHaveText("Evening journeys");
  const signs = body(page).locator('[role="doc-noteref"]');
  await expect(signs).toHaveCount(2);
  await expect(signs.first()).toHaveAccessibleName("Footnote 1: Morning journeys");
  await expect(signs.last()).toHaveAccessibleName("Footnote 2: Evening journeys");
  await page.screenshot({ path: `e2e/screenshots/docs-footnotes-${info.project.name}.png` });
  expect(seriousViolations(await new AxeBuilder({ page }).analyze())).toEqual([]);
  const pages = pdfPages(await page.pdf({ preferCSSPageSize: true }));
  expect(pages).toHaveLength(1);
  expect(pages[0]).toMatch(/Morning journeys.*Evening journeys/);
  await body(page).press("Control+f");
  const find = page.getByRole("region", { name: "Find and replace" });
  await find.getByLabel("Find", { exact: true }).fill("journeys");
  await expect(find.getByRole("status")).toHaveText("1 of 2");
  await find.getByLabel("Replace", { exact: true }).fill("trains");
  await find.getByRole("button", { name: "Replace all", exact: true }).click();
  await expect(find.getByRole("status")).toHaveText("Replaced 2");
  await page.keyboard.press("Escape");
  await expect(first).toHaveText("Morning trains");
  await expect(second).toHaveText("Evening trains");
  await saved(page);
  const original = page.url();
  await page.getByRole("menuitem", { name: "File", exact: true }).press("ArrowDown");
  await page.getByRole("menuitem", { name: "Make a copy", exact: true }).press("Enter");
  await expect(page).not.toHaveURL(original);
  await expect(first).toHaveText("Morning trains");
  await expect(second).toHaveText("Evening trains");
  await signs.last().click();
  await expect(second).toBeFocused();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText(" and buses");
  await expect(second).toHaveText("Evening trains and buses");
  await page.getByRole("button", { name: "Footnote 2: back to the text" }).click();
  await expect(body(page)).toBeFocused();
  await saved(page);
  await page.goto(original);
  await expect(second).toHaveText("Evening trains");
});

test("undo and redo keep notes with their text", async ({ page }) => {
  await page.keyboard.insertText("Conclusions");
  await page.keyboard.press("Control+Alt+f");
  const first = note(page, 1);
  await expect(first).toBeFocused();
  await page.keyboard.insertText("Full report");
  await page.keyboard.press("Control+z");
  await expect(first).toHaveText("");
  await page.keyboard.press("Control+Shift+z");
  await expect(first).toHaveText("Full report");
  await page.keyboard.press("Escape");
  await expect(body(page)).toBeFocused();
  await page.keyboard.press("Backspace");
  await expect(first).toHaveCount(0);
  await expect(body(page)).toHaveText("Conclusions");
  await page.keyboard.press("Control+z");
  await expect(first).toHaveText("Full report");
  await expect(body(page).locator(".docs-footnote-mark")).toHaveCount(1);
});

test("lines up the return number with the first line of each footnote", async ({ page }) => {
  await page.keyboard.insertText("Connections");
  await page.keyboard.press("Control+Alt+f");
  const first = note(page, 1);
  await expect(first).toBeFocused();
  await page.keyboard.insertText("A train at noon");
  const back = page.getByRole("button", { name: "Footnote 1: back to the text", exact: true });
  await expect(back).toBeInViewport({ ratio: 1 });
  const measure = async () =>
    back.evaluate((element) => {
      const centre = (part: Node) => {
        const range = document.createRange();
        range.selectNodeContents(part);
        const rect = range.getBoundingClientRect();
        return rect.top + rect.height / 2;
      };
      const text = element.parentElement?.querySelector("p");
      if (!text) throw new Error("Expected the footnote");
      return Math.abs(centre(text) - centre(element));
    });
  expect(await measure()).toBeLessThan(3);
  await page.keyboard.press("Escape");
  await back.focus();
  await page.keyboard.press("Enter");
  await expect(body(page)).toBeFocused();
  await page.emulateMedia({ media: "print" });
  expect(await measure()).toBeLessThan(3);
  expect(await back.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe("0px");
});

test("a writer can copy the current footnote after a second tab removes its reference", async ({
  page,
  context,
}, info) => {
  await page.keyboard.insertText("Bus connections");
  await page.keyboard.press("Control+Alt+f");
  const first = note(page, 1);
  await expect(first).toBeFocused();
  await page.keyboard.insertText("Departs at ten");
  await expect(page).toHaveURL(/\/docs\/d\//);
  await saved(page);
  const peer = await context.newPage();
  await peer.goto(page.url());
  await expect(note(peer, 1)).toHaveText("Departs at ten");
  await first.press("Control+End");
  await page.keyboard.insertText(" on weekdays");
  await expect(note(peer, 1)).toHaveText("Departs at ten on weekdays");
  await body(peer).press("Control+End");
  await peer.keyboard.press("Backspace");
  await expect(body(peer).locator(".docs-footnote-mark")).toHaveCount(0);
  const dialog = page.getByRole("dialog", { name: "Footnote removed" });
  const copy = dialog.getByRole("textbox", { name: "Removed footnote" });
  await expect(copy).toHaveValue("Departs at ten on weekdays");
  await expect(copy).toBeFocused();
  await expect(peer.getByRole("dialog", { name: "Footnote removed" })).toHaveCount(0);
  await page.screenshot({ path: `e2e/screenshots/docs-removed-footnote-${info.project.name}.png` });
  expect(seriousViolations(await new AxeBuilder({ page }).analyze())).toEqual([]);
  const printed = pdfPages(await page.pdf({ preferCSSPageSize: true })).join(" ");
  expect(printed).not.toContain("Departs at ten");
  await dialog.getByRole("button", { name: "Copy text" }).press("Enter");
  await expect(dialog.getByRole("status")).toHaveText(/Text copied|Copy the selected text/);
  await dialog.getByRole("button", { name: "Done" }).press("Enter");
  await expect(body(page)).toBeFocused();
  await expect(body(page)).toHaveText("Bus connections");
  await expect(first).toHaveCount(0);
  await body(peer).press("Control+z");
  await expect(first).toHaveText("Departs at ten on weekdays");
});
