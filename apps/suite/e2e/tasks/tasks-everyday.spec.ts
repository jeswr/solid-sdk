// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
/** The journeys people repeat every day: plan the week, add in place, date a task, find by rule. */
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

test.use({ locale: "en-GB", timezoneId: "Europe/London" });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page);
});

const task = (page: Page, title: string) =>
  page.locator("[data-task-url]").filter({ hasText: title });

async function add(page: Page, ...lines: string[]) {
  await page.goto("/tasks/inbox");
  await expect(page.getByRole("heading", { level: 1, name: "Inbox", exact: true })).toBeVisible();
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
async function sidebar(page: Page) {
  if ((page.viewportSize()?.width ?? 1280) >= 1024)
    return page.getByRole("navigation", { name: "Tasks", exact: true });
  await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
  return page
    .getByRole("dialog", { name: "Tasks navigation", exact: true })
    .getByRole("navigation", { name: "Tasks", exact: true });
}
async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.filter(({ impact }) => impact === "serious" || impact === "critical")).toEqual(
    [],
  );
  expect(await page.locator("body").evaluate((body) => body.scrollWidth <= innerWidth)).toBe(true);
}

test("Upcoming starts with what is overdue and moves all of it to tomorrow", async ({ page }) => {
  await add(page, "Pay gas yesterday", "Call bank yesterday", "Post parcel tomorrow");
  await page.goto("/tasks/upcoming");
  const overdue = page.getByRole("region", { name: "Overdue", exact: true });
  await expect(overdue.locator(".tsk-task-title")).toHaveText(["Pay gas", "Call bank"]);
  await expect(page.getByRole("region", { name: /^Today · / })).toBeVisible();
  await accessible(page);
  await overdue.getByRole("button", { name: "Reschedule all", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Tomorrow/ })
    .click();
  await expect(overdue).toBeHidden();
  await expect(
    page.getByRole("region", { name: /^Tomorrow · / }).locator(".tsk-task-title"),
  ).toHaveCount(3);
  // Next week has nothing late to plan.
  await page.getByRole("button", { name: "Next week", exact: true }).click();
  await expect(overdue).toBeHidden();
});

test("a task added inside Today is due today", async ({ page }) => {
  await add(page, "Water plants today");
  await page.goto("/tasks/today");
  const today = page.getByRole("region", { name: "Today", exact: true });
  await today.getByRole("button", { name: "Add task", exact: true }).click();
  const input = page.getByRole("textbox", { name: "Task title", exact: true });
  await input.fill("Buy milk p1");
  await input.press("Enter");
  await expect(input).toHaveValue("");
  await input.press("Escape");
  await expect(today.locator(".tsk-task-title")).toHaveCount(2);
  await expect(task(page, "Buy milk").locator(".tsk-due")).toHaveText("Today");
  await accessible(page);
});

test("a task's date is one press away in its details, and sub-tasks take dates as typed", async ({
  page,
}) => {
  await add(page, "Paint the hall");
  await page.getByRole("link", { name: "Paint the hall", exact: true }).click();
  const detail = page.locator(".tsk-detail");
  await detail.getByRole("button", { name: "Due date, No due date", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Tomorrow/ })
    .click();
  await expect(
    detail.getByRole("button", { name: "Due date, Tomorrow", exact: true }),
  ).toBeVisible();
  await detail.getByRole("button", { name: "Due date, Tomorrow", exact: true }).click();
  await page.getByRole("textbox", { name: "Type a date", exact: true }).fill("tomorrow 5pm");
  await page.keyboard.press("Enter");
  await expect(
    detail.getByRole("button", { name: /^Due date, Tomorrow.*(17:00|5pm)/ }),
  ).toBeVisible();

  await detail.getByRole("button", { name: "Add sub-task", exact: true }).click();
  const child = page.getByRole("textbox", { name: "Sub-task title", exact: true });
  await child.fill("Buy paint today p2");
  await child.press("Enter");
  await expect(child).toHaveValue("");
  await child.press("Escape");
  const row = detail.getByRole("treeitem", { name: "Buy paint, Today", exact: true });
  await expect(row.locator(".tsk-due")).toHaveText("Today");
  await expect(detail).toBeVisible();
  await accessible(page);
});

