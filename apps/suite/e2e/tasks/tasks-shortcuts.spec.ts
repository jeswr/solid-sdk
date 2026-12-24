// AUTHORED-BY Claude Fable 5.2
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

// Keyboard shortcuts and project actions named in sst-90wp: f, a/s/v, archive and convert.
test.use({ locale: "en-GB" });
test.beforeEach(async ({ page }) => {
  await page.route("**/__shortcuts-reset", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Reset</title>" }),
  );
  await page.goto("/__shortcuts-reset");
  await page.evaluate(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase("solid-suite-demo");
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("Demo database deletion blocked"));
    });
  });
  await page.unroute("**/__shortcuts-reset");
  await seedDemoSession(page);
});
async function sidebar(page: Page) {
  if ((page.viewportSize()?.width ?? 1280) < 1024) {
    const drawer = page.getByRole("dialog", { name: "Tasks navigation", exact: true });
    // An action in the drawer may or may not have closed it, and a drawer that is closing is
    // still visible: its data-state says which way it is going.
    const open = (await drawer.count()) > 0 && (await drawer.getAttribute("data-state")) === "open";
    if (!open) {
      await expect(drawer).toBeHidden();
      await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
      await expect(drawer).toHaveAttribute("data-state", "open");
    }
    return drawer.getByRole("navigation", { name: "Tasks", exact: true });
  }
  return page.getByRole("navigation", { name: "Tasks", exact: true });
}
/** Opens the Inbox and adds tasks through quick add. */
async function inboxWith(page: Page, ...titles: string[]) {
  await page.goto("/tasks/inbox");
  await expect(
    page.getByRole("heading", { name: "Your Inbox is empty", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("q");
  const input = page.getByRole("textbox", { name: "Task title", exact: true });
  for (const title of titles) {
    await input.fill(title);
    await input.press("Enter");
    await expect(input).toHaveValue("");
  }
  await input.press("Escape");
  for (const title of titles)
    await expect(page.getByRole("link", { name: title, exact: true })).toBeVisible();
}
const row = (page: Page, title: string) =>
  page
    .locator("[data-tsk-row]")
    .filter({ has: page.getByRole("link", { name: title, exact: true }) });

async function newProject(page: Page, name: string) {
  const nav = await sidebar(page);
  await nav.getByRole("button", { name: "New project", exact: true }).click();
  await nav.getByRole("textbox", { name: "New project name", exact: true }).fill(name);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(name);
}

test("f opens the view filter, which narrows the list and clears with Escape", async ({ page }) => {
  await inboxWith(page, "Pay rent", "Call mum");
  await row(page, "Pay rent").focus();
  await page.keyboard.press("f");
  const filter = page.getByRole("searchbox", { name: "Filter tasks", exact: true });
  await expect(filter).toBeFocused();
  await filter.fill("rent");
  await expect(page.getByRole("link", { name: "Pay rent", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Call mum", exact: true })).toHaveCount(0);
  await filter.fill("zebra");
  await expect(
    page.getByRole("heading", { name: "No tasks match 'zebra'", exact: true }),
  ).toBeVisible();
  await filter.press("Escape");
  await expect(filter).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Call mum", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Pay rent", exact: true })).toBeVisible();
});

test("f typed in a text field is text, not the filter shortcut", async ({ page }) => {
  await inboxWith(page, "Pay rent");
  await page.keyboard.press("q");
  const input = page.getByRole("textbox", { name: "Task title", exact: true });
  await input.pressSequentially("fix fence");
  await expect(input).toHaveValue("fix fence");
  await expect(page.getByRole("searchbox", { name: "Filter tasks", exact: true })).toHaveCount(0);
});

test("a on a focused row starts a new task in that list", async ({ page }) => {
  await inboxWith(page, "Pay rent");
  await row(page, "Pay rent").focus();
  await page.keyboard.press("a");
  const input = page.getByRole("textbox", { name: /^Task title/ });
  await expect(input).toBeFocused();
  await input.fill("Call mum");
  await input.press("Enter");
  await expect(input).toHaveValue("");
  await input.press("Escape");
  await expect(row(page, "Call mum")).toBeVisible();
});

test("v on a focused row opens Move to project, and choosing a project moves the task", async ({
  page,
}) => {
  await inboxWith(page, "Pay rent", "Call mum");
  await newProject(page, "Home");
  await page.goto("/tasks/inbox");
  await row(page, "Call mum").focus();
  await page.keyboard.press("v");
  const projects = page.getByRole("menu").last();
  await expect(projects.getByRole("menuitemradio", { name: "Inbox", exact: true })).toBeFocused();
  await projects.getByRole("menuitemradio", { name: "Home", exact: true }).click();
  await expect(row(page, "Call mum")).toHaveCount(0);
  await expect(row(page, "Pay rent")).toBeVisible();
  const nav = await sidebar(page);
  await nav.getByRole("link", { name: /^Home/ }).click();
  await expect(row(page, "Call mum")).toBeVisible();
});

test("s on a focused row opens Move to section, and choosing a section moves the task", async ({
  page,
}) => {
  await page.goto("/tasks/inbox");
  await newProject(page, "Home");
  await page.getByRole("button", { name: "Add section", exact: true }).click();
  await page.getByRole("textbox", { name: "Section name", exact: true }).fill("Doing");
  await page.keyboard.press("Enter");
  const doing = page.getByRole("region", { name: "Doing", exact: true });
  await expect(doing).toBeVisible();
  await page.keyboard.press("q");
  const input = page.getByRole("textbox", { name: "Task title", exact: true });
  await input.fill("Clean kitchen");
  await input.press("Enter");
  await expect(input).toHaveValue("");
  await input.press("Escape");
  await expect(row(page, "Clean kitchen")).toBeVisible();
  await expect(doing.getByRole("link", { name: "Clean kitchen", exact: true })).toHaveCount(0);
  await row(page, "Clean kitchen").focus();
  await page.keyboard.press("s");
  const sections = page.getByRole("menu").last();
  await expect(
    sections.getByRole("menuitemradio", { name: "No section", exact: true }),
  ).toBeFocused();
  await sections.getByRole("menuitemradio", { name: "Doing", exact: true }).click();
  await expect(doing.getByRole("link", { name: "Clean kitchen", exact: true })).toBeVisible();
});

test("an archived project leaves the sidebar and Restore brings it back", async ({ page }) => {
  await page.goto("/tasks/inbox");
  await newProject(page, "Home");
  let nav = await sidebar(page);
  await nav.getByRole("button", { name: "Project actions for Home", exact: true }).click();
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
  await expect(nav.getByRole("link", { name: /^Home/ })).toHaveCount(0);
  // Archiving the open project leaves its page, which closes the phone drawer.
  await expect(page).not.toHaveURL(/\/tasks\/p\//);
  if ((page.viewportSize()?.width ?? 1280) < 1024)
    await expect(page.getByRole("dialog", { name: "Tasks navigation", exact: true })).toBeHidden();
  nav = await sidebar(page);
  await nav.getByRole("link", { name: "Archived projects", exact: true }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Archived projects", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Restore Home", exact: true }).click();
  await expect(
    page.locator("[data-sonner-toast]").filter({ hasText: "Restored Home" }).first(),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "No archived projects", exact: true }),
  ).toBeVisible();
  nav = await sidebar(page);
  await expect(nav.getByRole("link", { name: /^Home/ })).toBeVisible();
});

// Every key but `e` used to change only the row it was pressed on.
test("keys change every selected task, and one Undo puts them back", async ({ page }) => {
  await inboxWith(page, "Sweep the path", "Rake the leaves", "Prune the roses");
  const row = (title: string) => page.locator("[data-task-url]").filter({ hasText: title });
  const toast = (text: string) => page.locator("[data-sonner-toast]").filter({ hasText: text });
  const select = async () => {
    for (const title of ["Sweep the path", "Rake the leaves"]) {
      await row(title).focus();
      await page.keyboard.press("x");
      await expect(row(title)).toHaveAttribute("aria-selected", "true");
    }
  };
  await select();
  await page.keyboard.press("t");
  await page.getByRole("button", { name: /^Tomorrow/ }).click();
  await expect(toast("Rescheduled 2 tasks")).toBeVisible();
  for (const title of ["Sweep the path", "Rake the leaves"])
    await expect(row(title).locator(".tsk-due")).toHaveText("Tomorrow");
  await expect(row("Prune the roses").locator(".tsk-due")).toHaveCount(0);
  await toast("Rescheduled 2 tasks").getByRole("button", { name: "Undo" }).click();
  await expect(page.locator("main .tsk-due")).toHaveCount(0);
  await select();
  await page.keyboard.press("Delete");
  await expect(page.locator("main [data-task-url]")).toHaveCount(1);
  await toast("Deleted 2 tasks").getByRole("button", { name: "Undo" }).click();
  await expect(page.locator("main [data-task-url]")).toHaveCount(3);
});

// Dropping on the wrong day had no way back.
test("a task dragged to another day in Upcoming can be put back", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) < 1024, "Dragging with a mouse");
  await inboxWith(page, "Collect the parcel");
  const row = page.locator("[data-task-url]").filter({ hasText: "Collect the parcel" });
  await row.focus();
  await page.keyboard.press("m");
  await expect(row.locator(".tsk-due")).toHaveText("Tomorrow");
  await page.goto("/tasks/upcoming");
  await expect(row.locator(".tsk-due")).toHaveText("Tomorrow");
  await row.hover();
  const target = page.locator("main h2").nth(2);
  await row.locator(".tsk-drag-handle").hover();
  await page.mouse.down();
  // The list can scroll under the pointer, so aim again until the day is reached.
  for (let step = 0; step < 4; step++) await target.hover({ force: true });
  await page.mouse.up();
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: "Moved to" });
  await expect(toast).toBeVisible();
  await expect(row.locator(".tsk-due")).not.toHaveText("Tomorrow");
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(row.locator(".tsk-due")).toHaveText("Tomorrow");
});

test("Convert to project turns a task into a project of the same name and removes the task", async ({
  page,
}) => {
  await inboxWith(page, "Plan the garden");
  await page.getByRole("link", { name: "Plan the garden", exact: true }).click();
  const detail = page.locator(".tsk-detail");
  await detail.getByRole("button", { name: "Task actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Convert to project", exact: true }).click();
  const confirm = page.getByRole("alertdialog", {
    name: "Convert 'Plan the garden' to a project?",
    exact: true,
  });
  await confirm.getByRole("button", { name: "Convert", exact: true }).click();
  await expect(
    page
      .locator("[data-sonner-toast]")
      .filter({ hasText: "Converted to project Plan the garden" })
      .first(),
  ).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Plan the garden");
  const nav = await sidebar(page);
  await expect(nav.getByRole("link", { name: /^Plan the garden/ })).toBeVisible();
  await nav.getByRole("link", { name: /^Inbox/ }).click();
  await expect(
    page.getByRole("heading", { name: "Your Inbox is empty", exact: true }),
  ).toBeVisible();
});
