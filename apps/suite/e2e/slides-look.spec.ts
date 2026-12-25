// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { ACCENTS, PALETTES } from "@jeswr/solid-slides";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";

const strip = (page: Page) => page.getByRole("navigation", { name: "Slides", exact: true });
const saved = (page: Page) =>
  expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
/** The colours and typeface of the slide being edited, or presented. */
const look = (page: Page, within = ".sld-stage") =>
  page.locator(`${within} .sld-slide`).evaluate((slide) => {
    const style = getComputedStyle(slide);
    return {
      paper: style.getPropertyValue("--sld-paper"),
      accent: style.getPropertyValue("--sld-accent"),
      heading: (slide as HTMLElement).dataset.heading,
    };
  });

const { ocean } = PALETTES;
/** Bright enough to be used as it is on a dark theme. */
const own = PALETTES.contrast.accent;

test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
  await page.goto("/slides");
  await page.getByRole("button", { name: "A greener neighbourhood", exact: true }).click();
  await strip(page)
    .getByRole("button", { name: /^Slide 2:/ })
    .click();
});

test("a theme, fonts and an accent are chosen, undone, kept, and shown when presenting", async ({
  page,
}) => {
  const theme = page.getByRole("button", { name: "Theme", exact: true });
  await theme.click();
  await page.getByRole("button", { name: "Ocean", exact: true }).click();
  await expect.poll(() => look(page)).toMatchObject({ paper: ocean.paper, accent: ocean.accent });
  await page.getByRole("button", { name: "Technical", exact: true }).click();
  await expect.poll(() => look(page)).toMatchObject({ heading: "mono" });
  await page.getByRole("button", { name: "Orange", exact: true }).click();
  // The orange chosen can't be read on this dark paper, so a lighter one is used.
  const orange = (await look(page)).accent;
  expect(orange).not.toBe(ACCENTS.find(([name]) => name === "Orange")?.[1]);
  expect(orange).not.toBe(ocean.accent);
  const checked = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(checked.violations).toEqual([]);
  await page.getByLabel("Your own colour", { exact: true }).fill(own);
  await expect.poll(() => look(page)).toMatchObject({ accent: own });
  await page.keyboard.press("Escape");
  const undo = page.getByRole("button", { name: /^Undo/ });
  await saved(page);
  await page.reload();
  await strip(page)
    .getByRole("button", { name: /^Slide 2:/ })
    .click();
  await expect.poll(() => look(page)).toEqual({ paper: ocean.paper, accent: own, heading: "mono" });
  await theme.click();
  await page.getByRole("button", { name: "From theme", exact: true }).click();
  await expect.poll(() => look(page)).toMatchObject({ accent: ocean.accent });
  await page.keyboard.press("Escape");
  await undo.click();
  await expect.poll(() => look(page)).toMatchObject({ accent: own });
  await page.getByRole("button", { name: "Present", exact: true }).click();
  await expect
    .poll(() => look(page, ".sld-present"))
    .toEqual({ paper: ocean.paper, accent: own, heading: "mono" });
});
test("slides move the way the presentation says, and at once for people who want less motion", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Theme", exact: true }).click();
  await page.getByRole("radio", { name: "Slide across", exact: true }).check();
  await page.keyboard.press("Escape");
  const present = page.getByRole("button", { name: "Present", exact: true });
  const shown = page.locator(".sld-present-slide");
  const moving = shown.locator("[data-turn]");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await present.click();
  await expect(shown.locator(".sld-slide")).toHaveCount(1);
  await page.keyboard.press("ArrowRight");
  // Both slides are there while one gives way to the other, and only the new one can be read.
  await expect(moving).toHaveAttribute("data-turn", "slide");
  await expect(shown.locator(".sld-slide")).toHaveCount(1);
  await expect(moving).toHaveCount(0);
  await expect(shown.getByRole("heading")).toHaveText("How to join in");
  await page.keyboard.press("ArrowLeft");
  await expect(moving).toHaveAttribute("data-back", "true");
  await page.keyboard.press("Escape");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await present.click();
  await page.keyboard.press("ArrowRight");
  await expect(shown.locator(".sld-turned")).toHaveCount(0);
  await expect(shown.getByRole("heading")).toHaveText("How to join in");
});