test("closing the form while the task is still being saved asks nothing", async ({ page }) => {
  await add(page, "First");
  await page.keyboard.press("q");
  const input = page.getByRole("textbox", { name: "Task title", exact: true });
  await input.fill("Second");
  // Both keys in one go: the save has started and can't have finished.
  await input.evaluate((field) => {
    for (const key of ["Enter", "Escape"])
      field.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
  await expect(input).toBeHidden();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  // The form is empty when opened again, or Enter would add the same task twice.
  await page.keyboard.press("q");
  await expect(input).toHaveValue("");
  await input.press("Escape");
  await expect(task(page, "Second")).toHaveCount(1);
});

test("a section is picked by typing its name, in quick add", async ({ page }) => {
  await page.goto("/tasks/inbox");
  await page.getByRole("button", { name: "Add section", exact: true }).click();
  await page.getByRole("textbox", { name: "Section name", exact: true }).fill("Up next");
  await page.keyboard.press("Enter");
  const section = page.getByRole("region", { name: "Up next", exact: true });
  await expect(section).toBeVisible();
  await page.getByRole("heading", { level: 1 }).click();
  await page.keyboard.press("q");
  const input = page.getByRole("textbox", { name: "Task title", exact: true });
  await input.pressSequentially("Book train /up");
  await expect(page.getByRole("option", { name: "Up next", exact: true })).toBeVisible();
  await input.press("Enter");
  await expect(input).toHaveValue("Book train /Up next ");
  await accessible(page);
  await input.press("Enter");
  await expect(input).toHaveValue("");
  await input.press("Escape");
  await expect(section.getByRole("link", { name: "Book train", exact: true })).toBeVisible();
});

test("a section of the project chosen beside the title is read too", async ({ page }) => {
  await add(page, "Order bricks #Garden");
  await page.goto("/tasks/inbox");
  await (await sidebar(page))
    .getByRole("link", { name: /^Garden/ })
    .first()
    .click();
  await expect(page.getByRole("heading", { level: 1, name: /Garden$/ })).toBeVisible();
  await page.getByRole("button", { name: "Add section", exact: true }).click();
  await page.getByRole("textbox", { name: "Section name", exact: true }).fill("Walls");
  await page.keyboard.press("Enter");
  const section = page.getByRole("region", { name: "Walls", exact: true });
  await expect(section).toBeVisible();
  await page.goto("/tasks/inbox");
  await expect(page.getByRole("heading", { level: 1, name: "Inbox", exact: true })).toBeVisible();
  await page.keyboard.press("q");
  const input = page.getByRole("textbox", { name: "Task title", exact: true });
  await page.getByRole("combobox", { name: "Project", exact: true }).click();
  await page.getByRole("option", { name: "Garden", exact: true }).click();
  await input.fill("Mix mortar /Walls");
  await expect(page.getByRole("button", { name: "Remove /Walls", exact: true })).toBeVisible();
  await input.press("Enter");
  await expect(input).toHaveValue("");
  await input.press("Escape");
  await (await sidebar(page))
    .getByRole("link", { name: /^Garden/ })
    .first()
    .click();
  await expect(section.getByRole("link", { name: "Mix mortar", exact: true })).toBeVisible();
});

test("q in Today opens the form inside Today, and the task is due today", async ({ page }) => {
  await add(page, "Water plants today");
  await page.goto("/tasks/today");
  await expect(task(page, "Water plants")).toBeVisible();
  await page.keyboard.press("q");
  const input = page.getByRole("textbox", { name: "Task title", exact: true });
  await input.fill("Ring mum");
  await input.press("Enter");
  await expect(input).toHaveValue("");
  await input.press("Escape");
  await expect(task(page, "Ring mum").locator(".tsk-due")).toHaveText("Today");
});

test("a filter written with and, or and not finds the right tasks after a reload", async ({
  page,
}) => {
  await add(page, "Pay gas yesterday p1", "Water plants today", "Post parcel tomorrow p1");
  await (await sidebar(page)).getByRole("button", { name: "New filter", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "New filter", exact: true });
  await dialog.getByRole("textbox", { name: "Filter name", exact: true }).fill("Now");
  await dialog.getByRole("button", { name: /^Write it as text/ }).click();
  const query = dialog.getByRole("textbox", { name: "Show tasks that match", exact: true });
  await expect(query).toBeFocused();
  await query.fill("(today | overdue) &");
  await expect(dialog.getByRole("status")).toHaveText("Something is missing at the end.");
  await query.fill("(today | overdue) & !p1");
  await expect(dialog.getByRole("status")).toHaveText("1 task matches now");
  await accessible(page);
  await query.fill("(today | overdue) & (p1 | search: plants)");
  await expect(dialog.getByRole("status")).toHaveText("2 tasks match now");
  await query.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Now", exact: true })).toBeVisible();
  await expect(page.locator("[data-task-url]")).toHaveCount(2);
  await page.reload();
  await expect(page.locator("[data-task-url]")).toHaveCount(2);
  await expect(task(page, "Post parcel")).toHaveCount(0);
  await accessible(page);
});

test.describe("Written filters", () => {
  // The shell tracks the on-screen keyboard only on touch screens.
  test.use({ hasTouch: true });
  test("filter words find untimed tasks in sub-projects and keep Save above the keyboard", async ({
    page,
  }, info) => {
    await add(
      page,
      "Post parcel",
      "Review brief #Work",
      "Paint signs tomorrow #Studio",
      "Meet supplier tomorrow 5pm #Studio",
    );
    const nav = await sidebar(page);
    await nav
      .getByRole("button", { name: "Project actions for Studio", exact: true })
      .press("ArrowDown");
    await page.getByRole("menuitem", { name: "Move under…", exact: true }).press("Enter");
    const move = page.getByRole("dialog", { name: "Move under…", exact: true });
    await move.getByRole("combobox", { name: "Parent project" }).selectOption({ label: "Work" });
    await move.getByRole("button", { name: "Move", exact: true }).click();
    await expect(move).toBeHidden();
    await expect(nav.getByRole("button", { name: "Sub-projects of Work" })).toBeVisible();
    await nav.getByRole("button", { name: "New filter", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "New filter", exact: true });
    await dialog.getByRole("textbox", { name: "Filter name" }).fill("Flexible work");
    await dialog.getByRole("button", { name: /^Write it as text/ }).click();
    const query = dialog.getByRole("textbox", { name: "Show tasks that match" });
    const count = dialog.getByRole("status");
    await query.fill("#Work & no time");
    await expect(count).toHaveText("1 task matches now");
    await query.fill("");
    await dialog.getByText("All the words you can use", { exact: true }).click();
    const word = (name: string) => dialog.getByRole("button", { name, exact: true });
    await word("##Work").click();
    await expect(query).toBeFocused();
    await expect(count).toHaveText("3 tasks match now");
    await query.press("End");
    await query.pressSequentially(" & ");
    await word("no time").click();
    await expect(query).toHaveValue("##Work & no time");
    await expect(count).toHaveText("2 tasks match now");
    await word("assigned to: Mira").click();
    await expect(count).toHaveText("0 tasks match now");
    await query.fill("##Work & no time & !");
    await word("created before: -30 days").click();
    const text = "##Work & no time & !created before: -30 days";
    await expect(query).toHaveValue(text);
    await expect(count).toHaveText("2 tasks match now");
    const save = word("Save");
    const viewport = page.viewportSize();
    if (viewport && viewport.width < 768) {
      await query.focus();
      await page.evaluate(() => {
        const view = window.visualViewport as VisualViewport;
        Object.defineProperty(view, "height", { configurable: true, get: () => 410 });
        view.dispatchEvent(new Event("resize"));
      });
      await expect(page.locator("html[data-phone-keyboard]")).toHaveCount(1);
      await expect(async () => {
        const at = await save.boundingBox();
        const field = await query.boundingBox();
        if (!at || !field) throw new Error("The field or Save is out of view");
        expect(field.y).toBeGreaterThanOrEqual(0);
        expect(field.y + field.height).toBeLessThanOrEqual(at.y);
        expect(at.y + at.height).toBeLessThanOrEqual(410);
        expect(at.height).toBeGreaterThanOrEqual(44);
      }).toPass({ timeout: 5_000 });
      await page.screenshot({ path: info.outputPath("filter-keyboard.png") });
      await page.evaluate(() => {
        const view = window.visualViewport as VisualViewport;
        Reflect.deleteProperty(view, "height");
        view.dispatchEvent(new Event("resize"));
      });
    }
    expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
      true,
    );
    await accessible(page);
    await save.click();
    const heading = page.getByRole("heading", { level: 1, name: "Flexible work", exact: true });
    await expect(heading).toBeVisible();
    await expect(page.locator("[data-task-url]")).toHaveCount(2);
    await page.reload();
    await expect(heading).toBeVisible();
    await expect(page.getByText(text, { exact: true })).toBeVisible();
    await expect(page.locator("[data-task-url]")).toHaveCount(2);
    await expect(task(page, "Review brief")).toBeVisible();
    await expect(task(page, "Paint signs")).toBeVisible();
    await expect(task(page, "Meet supplier")).toHaveCount(0);
    await expect(task(page, "Post parcel")).toHaveCount(0);
    await accessible(page);
  });
});

test("a row shows its notes and offers priority, a copy and a link in its menu", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await add(page, "Ring plumber");
  await page.getByRole("link", { name: "Ring plumber", exact: true }).click();
  const detail = page.locator(".tsk-detail");
  await detail
    .getByRole("textbox", { name: "Description", exact: true })
    .fill("Ask about **hot** water");
  await detail.getByRole("textbox", { name: "Description", exact: true }).press("Tab");
  // Closed, not reloaded: a reload in the middle of the save keeps the note as a draft in the task.
  await page.keyboard.press("Escape");
  await expect(detail).toBeHidden();
  await expect(task(page, "Ring plumber").locator(".tsk-row-note")).toHaveText(
    "Ask about hot water",
  );
  const menu = () =>
    task(page, "Ring plumber")
      .first()
      .getByRole("button", { name: /^Actions for/ })
      .click();
  await task(page, "Ring plumber").first().hover();
  await menu();
  await page.getByRole("menuitem", { name: "Priority…", exact: true }).click();
  await page.getByRole("menuitemradio", { name: "P1", exact: true }).press("Enter");
  await expect(task(page, "Ring plumber").locator('.tsk-check[data-priority="1"]')).toBeVisible();
  await menu();
  await page.getByRole("menuitem", { name: "Copy link", exact: true }).click();
  await expect(page.getByText("Link copied")).toBeVisible();
  await menu();
  await page.getByRole("menuitem", { name: "Duplicate", exact: true }).click();
  await expect(task(page, "Ring plumber")).toHaveCount(2);
  const link = await page.evaluate(() => navigator.clipboard.readText());
  await page.goto(link);
  await expect(
    page.locator(".tsk-detail").getByRole("textbox", { name: "Task title" }),
  ).toHaveValue("Ring plumber");
  await expect(detail.getByRole("textbox", { name: "Description", exact: true })).toHaveValue(
    "Ask about **hot** water",
  );
});

