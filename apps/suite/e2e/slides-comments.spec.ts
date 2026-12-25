// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";

const panel = (page: Page) => page.getByRole("complementary", { name: "Comments" });
const strip = (page: Page) => page.getByRole("navigation", { name: "Slides", exact: true });
async function choose(page: Page, item: string | RegExp) {
  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: item }).click();
}
async function comment(page: Page, text: string) {
  await panel(page).getByRole("textbox", { name: "Add comment" }).fill(text);
  await panel(page).getByRole("button", { name: "Comment", exact: true }).click();
  await expect(panel(page).getByText(text, { exact: true })).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
  await page.goto("/slides");
  await page.getByRole("button", { name: "A greener neighbourhood", exact: true }).click();
  await expect(strip(page)).toBeVisible();
});

test("a conversation about a slide: comment, reply, edit, resolve and reopen", async ({ page }) => {
  await strip(page)
    .getByRole("button", { name: /^Slide 2:/ })
    .click();
  await choose(page, "Comment on this slide");
  await expect(panel(page).getByRole("textbox", { name: "Add comment" })).toBeFocused();
  await comment(page, "Can we show a map here?");
  await expect(strip(page).getByRole("button", { name: /^Slide 2:.*, 1 comment$/ })).toBeVisible();
  const thread = panel(page).getByRole("article");
  await thread.getByRole("button", { name: "Reply to thread" }).click();
  await thread.getByRole("textbox", { name: "Reply" }).fill("Good idea.");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(thread.getByText("Good idea.")).toBeVisible();
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(axe.violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  await thread.getByRole("button", { name: "Comment options" }).first().click();
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
  await thread.getByRole("textbox", { name: "Edit comment" }).fill("Can we show a plan here?");
  await thread.getByRole("button", { name: "Save", exact: true }).click();
  await expect(thread.getByText("Can we show a plan here?")).toBeVisible();

  // It is kept in the pod, and leads back to its slide from anywhere in the presentation.
  await page.reload();
  await strip(page)
    .getByRole("button", { name: /^Slide 1:/ })
    .click();
  await choose(page, "Show comments (1)");
  await thread.getByRole("button", { name: /^Slide 2:/ }).click();
  await expect(strip(page).getByRole("button", { name: /^Slide 2:/ })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await thread.getByRole("button", { name: "Resolve" }).click();
  await expect(thread).toHaveCount(0);
  await expect(strip(page).getByRole("button", { name: /comment/ })).toHaveCount(0);
  await panel(page).getByRole("button", { name: "Resolved", exact: true }).click();
  await thread.getByRole("button", { name: "Comment options" }).first().click();
  await page.getByRole("menuitem", { name: "Reopen" }).click();
  await panel(page).getByRole("button", { name: "Open", exact: true }).click();
  await expect(thread).toHaveCount(1);
});

test("comments follow their slide when it moves, and say so when it is deleted", async ({
  page,
}) => {
  const second = strip(page).getByRole("button", { name: /^Slide 2:/ });
  await second.click();
  await page.keyboard.press("ControlOrMeta+Alt+m");
  await comment(page, "Shorter?");
  await panel(page).getByRole("button", { name: "Close comments" }).click();
  await second.focus();
  await page.keyboard.press("Alt+ArrowUp");
  await expect(strip(page).getByRole("button", { name: /^Slide 1:.*, 1 comment$/ })).toBeVisible();
  await strip(page)
    .getByRole("button", { name: /^Slide 1:/ })
    .focus();
  await page.keyboard.press("Delete");
  await choose(page, /^Show comments/);
  await expect(
    panel(page).getByText("The slides these comments were about have been deleted."),
  ).toBeVisible();
  await expect(panel(page).getByText("Shorter?")).toBeVisible();
});

test("a link to a comment opens on it", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await strip(page)
    .getByRole("button", { name: /^Slide 3:/ })
    .click();
  await choose(page, "Comment on this slide");
  await comment(page, "Look at this one");
  const thread = panel(page).getByRole("article");
  await thread.getByRole("button", { name: "Comment options" }).click();
  await page.getByRole("menuitem", { name: "Copy link" }).click();
  await expect(page.getByText("Link copied")).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  await page.goto("/slides");
  await page.goto(link);
  await expect(thread.getByText("Look at this one")).toBeVisible();
  await expect(strip(page).getByRole("button", { name: /^Slide 3:/ })).toHaveAttribute(
    "aria-current",
    "true",
  );
});

test("keeps what was written when it can't be sent", async ({ page }) => {
  await choose(page, "Comment on this slide");
  await page.context().setOffline(true);
  const box = panel(page).getByRole("textbox", { name: "Add comment" });
  await box.fill("Written on a train");
  await expect(panel(page).getByRole("button", { name: "Comment", exact: true })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await page.context().setOffline(false);
  await comment(page, "Written on a train");
});
