// AUTHORED-BY Claude Opus 5.6
import { expect, type Page, test } from "@playwright/test";
import {
  accessible,
  chooseView,
  eventEditor,
  openOptions,
  prepareCalendar,
  saved,
} from "./fixtures";

// The clock stands at 12:00 on Sunday 1 November 2026.
test.use({ locale: "en-GB", timezoneId: "Europe/London" });
test.beforeEach(({ page }) => prepareCalendar(page));

const phone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 640;
async function open(page: Page, address = "/calendar/week?d=2026-11-01") {
  await page.goto(address);
  await expect(page.getByText(/events loaded/)).toBeAttached();
}
const details = (page: Page, name: string) => page.getByRole("heading", { name, exact: true });
const times = async (page: Page) => {
  const form = eventEditor(page);
  await expect(form).toBeVisible();
  const value = (label: string) => form.getByLabel(label, { exact: true }).first().inputValue();
  return [
    await value("Start date"),
    await value("Start time"),
    await value("End date"),
    await value("End time"),
  ];
};

test("a form with unsaved work asks before the page closes, an untouched one doesn't", async ({
  page,
}) => {
  await open(page);
  await page.getByRole("button", { name: "New event", exact: true }).click();
  const asks = () =>
    page.evaluate(() => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    });
  await expect(eventEditor(page).getByLabel("Title", { exact: true })).toBeVisible();
  expect(await asks()).toBe(false);
  await eventEditor(page).getByLabel("Title", { exact: true }).fill("Choir");
  await expect.poll(asks).toBe(true);
});

test("New event starts at the next full hour today and at 09:00 on another day", async ({
  page,
}) => {
  await open(page);
  await page.getByRole("button", { name: "New event", exact: true }).click();
  expect(await times(page)).toEqual(["2026-11-01", "13:00", "2026-11-01", "14:00"]);
  await expect(eventEditor(page).getByLabel("Title", { exact: true })).toBeFocused();
  await accessible(page);
  await open(page, "/calendar/day?d=2026-11-04");
  // The shortcut does what the button does.
  await page.keyboard.press("c");
  expect(await times(page)).toEqual(["2026-11-04", "09:00", "2026-11-04", "10:00"]);
});

test("moving the start keeps the event's length; the rest waits behind one line", async ({
  page,
}) => {
  await open(page);
  await page.getByRole("button", { name: "New event", exact: true }).click();
  const form = eventEditor(page);
  await form.getByLabel("Title", { exact: true }).fill("Choir");
  await form.getByLabel("End time", { exact: true }).fill("15:30");
  await form.getByLabel("Start time", { exact: true }).fill("22:00");
  expect(await times(page)).toEqual(["2026-11-01", "22:00", "2026-11-02", "00:30"]);
  const summary = form.locator(".cal-options-summary");
  await expect(summary).toHaveText("Does not repeat · No reminders");
  await openOptions(form);
  await form.getByRole("button", { name: "Add reminder", exact: true }).click();
  await form
    .getByLabel("Reminder 1", { exact: true })
    .selectOption({ label: "Another time before…" });
  await form.getByLabel("Reminder 1: how many", { exact: true }).fill("3");
  await form.getByLabel("Reminder 1: unit", { exact: true }).selectOption("hours");
  await expect(summary).toHaveText("Does not repeat · Reminder 3 hours before");
  await accessible(page);
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await expect(form).toBeHidden();
  await chooseView(page, "agenda");
  // An evening that runs past midnight stands on both days.
  await page
    .getByRole("button", { name: /^Choir, 22:00–00:30/ })
    .first()
    .click();
  await expect(page.getByRole("list", { name: "Reminders" })).toHaveText("3 hours before");
});

test("dragging over the empty grid makes an event of that length", async ({ page }) => {
  test.skip(phone(page), "dragging over the grid is for a mouse; a tap makes an event on a phone");
  await open(page, "/calendar/week?d=2026-11-03");
  const from = page.locator('[data-slot="2026-11-05:28"]');
  await from.scrollIntoViewIfNeeded();
  const start = await from.boundingBox();
  const end = await page.locator('[data-slot="2026-11-05:30"]').boundingBox();
  if (!start || !end) throw new Error("Slots have no box");
  await page.mouse.move(start.x + 40, start.y + 6);
  await page.mouse.down();
  await page.mouse.move(end.x + 40, end.y + end.height - 6, { steps: 8 });
  await page.mouse.up();
  const quick = page.getByRole("dialog", { name: "New event", exact: true });
  await expect(quick.getByRole("status")).toContainText(/14:00\s?–\s?15:30/);
  await quick.getByLabel("Title", { exact: true }).fill("Workshop");
  await quick.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Workshop, 14:00–15:30, Personal", exact: true }),
  ).toBeVisible();
});

test("an open event has its own address: reload, Back and Forward follow it", async ({ page }) => {
  await open(page, "/calendar/agenda?d=2026-11-01");
  await page
    .getByRole("button", { name: /^Team stand-up,/ })
    .first()
    .click();
  await expect(details(page, "Team stand-up")).toBeVisible();
  await expect(page).toHaveURL(/[?&]event=.+&at=2026-11-02T09%3A30/);
  await page.reload();
  await expect(details(page, "Team stand-up")).toBeVisible();
  await page.goBack();
  await expect(details(page, "Team stand-up")).toHaveCount(0);
  await expect(page).toHaveURL(/\/calendar\/agenda\?d=2026-11-01$/);
  await page.goForward();
  await expect(details(page, "Team stand-up")).toBeVisible();
  await page.getByRole("button", { name: "Close event details", exact: true }).click();
  await expect(page).not.toHaveURL(/event=/);
});

