// AUTHORED-BY GPT-6.3 Astra

import AxeBuilder from "@axe-core/playwright";
import { EXTRA_ACCENTS, TEXT_COLOURS } from "@jeswr/solid-slides";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";
import { capture } from "./slides-capture";

const custom = "383069";
/** Let this browser spell a swatch as it does a computed style. */
const css = (page: Page, colour: string) =>
  page.evaluate((value) => {
    const el = document.createElement("span");
    el.style.color = value;
    return el.style.color;
  }, colour);
const tool = (page: Page, name: string | RegExp) =>
  page.getByRole("toolbar", { name: "Editing" }).getByRole("button", { name, exact: true });
const subtitle = (page: Page) => page.getByRole("textbox", { name: "Subtitle", exact: true });

test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
  await page.goto("/slides");
  await page.getByRole("button", { name: "Blank", exact: true }).click();
  await page.getByRole("textbox", { name: "Slide title", exact: true }).fill("Open day");
  await subtitle(page).click();
  await page.keyboard.type("Lunch in the garden");
  await page.keyboard.press("ControlOrMeta+Shift+ArrowLeft");
});

test("the toolbar brings formatting into view when words are selected", async ({ page }) => {
  await expect(tool(page, /^Bold/)).toBeInViewport({ ratio: 1 });
  await expect(tool(page, "Text colour")).toBeInViewport({ ratio: 1 });
  await expect(tool(page, "Highlight colour")).toBeInViewport({ ratio: 1 });
  if ((page.viewportSize()?.width ?? 0) >= 1280)
    await expect(tool(page, "Slide options")).toBeInViewport({ ratio: 1 });
  await capture(page, "selected-words");
});

