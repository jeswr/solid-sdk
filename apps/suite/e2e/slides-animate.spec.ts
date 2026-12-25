// AUTHORED-BY Claude Opus 5.6
/** Setting what comes onto a slide at each click, from the Animate panel. */
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";

const tool = (page: Page, name: string) =>
  page.getByRole("toolbar", { name: "Editing" }).getByRole("button", { name, exact: true });
const panel = (page: Page) => page.getByRole("dialog", { name: "Animate", exact: true });
const object = (page: Page, name: string) =>
  page.locator(".sld-editing").getByRole("button", { name, exact: true });
const order = (page: Page) => panel(page).getByRole("listitem");
async function textBox(page: Page, words: string) {
  await tool(page, "Text box").click();
  await page.keyboard.type(words);
  await page.keyboard.press("Escape");
  await expect(object(page, `Text box: ${words}`)).toBeFocused();
}

test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
  await page.goto("/slides");
  await page.getByRole("button", { name: "Blank", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Slide title", exact: true })).toBeVisible();
});

test("objects are given an effect, put in order and kept", async ({ page }) => {
  await textBox(page, "One");
  await tool(page, "Animate").click();
  await panel(page).getByRole("radio", { name: "Fade in" }).click();
  await expect(panel(page).getByLabel("When")).toHaveValue("1");
  // The focus goes back to what is chosen.
  await page.keyboard.press("Escape");
  await expect(object(page, "Text box: One")).toBeFocused();

  await textBox(page, "Two");
  await tool(page, "Animate").click();
  await panel(page).getByRole("radio", { name: "Rise" }).click();
  await expect(panel(page).getByLabel("When")).toHaveValue("2");
  await expect(order(page)).toHaveText([/On click 1.*One/, /On click 2.*Two/]);

  const earlier = panel(page).getByRole("button", { name: "Move Text box: Two earlier" });
  await earlier.focus();
  await page.keyboard.press("Enter");
  await expect(order(page)).toHaveText([/On click 1.*Two/, /On click 2.*One/]);
  await expect(earlier).toBeFocused();
  await panel(page)
    .getByRole("button", { name: /^On click 2.*One$/ })
    .click();
  await expect(panel(page).getByRole("radio", { name: "Fade in" })).toBeChecked();
  await panel(page).getByLabel("When").selectOption({ label: "As the slide opens" });
  await expect(order(page)).toHaveText([/As the slide opens.*One/, /On click 1.*Two/]);

  await page.keyboard.press("Escape");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.reload();
  await tool(page, "Animate").click();
  await expect(order(page)).toHaveText([/As the slide opens.*One/, /On click 1.*Two/]);
});

for (const width of [375, 1280])
  test(`the panel fits and is accessible at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await tool(page, "Animate").click();
    await expect(panel(page)).toContainText("Choose something on the slide to animate it.");
    const points = panel(page).getByRole("checkbox", { name: "Show the text one point at a time" });
    await points.click();
    await expect(points).toBeChecked();
    await page.keyboard.press("Escape");
    await expect(tool(page, "Animate")).toBeFocused();

    await textBox(page, "A long line of words that has to be cut short to fit in the list");
    await tool(page, "Animate").click();
    await panel(page).getByRole("radio", { name: "Grow" }).click();
    await expect(order(page)).toHaveCount(1);
    const box = await panel(page).boundingBox();
    expect(box?.x).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
    expect(await panel(page).evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    const { violations } = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    expect(violations).toEqual([]);
  });
