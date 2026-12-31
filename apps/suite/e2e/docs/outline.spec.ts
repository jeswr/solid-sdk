// AUTHORED-BY GPT-6.3 Astra
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { seriousViolations } from "../axe-results";
import { seedDemoSession } from "../demo-session";

const body = (page: Page) => page.getByRole("textbox", { name: "Document body", exact: true });
const nav = (page: Page) => page.getByRole("navigation", { name: "Document outline" });
const outline = (page: Page) => page.getByRole("button", { name: "Show outline", exact: true });
const field = (page: Page) => page.getByRole("searchbox", { name: "Find a heading" });
const heading = (page: Page, name: string) => nav(page).getByRole("button", { name, exact: true });
const small = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;
const current = (page: Page) => nav(page).locator('[aria-current="location"]');
const saved = (page: Page) =>
  expect(page.locator(".docs-save")).toContainText("Saved to your pod", { timeout: 20_000 });

async function pages(page: Page) {
  if (!small(page)) return;
  await page.getByRole("menuitem", { name: "View", exact: true }).click();
  await page.getByRole("menuitemradio", { name: "Pages", exact: true }).click();
}
async function show(page: Page) {
  if (await nav(page).isVisible()) return;
  await expect(outline(page)).toBeVisible();
  await outline(page).click();
  await expect(nav(page)).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  test.slow();
  await seedDemoSession(page);
  await page.goto("/docs/new");
  await expect(body(page)).toBeFocused({ timeout: 30_000 });
});

async function report(page: Page) {
  await body(page).evaluate((editor) => {
    const sections = Array.from({ length: 36 }, (_, index) => {
      const group = index % 6 === 0 ? `<h1>Chapter ${index / 6 + 1}</h1>` : "";
      return `${group}<h2>Section ${index + 1}</h2><p>Stay on the towpath past the green bridge.</p>
        <h3>Stop ${index + 1}</h3><p>Take the turning by the old gate to reach the station.</p>`;
    }).join("");
    const data = new DataTransfer();
    data.setData("text/html", `<h1>River guide</h1><h2></h2>${sections}<p>Final destination</p>`);
    editor.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  });
  await expect(body(page)).toContainText("Final destination");
  await saved(page);
  await body(page).press("Control+Home");
}

test("the outline follows the caret, scrolling and a selected match through a long report", async ({
  page,
}, info) => {
  await report(page);
  await show(page);
  await heading(page, "Section 29").click();
  await expect(body(page)).toBeFocused();
  await expect(body(page).getByText("Section 29", { exact: true })).toBeInViewport();
  if (small(page)) {
    await expect(nav(page)).toBeHidden();
    await body(page).press("Control+Alt+o");
  }
  await expect(current(page)).toHaveText("Section 29");
  await expect(current(page)).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "Hide outline" })).toBeInViewport();
  await page.screenshot({
    path: `../../artifacts/screens/docs/outline-active-${info.project.name}.png`,
  });
  if (small(page)) await page.keyboard.press("Escape");
  await body(page)
    .getByText("Section 7", { exact: true })
    .evaluate((node) => {
      const main = document.getElementById("main-content") as HTMLElement;
      main.scrollTop += node.getBoundingClientRect().top - (innerWidth < 768 ? 70 : 150);
    });
  if (small(page)) await body(page).press("Control+Alt+o");
  await expect(current(page)).toHaveText("Section 7");
  if (small(page)) await page.keyboard.press("Escape");
  await body(page).press("Control+f");
  await page.getByRole("textbox", { name: "Find", exact: true }).fill("Final destination");
  await expect(body(page).locator(".docs-find-active")).toBeInViewport();
  if (small(page)) {
    await page.keyboard.press("Escape");
    await body(page).press("Control+Alt+o");
  }
  await expect(current(page)).toHaveText("Stop 36");
  await expect(current(page)).toBeInViewport({ ratio: 1 });
});

