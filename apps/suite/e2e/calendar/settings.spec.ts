// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Fable 5.2
import { expect, type Page, test } from "@playwright/test";
import { accessible, eventEditor, openOptions, prepareCalendar } from "./fixtures";

// Calendar settings, due tasks and event time zones (sst-aupj).
test.use({ locale: "en-GB", timezoneId: "Europe/London" });
test.beforeEach(({ page }) => prepareCalendar(page));

async function open(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByText(/events loaded/)).toBeAttached();
}
async function settings(page: Page) {
  await page.goto("/calendar/settings");
  const section = page.getByRole("region", { name: "Calendar settings", exact: true });
  await expect(section).toBeVisible();
  return section;
}
const firstSlot = (page: Page) =>
  page.getByRole("grid", { name: "Week time grid", exact: true }).locator("[data-slot]").first();
/** Adds an open task due tomorrow at 17:00 (2 November on the fixed clock) to the Tasks Inbox. */
async function addDueTask(page: Page, title: string) {
  await page.goto("/tasks/inbox");
  await expect(
    page.getByRole("heading", { name: "Your Inbox is empty", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("q");
  const input = page.getByPlaceholder(/^Add a task…/);
  await expect(input).toBeFocused();
  await input.fill(`${title} tomorrow 5pm`);
  await input.press("Enter");
  // Leave Tasks only once the pod holds the task (a phone hides the list behind the composer).
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.__suiteDemoPod
            ?.snapshot()
            .resources.filter(([url]) => /\/tasks\/projects\/inbox\/[^/]+\.ttl$/.test(url)).length,
      ),
    )
    .toBe(1);
}
/** Opens the full editor for a new 10:00 event on Tuesday 3 November. */
async function newEventEditor(page: Page, title: string) {
  await open(page, "/calendar/week?d=2026-11-03");
  await page.locator('[data-slot="2026-11-03:20"]').focus();
  await page.keyboard.press("Enter");
  const quick = page.getByRole("dialog", { name: "New event", exact: true });
  await quick.getByRole("textbox", { name: "Title", exact: true }).fill(title);
  await quick.getByRole("button", { name: "More options", exact: true }).click();
  const editor = eventEditor(page);
  await expect(editor).toBeVisible();
  await openOptions(editor);
  return editor;
}

test("one week start for Calendar, Settings, Journal and Places", async ({ page }) => {
  const section = await settings(page);
  await section.getByLabel("Week starts on", { exact: true }).selectOption("Sunday");
  await page.goto("/settings/appearance");
  const week = page.getByRole("combobox", { name: "Week starts on", exact: true });
  await expect(week.locator("option:checked")).toHaveText("Sunday");
  await page.goto("/journal");
  const link = page
    .getByRole("navigation", { name: "Journal views" })
    .getByRole("link", { name: "Calendar", exact: true });
  const button = page
    .getByRole("group", { name: "Journal view", exact: true })
    .getByRole("button", { name: "Calendar", exact: true });
  await link.or(button).filter({ visible: true }).click();
  const calendar = page.getByRole("region", { name: "Writing calendar" });
  await expect(calendar.locator(".jn-weekday").first()).toHaveText("Sun");
  // November 2026 starts on Sunday, so no blank cell precedes the first date.
  await expect(calendar.locator(".jn-calendar > button:nth-child(8) > span").first()).toHaveText(
    "1",
  );
  await page.goto("/places");
  await page.getByRole("button", { name: /^Day: / }).click();
  const grid = page.getByRole("dialog", { name: "Day" }).getByRole("grid");
  // DayPicker labels the dates themselves and hides its repeated headings from readers.
  const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const headings = grid.locator("thead th");
  await expect(headings).toHaveCount(7);
  for (const [index, day] of weekdays.entries()) {
    await expect(headings.nth(index)).toBeVisible();
    await expect(headings.nth(index)).toHaveAttribute("aria-label", day);
    await expect(grid.getByRole("gridcell").nth(index)).toHaveAccessibleName(
      new RegExp(`^${day}, `),
    );
  }
  await page.goto("/settings/appearance");
  await week.selectOption("Saturday");
  await open(page, "/calendar/week?d=2026-11-03");
  await expect(firstSlot(page)).toHaveAttribute("data-slot", /^2026-10-31:/);
});

test("the week starts on the day chosen in settings, also after a reload", async ({ page }) => {
  await open(page, "/calendar/week?d=2026-11-03");
  await expect(firstSlot(page)).toHaveAttribute("data-slot", /^2026-11-02:/);
  const section = await settings(page);
  await section.getByLabel("Week starts on", { exact: true }).selectOption("Sunday");
  await open(page, "/calendar/week?d=2026-11-03");
  await expect(firstSlot(page)).toHaveAttribute("data-slot", /^2026-11-01:/);
  await page.reload();
  await expect(firstSlot(page)).toHaveAttribute("data-slot", /^2026-11-01:/);
});

test("Calendar opens in the default view chosen in settings", async ({ page }) => {
  await page.goto("/calendar");
  await expect(page).toHaveURL(/\/calendar\/week$/);
  const section = await settings(page);
  await section.getByLabel("Default view", { exact: true }).selectOption("Month view");
  await page.goto("/calendar");
  await expect(page).toHaveURL(/\/calendar\/month$/);
  await expect(page.getByRole("grid", { name: "Month calendar", exact: true })).toBeVisible();
});

/** Sets the sidebar's tasks switch; a phone shows the sidebar in a drawer, closed again here. */
async function showTasks(page: Page, show: boolean) {
  const narrow = (page.viewportSize()?.width ?? 1280) < 1024;
  if (narrow) await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
  const navigation = narrow
    ? page.getByRole("dialog", { name: "Calendar navigation", exact: true })
    : page.getByRole("navigation", { name: "Calendar navigation", exact: true });
  const toggle = navigation.getByRole("checkbox", {
    name: "Show tasks with due dates",
    exact: true,
  });
  await expect(toggle).toBeChecked({ checked: !show });
  await toggle.setChecked(show);
  if (narrow) {
    await page.keyboard.press("Escape");
    await expect(navigation).toBeHidden();
  }
}

test("an open task due in the visible week stands on its day and links into Tasks", async ({
  page,
}) => {
  await addDueTask(page, "Water the allotment");
  await open(page, "/calendar/week?d=2026-11-02");
  const task = page.getByRole("link", { name: /Water the allotment/ });
  await expect(task).toHaveText("Task: 17:00 Water the allotment in Inbox");
  await expect(task).toHaveAttribute("href", /^\/tasks\/p\/[^?]+\?task=/);
  // Move weeks in the same page: the tasks are loaded, so a missing task is the week filter.
  await page.getByRole("button", { name: "Next week", exact: true }).click();
  await expect(page).toHaveURL(/[?&]d=2026-11-09/);
  await expect(task).toHaveCount(0);
  await page.getByRole("button", { name: "Previous week", exact: true }).click();
  await expect(task).toBeVisible();
});

test("turning off Tasks with due dates in settings hides the tasks", async ({ page }) => {
  await addDueTask(page, "Water the allotment");
  await open(page, "/calendar/week?d=2026-11-02");
  const task = page.getByRole("link", { name: /Water the allotment/ });
  await expect(task).toBeVisible();
  const section = await settings(page);
  const show = section.getByRole("checkbox", { name: "Show tasks with due dates", exact: true });
  await expect(show).toBeChecked();
  await show.uncheck();
  await open(page, "/calendar/week?d=2026-11-02");
  // The setting reached this page (showTasks checks the switch is off). Turn it on to see the
  // task once the tasks have loaded, then off: only then does a missing task mean "hidden".
  await showTasks(page, true);
  await expect(task).toBeVisible();
  await showTasks(page, false);
  await expect(task).toHaveCount(0);
  await page.reload();
  await expect(page.getByText(/events loaded/)).toBeAttached();
  await showTasks(page, true);
  await expect(task).toBeVisible();
});

test("choosing an event time zone keeps the typed time and previews it in the viewer's zone", async ({
  page,
}) => {
  const editor = await newEventEditor(page, "Call with New York");
  const zone = editor.getByLabel("Time zone", { exact: true });
  await expect(zone).toHaveValue("");
  await expect(zone.locator("option").first()).toHaveText("Your time zone: London (Europe)");
  await zone.selectOption("America/New_York");
  await expect(editor.getByLabel("Start date", { exact: true })).toHaveValue("2026-11-03");
  await expect(editor.getByLabel("Start time", { exact: true })).toHaveValue("10:00");
  await expect(editor.getByRole("status").filter({ hasText: "London time" })).toHaveText(
    "Tue 3 Nov, 15:00–16:00 London time (5 hours ahead)",
  );
});

test("an event saved in another time zone shows at the viewer's time with its own clock in details", async ({
  page,
}) => {
  const editor = await newEventEditor(page, "Call with New York");
  await editor.getByLabel("Time zone", { exact: true }).selectOption("America/New_York");
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor).toBeHidden();
  const chip = page.getByRole("button", { name: "Call with New York, 15:00–16:00, Personal" });
  await chip.click();
  const ownClock = page.getByText("Tue 3 Nov, 10:00–11:00 New York time (5 hours behind)", {
    exact: true,
  });
  await expect(ownClock).toBeVisible();
  // The address keeps the event open; a phone shows it over the week.
  await page.reload();
  await expect(ownClock).toBeVisible();
  await page.getByRole("button", { name: "Close event details", exact: true }).click();
  await expect(chip).toBeVisible();
});