test("Tab passes through the list without changing it, and a filter says what it leaves", async ({
  page,
}) => {
  await add(page, "Buy paint", "Call Carol yesterday p1", "Buy brushes");
  const rows = page.locator("[data-tsk-row]");
  const carol = page.getByRole("row", { name: /^Call Carol, .*overdue, priority 1$/ });
  await expect(carol).toBeVisible();
  await carol.focus();
  // Tab used to make the task a sub-task of the one above it.
  await page.keyboard.press("Tab");
  await expect(carol).not.toBeFocused();
  await expect(rows.and(page.locator('[aria-level="2"]'))).toHaveCount(0);
  await carol.focus();
  await page.keyboard.press("Control+]");
  await expect(carol).toHaveAttribute("aria-level", "2");
  await page.keyboard.press("Control+[");
  await expect(carol).toHaveAttribute("aria-level", "1");
  await accessible(page);
  await page.keyboard.press("f");
  await page.getByRole("searchbox", { name: "Filter tasks", exact: true }).fill("buy");
  await expect(page.getByRole("status").filter({ hasText: "2 tasks" })).toBeAttached();
});

test("deleting an open task never says that it isn't here any more", async ({ page }) => {
  await add(page, "Old plan");
  await page.getByRole("link", { name: "Old plan", exact: true }).click();
  await page.evaluate(() => {
    const seen = () => {
      if (document.querySelector("#tsk-not-found-heading")) document.body.dataset.missing = "said";
    };
    new MutationObserver(seen).observe(document.body, { childList: true, subtree: true });
  });
  const detail = page.locator(".tsk-detail");
  await detail.getByRole("button", { name: "Task actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await expect(page.getByText("Deleted 'Old plan'")).toBeVisible();
  await expect(detail).toBeHidden();
  await expect(page.locator("body")).not.toHaveAttribute("data-missing");
  // Undo, and the task opens again from the list.
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await page.getByRole("link", { name: "Old plan", exact: true }).click();
  await expect(detail.getByRole("textbox", { name: "Task title" })).toHaveValue("Old plan");
});

test("words another app sends fill the form, are saved only on Add, and keep their link", async ({
  page,
}) => {
  await add(page, "Water plants");
  const link = `${new URL(page.url()).origin}/mail/t/abc`;
  const words = new URLSearchParams({
    create: "task",
    title: "Boiler quote tomorrow p1",
    description: `From Ann\n${link}`,
  });
  await page.goto(`/tasks/inbox?${words}`);
  const form = page.getByRole("dialog");
  await expect(form.getByRole("textbox", { name: "Task title" })).toHaveValue(
    "Boiler quote tomorrow p1",
  );
  await expect(page).toHaveURL(/\/tasks\/inbox$/);
  await expect(task(page, "Boiler quote")).toHaveCount(0);
  await form.getByRole("button", { name: "Add task", exact: true }).click();
  await expect(task(page, "Boiler quote tomorrow p1")).toHaveCount(1);
  // On a phone, closing goes back in the history: the form used to open again, filled in again.
  await page.keyboard.press("Escape");
  await expect(form).toBeHidden();
  await page.getByRole("link", { name: "Boiler quote tomorrow p1", exact: true }).click();
  await expect(page.locator(".tsk-detail").getByRole("link", { name: link })).toHaveAttribute(
    "href",
    link,
  );
  await expect(
    page
      .getByRole("button", { name: "Due date, Add a date" })
      .or(page.locator('.tsk-detail-due[data-unset="true"]'))
      .first(),
  ).toBeVisible();
});