test("keyboard navigation can fold a section, search every heading and return to the chosen words", async ({
  page,
}, info) => {
  await report(page);
  await body(page).press("Control+Alt+o");
  await expect(field(page)).toBeFocused();
  await field(page).press("ArrowDown");
  await expect(heading(page, "River guide")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(heading(page, "Chapter 1")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(heading(page, "Section 1")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(heading(page, "Expand Section 1")).toHaveAttribute("aria-expanded", "false");
  await expect(heading(page, "Stop 1")).toHaveCount(0);
  await page.keyboard.press("ArrowLeft");
  await expect(heading(page, "Chapter 1")).toBeFocused();
  await heading(page, "Collapse Chapter 1").click();
  await expect(heading(page, "Section 1")).toHaveCount(0);
  await expect(heading(page, "Chapter 2")).toBeVisible();
  await page.screenshot({
    path: `../../artifacts/screens/docs/outline-folded-${info.project.name}.png`,
  });
  expect(seriousViolations(await new AxeBuilder({ page }).analyze())).toEqual([]);
  await field(page).fill("sToP 3");
  await expect(heading(page, "Stop 3")).toBeVisible();
  await expect(heading(page, "Section 3")).toHaveCount(0);
  await page.screenshot({
    path: `../../artifacts/screens/docs/outline-search-${info.project.name}.png`,
  });
  await field(page).press("Enter");
  await expect(body(page)).toBeFocused();
  await expect
    .poll(() =>
      page.evaluate(() => getSelection()?.anchorNode?.parentElement?.closest("h3")?.textContent),
    )
    .toBe("Stop 3");
  await body(page).press("Control+Alt+o");
  await expect(field(page)).toHaveValue("");
  await field(page).fill("Nothing matches");
  await expect(nav(page)).toContainText("No matching headings");
  await field(page).press("Escape");
  await expect(field(page)).toHaveValue("");
  await field(page).press("Escape");
  await expect(body(page)).toBeFocused();
  await page.keyboard.insertText("Early ");
  await expect(body(page)).toContainText("Early Stop 3");
  await body(page).press("Control+z");
  await expect(body(page).getByText("Stop 3", { exact: true })).toBeVisible();
  await saved(page);
  await page.reload();
  await expect(body(page)).toContainText("Final destination");
  await expect(body(page)).not.toContainText("Early Stop 3");
});

test("the outline shows sheet numbers and takes the writer to the requested page", async ({
  page,
}, info) => {
  await pages(page);
  await report(page);
  await show(page);
  const total = await page.locator(".docs-sheet").count();
  expect(total).toBeGreaterThan(4);
  await expect(heading(page, "Stop 36")).toHaveAccessibleDescription(
    new RegExp(`Page ${total - 1}|Page ${total}`),
  );
  await field(page).fill("3");
  const go = page.getByRole("button", { name: "Go to page 3", exact: true });
  await expect(go).toBeVisible();
  await page.screenshot({
    path: `../../artifacts/screens/docs/outline-page-${info.project.name}.png`,
  });
  await field(page).press("Enter");
  await expect(body(page)).toBeFocused();
  await expect(page.locator(".docs-page-count")).toContainText(`Page 3 of ${total}`);
  await expect
    .poll(() =>
      body(page).evaluate((editor) => {
        const selection = getSelection();
        if (!selection?.rangeCount || !editor.contains(selection.anchorNode)) return false;
        const at = selection.getRangeAt(0).getBoundingClientRect();
        const sheet = document.querySelectorAll(".docs-sheet")[2]?.getBoundingClientRect();
        return (
          !!sheet &&
          at.top >= sheet.top &&
          at.bottom <= sheet.bottom &&
          at.top >= 0 &&
          at.bottom <= innerHeight
        );
      }),
    )
    .toBe(true);
  await page.keyboard.insertText("Here ");
  await expect(body(page)).toContainText("Here ");
  await page.keyboard.press("Control+z");
  await expect(body(page)).not.toContainText("Here ");
});

test("a matching heading from another tab becomes a destination while the outline stays open", async ({
  page,
  context,
}) => {
  await page.keyboard.insertText("River guide");
  await page.keyboard.press("Control+Alt+1");
  await saved(page);
  const other = await context.newPage();
  await other.goto(page.url());
  await expect(body(other).locator("h1")).toHaveText("River guide");
  await expect(page.locator(".suite-presence")).toBeVisible();
  await body(page).press("Control+Alt+o");
  await expect(field(page)).toBeFocused();
  await field(page).fill("Upper");
  await expect(nav(page)).toContainText("No matching headings");
  await body(other).press("Control+Home");
  await other.keyboard.insertText("Upper ");
  await expect(heading(page, "Upper River guide")).toBeVisible();
  await expect(field(page)).toHaveValue("Upper");
  await field(page).press("Enter");
  await expect(body(page)).toBeFocused();
  await page.keyboard.insertText("The ");
  await expect(body(other).locator("h1")).toHaveText("The Upper River guide");
  await other.close();
});

test("the page number follows the matched line in a footnote that crosses a sheet", async ({
  page,
}) => {
  await pages(page);
  await page.keyboard.insertText("Read the note");
  await page.keyboard.press("Control+Alt+f");
  const note = page.getByRole("textbox", { name: "Footnote 1", exact: true });
  await expect(note).toBeFocused();
  await page.keyboard.insertText(`${"Walk to the next bridge. ".repeat(210)}Finish at the quay.`);
  await page.keyboard.press("Escape");
  await saved(page);
  const count = await page.locator(".docs-sheet").count();
  expect(count).toBeGreaterThan(1);
  await body(page).press("Control+Home");
  await body(page).press("Control+f");
  await page.getByRole("textbox", { name: "Find", exact: true }).fill("quay");
  await expect(page.locator(".docs-page-count")).toContainText(`Page ${count} of ${count}`);
});
