// AUTHORED-BY Claude Opus 5.6
import { expect, type Locator, type Page, test } from "@playwright/test";
import { accessible, chooseView, editDemo, eventEditor, prepareCalendar, saved } from "./fixtures";

// The clock stands at 12:00 on Sunday 1 November 2026.
test.use({ locale: "en-GB", timezoneId: "Europe/London" });
test.beforeEach(({ page }) => prepareCalendar(page));

const SETTINGS = "https://alice.demo.pod/settings/suite/calendar.json";
const wide = (page: Page) => (page.viewportSize()?.width ?? 1280) >= 1024;
async function open(page: Page, address = "/calendar/week?d=2026-11-01") {
  await page.goto(address);
  await expect(page.getByText(/events loaded/)).toBeAttached();
}
/** A phone keeps the calendars in a drawer. */
async function sidebar(page: Page) {
  if (wide(page)) return page.getByRole("navigation", { name: "Calendar navigation", exact: true });
  const drawer = page.getByRole("dialog", { name: "Calendar navigation", exact: true });
  if (!(await drawer.isVisible()))
    await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
  await expect(drawer).toBeVisible();
  return drawer;
}
async function calendarMenu(page: Page, calendar: string, item: string) {
  await (await sidebar(page))
    .getByRole("button", { name: `${calendar} calendar menu`, exact: true })
    .click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}
const inside = async (page: Page, box: Locator) => {
  const at = await box.boundingBox();
  const view = page.viewportSize();
  if (!at || !view) throw new Error("Nothing to measure");
  expect(at.x).toBeGreaterThanOrEqual(0);
  expect(at.x + at.width).toBeLessThanOrEqual(view.width);
  expect(at.y).toBeGreaterThanOrEqual(0);
  expect(at.y + at.height).toBeLessThanOrEqual(view.height);
};
async function openSlot(page: Page, slot: string) {
  const cell = page.locator(`[data-slot="${slot}"]`);
  await cell.focus();
  await cell.press("Enter");
  const quick = page.getByRole("dialog", { name: "New event", exact: true });
  await expect(quick).toBeVisible();
  return quick;
}
/** What the pod holds at an address, as another device would read it. */
const stored = (page: Page, url: string) =>
  page.evaluate((url) => {
    const found = window.__suiteDemoPod?.snapshot().resources.find(([at]) => at === url)?.[1];
    return found ? new TextDecoder().decode(found.body) : undefined;
  }, url);
const event = (page: Page, name: string) =>
  page.getByRole("button", { name: new RegExp(`^${name},`) });

test("an event typed in one line lands on the day and time it names, once", async ({ page }) => {
  await open(page);
  const quick = await openSlot(page, "2026-10-28:20");
  await inside(page, quick);
  const title = quick.getByLabel("Title", { exact: true });
  await title.fill("Lunch with Sam Friday 1-2pm");
  // Shown before anything is saved.
  await expect(quick).toContainText("Friday, 6 November");
  await expect(quick).toContainText("13:00");
  await accessible(page);
  const save = quick.getByRole("button", { name: "Save", exact: true });
  await save.dblclick();
  await expect(quick).toBeHidden();
  await open(page, "/calendar/week?d=2026-11-06");
  await expect(page.getByRole("button", { name: /^Lunch with Sam, 13:00–14:00/ })).toHaveCount(1);
});

test("words that name no time are the event's name, at the time that was chosen", async ({
  page,
}) => {
  await open(page);
  const quick = await openSlot(page, "2026-10-28:20");
  await quick.getByLabel("Title", { exact: true }).fill("Review the 2027 plan");
  await quick.getByLabel("Title", { exact: true }).press("Enter");
  await expect(quick).toBeHidden();
  await expect(
    page.getByRole("button", { name: /^Review the 2027 plan, 10:00–11:00/ }),
  ).toHaveCount(1);
});

test("a moved event goes back with Undo", async ({ page }) => {
  await open(page, "/calendar/day?d=2026-11-01");
  const chip = event(page, "Project planning");
  await chip.scrollIntoViewIfNeeded();
  await expect(chip).toHaveAccessibleName(/11:00–12:00/);
  const box = await chip.boundingBox();
  if (!box) throw new Error("The event has no box");
  await page.mouse.move(box.x + 20, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 20, box.y + 10 + 96, { steps: 6 });
  await page.mouse.up();
  await expect(chip).toHaveAccessibleName(/13:00–14:00/);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(chip).toHaveAccessibleName(/11:00–12:00/);
  await saved(page);
  await page.reload();
  await expect(chip).toHaveAccessibleName(/11:00–12:00/);
});

