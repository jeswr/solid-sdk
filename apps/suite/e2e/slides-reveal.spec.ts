// AUTHORED-BY Claude Opus 5.6
/** Presenting a slide one click at a time. */
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";

/** Text with what a slide keeps about itself, as an exported presentation has it. */
const written = (slide: object, title: string, body: string) =>
  `<!-- solid-slides ${encodeURIComponent(JSON.stringify({ slide }))} -->\n# ${title}\n\n${body}\n\n???\n`;
const PLAN = [
  written(
    {
      layout: "title-and-body",
      pointByPoint: true,
      objects: [
        {
          id: "sign",
          x: 600,
          y: 380,
          width: 260,
          height: 90,
          text: "Bring a lamp",
          entrance: "rise",
          entranceClick: 2,
        },
      ],
    },
    "Lantern walk",
    "- Meet at six\n- Walk to the lake",
  ),
  written({ layout: "title-and-body" }, "Thank you", "See you there"),
].join("\n---\n");
const show = (page: Page) => page.getByRole("dialog", { name: "Presentation", exact: true });

test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
  await page.goto("/slides");
  await page.getByRole("button", { name: "Import", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Import a presentation" });
  await dialog.getByLabel("Or paste Markdown", { exact: true }).fill(PLAN);
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByLabel("Presentation name", { exact: true })).toBeVisible();
});

test("points and objects come one press at a time, and leave the same way", async ({ page }) => {
  await page.getByRole("button", { name: "Present", exact: true }).click();
  const slide = show(page).locator(".sld-present-slide");
  const [first, second, sign] = ["Meet at six", "Walk to the lake", "Bring a lamp"].map((text) =>
    slide.getByText(text, { exact: true }),
  ) as [ReturnType<Page["locator"]>, ReturnType<Page["locator"]>, ReturnType<Page["locator"]>];
  await expect(slide.getByRole("heading", { name: "Lantern walk" })).toBeVisible();
  await expect(first).toBeHidden();
  await expect(sign).toBeHidden();
  const room = await first.boundingBox();
  await page.keyboard.press("ArrowRight");
  await expect(first).toBeVisible();
  await expect(second).toBeHidden();
  expect((await first.boundingBox())?.y).toBeCloseTo(room?.y ?? -1, 0);
  // An object set for the second click comes with the second point.
  await page.keyboard.press("Space");
  await expect(second).toBeVisible();
  await expect(sign).toBeVisible();
  await expect(show(page).getByRole("status")).toHaveText("Slide 1 of 2. Step 2 of 2");
  await page.keyboard.press("ArrowRight");
  await expect(slide.getByRole("heading", { name: "Thank you" })).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await expect(sign).toBeVisible();
  await expect(slide.locator("[data-enter]")).toHaveCount(0);
  await show(page).getByRole("button", { name: "Hide the last thing shown", exact: true }).click();
  await expect(sign).toBeHidden();
  await expect(first).toBeVisible();
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(result.violations).toEqual([]);
});

test("presenter view shows what the audience sees, and moves it on", async ({ page, context }) => {
  const opened = context.waitForEvent("page");
  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: "Presenter view", exact: true }).click();
  const view = await opened;
  const current = view.getByRole("region", { name: "Current slide" });
  await expect(current.getByRole("heading", { name: "Lantern walk" })).toBeVisible();
  await expect(current.getByText("Meet at six")).toBeHidden();
  await view.getByRole("button", { name: "Next", exact: true }).click();
  await expect(current.getByText("Meet at six")).toBeVisible();
  await expect(show(page).getByText("Meet at six")).toBeVisible();
  await expect(show(page).getByText("Walk to the lake")).toBeHidden();
  await expect(view.getByText("Slide 1 of 2. Step 1 of 2", { exact: true })).toHaveCount(1);
});

test("what comes in moves, but not for people who want less motion", async ({ page }) => {
  const moving = () =>
    show(page)
      .locator('.sld-present-slide [data-enter="rise"]')
      .evaluate((object) => getComputedStyle(object).animationName);
  const present = page.getByRole("button", { name: "Present", exact: true });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await present.click();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  expect(await moving()).toBe("sld-fade, sld-move");
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await moving()).toBe("none");
  await expect(show(page).getByText("Bring a lamp")).toBeVisible();
});
