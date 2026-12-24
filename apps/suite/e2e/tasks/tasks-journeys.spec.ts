// AUTHORED-BY Claude Opus 5.6
// Faults people met in everyday use of Tasks. Each test failed before its fix.
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

test.use({ locale: "en-GB", timezoneId: "Europe/London" });
const wide = (page: Page) => (page.viewportSize()?.width ?? 0) >= 1024;
const row = (page: Page, title: string) =>
  page
    .locator("main [data-tsk-row]")
    .filter({ has: page.getByRole("link", { name: title, exact: true }) });
const toast = (page: Page, text: string) =>
  page.locator("[data-sonner-toast]").filter({ hasText: text });
async function add(page: Page, ...titles: string[]) {
  await page.keyboard.press("q");
  const input = page.getByRole("textbox", { name: "Task title", exact: true });
  for (const title of titles) {
    await input.fill(title);
    await input.press("Enter");
    await expect(input).toHaveValue("");
  }
  await input.press("Escape");
}
async function sidebar(page: Page) {
  if (wide(page)) return page.getByRole("navigation", { name: "Tasks", exact: true });
  const drawer = page.getByRole("dialog", { name: "Tasks navigation", exact: true });
  if (!(await drawer.isVisible())) {
    await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
    await expect(drawer).toHaveAttribute("data-state", "open");
  }
  return drawer.getByRole("navigation", { name: "Tasks", exact: true });
}
async function newProject(page: Page, name: string) {
  const nav = await sidebar(page);
  await nav.getByRole("button", { name: "New project", exact: true }).click();
  await nav.getByLabel("New project name", { exact: true }).fill(name);
  await nav.getByLabel("New project name", { exact: true }).press("Enter");
}

