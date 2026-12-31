// AUTHORED-BY GPT-6.3 Astra
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { seriousViolations } from "../axe-results";
import { seedDemoSession } from "../demo-session";
import { choose, editingMode } from "./controls";

const body = (page: Page) => page.getByRole("textbox", { name: "Document body", exact: true });
const bar = (page: Page) => page.getByRole("region", { name: "Find and replace" });
const find = (page: Page) => bar(page).getByRole("textbox", { name: "Find", exact: true });
const replacement = (page: Page) =>
  bar(page).getByRole("textbox", { name: "Replace", exact: true });
const replaceAll = (page: Page) => bar(page).getByRole("button", { name: "Replace all" });
const saved = (page: Page) =>
  expect(page.locator(".docs-save")).toContainText("Saved to your pod", { timeout: 20_000 });

test.beforeEach(async ({ page }) => {
  test.slow();
  await seedDemoSession(page);
  await page.goto("/docs/new");
  await expect(body(page)).toBeFocused({ timeout: 30_000 });
});

async function report(page: Page) {
  await body(page).evaluate((editor) => {
    const data = new DataTransfer();
    data.setData(
      "text/html",
      `<h1>River walk</h1><p>North entrance</p>${"<p>Follow the river to the next bridge.</p>".repeat(85)}
       <table><tr><th>Station</th><th>Gate</th></tr><tr><td>Canal</td><td>North exit</td></tr></table>
       ${"<p>Walk on through the park.</p>".repeat(60)}<p>North station</p>`,
    );
    editor.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  });
  await expect(body(page)).toContainText("North station");
  await saved(page);
}

/** The highlighted word is readable, clear of both the search and formatting bars. */
async function visibleResult(page: Page, words: string) {
  const active = body(page).locator(".docs-find-active").first();
  await expect(active.locator("..")).toContainText(words);
  await expect
    .poll(async () =>
      active.evaluate((node) => {
        const { left, top, bottom, right } = node.getBoundingClientRect();
        const find = document.querySelector(".docs-find-bar") as HTMLElement;
        const tools = document.querySelector(".docs-toolbar") as HTMLElement;
        const floor =
          getComputedStyle(tools).position === "fixed"
            ? tools.getBoundingClientRect().top
            : innerHeight;
        return (
          top >= find.getBoundingClientRect().bottom &&
          bottom <= floor &&
          left >= 0 &&
          right <= innerWidth
        );
      }),
    )
    .toBe(true);
  await expect(bar(page)).toBeInViewport({ ratio: 1 });
  await expect(find(page)).toBeFocused();
}

test("find keeps the chosen words, the controls and the keyboard focus together across pages", async ({
  page,
}, info) => {
  await report(page);
  await body(page).press("Control+Home");
  await body(page).press("Control+f");
  await find(page).fill("north");
  await visibleResult(page, "North entrance");
  await find(page).press("Shift+Enter");
  await expect(bar(page).getByRole("status")).toHaveText("3 of 3");
  await visibleResult(page, "North station");
  await find(page).press("Shift+Enter");
  await visibleResult(page, "North exit");
  await page.screenshot({ path: `../../artifacts/screens/docs/find-${info.project.name}.png` });
  expect(seriousViolations(await new AxeBuilder({ page }).analyze())).toEqual([]);
  const width = page.viewportSize()?.width ?? 1280;
  if (width < 768) {
    await page.evaluate(() => document.documentElement.setAttribute("data-phone-keyboard", ""));
    await page.setViewportSize({ width, height: 380 });
  }
  await find(page).press("Enter");
  await visibleResult(page, "North station");
  await page.screenshot({ path: `../../artifacts/screens/docs/find-end-${info.project.name}.png` });
  await find(page).press("Escape");
  await expect(body(page)).toBeFocused();
  await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe("North");
  await expect(body(page).getByText("North station", { exact: true })).toBeInViewport();
});

test("whole words apply to the text and its notes in one change to undo", async ({
  page,
}, info) => {
  await page.keyboard.insertText("North, northern and north");
  await page.keyboard.press("Control+Alt+f");
  const note = page.getByRole("textbox", { name: "Footnote 1", exact: true });
  await expect(note).toBeFocused();
  await page.keyboard.insertText("north and northeast");
  await page.keyboard.press("Escape");
  await saved(page);
  await body(page).press("Control+h");
  await find(page).fill("north");
  await expect(bar(page).getByRole("status")).toHaveText("1 of 5");
  await bar(page).getByLabel("Whole words").check();
  await expect(bar(page).getByRole("status")).toHaveText("1 of 3");
  await bar(page).getByLabel("Match case").check();
  await expect(bar(page).getByRole("status")).toHaveText("1 of 2");
  await replacement(page).fill("south");
  await page.screenshot({
    path: `../../artifacts/screens/docs/find-options-${info.project.name}.png`,
  });
  await replaceAll(page).press("Enter");
  await expect(bar(page).getByRole("status")).toHaveText("Replaced 2");
  await expect(body(page)).toContainText("North, northern and south");
  await expect(note).toHaveText("south and northeast");
  await page.keyboard.press("Escape");
  await expect(body(page)).toBeFocused();
  await body(page).press("Control+z");
  await expect(body(page)).toContainText("North, northern and north");
  await expect(note).toHaveText("north and northeast");
  await saved(page);
  await page.reload();
  await expect(note).toHaveText("north and northeast");
});