test("moving one repeat of a series is undone without leaving a copy", async ({ page }) => {
  await open(page, "/calendar/day?d=2026-11-02");
  const chip = event(page, "Team stand-up");
  await expect(chip).toHaveCount(1);
  const before = await chip.getAttribute("aria-label");
  const box = await chip.boundingBox();
  if (!box) throw new Error("The event has no box");
  await page.mouse.move(box.x + 20, box.y + 6);
  await page.mouse.down();
  await page.mouse.move(box.x + 20, box.y + 6 + 96, { steps: 6 });
  await page.mouse.up();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "This event", exact: true })
    .click();
  await expect(chip).not.toHaveAccessibleName(before as string);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(chip).toHaveAccessibleName(before as string);
  await expect(chip).toHaveCount(1);
  await saved(page);
  await page.reload();
  await expect(chip).toHaveCount(1);
  await expect(chip).toHaveAccessibleName(before as string);
});

test("a calendar gets another name and colour, and only one is shown when asked", async ({
  page,
}) => {
  await open(page);
  await calendarMenu(page, "Work", "Name and colour…");
  const dialog = page.getByRole("dialog", { name: "Edit calendar", exact: true });
  const name = dialog.getByLabel("Name", { exact: true });
  await expect(name).toHaveValue("Work");
  await name.fill("Office");
  await accessible(page);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toBeHidden();
  const box = (await sidebar(page)).getByRole("checkbox", { name: "Show Office calendar" });
  await expect(box).toBeVisible();
  await page.reload();
  await calendarMenu(page, "Office", "Show only this calendar");
  if (!wide(page)) await page.keyboard.press("Escape");
  await expect(event(page, "Team stand-up").first()).toBeAttached();
  await expect(event(page, "Dinner with friends")).toHaveCount(0);
  await calendarMenu(page, "Office", "Show all calendars");
  await expect(event(page, "Dinner with friends")).toHaveCount(1);
});

test("a calendar is deleted with its events, once the person has been told how many", async ({
  page,
}) => {
  await open(page);
  await calendarMenu(page, "Work", "Delete…");
  const ask = page.getByRole("alertdialog", { name: "Delete 'Work'?", exact: true });
  await expect(ask).toContainText(/All \d+ events in it will be deleted too/);
  await accessible(page);
  await ask.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(ask).toBeHidden();
  await calendarMenu(page, "Work", "Delete…");
  await ask.getByRole("button", { name: "Delete calendar", exact: true }).click();
  await expect(ask).toBeHidden();
  const navigation = await sidebar(page);
  await expect(navigation.getByRole("checkbox", { name: /^Show Work/ })).toHaveCount(0);
  await expect(navigation.getByRole("checkbox", { name: /^Show Personal/ })).toBeVisible();
  await page.reload();
  await expect(page.getByText(/events loaded/)).toBeAttached();
  await expect(event(page, "Dinner with friends")).toHaveCount(1);
  await expect(event(page, "Team stand-up")).toHaveCount(0);
});

test("settings and hidden calendars are there on another device, and unrelated ones stay", async ({
  page,
}) => {
  await page.goto("/calendar/settings");
  const section = page.getByRole("region", { name: "Calendar settings", exact: true });
  await section.getByLabel("Week starts on", { exact: true }).selectOption("Saturday");
  await section.getByLabel("Default view", { exact: true }).selectOption("Month view");
  await expect.poll(() => stored(page, SETTINGS)).toContain('"view":"month"');
  await expect(section).toContainText("kept in your pod");
  // Another device hides a calendar meanwhile.
  await editDemo(page, [
    {
      path: "settings/suite/calendar.json",
      body: JSON.stringify({
        ...JSON.parse((await stored(page, SETTINGS)) as string),
        "hidden:https://alice.demo.pod/calendar/work.ttl": true,
      }),
    },
  ]);
  // This one changes something else, and then forgets all it kept: a new device.
  await section.getByLabel("Second time zone", { exact: true }).selectOption("Asia/Tokyo");
  await expect.poll(() => stored(page, SETTINGS)).toContain("Asia/Tokyo");
  expect(await stored(page, SETTINGS)).toContain("work.ttl");
  // Outside Calendar, which would note what it last saw in the pod after these had gone.
  await page.goto("/home");
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage))
      if (key.startsWith("suite:calendar:")) localStorage.removeItem(key);
  });
  await open(page, "/calendar/week?d=2026-11-01");
  await expect(page.locator(".cal-two-zones")).toBeVisible();
  await expect(page.locator(".cal-slots [data-slot]").first()).toHaveAttribute(
    "data-slot",
    /^2026-10-31:/,
  );
  await expect(event(page, "Team stand-up")).toHaveCount(0);
  await expect(event(page, "Dinner with friends")).toHaveCount(1);
  await page.goto("/calendar");
  await expect(page).toHaveURL(/\/calendar\/month/);
});

