// AUTHORED-BY GPT-6.3 Astra

import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";
import { capture } from "./slides-capture";

const objects = [
  {
    id: "seed",
    x: 80,
    y: 230,
    width: 180,
    height: 112,
    shape: "rounded",
    fill: "soft",
    text: "Plant",
    textSize: 28,
  },
  {
    id: "water",
    x: 382,
    y: 232,
    width: 180,
    height: 112,
    shape: "rounded",
    fill: "soft",
    text: "Water",
    textSize: 28,
  },
  {
    id: "pick",
    x: 690,
    y: 230,
    width: 180,
    height: 112,
    shape: "rounded",
    fill: "soft",
    text: "Harvest",
    textSize: 28,
    entrance: "fade",
    entranceClick: 9,
  },
];
const stage = (page: Page) => page.locator(".sld-editing");
const button = (page: Page, id: string) => stage(page).locator(`[data-object="${id}"]`);
const chosen = (page: Page) => stage(page).locator(".sld-object-hit[data-chosen]");
const frame = (page: Page) => stage(page).locator(".sld-select");
const tool = (page: Page, name: string) =>
  page.getByRole("toolbar", { name: "Editing" }).getByRole("button", { name, exact: true });
const both = async (page: Page) => {
  await button(page, "seed").click();
  await button(page, "water").click({ modifiers: ["Shift"] });
  await expect(chosen(page)).toHaveCount(2);
};
async function box(locator: Locator) {
  const rect = await locator.boundingBox();
  if (!rect) throw new Error("Missing object");
  return rect;
}
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
  await page.goto("/slides");
  await page.getByRole("button", { name: "Import", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Import a presentation" });
  const metadata = encodeURIComponent(
    JSON.stringify({ slide: { layout: "title-and-body", objects } }),
  );
  await dialog
    .getByLabel("Or paste Markdown", { exact: true })
    .fill(
      `<!-- solid-slides ${metadata} -->\n# From seed to harvest\n\nA summer in the garden\n\n???\n`,
    );
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  await expect(button(page, "seed")).toBeVisible();
});
test("a group has one frame, scales together and can be entered and left", async ({ page }) => {
  const seed = button(page, "seed");
  const water = button(page, "water");
  await both(page);
  await expect(frame(page)).toHaveCount(2);
  await tool(page, "Arrange").click();
  await capture(page, "arrange");
  await page.getByRole("menuitem", { name: /^Group\b/ }).click();
  await expect(frame(page)).toHaveCount(1);
  await expect(seed).toHaveAccessibleName(/Group 1, item 1 of 2/);
  await expect(water).toHaveAccessibleName(/Group 1, item 2 of 2/);
  await expect(seed).toBeFocused();
  await capture(page, "group");
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(result.violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const first = await box(seed);
  const second = await box(water);
  const handle = await box(frame(page).locator('[data-grip="se"]'));
  const from = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + first.width * 0.5, from.y + first.height * 0.5, { steps: 8 });
  await page.mouse.up();
  expect((await box(seed)).width).toBeGreaterThan(first.width * 1.1);
  expect((await box(water)).width).toBeGreaterThan(second.width * 1.1);
  await page.keyboard.press("ControlOrMeta+z");
  expect((await box(seed)).width).toBeCloseTo(first.width, 0);
  expect((await box(water)).width).toBeCloseTo(second.width, 0);
  await water.dblclick();
  await expect(chosen(page)).toHaveCount(1);
  await expect(water).toBeFocused();
  await expect(tool(page, "Leave group")).toBeVisible();
  await capture(page, "member");
  await page.keyboard.press("ArrowRight");
  expect((await box(water)).x).toBeGreaterThan(second.x);
  expect((await box(seed)).x).toBeCloseTo(first.x, 0);
  await page.keyboard.press("Escape");
  await expect(chosen(page)).toHaveCount(2);
  await page.keyboard.press("ArrowDown");
  expect((await box(seed)).y).toBeGreaterThan(first.y);
  expect((await box(water)).y).toBeGreaterThan(second.y);
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.reload();
  await water.click();
  await expect(chosen(page)).toHaveCount(2);
  await expect(frame(page)).toHaveCount(1);
});
test("shortcuts, the context menu and undo each act on the whole group", async ({ page }) => {
  await both(page);
  await page.keyboard.press("ControlOrMeta+g");
  await expect(frame(page)).toHaveCount(1);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(frame(page)).toHaveCount(2);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(frame(page)).toHaveCount(1);
  await button(page, "water").click({ button: "right" });
  await capture(page, "object-menu");
  await page.getByRole("menuitem", { name: /^Ungroup\b/ }).click();
  await expect(frame(page)).toHaveCount(2);
  await button(page, "seed").click({ button: "right" });
  await page.getByRole("menuitem", { name: /^Group\b/ }).click();
  await expect(frame(page)).toHaveCount(1);
  await button(page, "water").press("Meta+Shift+g");
  await expect(frame(page)).toHaveCount(2);
  await page.keyboard.press("Meta+g");
  await expect(frame(page)).toHaveCount(1);
  await page.keyboard.press("ControlOrMeta+Shift+g");
  await expect(frame(page)).toHaveCount(2);
});
test("a copied group and a duplicate each select independently", async ({ page }) => {
  await both(page);
  await tool(page, "Group").click();
  await expect(button(page, "seed")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+c");
  await page.keyboard.press("ControlOrMeta+v");
  await expect(chosen(page)).toHaveCount(2);
  await expect(chosen(page).first()).toHaveAccessibleName(/Group 2, item 1/);
  await page.keyboard.press("ControlOrMeta+d");
  await expect(chosen(page).first()).toHaveAccessibleName(/Group 3, item 1/);
  await expect(frame(page)).toHaveCount(1);
  await page.keyboard.press("Delete");
  await expect(stage(page).locator(".sld-object-hit")).toHaveCount(5);
  await button(page, "water").focus();
  await expect(chosen(page)).toHaveCount(2);
  await page.keyboard.press("Enter");
  await expect(chosen(page)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(chosen(page)).toHaveCount(2);
});
async function throughPowerPoint(page: Page, warning?: string) {
  await expect(page.locator('.sld-save[data-state="saved"]')).toBeVisible();
  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: "Download" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "PowerPoint (.pptx)" }).click();
  const buffer = await readFile(await (await download).path());
  if (warning) {
    await expect(page.getByText(warning, { exact: true })).toBeVisible();
    await capture(page, "powerpoint-notice");
  }
  await page.goto("/slides");
  await page.getByRole("button", { name: "Import", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Import a presentation" });
  await dialog.getByLabel("Choose a file", { exact: true }).setInputFiles({
    name: "Garden.pptx",
    mimeType: "",
    buffer,
  });
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
}
test("PowerPoint keeps a group with its entrance alongside the slide’s text steps", async ({
  page,
}) => {
  await both(page);
  await tool(page, "Group").click();
  await tool(page, "Animate").click();
  const animate = page.getByRole("dialog", { name: "Animate" });
  await animate.getByRole("checkbox", { name: "Show the text one point at a time" }).click();
  await animate.getByRole("radio", { name: "Grow" }).click();
  await expect(animate.getByLabel("When")).toHaveValue("3");
  await page.keyboard.press("Escape");
  await throughPowerPoint(page);
  await stage(page)
    .getByRole("button", { name: /Water, Group 1/ })
    .click();
  await expect(frame(page)).toHaveCount(1);
  await expect(chosen(page)).toHaveCount(2);
  await tool(page, "Animate").click();
  await expect(animate.getByRole("radio", { name: "Grow" })).toBeChecked();
  await expect(animate.getByRole("checkbox")).toBeChecked();
  await expect(animate.getByLabel("When")).toHaveValue("3");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Present", exact: true }).click();
  const slide = page
    .getByRole("dialog", { name: "Presentation", exact: true })
    .locator(".sld-present-slide");
  const point = slide.getByText("A summer in the garden", { exact: true });
  await expect(point).toBeHidden();
  await page.keyboard.press("ArrowRight");
  await expect(point).toBeVisible();
  await expect(slide.getByText("Harvest", { exact: true })).toBeHidden();
  await page.keyboard.press("ArrowRight");
  await expect(slide.getByText("Harvest", { exact: true })).toBeVisible();
  await expect(slide.getByText("Plant", { exact: true })).toBeHidden();
  await page.keyboard.press("ArrowRight");
  await expect(slide.getByText("Plant", { exact: true })).toBeVisible();
  await expect(slide.getByText("Water", { exact: true })).toBeVisible();
});
test("a grouped table keeps its columns and separate entrance through PowerPoint", async ({
  page,
}) => {
  await both(page);
  await page.keyboard.press("Delete");
  await stage(page).focus();
  await stage(page).evaluate((slide) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", "Name\tMonday\tFriday\r\nAlice\t\t90\r\nBob\t90\t");
    slide.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
  });
  const table = stage(page).getByRole("button", { name: /Table: Name Monday Friday/ });
  await expect(table).toBeFocused();
  for (let step = 0; step < 12; step++) await page.keyboard.press("ArrowLeft");
  for (let step = 0; step < 6; step++) await page.keyboard.press("ArrowDown");
  await tool(page, "Animate").click();
  const animate = page.getByRole("dialog", { name: "Animate" });
  await animate.getByRole("radio", { name: "Grow" }).click();
  await expect(animate.getByLabel("When")).toHaveValue("2");
  await page.keyboard.press("Escape");
  await table.click();
  await button(page, "pick").click({ modifiers: ["Shift"] });
  await tool(page, "Group").click();
  await expect(table).toHaveAccessibleName(/Group 1/);
  await throughPowerPoint(
    page,
    "PowerPoint shows some tables as text in columns. PowerPoint separates grouped objects with different entrances.",
  );
  await expect(table).toHaveAccessibleName(/Group 1/);
  await table.click();
  await expect(chosen(page)).toHaveCount(2);
  await expect(frame(page)).toHaveCount(1);
  const cells = stage(page).getByRole("table");
  await expect(cells.getByRole("columnheader")).toHaveText(["Name", "Monday", "Friday"]);
  await expect(cells.getByRole("cell")).toHaveText(["Alice", "", "90", "Bob", "90", ""]);
  await capture(page, "powerpoint-table");
  await page.getByRole("button", { name: "Present", exact: true }).click();
  const slide = page
    .getByRole("dialog", { name: "Presentation", exact: true })
    .locator(".sld-present-slide");
  await expect(slide.getByText("Harvest", { exact: true })).toBeHidden();
  await page.keyboard.press("ArrowRight");
  await expect(slide.getByText("Harvest", { exact: true })).toBeVisible();
  await expect(slide.getByRole("table")).toBeHidden();
  await page.keyboard.press("ArrowRight");
  await expect(slide.getByRole("table")).toBeVisible();
});
test("each press reaches an occupied click in both windows of a sparse presentation", async ({
  page,
  context,
}) => {
  // The only entrance in the file is on click 9. Present it without changing its timing.
  const opened = context.waitForEvent("page");
  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: "Presenter view", exact: true }).click();
  const speaker = await opened;
  const show = page.getByRole("dialog", { name: "Presentation", exact: true });
  const current = speaker.getByRole("region", { name: "Current slide" });
  const audience = show.locator(".sld-present-slide").getByText("Harvest", { exact: true });
  const preview = current.getByText("Harvest", { exact: true });
  await expect(current.getByText("Water", { exact: true })).toBeVisible();
  await expect(preview).toBeHidden();
  await expect(audience).toBeHidden();
  await speaker.getByRole("button", { name: "Next", exact: true }).click();
  await expect(preview).toBeVisible();
  await expect(audience).toBeVisible();
  await expect(show.getByRole("status")).toHaveText("Slide 1 of 1. Step 1 of 1");
  await expect(speaker.getByRole("main").getByRole("status")).toHaveText(
    "Slide 1 of 1. Step 1 of 1",
  );
  await capture(speaker, "presenter");
  await speaker.getByRole("button", { name: "Previous", exact: true }).click();
  await expect(preview).toBeHidden();
  await expect(audience).toBeHidden();
  await show.getByRole("button", { name: "Show the next thing" }).click();
  await expect(audience).toBeVisible();
  await expect(preview).toBeVisible();
});
test("keyboard selection reaches objects on both sides of the slide text", async ({ page }) => {
  const seed = button(page, "seed");
  const water = button(page, "water");
  await seed.press("ControlOrMeta+Shift+ArrowDown");
  await tool(page, "Choose several objects").press("Enter");
  await expect(seed).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(water).toBeFocused();
  await page.keyboard.press("Space");
  await expect(chosen(page)).toHaveCount(2);
  await page.keyboard.press("Shift+Tab");
  await expect(seed).toBeFocused();
  await page.keyboard.press("ControlOrMeta+g");
  await expect(frame(page)).toHaveCount(1);
  await expect(water).toHaveAccessibleName(/Group 1, item 2/);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(frame(page)).toHaveCount(2);
});
test("Tab and Space choose several objects and a group shares one entrance", async ({ page }) => {
  await button(page, "seed").focus();
  await tool(page, "Choose several objects").press("Enter");
  await expect(button(page, "seed")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(button(page, "water")).toBeFocused();
  await page.keyboard.press("Space");
  await expect(chosen(page)).toHaveCount(2);
  await page.keyboard.press("ControlOrMeta+g");
  await expect(frame(page)).toHaveCount(1);
  await tool(page, "Animate").click();
  const panel = page.getByRole("dialog", { name: "Animate" });
  await panel.getByRole("radio", { name: "Rise" }).click();
  await expect(panel.getByRole("listitem")).toHaveCount(2);
  await capture(page, "animate");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Present", exact: true }).click();
  const slide = page
    .getByRole("dialog", { name: "Presentation", exact: true })
    .locator(".sld-present-slide");
  await expect(slide.getByText("Plant", { exact: true })).toBeHidden();
  await page.keyboard.press("ArrowRight");
  await expect(slide.getByText("Harvest", { exact: true })).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(slide.getByText("Plant", { exact: true })).toBeVisible();
  await expect(slide.getByText("Water", { exact: true })).toBeVisible();
  await capture(page, "presentation");
});
test.describe("touch", () => {
  test.use({ hasTouch: true });
  test("tapping the final choice clears it and a screen reader can add the next one", async ({
    page,
  }) => {
    await button(page, "seed").tap();
    await tool(page, "Choose several objects").tap();
    await button(page, "seed").tap();
    await expect(chosen(page)).toHaveCount(0);
    await button(page, "seed").tap();
    await tool(page, "Choose several objects").tap();
    await button(page, "water").evaluate((node) => (node as HTMLElement).click());
    await expect(chosen(page)).toHaveCount(2);
  });
  test("taps choose several objects and open one member", async ({ page }) => {
    await button(page, "seed").tap();
    await tool(page, "Choose several objects").tap();
    await button(page, "water").tap();
    await expect(chosen(page)).toHaveCount(2);
    await capture(page, "choose");
    await tool(page, "Group").tap();
    await expect(frame(page)).toHaveCount(1);
    await button(page, "water").tap();
    await expect(chosen(page)).toHaveCount(1);
    await tool(page, "Leave group").tap();
    await expect(chosen(page)).toHaveCount(2);
  });
});