test("a suggestion can change the text while an existing footnote stays as written", async ({
  page,
}) => {
  await page.keyboard.insertText("At the quay");
  await page.keyboard.press("Control+Alt+f");
  const note = page.getByRole("textbox", { name: "Footnote 1", exact: true });
  await expect(note).toBeFocused();
  await page.keyboard.insertText("The old quay");
  await page.keyboard.press("Escape");
  await saved(page);
  await choose(page, editingMode(page), "Suggesting");
  await body(page).press("Control+f");
  await find(page).fill("quay");
  await expect(bar(page).getByRole("status")).toHaveText("1 of 2");
  await replacement(page).fill("bridge");
  await replaceAll(page).click();
  await expect(body(page).locator("ins")).toHaveText("bridge");
  await expect(body(page).locator("del")).toHaveText("quay");
  await expect(note).toHaveText("The old quay");
  await expect(bar(page).getByRole("status")).toHaveText("Replaced 1");
  await expect(replaceAll(page)).toBeDisabled();
  await page.keyboard.press("Escape");
  await saved(page);
  await page.reload();
  await expect(note).toHaveText("The old quay");
  await expect(body(page).locator("del")).toHaveText("quay");
});

test("a change in another tab asks the writer to check the new matches before replacing", async ({
  page,
  context,
}, info) => {
  await page.keyboard.insertText("north pier");
  await saved(page);
  const other = await context.newPage();
  await other.goto(page.url());
  await expect(body(other)).toContainText("north pier");
  await expect(page.locator(".suite-presence")).toBeVisible();
  await body(page).press("Control+f");
  await find(page).fill("north");
  await replacement(page).fill("south");
  await body(other).press("Control+Home");
  await other.keyboard.insertText("north road and ");
  await expect(body(page)).toContainText("north road and north pier");
  await expect(replaceAll(page)).toBeDisabled();
  await expect(replacement(page)).toHaveValue("south");
  await page.screenshot({
    path: `../../artifacts/screens/docs/find-check-${info.project.name}.png`,
  });
  await bar(page).getByRole("button", { name: "Check matches" }).press("Enter");
  await expect(find(page)).toBeFocused();
  await expect(bar(page).getByRole("status")).toHaveText("1 of 2");
  await find(page).press("Enter");
  await replacement(page).press("Enter");
  await expect(body(page)).toContainText("north road and south pier");
  await expect(body(other)).toContainText("north road and south pier");
  await replacement(page).press("Escape");
  await body(page).press("Control+z");
  await expect(body(other)).toContainText("north road and north pier");
  await other.close();
  await saved(page);
  await page.reload();
  await expect(body(page)).toHaveText("north road and north pier");
});

test("a result deep in a footnote stays in view and an offline replacement survives reconnection", async ({
  page,
  context,
}, info) => {
  await page.keyboard.insertText("Transport report");
  await page.keyboard.press("Control+Alt+f");
  const note = page.getByRole("textbox", { name: "Footnote 1", exact: true });
  await expect(note).toBeFocused();
  const before = "Follow the footpath to the next turning. ".repeat(100);
  await page.keyboard.insertText(`${before}Use the north platform.`);
  await page.keyboard.press("Escape");
  await saved(page);
  await body(page).press("Control+Home");
  await body(page).press("Control+f");
  await find(page).fill("north");
  await expect(bar(page).locator(".docs-find-context")).toContainText("Footnote 1");
  await expect
    .poll(() =>
      page.evaluate(() => {
        const match = CSS.highlights.get("docs-find-note-active")?.values().next().value;
        if (!(match instanceof Range)) return false;
        const { top, bottom } = match.getBoundingClientRect();
        const panel = document.querySelector(".docs-find-bar") as HTMLElement;
        const tools = document.querySelector(".docs-toolbar") as HTMLElement;
        return (
          top >= panel.getBoundingClientRect().bottom &&
          bottom <=
            (getComputedStyle(tools).position === "fixed"
              ? tools.getBoundingClientRect().top
              : innerHeight)
        );
      }),
    )
    .toBe(true);
  await page.screenshot({
    path: `../../artifacts/screens/docs/find-note-${info.project.name}.png`,
  });
  await context.setOffline(true);
  await replacement(page).fill("south");
  await replacement(page).press("Enter");
  await expect(note).toHaveText(`${before}Use the south platform.`);
  await expect(page.locator(".docs-save")).toContainText("Offline. Saved on this device");
  await context.setOffline(false);
  await saved(page);
  await page.reload();
  await expect(note).toHaveText(`${before}Use the south platform.`);
});