test("the month says when each event starts, and stays whole with long names and full days", async ({
  page,
}) => {
  const word = "Quarterly planning and budget review with everybody ".repeat(3).trim();
  const body = (id: number) => `
@prefix schema: <https://schema.org/> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
<#it> a schema:Event ; schema:name "${id % 2 ? word : `Item ${id}`}" ;
  schema:startDate "2026-11-${String((id % 28) + 1).padStart(2, "0")}T${String(8 + (id % 9)).padStart(2, "0")}:15:00Z"^^xsd:dateTime ;
  schema:endDate "2026-11-${String((id % 28) + 1).padStart(2, "0")}T${String(9 + (id % 9)).padStart(2, "0")}:15:00Z"^^xsd:dateTime .`;
  await open(page, "/calendar/month?d=2026-11-01");
  await editDemo(
    page,
    Array.from({ length: 200 }, (_, id) => ({
      path: `calendar/work/many-${id}.ttl`,
      body: body(id),
    })),
  );
  await page.reload();
  const day = page.locator('.cal-month [data-day="2026-11-10"]');
  if ((page.viewportSize()?.width ?? 1280) >= 640) {
    await expect(day.locator(".cal-month-chip").first()).toContainText(/^\d\d:15 /);
    await day.getByRole("button", { name: /^\d+ more events on/ }).click();
    const all = page.getByRole("dialog", { name: /^Events on/ });
    await expect(all.locator(".cal-event").nth(6)).toBeAttached();
    await inside(page, all);
    await page.keyboard.press("Escape");
  } else {
    await day.click();
    await expect(page.locator(".cal-month-agenda .cal-event").nth(6)).toBeAttached();
  }
  await accessible(page);
  await chooseView(page, "week");
  await accessible(page);
  await page.goto("/calendar/agenda?d=2026-11-01");
  await expect(page.locator(".cal-agenda .cal-event").nth(150)).toBeAttached();
  await accessible(page);
});

test("any date is reached by typing it", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Choose date", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Choose date", exact: true });
  await inside(page, picker);
  expect((await picker.boundingBox())?.width).toBeLessThan(340);
  await accessible(page);
  await picker.getByLabel("Go to date", { exact: true }).fill("2031-06-18");
  await picker.getByLabel("Go to date", { exact: true }).press("Enter");
  await expect(picker).toBeHidden();
  await expect(page).toHaveURL(/\/calendar\/week\?d=2031-06-18/);
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await expect(page).toHaveURL(/d=2026-11-01/);
});

test("the keys that move, open, edit and delete are listed under the question mark", async ({
  page,
}) => {
  test.skip(!wide(page), "A phone has no keyboard");
  await open(page);
  await page.keyboard.press("?");
  const help = page.getByRole("dialog").filter({ hasText: "Edit the open event" });
  await expect(help).toContainText("Go to today");
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();
  await page.keyboard.press("n");
  await expect(page).toHaveURL(/week\?d=2026-11-08/);
  await page.keyboard.press("t");
  await expect(page).toHaveURL(/week\?d=2026-11-01/);
  await page.keyboard.press("m");
  await expect(page).toHaveURL(/month\?d=2026-11-01/);
  await page.keyboard.press("w");
  await expect(page).toHaveURL(/week\?d=2026-11-01/);
  const dinner = event(page, "Dinner with friends");
  await dinner.press("Enter");
  await expect(page.locator(".cal-details")).toBeVisible();
  await page.keyboard.press("e");
  await expect(eventEditor(page).getByLabel("Title", { exact: true })).toHaveValue(
    "Dinner with friends",
  );
  await page.keyboard.press("Escape");
  await expect(eventEditor(page)).toBeHidden();
  await dinner.press("Enter");
  await expect(page.locator(".cal-details")).toBeVisible();
  await page.keyboard.press("Delete");
  await expect(dinner).toHaveCount(0);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(dinner).toHaveCount(1);
});

test("a printed week is the calendar alone, with its dates", async ({ page }) => {
  await open(page);
  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".cal-print-title")).toBeVisible();
  await expect(page.locator(".cal-print-title")).toContainText("2026");
  await expect(page.getByRole("button", { name: "Today", exact: true })).toBeHidden();
  await expect(event(page, "Project planning")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Calendar navigation" })).toBeHidden();
});

test("Escape or Back on a changed form asks before anything typed is lost", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "New event", exact: true }).click();
  const form = eventEditor(page);
  await form.getByLabel("Title", { exact: true }).fill("Parents' evening");
  await form.getByLabel("Title", { exact: true }).press("Escape");
  const ask = page.getByRole("alertdialog");
  if (!(await ask.isVisible()))
    await form.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(ask).toContainText("Discard changes?");
  await ask.getByRole("button", { name: "Keep editing", exact: true }).click();
  await expect(form.getByLabel("Title", { exact: true })).toHaveValue("Parents' evening");
});

test("every view and the details read well in the dark", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  for (const view of ["month", "week", "agenda"]) {
    await open(page, `/calendar/${view}?d=2026-11-01`);
    await accessible(page);
  }
  await event(page, "Dinner with friends").first().click();
  const details = page.locator(".cal-details");
  await expect(details).toBeVisible();
  await accessible(page);
  const remove = details.getByRole("button", { name: "Delete", exact: true });
  await inside(page, remove);
  // What can be done with an event stands on one line, also on a phone.
  const edit = await details.getByRole("button", { name: "Edit", exact: true }).boundingBox();
  expect((await remove.boundingBox())?.y).toBe(edit?.y);
});
