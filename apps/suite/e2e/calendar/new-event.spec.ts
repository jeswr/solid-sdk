// AUTHORED-BY Claude Opus 5.6
import { expect, type Locator, type Page, test } from "@playwright/test";
import { accessible, eventEditor, prepareCalendar, saved } from "./fixtures";

test.use({ locale: "en-GB", timezoneId: "Europe/London" });
test.beforeEach(({ page }) => prepareCalendar(page));

const field = (form: Locator, name: string) => form.getByLabel(name, { exact: true });
const save = (form: Locator) => form.getByRole("button", { name: "Save", exact: true });
const chip = (page: Page, name: string) =>
  page.locator(".cal-screen").getByRole("button", { name: new RegExp(`^${name},`) });
async function openNew(page: Page, query = "") {
  await page.goto(`/calendar/e/new?${query}`);
  const form = eventEditor(page);
  await expect(field(form, "Title")).toBeVisible();
  return form;
}
/** The whole event is on screen, clear of the hours, the days and the all-day row. */
async function inSight(event: Locator) {
  await expect
    .poll(() =>
      event.evaluate((element) => {
        const at = element.getBoundingClientRect();
        const covering = [
          [at.left + 6, at.top + 3],
          [at.left + 6, at.bottom - 3],
        ].map(([x, y]) => document.elementFromPoint(x as number, y as number));
        return covering.every((top) => top !== null && element.contains(top));
      }),
    )
    .toBe(true);
}

test("the week scrolls to an event just saved out of sight, with the keyboard on it", async ({
  page,
}) => {
  // Opens a little before now, noon: six in the morning is above the edge.
  const back = encodeURIComponent("/calendar/week?d=2026-11-01");
  const form = await openNew(
    page,
    `start=2026-11-01T06:00:00.000Z&end=2026-11-01T06:30:00.000Z&return=${back}`,
  );
  await field(form, "Title").fill("Early run");
  await save(form).click();
  await expect(page).toHaveURL(/\/calendar\/week\?d=2026-11-01$/);
  await inSight(chip(page, "Early run"));
  await expect(chip(page, "Early run")).toBeFocused();
  // Only the hours moved: the dates and the views above them are still there.
  await expect(page.getByRole("button", { name: "Today", exact: true })).toBeInViewport({
    ratio: 1,
  });
  await expect(page.getByText("Event saved", { exact: true })).toHaveCount(0);

  await chip(page, "Early run").click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const edit = eventEditor(page);
  await field(edit, "Start time").fill("22:30");
  await save(edit).click();
  await inSight(chip(page, "Early run"));
});

test("an event saved on another day can be viewed from the message", async ({ page }) => {
  const back = encodeURIComponent("/calendar/day?d=2026-11-01");
  const form = await openNew(page, `start=2026-11-18&return=${back}`);
  await field(form, "Title").fill("Book fair");
  await save(form).click();
  await expect(page).toHaveURL(/\/calendar\/day\?d=2026-11-01$/);
  const message = page.locator("[data-sonner-toast]").filter({ hasText: "Event saved" });
  await expect(message).toContainText("18 November 2026");
  await message.getByRole("button", { name: "View", exact: true }).click();
  await expect(page).toHaveURL(/\/calendar\/day\?d=2026-11-18$/);
  await expect(chip(page, "Book fair")).toBeFocused();
  await inSight(chip(page, "Book fair"));
  await page.goBack();
  await expect(page).toHaveURL(/\/calendar\/day\?d=2026-11-01$/);
});

test("quick create shows an event its title puts at another time or day", async ({ page }) => {
  await page.goto("/calendar/week?d=2026-11-02");
  const quick = async (title: string) => {
    const slot = page.locator('[data-slot="2026-11-02:26"]');
    await slot.focus();
    await slot.press("Enter");
    const popover = page.getByRole("dialog", { name: "New event", exact: true });
    await field(popover, "Title").fill(title);
    await save(popover).click();
    await expect(popover).toBeHidden();
    await expect(slot).toBeFocused();
  };
  await quick("Swim 2026-11-02 5am");
  await inSight(chip(page, "Swim"));
  await quick("Dinner 2026-12-20 7pm");
  await page
    .locator("[data-sonner-toast]")
    .filter({ hasText: "20 December 2026" })
    .getByRole("button", { name: "View", exact: true })
    .click();
  await expect(chip(page, "Dinner")).toBeFocused();
});

test("the month on a phone lists the day of an event just saved", async ({ page }) => {
  const back = encodeURIComponent("/calendar/month?d=2026-11-01");
  const form = await openNew(page, `start=2026-11-18&return=${back}`);
  await field(form, "Title").fill("Book fair");
  await save(form).click();
  await expect(chip(page, "Book fair")).toBeVisible();
  await inSight(chip(page, "Book fair"));
});

test("a title that names a day and time sets them, and says so", async ({ page }) => {
  const form = await openNew(page, "d=2026-11-01");
  await field(form, "Title").pressSequentially("Dentist tomorrow 11am");
  await expect(form.getByRole("status")).toContainText("“Dentist”");
  await expect(form.getByRole("status")).toContainText("2 November 2026");
  await expect(field(form, "Title")).toHaveValue("Dentist tomorrow 11am");
  await expect(field(form, "Start date")).toHaveValue("2026-11-02");
  await expect(field(form, "Start time")).toHaveValue("11:00");
  await accessible(page);
  await save(form).click();
  await page.goto("/calendar/day?d=2026-11-02");
  await expect(chip(page, "Dentist")).toHaveAccessibleName(/^Dentist, 11:00/);
});