test("a second time zone from settings adds its own column of hours to the week", async ({
  page,
}) => {
  await open(page, "/calendar/week?d=2026-11-03");
  await expect(page.locator(".cal-two-zones")).toHaveCount(0);
  const section = await settings(page);
  await section.getByLabel("Second time zone", { exact: true }).selectOption("America/New_York");
  await open(page, "/calendar/week?d=2026-11-03");
  const zones = page.locator(".cal-two-zones");
  await expect(zones.locator('[aria-hidden="true"]')).toHaveText(["GMT-5", "GMT"]);
  // Screen readers hear both zones by name (the hour column itself is hidden from them).
  await expect(zones.locator(".sr-only")).toHaveText("Times in New York (GMT-5) and London (GMT)");
  await expect(page.locator(".cal-hour-gutter > span").nth(15)).toHaveText("10:0015:00");
  await page.reload();
  await expect(page.locator(".cal-hour-gutter > span").nth(15)).toHaveText("10:0015:00");
  await accessible(page);
  // In the week New York leaves summer time (Sun 1 Nov), the column follows the selected
  // day and the header says the gap changes during the week.
  await open(page, "/calendar/week?d=2026-11-01");
  await expect(zones.locator(".cal-zone-note")).toHaveText("Clocks change Sun 1 Nov");
  await expect(zones).toHaveAttribute(
    "title",
    "New York changes its clocks on Sun 1 Nov. The New York times beside the grid are for Sun 1 Nov.",
  );
  await expect(page.locator(".cal-hour-gutter > span").nth(12)).toHaveText("07:0012:00");
  await open(page, "/calendar/week?d=2026-10-26");
  await expect(page.locator(".cal-hour-gutter > span").nth(12)).toHaveText("08:0012:00");
});

test("the suite Settings sidebar links to Calendar settings", async ({ page }) => {
  await page.goto("/settings/account");
  if ((page.viewportSize()?.width ?? 1280) < 1024)
    await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
  const sidebar = page
    .getByRole("navigation", { name: "Settings sections", exact: true })
    .filter({ visible: true });
  await sidebar.getByRole("link", { name: "Calendar", exact: true }).click();
  await expect(page).toHaveURL(/\/calendar\/settings$/);
  await expect(page.getByRole("region", { name: "Calendar settings", exact: true })).toBeVisible();
});
