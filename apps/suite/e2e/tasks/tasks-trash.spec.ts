// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
/** Deleted tasks and projects: found in Trash, given back, or deleted for good. */
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { TaskStore } from "../../src/apps/tasks/lib/model/store";
import { DEMO_ROOT, DEMO_WEBID } from "../../src/lib/demo-pod/constants";
import { seedDemoSession } from "../demo-session";
import { editSavedPod, savedPod } from "../demo-storage";

test.use({ locale: "en-GB", timezoneId: "Europe/London" });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
});

const trash = (page: Page) => page.getByRole("region", { name: "Trash", exact: true });
const rows = (page: Page) => trash(page).getByRole("listitem");
const row = (page: Page, title: string) =>
  page.locator("[data-task-url]").filter({ hasText: title });
const narrow = (page: Page) => (page.viewportSize()?.width ?? 1280) < 1024;

async function sidebar(page: Page) {
  if (!narrow(page)) return page.getByRole("navigation", { name: "Tasks", exact: true });
  await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
  return page
    .getByRole("dialog", { name: "Tasks navigation", exact: true })
    .getByRole("navigation", { name: "Tasks", exact: true });
}
/** Adds tasks to the project on screen. */
async function add(page: Page, ...lines: string[]) {
  await page.keyboard.press("q");
  const input = page.getByRole("textbox", { name: "Task title", exact: true });
  for (const line of lines) {
    await input.fill(line);
    await input.press("Enter");
    await expect(input).toHaveValue("");
  }
  await input.press("Escape");
  await expect(input).toBeHidden();
}
async function inboxWith(page: Page, ...lines: string[]) {
  await page.goto("/tasks/inbox");
  await expect(page.getByRole("heading", { level: 1, name: "Inbox", exact: true })).toBeVisible();
  await add(page, ...lines);
}
async function newProject(page: Page, name: string) {
  const nav = await sidebar(page);
  await nav.getByRole("button", { name: "New project", exact: true }).click();
  await nav.getByRole("textbox", { name: "New project name", exact: true }).fill(name);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(name);
}
async function removeTask(page: Page, title: string) {
  await page.getByRole("link", { name: title, exact: true }).click();
  const detail = page.locator(".tsk-detail");
  await detail.getByRole("button", { name: "Task actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await expect(page.getByText(`Deleted '${title}'`)).toBeVisible();
  await expect(row(page, title)).toHaveCount(0);
}
async function removeProject(page: Page, name: string) {
  const nav = await sidebar(page);
  await nav.getByRole("button", { name: `Project actions for ${name}`, exact: true }).click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  const ask = page.getByRole("alertdialog");
  await expect(ask).toContainText(
    "The project and its tasks go to Trash, where you can restore them for 30 days.",
  );
  await ask.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(ask).toBeHidden();
  await expect(page).toHaveURL(/\/tasks\/inbox$/);
}
async function openTrash(page: Page) {
  const nav = await sidebar(page);
  await nav.getByRole("link", { name: "Trash", exact: true }).click();
  await expect(page).toHaveURL(/\/tasks\/trash$/);
  await expect(
    trash(page).getByRole("heading", { level: 1, name: "Trash", exact: true }),
  ).toBeVisible();
}
async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.filter(({ impact }) => impact === "serious" || impact === "critical")).toEqual(
    [],
  );
  expect(await page.locator("body").evaluate((body) => body.scrollWidth <= innerWidth)).toBe(true);
}
// A deleted task is kept in the pod once its Undo has gone, a few seconds later.
const kept = { timeout: 20_000 };

