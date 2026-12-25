// AUTHORED-BY Claude Opus 5.6
import { expect, type Page, test } from "@playwright/test";
import { accessible, editDemo, eventEditor, prepareCalendar } from "./fixtures";

// The clock stands at 12:00 on Sunday 1 November 2026.
test.use({ locale: "en-GB", timezoneId: "Europe/London" });
test.beforeEach(({ page }) => prepareCalendar(page));

const wide = (page: Page) => (page.viewportSize()?.width ?? 1280) >= 1024;
async function open(page: Page, address = "/calendar/week?d=2026-11-01") {
  await page.goto(address);
  await expect(page.getByText(/events loaded/)).toBeAttached();
}
const event = (page: Page, name: string) =>
  page.getByRole("button", { name: new RegExp(`^${name},`) }).first();
const details = (page: Page) => page.locator(".cal-details");
const slot = (page: Page, at: string) => page.locator(`[data-slot="${at}"]`);
const standUp = (page: Page) =>
  page.locator('[data-event-day="2026-10-26"]').getByRole("button", { name: /^Team stand-up,/ });

test("letters stay with an open menu or question instead of moving the calendar behind it", async ({
  page,
}) => {
  await open(page);
  const address = page.url();
  if (!wide(page)) await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
  const trigger = page.getByRole("button", { name: "Personal calendar menu", exact: true });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  // Typed in a menu, a letter goes to the item it begins.
  await page.keyboard.press("d");
  await expect(menu.getByRole("menuitem", { name: /^D/ }).first()).toBeFocused();
  await expect(page).toHaveURL(address);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await open(page);
  await standUp(page).press("Enter");
  await details(page).getByRole("button", { name: "Delete", exact: true }).press("Enter");
  const question = page.getByRole("alertdialog", { name: "Delete recurring event" });
  await expect(question).toBeVisible();
  const opened = page.url();
  for (const key of ["m", "t", "c", "e"]) await page.keyboard.press(key);
  await expect(question).toBeVisible();
  await expect(page).toHaveURL(opened);
});

test("letters don't edit the open event from a menu elsewhere on the page", async ({ page }) => {
  test.skip(!wide(page), "the details cover the calendars on a phone");
  await open(page);
  await standUp(page).press("Enter");
  await expect(details(page)).toBeVisible();
  await page.getByRole("button", { name: "Personal calendar menu", exact: true }).press("Enter");
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("e");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toBeHidden();
  // Escape closed the menu alone, and "e" did not open the editor.
  await expect(details(page)).toBeVisible();
  await expect(page).toHaveURL(/\/calendar\/week/);
});

test("Escape in the delete question closes the question and keeps the event open", async ({
  page,
}) => {
  await open(page);
  await standUp(page).press("Enter");
  await details(page).getByRole("button", { name: "Delete", exact: true }).press("Enter");
  const question = page.getByRole("alertdialog", { name: "Delete recurring event" });
  await expect(question).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(question).toBeHidden();
  await expect(details(page)).toBeVisible();
  await expect(page).toHaveURL(/[?&]event=/);
  // Only the next one closes the event.
  await page.keyboard.press("Escape");
  await expect(details(page)).toHaveCount(0);
  await expect(standUp(page)).toBeFocused();
});

// A quick Escape used to close the event with the question, which didn't have the keyboard yet.
test("Escape closes the delete question alone wherever the keyboard is", async ({ page }) => {
  await open(page);
  await standUp(page).press("Enter");
  await details(page).getByRole("button", { name: "Delete", exact: true }).press("Enter");
  const question = page.getByRole("alertdialog", { name: "Delete recurring event" });
  await expect(question).toBeVisible();
  await page.evaluate(() =>
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    ),
  );
  await expect(question).toBeHidden();
  await expect(details(page)).toBeVisible();
});

