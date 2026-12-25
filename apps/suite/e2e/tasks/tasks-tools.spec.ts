// AUTHORED-BY Claude Opus 5.6
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

// These open the demo with its story, which the default storage state leaves out.
test.use({ storageState: { cookies: [], origins: [] } });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page, { story: true });
});

/** Open the seeded project whose name appears in the sidebar, whatever the width. */
async function openProject(page: Page, name: string) {
  await page.goto("/tasks/today");
  const phone = (page.viewportSize()?.width ?? 0) < 768;
  // The sidebar is a drawer on a tablet too.
  if ((page.viewportSize()?.width ?? 0) < 1024)
    await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
  await page.getByRole("link", { name: new RegExp(`^${name}`) }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  return phone;
}
const fits = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
    .toBeLessThanOrEqual(0);

test("a project's controls sit beside its name and the page never scrolls sideways", async ({
  page,
}) => {
  const phone = await openProject(page, "Harbour Map");
  await fits(page);
  // Nothing takes a row of its own above the heading.
  const heading = await page.getByRole("heading", { level: 1 }).boundingBox();
  const more = page.getByRole("button", { name: "More options", exact: true });
  const button = await more.boundingBox();
  if (!heading || !button) throw new Error("The heading line is not laid out");
  expect(button.y).toBeLessThan(heading.y + heading.height);
  expect(button.y + button.height).toBeGreaterThan(heading.y);
  await expect(page.getByRole("radiogroup", { name: "Project layout" })).toHaveCount(phone ? 0 : 1);

  await more.click();
  await expect(page.getByRole("menuitem", { name: "New from template…" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Share…" })).toHaveCount(phone ? 1 : 0);
  if (phone) {
    await page.getByRole("menuitem", { name: "View as board", exact: true }).click();
  } else {
    await page.keyboard.press("Escape");
    await page.getByRole("radio", { name: "Board", exact: true }).click();
  }
  await expect(page).toHaveURL(/\/board$/);
  await fits(page);

  // The board's rows are chosen from the same line; the choice names itself.
  const rows = page.getByRole("button", { name: /^Rows:/ });
  await rows.click();
  await page.getByRole("menuitemradio", { name: "Assignee", exact: true }).click();
  await expect(rows).toHaveAccessibleName("Rows: Assignee");
  await fits(page);
});

test("the filter opens in the heading line and leaves the name readable", async ({ page }) => {
  await openProject(page, "Harbour Map");
  await page
    .getByRole("button", { name: /^Filter/ })
    .first()
    .click();
  await page.keyboard.type("slides");
  await expect(page.locator("[data-tsk-row]")).toHaveCount(1);
  const heading = await page.getByRole("heading", { level: 1 }).boundingBox();
  expect(heading?.width ?? 0).toBeGreaterThan(100);
  await fits(page);
});

test("labels are chips: typing suggests one, creates one, and Backspace removes the last", async ({
  page,
}) => {
  await openProject(page, "Harbour Map");
  await page.getByRole("link", { name: "Finish the launch slides", exact: true }).click();
  const detail = page.locator(".tsk-detail");
  const labels = detail.getByRole("combobox", { name: "Labels", exact: true });
  await labels.fill("acc");
  await page.getByRole("option", { name: /Accessibility/ }).click();
  await expect(detail.getByRole("button", { name: "Remove Accessibility" })).toBeVisible();
  await labels.fill("Slides");
  await page.getByRole("option", { name: "Create ‘Slides’" }).click();
  await expect(detail.getByRole("button", { name: "Remove Slides" })).toBeVisible();
  await expect(labels).toHaveValue("");
  await labels.press("Backspace");
  await expect(detail.getByRole("button", { name: "Remove Slides" })).toHaveCount(0);
  await expect(detail.getByRole("button", { name: "Remove Accessibility" })).toBeVisible();
  await fits(page);
});

test("a monthly repeat keeps the day that was typed", async ({ page }) => {
  await page.goto("/tasks/inbox");
  await page.getByRole("button", { name: "Add task", exact: true }).first().click();
  const title = page.getByRole("textbox", { name: "Task title", exact: true });
  await title.fill("Pay the studio every month on the 1st");
  await expect(page.locator(".tsk-composer-chips")).toContainText("Repeats every month on the 1st");
  await title.press("Enter");
  await expect(title).toHaveValue("");
  await title.press("Escape");
  await expect(
    page.locator("[data-tsk-row]").getByRole("link", { name: "Pay the studio", exact: true }),
  ).toBeVisible();
});