test("a deleted task is in Trash, and goes back to its project", async ({ page }, info) => {
  await inboxWith(page, "Pay rent", "Call mum");
  await removeTask(page, "Pay rent");
  await removeTask(page, "Call mum");
  await openTrash(page);
  await expect(rows(page)).toHaveCount(2, kept);
  const rent = rows(page).filter({ hasText: "Pay rent" });
  await expect(rent).toContainText("Task in Inbox");
  await expect(rent).toContainText(/Deleted \d/);
  await accessible(page);
  if ((page.viewportSize()?.width ?? 1280) < 640) {
    const buttons = rent.getByRole("button");
    await expect(buttons).toHaveCount(2);
    for (const button of await buttons.all())
      expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  }
  await page.screenshot({ path: info.outputPath("trash.png"), fullPage: true });
  await rent.getByRole("button", { name: "Restore Pay rent", exact: true }).click();
  await expect(rows(page)).toHaveCount(1);
  // The keyboard goes on to the task that is left.
  await expect(
    rows(page).getByRole("button", { name: "Restore Call mum", exact: true }),
  ).toBeFocused();
  await page
    .locator("[data-sonner-toast]")
    .filter({ hasText: "Restored 'Pay rent' to Inbox" })
    .getByRole("button", { name: "View", exact: true })
    .click();
  await expect(page).toHaveURL(/\/tasks\/inbox$/);
  await expect(row(page, "Pay rent")).toHaveCount(1);
  await page.reload();
  await expect(row(page, "Pay rent")).toHaveCount(1);
  await expect(row(page, "Call mum")).toHaveCount(0);
});

test("undoing a deletion leaves nothing in Trash", async ({ page }) => {
  await page.clock.install();
  await inboxWith(page, "Pay rent");
  await removeTask(page, "Pay rent");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(row(page, "Pay rent")).toHaveCount(1);
  // Undo must cancel the delayed write, even after the toast has gone.
  await page.clock.fastForward(9_000);
  await expect(row(page, "Pay rent")).toHaveCount(1);
  await page.reload();
  await expect(row(page, "Pay rent")).toHaveCount(1);
  await openTrash(page);
  await expect(trash(page)).toContainText("Trash is empty");
  await accessible(page);
});