test("deleting an open event leaves the keyboard at its day and time, or on the next event", async ({
  page,
}) => {
  await open(page);
  const at = await event(page, "Dinner with friends").evaluate((button) => {
    const [, start] = JSON.parse((button as HTMLElement).dataset.occurrence as string);
    const time = new Date(start);
    return `${time.toLocaleDateString("sv")}:${time.getHours() * 2 + Math.floor(time.getMinutes() / 30)}`;
  });
  await event(page, "Dinner with friends").press("Enter");
  const heading = page.getByRole("heading", { name: "Dinner with friends", exact: true });
  await expect(heading).toBeVisible();
  await details(page).getByRole("button", { name: "Delete", exact: true }).press("Enter");
  await expect(heading).toHaveCount(0);
  await expect(slot(page, at)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(slot(page, at)).not.toBeFocused();

  await open(page, "/calendar/agenda?d=2026-11-01");
  const rows = page.locator(".cal-agenda button.cal-event");
  const next = await rows.nth(1).getAttribute("data-occurrence");
  await rows.first().press("Enter");
  await details(page).getByRole("button", { name: "Delete", exact: true }).press("Enter");
  const question = page.getByRole("alertdialog");
  await expect(question.or(page.getByText(/^Deleted '/).first())).toBeVisible();
  if (await question.isVisible())
    await question.getByRole("button", { name: "This event", exact: true }).press("Enter");
  await expect(page.locator(`[data-occurrence='${next}']`).first()).toBeFocused();
});

test("saving an event puts the keyboard on it, moved or new; deleting goes to its time", async ({
  page,
}) => {
  await open(page);
  const edit = async (name: string) => {
    await event(page, name).press("Enter");
    await details(page).getByRole("button", { name: "Edit", exact: true }).press("Enter");
    await expect(eventEditor(page).getByLabel("Title", { exact: true })).toHaveValue(name);
    return eventEditor(page);
  };
  let form = await edit("Dinner with friends");
  await form.getByLabel("Title", { exact: true }).fill("Supper");
  await form.getByLabel("Start date", { exact: true }).fill("2026-10-29");
  await form.getByLabel("Start time", { exact: true }).fill("16:00");
  await form.getByRole("button", { name: "Save", exact: true }).press("Enter");
  await expect(form).toBeHidden();
  await expect(event(page, "Supper")).toBeFocused();
  await expect(slot(page, "2026-10-29:32")).toHaveAccessibleName(/16:00, Supper$/);

  // Closed with nothing changed, the form gives the same place back.
  form = await edit("Supper");
  await form.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(form).toBeHidden();
  await expect(event(page, "Supper")).toBeFocused();

  form = await edit("Supper");
  await form.getByRole("button", { name: "Delete", exact: true }).press("Enter");
  await expect(form).toBeHidden();
  await expect(slot(page, "2026-10-29:32")).toBeFocused();

  await page.keyboard.press("c");
  form = eventEditor(page);
  await form.getByLabel("Title", { exact: true }).fill("Choir");
  await form.getByLabel("Start date", { exact: true }).fill("2026-10-30");
  await form.getByRole("button", { name: "Save", exact: true }).press("Enter");
  await expect(form).toBeHidden();
  await expect(event(page, "Choir")).toBeFocused();

  await open(page, "/calendar/month?d=2026-11-01");
  await page.keyboard.press("c");
  form = eventEditor(page);
  await form.getByLabel("Title", { exact: true }).fill("Swim");
  await form.getByLabel("Start date", { exact: true }).fill("2026-11-18");
  await form.getByRole("button", { name: "Save", exact: true }).press("Enter");
  await expect(form).toBeHidden();
  // A phone lists the day of an event just saved under the month, and the event with it.
  await expect(event(page, "Swim")).toBeFocused();
});

test("times and days say what is on them", async ({ page }) => {
  await open(page);
  await expect(slot(page, "2026-10-26:19")).toHaveAccessibleName(
    "Monday 26 October, 09:30, Team stand-up",
  );
  await expect(slot(page, "2026-10-26:14")).toHaveAccessibleName("Monday 26 October, 07:00");
  await open(page, "/calendar/month?d=2026-11-01");
  const day = page.locator('.cal-month [data-day="2026-11-02"]');
  await expect(day).toHaveAccessibleName(/2 November 2026.*, \d+ events?/);
  await expect(page.locator('.cal-month [data-day="2026-11-29"]')).toHaveAccessibleName(
    /29 November 2026$/,
  );
  await accessible(page);
});

test("an end before the start is marked on the end's own fields, which take focus", async ({
  page,
}) => {
  await open(page);
  await page.keyboard.press("c");
  const form = eventEditor(page);
  await form.getByLabel("Title", { exact: true }).fill("Backwards");
  const date = form.getByLabel("End date", { exact: true });
  const time = form.getByLabel("End time", { exact: true });
  await date.fill("2026-10-31");
  await form.getByRole("button", { name: "Save", exact: true }).press("Enter");
  await expect(date).toBeFocused();
  for (const field of [date, time]) {
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(field).toHaveAccessibleDescription("End must be after start.");
  }
  await expect(form.getByLabel("Start date", { exact: true })).not.toHaveAttribute("aria-invalid");
  await accessible(page);
  await date.fill("2026-11-02");
  await expect(date).not.toHaveAttribute("aria-invalid");
  await expect(form.getByRole("alert")).toHaveCount(0);
});

test("Choose date starts on the selected day, where the arrow keys move", async ({ page }) => {
  await open(page, "/calendar/week?d=2026-11-11");
  await page.getByRole("button", { name: "Choose date", exact: true }).press("Enter");
  const picker = page.getByRole("dialog", { name: "Choose date", exact: true });
  await expect(picker.getByRole("button", { name: /November 11/ })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(picker.getByRole("button", { name: /November 12/ })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/d=2026-11-12/);
});

test("the calendar is no landmark named after uploading, and colours have names", async ({
  page,
}) => {
  await open(page);
  await expect(page.getByRole("region", { name: /Upload to/ })).toHaveCount(0);
  if (!wide(page)) await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
  await page.getByRole("button", { name: "Create calendar", exact: true }).click();
  const colours = page.getByRole("group", { name: "Colour", exact: true }).getByRole("radio");
  await expect(colours).toHaveCount(8);
  expect(
    await colours.evaluateAll((all) => all.map((one) => one.getAttribute("aria-label"))),
  ).toEqual(["Brown", "Blue", "Green", "Purple", "Red", "Teal", "Olive", "Pink"]);
});

test("without a calendar the form names the one it will make, beside its colour", async ({
  page,
}) => {
  await open(page);
  await editDemo(page, "no-calendars");
  await page.goto("/calendar/e/new?d=2026-11-01");
  const choice = eventEditor(page).locator(".cal-calendar-select");
  await expect(choice.getByRole("combobox")).toHaveValue("first-calendar");
  await expect(choice.locator(".cal-swatch")).toHaveAttribute("style", /background-color/);
});