// A word can carry a highlight and its own ink. Each change has its own place in undo.
test("a word keeps its colours when the presentation is saved, reopened and shown", async ({
  page,
}) => {
  const line = subtitle(page);
  const text = page.getByRole("dialog", { name: "Text colour", exact: true });
  const highlight = page.getByRole("dialog", { name: "Highlight colour", exact: true });
  const check = async () => {
    await expect(line).toHaveText("Lunch in the garden");
    await expect(line.locator("mark span")).toHaveText("garden");
    await expect(line.locator("mark span")).toHaveCSS("color", await css(page, TEXT_COLOURS.Blue));
    await expect(line.locator("mark")).toHaveCSS(
      "background-color",
      await css(page, TEXT_COLOURS.Yellow),
    );
  };
  await page.keyboard.press("Alt+F10");
  await expect(tool(page, "Text colour")).toBeFocused();
  await page.keyboard.press("Enter");
  const blue = text.getByRole("button", { name: "Blue", exact: true });
  await expect(blue).toBeFocused();
  await page.keyboard.press("Home");
  await expect(text.getByRole("button", { name: "Black" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(text.getByRole("button", { name: "Red" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(text.getByRole("button", { name: "Orange" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(line).toBeFocused();
  await expect(line.locator("span[data-sld-colour]")).toHaveCount(0);
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe("garden");
  await tool(page, "Text colour").click();
  await blue.click();
  await expect(line).toBeFocused();
  await expect(line.locator("span[data-sld-colour]")).toHaveText("garden");
  await tool(page, "Highlight colour").click();
  const yellow = highlight.getByRole("button", { name: "Yellow", exact: true });
  await expect(yellow).toBeFocused();
  await capture(page, "highlight-chooser");
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(result.violations).toEqual([]);
  await page.keyboard.press("Enter");
  await check();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(line.locator("mark")).toHaveCount(0);
  await expect(line.locator("span[data-sld-colour]")).toHaveText("garden");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await check();
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
  await page.reload();
  await check();
  await page.getByRole("button", { name: "Present", exact: true }).click();
  const show = page.getByRole("dialog", { name: "Presentation", exact: true });
  await expect(show.locator("mark span")).toHaveText("garden");
  await expect(show.locator("mark span")).toHaveCSS("color", await css(page, TEXT_COLOURS.Blue));
  await expect(show.locator("mark")).toHaveCSS(
    "background-color",
    await css(page, TEXT_COLOURS.Yellow),
  );
  await capture(page, "coloured-words");
});

test("a custom colour and a highlight can each be cleared across mixed text", async ({ page }) => {
  const line = subtitle(page);
  const choose = async (name: string, action: string) => {
    await tool(page, name).click();
    await page
      .getByRole("dialog", { name, exact: true })
      .getByRole("button", { name: action, exact: true })
      .click();
  };
  await choose("Highlight colour", "Silver");
  await tool(page, "Text colour").click();
  const palette = page.getByRole("dialog", { name: "Text colour", exact: true });
  const hex = palette.getByRole("textbox", { name: "Hex colour" });
  const apply = palette.getByRole("button", { name: "Use colour" });
  await hex.fill(TEXT_COLOURS.White.slice(0, 4));
  await expect(apply).toBeDisabled();
  await expect(palette.getByRole("status")).toContainText("six digits");
  await hex.fill("efefef");
  await expect(palette.getByRole("status")).toContainText("Low contrast");
  await hex.fill(custom);
  await capture(page, "custom-ink");
  await hex.press("Enter");
  await expect(line.locator("mark span")).toHaveCSS("color", await css(page, `#${custom}`));
  await page.keyboard.press("ControlOrMeta+a");
  await expect(tool(page, "Text colour")).toHaveAccessibleDescription("Mixed colours");
  await choose("Text colour", "Automatic");
  await expect(line.locator("span[data-sld-colour]")).toHaveCount(0);
  await expect(line.locator("mark")).toHaveText("garden");
  await choose("Highlight colour", "No highlight");
  await expect(line.locator("mark")).toHaveCount(0);
  await expect(line).toHaveText("Lunch in the garden");
});

test("a text box can change its default ink while one word keeps its colour", async ({ page }) => {
  await tool(page, "Text box").click();
  const box = page.getByRole("textbox", { name: "Text in text box" });
  await expect(box).toBeFocused();
  await page.keyboard.type("Three roses");
  await page.keyboard.press("ControlOrMeta+Shift+ArrowLeft");
  await expect(tool(page, "Text colour")).toBeInViewport({ ratio: 1 });
  await tool(page, "Text colour").click();
  await page
    .getByRole("dialog", { name: "Text colour", exact: true })
    .getByRole("button", { name: "Red" })
    .click();
  await expect(box.locator("span[data-sld-colour]")).toHaveText("roses");
  await tool(page, "Box text colour").click();
  await page
    .getByRole("dialog", { name: "Box text colour" })
    .getByRole("button", { name: "Purple" })
    .click();
  await expect(box).toHaveCSS("color", await css(page, EXTRA_ACCENTS[0]));
  await expect(box.locator("span[data-sld-colour]")).toHaveCSS(
    "color",
    await css(page, TEXT_COLOURS.Red),
  );
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
  await page.reload();
  await expect(page.locator(".sld-editing").getByText("roses", { exact: true })).toHaveCSS(
    "color",
    await css(page, TEXT_COLOURS.Red),
  );
});

test("colour at the cursor follows new words and can return to automatic ink", async ({ page }) => {
  await page.keyboard.press("End");
  await tool(page, "Text colour").click();
  await page
    .getByRole("dialog", { name: "Text colour", exact: true })
    .getByRole("button", { name: "Teal", exact: true })
    .click();
  await page.keyboard.type(" today");
  await expect(subtitle(page).locator("span[data-sld-colour]")).toHaveText("today");
  await tool(page, "Text colour").click();
  await page.getByRole("button", { name: "Automatic", exact: true }).click();
  await page.keyboard.type(" at noon");
  await expect(subtitle(page)).toHaveText("Lunch in the garden today at noon");
  await expect(subtitle(page).locator("span[data-sld-colour]")).toHaveText("today");
});

test.describe("touch formatting", () => {
  test.use({ hasTouch: true });
  test("a tap highlights the selected word and leaves the rest of the line alone", async ({
    page,
  }) => {
    if (page.viewportSize()?.width === 375) await page.setViewportSize({ width: 375, height: 667 });
    await tool(page, "Highlight colour").tap();
    const panel = page.getByRole("dialog", { name: "Highlight colour", exact: true });
    await expect(panel).toBeInViewport({ ratio: 1 });
    await capture(page, "touch-highlight");
    await panel.getByRole("button", { name: "Purple", exact: true }).tap();
    await expect(subtitle(page).locator("mark")).toHaveText("garden");
    await expect(subtitle(page).locator("mark")).toHaveCSS(
      "color",
      await css(page, TEXT_COLOURS.White),
    );
    await expect(subtitle(page)).toHaveText("Lunch in the garden");
    await expect(page.locator("html")).toHaveJSProperty("scrollWidth", page.viewportSize()?.width);
    await tool(page, "Highlight colour").tap();
    await expect(panel.getByRole("button", { name: "Purple", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await panel.getByRole("button", { name: "No highlight", exact: true }).tap();
    await expect(subtitle(page).locator("mark")).toHaveCount(0);
    await expect(subtitle(page)).toHaveText("Lunch in the garden");
  });
});

test("formatting follows the current field and respects plain titles", async ({ page }) => {
  const title = page.getByRole("textbox", { name: "Slide title", exact: true });
  await title.click();
  await page.keyboard.press("ControlOrMeta+a");
  await expect(tool(page, "Text colour")).toBeDisabled();
  await expect(tool(page, "Highlight colour")).toBeDisabled();
  await page.keyboard.press("Enter");
  await expect(subtitle(page)).toBeFocused();
  await expect(tool(page, "Text colour")).toBeEnabled();
  await expect(tool(page, "Highlight colour")).toBeEnabled();
});