test("the title can be kept as typed, and never moves a date set by hand", async ({ page }) => {
  const form = await openNew(page, "start=2026-11-05T09:00:00.000Z&end=2026-11-05T10:00:00.000Z");
  await field(form, "Title").fill("Talk tomorrow 11am");
  await expect(field(form, "Start time")).toHaveValue("11:00");
  await form.getByRole("button", { name: "Keep as title", exact: true }).click();
  await expect(form.getByRole("status")).toHaveCount(0);
  await expect(field(form, "Title")).toBeFocused();
  await expect(field(form, "Start date")).toHaveValue("2026-11-05");
  await expect(field(form, "Start time")).toHaveValue("09:00");
  await field(form, "Title").pressSequentially(" at 3pm");
  await expect(field(form, "Start time")).toHaveValue("09:00");

  // Begun again, it is read again; the date then changed by hand stays.
  await field(form, "Title").fill("");
  await field(form, "Title").fill("Dentist tomorrow 11am");
  await expect(field(form, "Start date")).toHaveValue("2026-11-02");
  await field(form, "Start date").fill("2026-11-06");
  await expect(field(form, "Title")).toHaveValue("Dentist");
  await expect(field(form, "Start time")).toHaveValue("11:00");
  await field(form, "Title").pressSequentially(" today 8pm");
  await expect(field(form, "Start date")).toHaveValue("2026-11-06");
  await expect(field(form, "Start time")).toHaveValue("11:00");
});

test("an address fills in a new event as plain text and saves nothing", async ({ page }) => {
  const query = new URLSearchParams({
    start: "2026-11-05T09:00:00.000Z",
    end: "2026-11-05T10:00:00.000Z",
    name: `Dinner tomorrow <b>${"x".repeat(600)}`,
    description: "Table for four\nhttps://food.example/menu and javascript:alert(1)",
  });
  const form = await openNew(page, String(query));
  const title = await field(form, "Title").inputValue();
  expect(title).toHaveLength(500);
  expect(title).toMatch(/^Dinner tomorrow <b>x+$/);
  await expect(form.getByRole("textbox", { name: /^Description/ })).toHaveValue(
    /^Table for four\nhttps/,
  );
  // The words of a link are only suggested: they move no date.
  await expect(field(form, "Start date")).toHaveValue("2026-11-05");
  // Untouched, there is nothing to discard and nothing was kept.
  await form.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page).toHaveURL(/\/calendar\/week\?d=2026-11-05$/);
  await expect(chip(page, "Dinner tomorrow.*")).toHaveCount(0);

  const again = await openNew(page, String(query));
  await field(again, "Title").fill("Dinner");
  await field(again, "Location").fill("1 High Street, Ghent");
  await save(again).click();
  await saved(page);
  await chip(page, "Dinner").click();
  const details = page.locator(".cal-details");
  const link = details.getByRole("link", { name: "https://food.example/menu", exact: true });
  await expect(link).toHaveAttribute("href", "https://food.example/menu");
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  await expect(details.locator('a[href^="javascript"]')).toHaveCount(0);
  await details.getByRole("button", { name: "Directions", exact: true }).click();
  await expect(page.getByText("The one you choose is told this place.")).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Google Maps", exact: true })).toHaveAttribute(
    "href",
    "https://www.google.com/maps/dir/?api=1&destination=1%20High%20Street%2C%20Ghent",
  );
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await accessible(page);
});

test("Save stays in view while typing on a phone, sideways too", async ({ page }) => {
  // What the keyboard leaves of a small phone, upright and on its side.
  for (const size of [
    { width: 375, height: 380 },
    { width: 740, height: 200 },
  ]) {
    await page.setViewportSize(size);
    const form = await openNew(page, "d=2026-11-01");
    await field(form, "Title").fill("Swim");
    for (const name of ["Title", "Location", "Description"]) {
      await field(form, name).focus();
      await expect(save(form)).toBeInViewport({ ratio: 1 });
      await expect(field(form, name)).toBeInViewport({ ratio: 0.5 });
    }
    await field(form, "End date").fill("2026-10-30");
    await field(form, "Description").focus();
    await save(form).click();
    // What is wrong is said beside the button, not at the far end of the form.
    await expect(form.getByRole("alert")).toBeInViewport({ ratio: 1 });
    await expect(field(form, "End date")).toBeFocused();
  }
});

test("no text of the week or the month is smaller than 12 pixels", async ({ page }) => {
  for (const view of ["week", "month"]) {
    await page.goto(`/calendar/${view}?d=2026-11-01`);
    await expect(page.locator(".cal-event").first()).toBeAttached();
    const small = await page
      .locator(".cal-screen")
      .evaluate((screen) =>
        [...screen.querySelectorAll<HTMLElement>("*")]
          .filter(
            (element) =>
              [...element.childNodes].some(
                (node) => node.nodeType === 3 && node.nodeValue?.trim(),
              ) && Number.parseFloat(getComputedStyle(element).fontSize) < 12,
          )
          .map((element) => element.className || element.tagName),
      );
    expect(small).toEqual([]);
  }
  // The hours fit their column.
  await page.goto("/calendar/week?d=2026-11-01");
  const wide = await page
    .locator(".cal-hour-gutter span, .cal-gutter-label, .cal-zone")
    .evaluateAll((labels) => labels.some((label) => label.scrollWidth > label.clientWidth + 1));
  expect(wide).toBe(false);
});
