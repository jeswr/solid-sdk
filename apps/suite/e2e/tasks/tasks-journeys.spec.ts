// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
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
async function openInbox(page: Page) {
  await page.goto("/tasks/inbox");
  await expect(page.getByRole("heading", { name: "Your Inbox is empty" })).toBeVisible();
}
/** The page asks before closing for as long as a change is on its way. */
const saved = (page: Page) =>
  expect
    .poll(() =>
      page.evaluate(() => window.dispatchEvent(new Event("beforeunload", { cancelable: true }))),
    )
    .toBe(true);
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
    await openInbox(page);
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
    await expect(late.getByText("Priority P1", { exact: true })).toBeVisible();
    await expect(late.locator(".tsk-due svg")).toBeVisible();
    const next = row(page, "Pay the milkman");
    await expect(next).toHaveAccessibleName("Pay the milkman, Tomorrow, priority 2");
    await expect(next.getByText("Priority P2", { exact: true })).toBeVisible();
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
    await expect(input).toHaveValue("");
    // A phone's form covers the list, and stays for the next task.
    await input.press("Escape");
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
    await openInbox(page);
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
    await saved(page);
    await page.reload();
    await expect(page.locator("main .tsk-task-title")).toHaveText(before);
  });

  test("a move from the task's menu or its details can be undone too", async ({ page }) => {
    await newProject(page, "House");
    await expect(page.getByRole("heading", { level: 1, name: "House" })).toBeVisible();
    await openInbox(page);
    await add(page, "Fix the tap");
    await page.getByRole("button", { name: "Actions for 'Fix the tap'" }).click();
    const move = page.getByRole("menuitem", { name: "Move to project…", exact: true });
    await move.press("ArrowRight");
    await page.getByRole("menuitemradio", { name: "House", exact: true }).click();
    await expect(row(page, "Fix the tap")).toHaveCount(0);
    await toast(page, "Moved to House").getByRole("button", { name: "Undo" }).click();
    await expect(row(page, "Fix the tap")).toBeVisible();
  });

  // The date was cut off after the year, and Delete sat in the middle of the menu.
  test("details show the date in short, and Delete ends the menu", async ({ page }) => {
    await add(page, "Pay the milkman tomorrow 5pm");
    await row(page, "Pay the milkman").locator(".tsk-task-title").click();
    await expect(
      page.getByRole("button", { name: "Due date, Tomorrow 17:00", exact: true }),
    ).toHaveText("Tomorrow 17:00");
    await page.goto("/tasks/inbox");
    await page.getByRole("button", { name: "Actions for 'Pay the milkman'" }).click();
    await expect(page.getByRole("menuitem").last()).toHaveText("Delete");
  });

  // Offline, a click on a task left the suite for the browser's "no internet" page.
  test("a task's details open without a connection, and Back closes them", async ({
    page,
    context,
  }) => {
    await add(page, "Fix the tap");
    await expect(row(page, "Fix the tap")).toBeVisible();
    await saved(page);
    await context.setOffline(true);
    await row(page, "Fix the tap").locator(".tsk-task-title").click();
    await expect(page.locator(".tsk-detail")).toBeVisible();
    await expect(page).toHaveURL(/task=/);
    await page.goBack();
    await expect(page.locator(".tsk-detail")).toHaveCount(0);
    await expect(row(page, "Fix the tap")).toBeVisible();
    await context.setOffline(false);
  });

  test("two offline demo tasks sync once on reconnect", async ({ page, context }) => {
    await context.setOffline(true);
    await add(page, "Buy milk", "Buy bread");
    for (const title of ["Buy milk", "Buy bread"])
      await expect(row(page, title)).toContainText("Waiting to sync");
    await context.setOffline(false);
    for (const title of ["Buy milk", "Buy bread"])
      await expect(row(page, title)).not.toContainText("Waiting to sync");
    await saved(page);
    await page.reload();
    for (const title of ["Buy milk", "Buy bread"]) await expect(row(page, title)).toHaveCount(1);
  });

  test("the demo explains blocked offline storage before typing", async ({ page, context }) => {
    await page.addInitScript(() => {
      const { open } = IDBFactory.prototype;
      IDBFactory.prototype.open = function (name, version) {
        if (name.startsWith("solid-offline-outbox:edits-"))
          throw new DOMException("Storage blocked", "SecurityError");
        return open.call(this, name, version);
      };
    });
    await page.reload();
    await expect(page.getByRole("heading", { name: "Your Inbox is empty" })).toBeVisible();
    await context.setOffline(true);
    await page.keyboard.press("q");
    const input = page.getByRole("textbox", { name: "Task title", exact: true });
    const warning = "This device can’t save tasks offline. Reconnect to add a task.";
    await expect(input).toHaveAccessibleDescription(warning);
    await expect(page.locator(".tsk-composer").getByText(warning)).toBeInViewport();
    await input.fill("Order plants");
    await context.setOffline(false);
    await expect(input).toHaveAccessibleDescription("");
    await expect(input).toHaveValue("Order plants");
    await input.press("Enter");
    await expect(input).toHaveValue("");
    await input.press("Escape");
    await expect(row(page, "Order plants")).toHaveCount(1);
  });

  // It said "Tasks resource request failed (0)."
  test("a task that can't be saved stays typed, says why, and saves once connected", async ({
    page,
    context,
  }) => {
    await add(page, "Fix the tap");
    await saved(page);
    // An ordinary offline save now goes into the outbox. Make the local
    // copy fail too, leaving the composer as the only copy of the title.
    await page.evaluate(() => {
      const { put } = IDBObjectStore.prototype;
      IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
        if (
          !navigator.onLine &&
          this.transaction.db.name.startsWith("solid-offline-outbox:edits-")
        ) {
          throw new DOMException("Device storage is full", "QuotaExceededError");
        }
        return put.apply(this, args);
      };
    });
    await context.setOffline(true);
    await page.keyboard.press("q");
    const input = page.getByRole("textbox", { name: "Task title", exact: true });
    await input.fill("Order seed trays");
    await input.press("Enter");
    await expect(toast(page, "That wasn't saved: your storage can't be reached.")).toBeVisible();
    await expect(row(page, "Order seed trays")).toHaveCount(0);
    await expect(input).toHaveText("Order seed trays");
    await expect(input).toHaveValue("Order seed trays");
    await context.setOffline(false);
    await input.press("Enter");
    await expect(input).toHaveText("");
    await input.press("Escape");
    await expect(row(page, "Order seed trays")).toHaveCount(1);
    await saved(page);
    await page.reload();
    await expect(row(page, "Order seed trays")).toHaveCount(1);
  });
});

// Signed out, Tasks showed an endless loading page.
test("someone signed out is asked to sign in", async ({ page }) => {
  await page.goto("/tasks/inbox");
  await expect(
    page.getByRole("heading", { level: 2, name: "Sign in to Solid Suite" }),
  ).toBeVisible();
  // Signing in comes back to where they were going.
  await expect(page).toHaveURL(/next=%2Ftasks%2Finbox/);
});
