// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";
import { capture } from "./slides-capture";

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

test("a reply waits while comments are closed and the editor checks before leaving it behind", async ({
  page,
}) => {
  await choose(page, "Comment on this slide");
  await comment(page, "Which season?");
  const thread = panel(page).getByRole("article");
  await thread.getByRole("button", { name: "Reply to thread" }).click();
  const answer = thread.getByRole("textbox", { name: "Reply" });
  await answer.fill("Early autumn");
  await panel(page).getByRole("button", { name: "Close comments" }).click();
  await expect(panel(page)).toBeHidden();
  const confirm = page.waitForEvent("dialog");
  const click = page.getByRole("button", { name: "All presentations", exact: true }).click();
  const warning = await confirm;
  expect(warning.type()).toBe("confirm");
  await warning.dismiss();
  await click;
  await choose(page, /^Show comments/);
  await expect(answer).toBeFocused();
  await expect(answer).toHaveValue("Early autumn");
  await page.keyboard.press("Escape");
  await expect(panel(page)).toBeHidden();
  await choose(page, /^Show comments/);
  await expect(answer).toHaveValue("Early autumn");
  await answer.press("ControlOrMeta+Enter");
  await expect(thread.getByText("Early autumn")).toBeVisible();
  await page.getByRole("button", { name: "All presentations", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Presentations", exact: true })).toBeVisible();
});

test("a saved reply can be reviewed without posting or discarding newer words", async ({
  page,
  context,
}) => {
  await choose(page, "Comment on this slide");
  await comment(page, "When should we open?");
  const thread = panel(page).getByRole("article");
  await thread.getByRole("button", { name: "Reply to thread" }).click();
  const reply = thread.getByRole("textbox", { name: "Reply" });
  await reply.fill("At nine");
  const other = await context.newPage();
  await other.goto(page.url());
  await choose(other, /^Show comments/);
  const review = panel(other).getByRole("textbox", { name: "Saved reply" });
  await expect(review).toHaveValue("At nine");
  await expect(review).toHaveAttribute("readonly", "");
  await expect(panel(other).getByRole("article").getByText("At nine")).toHaveCount(0);
  await capture(other, "saved-reply");
  const result = await new AxeBuilder({ page: other })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(result.violations).toEqual([]);
  await page.bringToFront();
  await reply.fill("At ten");
  await panel(page).getByRole("button", { name: "Close comments" }).click();
  await other.bringToFront();
  await panel(other).getByRole("button", { name: "Discard draft" }).click();
  await capture(other, "discard-reply");
  await panel(other).getByRole("button", { name: "Discard permanently" }).click();
  await expect(review).toHaveValue("At ten");
  await expect(panel(other).getByRole("status")).toContainText("changed in another tab");
  await page.close();
  await other.reload();
  await choose(other, /^Show comments/);
  await expect(review).toHaveValue("At ten");
  await panel(other).getByRole("button", { name: "Discard draft" }).click();
  await panel(other).getByRole("button", { name: "Discard permanently" }).click();
  await expect(review).toHaveCount(0);
  await expect(panel(other).getByRole("heading", { name: "Comments" })).toBeFocused();
});
test("comments keep the original reply and the latest saved words during simultaneous edits", async ({
  page,
  context,
}) => {
  await choose(page, "Comment on this slide");
  await comment(page, "When should we start?");
  await page
    .locator(".sld-comments")
    .getByRole("button", { name: "Comment on slide 1", exact: true })
    .click();
  await comment(page, "Can we add a map?");
  const first = panel(page).getByRole("article").filter({ hasText: "When should we start?" });
  const second = panel(page).getByRole("article").filter({ hasText: "Can we add a map?" });
  await first.getByRole("button", { name: "Reply to thread" }).click();
  const reply = first.getByRole("textbox", { name: "Reply" });
  await reply.fill("Before noon");
  await second.getByRole("button", { name: "Reply to thread" }).click();
  await expect(reply).toHaveValue("Before noon");
  await expect(reply).toBeFocused();
  await expect(panel(page).getByRole("alert")).toContainText("Finish or cancel");
  await capture(page, "reply-draft");
  await reply.press("ControlOrMeta+Enter");
  await expect(first.getByText("Before noon")).toBeVisible();
  await expect(second.getByRole("textbox")).toHaveCount(0);
  const edit = async (where: Page) => {
    const thread = panel(where).getByRole("article").filter({ hasText: "Before noon" });
    await thread.getByRole("button", { name: "Comment options" }).first().click();
    await where.getByRole("menuitem", { name: "Edit", exact: true }).click();
    return thread.getByRole("textbox", { name: "Edit comment" });
  };
  const own = await edit(page);
  await own.fill("How about Friday?");
  const other = await context.newPage();
  await other.goto(page.url());
  await choose(other, /^Show comments/);
  const remote = await edit(other);
  await remote.fill("How about Thursday?");
  await remote.press("ControlOrMeta+Enter");
  await expect(panel(other).getByText("How about Thursday?")).toBeVisible();
  await page.bringToFront();
  await expect(panel(page).getByRole("alert")).toContainText("Copy your changes");
  await expect(own).toHaveValue("How about Friday?");
  await expect(panel(page).getByRole("button", { name: "Save", exact: true })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await capture(page, "comment-changed");
  await panel(page).getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(panel(page).getByText("How about Thursday?")).toBeVisible();
});