test.describe("signed in", () => {
  test.beforeEach(async ({ page }) => {
    await seedDemoSession(page);
    await page.goto("/tasks/inbox");
    await expect(page.getByRole("heading", { name: "Your Inbox is empty" })).toBeVisible();
  });

  // Tab used to indent the task and keep focus, so the keyboard could not get past the list.
  test("Tab leaves a task, and Ctrl+] and Ctrl+[ nest it and bring it out", async ({ page }) => {
    await add(page, "Paint the shed", "Buy brushes");
    await row(page, "Buy brushes").focus();
    await page.keyboard.press("Control+BracketRight");
    await expect(row(page, "Buy brushes")).toHaveAttribute("aria-level", "2");
    await expect(row(page, "Buy brushes")).toBeFocused();
    await page.keyboard.press("Control+BracketLeft");
    await expect(row(page, "Buy brushes")).toHaveAttribute("aria-level", "1");
    for (let press = 0; press < 6; press++) await page.keyboard.press("Tab");
    expect(await page.evaluate(() => !document.activeElement?.closest("[data-tsk-row]"))).toBe(
      true,
    );
    await expect(row(page, "Buy brushes")).toHaveAttribute("aria-level", "1");
  });

  // Priority and lateness were only a colour, and a row was read as the names of its buttons.
  test("a row says its date, that it is late, and its priority, in words as well as colour", async ({
    page,
  }) => {
    await add(page, "Return the ladder 2 days ago p1", "Pay the milkman tomorrow p2");
    const late = row(page, "Return the ladder");
    await expect(late).toHaveAccessibleName(/^Return the ladder, .*, overdue, priority 1$/);
    await expect(late.getByText("P1", { exact: true })).toBeVisible();
    await expect(late.locator(".tsk-due svg")).toBeVisible();
    const next = row(page, "Pay the milkman");
    await expect(next).toHaveAccessibleName("Pay the milkman, Tomorrow, priority 2");
    await expect(next.getByText("P2", { exact: true })).toBeVisible();
  });

  // The details of a deleted task stayed open, and edits to them went nowhere.
  test("deleting the open task closes its details, and Undo brings the task back", async ({
    page,
  }) => {
    await add(page, "Sort the shed");
    await page.getByRole("link", { name: "Sort the shed", exact: true }).click();
    const detail = page.locator(".tsk-detail");
    await expect(detail).toBeVisible();
    await detail.getByRole("button", { name: "Task actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
    await expect(detail).toHaveCount(0);
    await expect(page).not.toHaveURL(/task=/);
    await toast(page, "Deleted").getByRole("button", { name: "Undo" }).click();
    await expect(row(page, "Sort the shed")).toBeVisible();
  });

  test("the filter says how many tasks it found", async ({ page }) => {
    await add(page, "Mend gate", "Oil gate", "Sweep yard");
    if (wide(page)) await page.keyboard.press("f");
    else
      await page
        .getByRole("button", { name: /^Filter/ })
        .first()
        .click();
    const count = page.locator(".tsk-view-search-count");
    await page.keyboard.type("gate");
    await expect(count).toHaveText("2 tasks");
    await page.keyboard.type(" m");
    await expect(row(page, "Sweep yard")).toHaveCount(0);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      "no sideways scroll",
    ).toBe(true);
  });

  // The page was rebuilt under its final address once saved, taking what had been typed with it.
  test("a new project can be typed into at once, and keeps the words when it is saved", async ({
    page,
  }) => {
    await newProject(page, "Garden");
    await expect(page.getByRole("heading", { level: 1, name: "Garden" })).toBeVisible();
    if (!wide(page)) await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Add task", exact: true }).last().click();
    const input = page.getByRole("textbox", { name: "Task title", exact: true });
    await input.pressSequentially("Order topsoil and bark chippings", { delay: 40 });
    await page.waitForTimeout(1500);
    await expect(input).toHaveValue("Order topsoil and bark chippings");
    await input.press("Enter");
    await expect(row(page, "Order topsoil and bark chippings")).toBeVisible();
    // The address is the project's own by now, so it can be reloaded.
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Garden" })).toBeVisible();
    await expect(row(page, "Order topsoil and bark chippings")).toBeVisible();
  });

  // Dropping a task on the wrong project had no way back.
  test("a task dragged to another project can be put back where it was", async ({ page }) => {
    test.skip(!wide(page), "Dragging with a mouse to the sidebar");
    await newProject(page, "House");
    await expect(page.getByRole("heading", { level: 1, name: "House" })).toBeVisible();
    await page.goto("/tasks/inbox");
    await add(page, "First thing", "Fix the tap", "Last thing");
    const before = await page.locator("main .tsk-task-title").allTextContents();
    await row(page, "Fix the tap").hover();
    await row(page, "Fix the tap").locator(".tsk-drag-handle").hover();
    await page.mouse.down();
    const target = (await sidebar(page)).getByRole("link", { name: /House/ });
    for (let step = 0; step < 4; step++) await target.hover({ force: true });
    await page.mouse.up();
    await expect(toast(page, "Moved to House")).toBeVisible();
    await expect(row(page, "Fix the tap")).toHaveCount(0);
    await toast(page, "Moved to House").getByRole("button", { name: "Undo" }).click();
    await expect(page.locator("main .tsk-task-title")).toHaveText(before);
    await page.reload();
    await expect(page.locator("main .tsk-task-title")).toHaveText(before);
  });

  test("a move from the task's menu or its details can be undone too", async ({ page }) => {
    await newProject(page, "House");
    await expect(page.getByRole("heading", { level: 1, name: "House" })).toBeVisible();
    await page.goto("/tasks/inbox");
    await add(page, "Fix the tap");
    await page.getByRole("button", { name: "Actions for 'Fix the tap'" }).click();
    const move = page.getByRole("menuitem", { name: "Move to project…", exact: true });
    await move.press("ArrowRight");
    await page.getByRole("menuitemradio", { name: "House", exact: true }).click();
    await expect(row(page, "Fix the tap")).toHaveCount(0);
    await toast(page, "Moved to House").getByRole("button", { name: "Undo" }).click();
    await expect(row(page, "Fix the tap")).toBeVisible();
  });
});

// Signed out, Tasks showed an endless loading page.
test("someone signed out is asked to sign in", async ({ page }) => {
  await page.goto("/tasks/inbox");
  await expect(page.getByRole("link", { name: "Sign in" }).first()).toBeVisible();
});