test("a deleted event comes back with Undo, and one repeat goes without the others", async ({
  page,
}) => {
  await open(page, "/calendar/agenda?d=2026-11-01");
  const dinner = page.getByRole("button", { name: /^Dinner with friends,/ });
  await dinner.click();
  await page.locator(".cal-details").getByRole("button", { name: "Delete", exact: true }).click();
  await expect(dinner).toHaveCount(0);
  await expect(details(page, "Dinner with friends")).toHaveCount(0);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(dinner).toHaveCount(1);
  await saved(page);
  await page.reload();
  await expect(dinner).toHaveCount(1);
  const standUps = page.getByRole("button", { name: /^Team stand-up,/ });
  await expect(standUps.first()).toBeVisible();
  const before = await standUps.count();
  await standUps.first().click();
  await page.locator(".cal-details").getByRole("button", { name: "Delete", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "This event", exact: true })
    .click();
  await expect(standUps).toHaveCount(before - 1);
  await page.getByRole("button", { name: "Undo", exact: true }).first().click();
  await expect(standUps).toHaveCount(before);
});

test("Duplicate opens the editor on a copy that is saved as its own event", async ({ page }) => {
  await open(page, "/calendar/agenda?d=2026-11-01");
  const dinner = page.getByRole("button", { name: /^Dinner with friends,/ });
  await dinner.click();
  await page
    .locator(".cal-details")
    .getByRole("button", { name: "Duplicate", exact: true })
    .click();
  const form = eventEditor(page);
  await expect(form.getByLabel("Title", { exact: true })).toHaveValue("Dinner with friends");
  await form.getByLabel("Start date", { exact: true }).fill("2026-11-08");
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await expect(form).toBeHidden();
  await expect(dinner).toHaveCount(2);
});

test("a place opens a map only when asked, and links in the description are safe", async ({
  page,
}) => {
  const requests: string[] = [];
  page.on("request", (request) => {
    if (/openstreetmap|example\.org/.test(request.url())) requests.push(request.url());
  });
  await open(page);
  await page.getByRole("button", { name: "New event", exact: true }).click();
  const form = eventEditor(page);
  await form.getByLabel("Title", { exact: true }).fill("Boat trip");
  await form.getByLabel("Location", { exact: true }).fill("Harbour café, Bristol");
  await form.getByLabel("Description", { exact: true }).fill("Tickets: https://example.org/boat");
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await expect(form).toBeHidden();
  await chooseView(page, "agenda");
  await page.getByRole("button", { name: /^Boat trip,/ }).click();
  await expect(
    page.getByRole("link", { name: "Harbour café, Bristol (opens OpenStreetMap)" }),
  ).toHaveAttribute(
    "href",
    "https://www.openstreetmap.org/search?query=Harbour%20caf%C3%A9%2C%20Bristol",
  );
  await expect(page.getByRole("link", { name: "https://example.org/boat" })).toHaveAttribute(
    "rel",
    /noopener/,
  );
  await accessible(page);
  expect(requests).toEqual([]);
});

test("the week opens near now and marks today and the time", async ({ page }) => {
  await open(page);
  await expect(page.locator(".cal-now")).toBeInViewport();
  await expect(page.locator('[data-event-day="2026-11-01"]')).toHaveAttribute("data-today", "true");
  if (!phone(page)) return;
  // A phone's toolbar takes at most two short rows, and the week shows days that can be read.
  expect((await page.locator(".cal-toolbar").boundingBox())?.height).toBeLessThanOrEqual(112);
  const day = await page.locator('[data-event-day="2026-11-01"]').boundingBox();
  expect(day?.width).toBeGreaterThanOrEqual(85);
});

test("search lists a series once and events by day", async ({ page }) => {
  await open(page, "/calendar/week?d=2026-11-01");
  await page.goto("/calendar/search?q=team%20stand&d=2026-11-01");
  await expect(page.getByText("1 event found", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Coming up", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Mon 2 Nov 2026", exact: true })).toBeVisible();
  await accessible(page);
  await page.getByRole("button", { name: /^Team stand-up,.*Weekly on Mon, Wed, Fri$/ }).click();
  await expect(details(page, "Team stand-up")).toBeVisible();
});

test("a phone's drawer shows every day of the small month", async ({ page }) => {
  test.skip(!phone(page), "the small month is beside the calendar on a wide window");
  await open(page);
  await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: "Calendar navigation", exact: true });
  const edge = await drawer.boundingBox();
  // Seven days at a finger's width once ran past the drawer and hid the weekend.
  const sunday = await drawer.getByRole("button", { name: /Sunday, November 8/ }).boundingBox();
  if (!edge || !sunday) throw new Error("Nothing to measure");
  expect(sunday.x + sunday.width).toBeLessThanOrEqual(edge.x + edge.width);
});