test("a deleted project comes back with its tasks", async ({ page }) => {
  await page.goto("/tasks/inbox");
  await newProject(page, "Garden");
  await add(page, "Mend gate", "Sweep yard");
  await removeProject(page, "Garden");
  await openTrash(page);
  await expect(rows(page)).toHaveCount(1, kept);
  await expect(rows(page)).toContainText("Project with 2 tasks");
  await page.getByRole("button", { name: "Restore Garden", exact: true }).click();
  const said = page.locator("[data-sonner-toast]").filter({ hasText: "Restored 'Garden'" });
  await expect(said).toContainText("Only you can see it now. Share it again if others should.");
  await expect(trash(page)).toContainText("Trash is empty");
  await expect(page.getByRole("heading", { name: "Trash", exact: true })).toBeFocused();
  await said.getByRole("button", { name: "View", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Garden");
  await expect(row(page, "Mend gate")).toHaveCount(1);
  await expect(row(page, "Sweep yard")).toHaveCount(1);
});

test("a new tab reuses the project copy made before deletion was marked", async ({ page }) => {
  await page.goto("/tasks/inbox");
  await newProject(page, "Garden");
  await add(page, "Collect seeds");
  const url = `${DEMO_ROOT}tasks/projects/garden.ttl`;
  const folder = `${DEMO_ROOT}tasks/.trash/`;
  const copies = async (tab: Page) =>
    (await savedPod(tab))
      .snapshot()
      .resources.map(([key]) => key)
      .filter((key) => key.startsWith(folder) && key.endsWith(".ttl"));
  await expect
    .poll(async () =>
      (await savedPod(page))
        .snapshot()
        .resources.some(
          ([key]) => key.startsWith(`${DEMO_ROOT}tasks/projects/garden/`) && key.endsWith(".ttl"),
        ),
    )
    .toBe(true);
  // Another tab saved the copy but closed before receiving its reply.
  const pod = await savedPod(page);
  const store = new TaskStore({
    webId: DEMO_WEBID,
    storage: DEMO_ROOT,
    typeIndex: false,
    ensurePrivateTasksAccess: async () => true,
    fetch: async (input, init) => {
      const response = await pod.fetch(input, init);
      if (
        init?.method === "PUT" &&
        String(input).startsWith(folder) &&
        String(input).endsWith(".ttl")
      )
        throw new TypeError("Tab closed");
      return response;
    },
  });
  await expect(
    store.deleteProject(await store.readProject(url), { trash: true }),
  ).rejects.toMatchObject({ status: 0 });
  await editSavedPod(page, () => pod.snapshot());
  const before = await copies(page);
  expect(before).toHaveLength(1);
  const address = page.url();
  const context = page.context();
  await page.close();
  const next = await context.newPage();
  await seedDemoSession(next);
  await next.goto(address);
  await expect(row(next, "Collect seeds")).toHaveCount(1);
  await removeProject(next, "Garden");
  await openTrash(next);
  await expect(rows(next)).toHaveCount(1);
  await expect(rows(next)).toContainText("Project with 1 task");
  expect(await copies(next)).toEqual(before);
  await trash(next).getByRole("button", { name: "Restore Garden", exact: true }).click();
  await expect(trash(next)).toContainText("Trash is empty");
  await (await sidebar(next)).getByRole("link", { name: /^Garden/ }).click();
  await expect(row(next, "Collect seeds")).toHaveCount(1);
});

test("Undo brings the project and its tasks back at the same address", async ({ page }) => {
  await page.goto("/tasks/inbox");
  await newProject(page, "Garden");
  const original = page.url();
  await add(page, "Order seeds");
  await removeProject(page, "Garden");
  await page
    .locator("[data-sonner-toast]")
    .filter({ hasText: "Deleted 'Garden'" })
    .getByRole("button", { name: "Undo", exact: true })
    .click();
  await expect(page.getByText("Project restored privately.", { exact: true })).toBeVisible();
  await openTrash(page);
  await expect(trash(page)).toContainText("Trash is empty");
  await page.reload();
  await (await sidebar(page)).getByRole("link", { name: /^Garden/ }).click();
  await expect(page).toHaveURL(original);
  await expect(row(page, "Order seeds")).toHaveCount(1);
  await accessible(page);
});

async function deleteTaskThenProject(page: Page) {
  await page.goto("/tasks/inbox");
  await newProject(page, "Garden");
  const original = page.url();
  await add(page, "Order seeds");
  await removeTask(page, "Order seeds");
  await openTrash(page);
  await expect(rows(page)).toHaveCount(1, kept);
  await (await sidebar(page)).getByRole("link", { name: /^Garden/ }).click();
  await expect(page).toHaveURL(original);
  await removeProject(page, "Garden");
  return original;
}

test("a new project with the same name cannot take a deleted task", async ({ page }) => {
  const original = await deleteTaskThenProject(page);
  await newProject(page, "Garden");
  await expect(page).not.toHaveURL(original);
  await openTrash(page);
  await expect(rows(page)).toHaveCount(2);
  await trash(page).getByRole("button", { name: "Restore Order seeds", exact: true }).click();
  const choose = page.getByRole("dialog", { name: "Restore 'Order seeds'", exact: true });
  await expect(choose).toContainText("The project it was in is no longer there.");
  await choose
    .getByRole("combobox", { name: "Project", exact: true })
    .selectOption({ label: "Inbox" });
  await choose.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText("Garden");
  await page.goto("/tasks/inbox");
  await expect(row(page, "Order seeds")).toHaveCount(1);
});

test("a task keeps its project address after the project is deleted forever", async ({ page }) => {
  const original = await deleteTaskThenProject(page);
  await openTrash(page);
  await expect(rows(page)).toHaveCount(2);
  await trash(page).getByRole("button", { name: "Delete forever Garden", exact: true }).click();
  const ask = page.getByRole("alertdialog");
  await expect(ask).toContainText("Delete 'Garden' forever?");
  await ask.getByRole("button", { name: "Delete forever", exact: true }).click();
  await expect(rows(page)).toHaveCount(1);
  await page.reload();
  await expect(rows(page)).toContainText("Order seeds");
  await newProject(page, "Garden");
  await expect(page).not.toHaveURL(original);
  const replacement = page.url();
  await openTrash(page);
  await trash(page).getByRole("button", { name: "Restore Order seeds", exact: true }).click();
  const choose = page.getByRole("dialog", { name: "Restore 'Order seeds'", exact: true });
  await expect(choose).toContainText("The project it was in is no longer there.");
  await choose
    .getByRole("combobox", { name: "Project", exact: true })
    .selectOption({ label: "Inbox" });
  await choose.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(trash(page)).toContainText("Trash is empty");
  await page.goto("/tasks/inbox");
  await expect(row(page, "Order seeds")).toHaveCount(1);
  await page.goto(replacement);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Garden");
  await expect(row(page, "Order seeds")).toHaveCount(0);
});

test("a task whose project is archived asks where to go", async ({ page }) => {
  await page.goto("/tasks/inbox");
  await newProject(page, "Garden");
  await add(page, "Mend gate", "Sweep yard");
  await removeTask(page, "Mend gate");
  await openTrash(page);
  await expect(rows(page)).toHaveCount(1, kept);
  const nav = await sidebar(page);
  // A fine pointer reveals the menu only while it is over the project row.
  await nav.getByRole("link", { name: /^Garden/ }).hover();
  await nav.getByRole("button", { name: "Project actions for Garden", exact: true }).click();
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
  await expect(nav.getByRole("link", { name: /^Garden/ })).toHaveCount(0);
  // The phone drawer stays open over Trash.
  await page.goto("/tasks/trash");
  await expect(rows(page)).toContainText("Task in Garden, which is archived");
  const restore = page.getByRole("button", { name: "Restore Mend gate", exact: true });
  await restore.click();
  const choose = page.getByRole("dialog", { name: "Restore 'Mend gate'", exact: true });
  await expect(choose).toContainText("The project it was in is archived.");
  await accessible(page);
  await choose.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(restore).toBeFocused();
  await restore.click();
  await choose
    .getByRole("combobox", { name: "Project", exact: true })
    .selectOption({ label: "Inbox" });
  await choose.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(trash(page)).toContainText("Trash is empty");
  await page.goto("/tasks/inbox");
  await expect(row(page, "Mend gate")).toHaveCount(1);
});

test("deleting for good asks first, one task or all of them", async ({ page }) => {
  await inboxWith(page, "Pay rent", "Call mum");
  await removeTask(page, "Pay rent");
  await removeTask(page, "Call mum");
  await openTrash(page);
  await expect(rows(page)).toHaveCount(2, kept);
  const ask = page.getByRole("alertdialog");
  const forever = page.getByRole("button", { name: "Delete forever Pay rent", exact: true });
  await expect(forever).toHaveAccessibleDescription(/Task in Inbox.*Deleted \d/);
  await forever.click();
  await expect(ask).toContainText("Delete 'Pay rent' forever?");
  await expect(ask).toContainText(/Task in Inbox\. Deleted \d/);
  await ask.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(forever).toBeFocused();
  await forever.click();
  await ask.getByRole("button", { name: "Delete forever", exact: true }).click();
  await expect(rows(page)).toHaveCount(1);
  await page.getByRole("button", { name: "Empty trash", exact: true }).click();
  await expect(ask).toContainText("1 task will be deleted forever");
  await ask.getByRole("button", { name: "Empty trash", exact: true }).click();
  await expect(trash(page)).toContainText("Trash is empty");
  await expect(page.getByRole("heading", { name: "Trash", exact: true })).toBeFocused();
  await page.reload();
  await expect(trash(page)).toContainText("Trash is empty");
});
