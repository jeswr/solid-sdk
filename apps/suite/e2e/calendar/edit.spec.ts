// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { historySettled } from "../history";
import { hideKeyboard, keyboardOverlay, panKeyboard } from "../touch";
import { accessible, chooseView, openOptions, prepareCalendar, saved } from "./fixtures";

const fixture = new URL("./fixtures/five-events.ics", import.meta.url);
test.use({ locale: "en-GB", timezoneId: "Europe/London" });
test.beforeEach(({ page }) => prepareCalendar(page));
async function open(page: Page, date = "2027-01-01") {
  await page.goto(`/calendar/month?d=${date}`);
  await expect(page.getByRole("grid", { name: "Month calendar" })).toBeVisible();
}
async function quick(page: Page, day = "2027-01-04") {
  const cell = page.locator(`.cal-month [data-day="${day}"]`);
  await cell.focus();
  await cell.press("Enter");
  return page.getByRole("dialog", { name: "New event", exact: true });
}
async function editor(page: Page) {
  return (page.viewportSize()?.width ?? 0) >= 1024
    ? page.getByRole("dialog", { name: /^(New|Edit) event$/ })
    : page.getByRole("region", { name: /^(New|Edit) event$/ });
}
async function editOccurrence(page: Page, day: string, name: string) {
  const cell = page.locator(`.cal-month [data-day="${day}"]`);
  const phone = (page.viewportSize()?.width ?? 0) < 640;
  if (phone) await cell.locator(".cal-month-open").click();
  await (phone ? page.locator(".cal-month-agenda") : cell)
    .getByRole("button", { name: new RegExp(`^${name},`) })
    .click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const form = await editor(page);
  await expect(form).toBeVisible();
  return form;
}
async function menu(page: Page, title = "Work") {
  const narrow = (page.viewportSize()?.width ?? 0) < 1024;
  if (narrow) await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
  await page.getByRole("button", { name: `${title} calendar menu`, exact: true }).click();
}
async function closeNavigation(page: Page) {
  const navigation = page.getByRole("dialog", { name: "Calendar navigation", exact: true });
  if (!(await navigation.isVisible())) return;
  // A just-closed calendar menu can still be the top dismissable layer and swallow the first Escape.
  await expect(async () => {
    await page.keyboard.press("Escape");
    await expect(navigation).toBeHidden({ timeout: 1000 });
  }).toPass({ timeout: 5000 });
  await historySettled(page);
}
// The demo seed has a Mon/Wed/Fri stand-up, so match the planning series by title.
async function onDay(page: Page, day: string, name: RegExp) {
  const cell = page.locator(`.cal-month [data-day="${day}"]`);
  if ((page.viewportSize()?.width ?? 0) >= 640) return cell.getByRole("button", { name });
  // A phone's month shows dots; the chosen day's events are listed below it.
  await cell.locator(".cal-month-open").click();
  await expect(cell).toHaveAttribute("aria-selected", "true");
  return page.locator(".cal-month-agenda").getByRole("button", { name });
}
const planning = (page: Page, day: string) => onDay(page, day, /^\S+ planning,/);
test("quick-create, edit one occurrence and delete following with accessible forms", async ({
  page,
}) => {
  await open(page);
  const popover = await quick(page);
  await popover.getByLabel("Title", { exact: true }).fill("Weekly planning");
  await accessible(page);
  await popover.getByRole("button", { name: "More options", exact: true }).click();
  const form = await editor(page);
  await expect(form.getByLabel("Title", { exact: true })).toHaveValue("Weekly planning");
  await openOptions(form);
  await form.getByRole("combobox", { name: "Frequency", exact: true }).selectOption("WEEKLY");
  await form.getByRole("combobox", { name: "Ends", exact: true }).selectOption("after");
  await form.getByLabel("Occurrences", { exact: true }).fill("6");
  await form.getByRole("button", { name: "Add reminder", exact: true }).click();
  await form.getByLabel("Reminder 1", { exact: true }).selectOption("-PT1H");
  await accessible(page);
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/\/calendar\/month\?d=2027-01-01$/);
  await expect(await planning(page, "2027-01-04")).toHaveCount(1);
  const occurrence = await editOccurrence(page, "2027-01-11", "Weekly planning");
  await occurrence.getByLabel("Title", { exact: true }).fill("Personal planning");
  await occurrence.getByRole("button", { name: "Save", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "This event", exact: true })
    .click();
  await expect(await planning(page, "2027-01-11")).toHaveAccessibleName(/^Personal planning,/);
  await expect(await planning(page, "2027-01-04")).toHaveAccessibleName(/^Weekly planning,/);
  const later = await editOccurrence(page, "2027-01-18", "Weekly planning");
  await later.getByRole("button", { name: "Delete", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "This and following events", exact: true })
    .click();
  await expect(await planning(page, "2027-01-18")).toHaveCount(0);
  await expect(await planning(page, "2027-01-25")).toHaveCount(0);
  await expect(await planning(page, "2027-01-04")).toHaveCount(1);
  await expect(await planning(page, "2027-01-11")).toHaveCount(1);
});
test("announces invalid dates and confirms discarding a dirty draft", async ({ page }) => {
  await open(page);
  const popover = await quick(page);
  await popover.getByRole("button", { name: "More options", exact: true }).click();
  const form = await editor(page);
  await form.getByLabel("Title", { exact: true }).fill("Invalid dates");
  await form.getByLabel("End date", { exact: true }).fill("2027-01-03");
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await expect(form.getByRole("alert")).toHaveText("The last day can't be before the first.");
  await form.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Discard", exact: true }).click();
  await expect(page).toHaveURL(/\/calendar\/month\?d=2027-01-01$/);
});
test("quick-add parses the time and Escape returns focus to the empty slot", async ({ page }) => {
  await page.goto("/calendar/week?d=2026-11-02");
  const slot = page.locator('[data-slot="2026-11-02:26"]');
  await slot.focus();
  await slot.press("Enter");
  const popover = page.getByRole("dialog", { name: "New event", exact: true });
  await popover.getByLabel("Title", { exact: true }).fill("Lunch with Sam tomorrow 1pm");
  await popover.getByLabel("Title", { exact: true }).press("Tab");
  await expect(popover.getByRole("status")).toContainText("13:00");
  await page.keyboard.press("Escape");
  await expect(slot).toBeFocused();
  await slot.press("Enter");
  await expect(popover.getByLabel("Title", { exact: true })).toHaveValue(
    "Lunch with Sam tomorrow 1pm",
  );
  await expect(popover.getByRole("status")).toContainText("13:00");
});
test.describe(() => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 812 } });
  test("quick-create Save stays above the keyboard when the phone pans", async ({ page }) => {
    await open(page);
    const dialog = await quick(page, "2027-01-27");
    const title = dialog.getByLabel("Title", { exact: true });
    const save = dialog.getByRole("button", { name: "Save", exact: true });
    await title.fill("Write up notes");
    await keyboardOverlay(page, 334);
    for (const top of [0, 130]) {
      if (top) await panKeyboard(page, top);
      await expect(title).toBeFocused();
      await expect
        .poll(() =>
          save.evaluate((button) => {
            const view = window.visualViewport as VisualViewport;
            const box = button.getBoundingClientRect();
            return box.top >= view.offsetTop && box.bottom <= view.offsetTop + view.height;
          }),
        )
        .toBe(true);
    }
    await save.click();
    await expect(dialog).toHaveCount(0);
    await hideKeyboard(page);
    await saved(page);
    await expect(await onDay(page, "2027-01-27", /^Write up notes,/)).toBeVisible();
  });
});
test("imports five fixture events and exports all calendar masters as parseable ICS", async ({
  page,
}) => {
  await open(page, "2026-11-01");
  await menu(page);
  await page.getByRole("menuitem", { name: "Import…", exact: true }).click();
  await page.getByLabel("Import ICS file", { exact: true }).setInputFiles(fixture.pathname);
  const dialog = page.getByRole("dialog", { name: "Import calendar events", exact: true });
  await expect(dialog.getByText("5 events", { exact: true })).toBeVisible();
  await accessible(page);
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  await expect(dialog.getByRole("status")).toHaveText("5 events imported");
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await closeNavigation(page);
  await chooseView(page, "agenda");
  for (const name of ["breakfast", "lunch", "walk", "concert", "holiday"])
    await expect(page.getByRole("button", { name: new RegExp(`^Imported ${name},`) })).toHaveCount(
      1,
    );
  // Give the download both a timed UNTIL edit and a timed split to validate.
  await page.goto("/calendar/month?d=2026-11-01");
  const series = await editOccurrence(page, "2026-11-02", "Imported breakfast");
  await openOptions(series);
  await series.getByRole("combobox", { name: "Frequency", exact: true }).selectOption("WEEKLY");
  await series.getByRole("combobox", { name: "Ends", exact: true }).selectOption("on");
  await series.locator(".cal-options").getByLabel("End date", { exact: true }).fill("2026-11-30");
  await series.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/\/calendar\/month\?d=2026-11-\d\d$/);
  const changed = await editOccurrence(page, "2026-11-09", "Imported breakfast");
  await changed.getByLabel("Title", { exact: true }).fill("Imported breakfast edited");
  // The end follows the start: 08:00–09:00 becomes 09:00–10:00.
  await changed.getByLabel("Start time", { exact: true }).fill("09:00");
  await expect(changed.getByLabel("End time", { exact: true })).toHaveValue("10:00");
  await changed.getByRole("button", { name: "Save", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "This and following events", exact: true })
    .click();
  await expect(page).toHaveURL(/\/calendar\/month\?d=2026-11-\d\d$/);
  await expect(await onDay(page, "2026-11-09", /^Imported breakfast edited,/)).toHaveCount(1);
  const count = await page.evaluate(
    () =>
      window.__suiteDemoPod
        ?.snapshot()
        .resources.filter(
          ([url]) =>
            url.startsWith("https://alice.demo.pod/calendar/work/") && url.endsWith(".ttl"),
        ).length,
  );
  if (count === undefined) throw new Error("Demo pod fixture is unavailable");
  await menu(page);
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Export (.ics)", exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("Work.ics");
  // Preserve content-line checks and parse the actual download through the app's import dialog.
  const ics = await readFile(await file.path(), "utf8");
  const lines = ics.replace(/\r\n[ \t]/g, "").split(/\r\n/);
  expect(lines[0]).toBe("BEGIN:VCALENDAR");
  expect(lines.filter((line) => line === "BEGIN:VEVENT")).toHaveLength(count);
  expect(lines.filter((line) => line === "END:VEVENT")).toHaveLength(count);
  expect(lines.filter((line) => /^SUMMARY[:;].*Imported /.test(line))).toHaveLength(6);
  expect(lines.some((line) => /^RRULE:.*UNTIL=20261109T075959Z/.test(line))).toBe(true);
  expect(lines.some((line) => /^RRULE:.*UNTIL=20261130T235959Z/.test(line))).toBe(true);
  await closeNavigation(page);
  if ((page.viewportSize()?.width ?? 0) < 1024)
    await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
  await page.getByRole("button", { name: "Create calendar", exact: true }).click();
  const create = page.getByRole("dialog", { name: "Create calendar", exact: true });
  await create.getByLabel("Name", { exact: true }).fill("Roundtrip");
  await create.getByRole("button", { name: "Create", exact: true }).click();
  await expect(create).toBeHidden();
  await closeNavigation(page);
  await menu(page, "Roundtrip");
  await page.getByRole("menuitem", { name: "Import…", exact: true }).click();
  await page.getByLabel("Import ICS file", { exact: true }).setInputFiles({
    name: file.suggestedFilename(),
    mimeType: "text/calendar",
    buffer: Buffer.from(ics),
  });
  await expect(dialog.getByText(`${count} events`, { exact: true })).toBeVisible();
  await expect(dialog.getByRole("list", { name: "Import warnings" })).toHaveCount(0);
  await expect(dialog.getByLabel("Target calendar", { exact: true })).toHaveValue(
    "https://alice.demo.pod/calendar/roundtrip.ttl#it",
  );
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  await expect(dialog.getByRole("status")).toHaveText(`${count} events imported`);
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await closeNavigation(page);
  if ((page.viewportSize()?.width ?? 0) < 1024)
    await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
  await page.getByRole("checkbox", { name: "Show Work calendar", exact: true }).uncheck();
  await page.getByRole("checkbox", { name: "Show Personal calendar", exact: true }).uncheck();
  await closeNavigation(page);
  await page.goto("/calendar/agenda?d=2026-11-01");
  await expect(page.getByRole("button", { name: /^Imported breakfast,/ })).toHaveCount(1);
  const edited = page.getByRole("button", { name: /^Imported breakfast edited,/ });
  await expect(edited).toHaveCount(4);
  for (const event of await edited.all())
    await expect(event).toHaveAccessibleName(/09:00.*Roundtrip/);
  for (const name of ["lunch", "walk", "concert", "holiday"])
    await expect(page.getByRole("button", { name: new RegExp(`^Imported ${name},`) })).toHaveCount(
      1,
    );
});
test("drops ICS into the default visible calendar", async ({ page }) => {
  await open(page, "2026-11-01");
  const text = await readFile(fixture, "utf8");
  const transfer = await page.evaluateHandle((text) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([text], "five-events.ics", { type: "text/calendar" }));
    return transfer;
  }, text);
  await page
    .locator(".cal-drop-area .su-drop-zone")
    .dispatchEvent("dragenter", { dataTransfer: transfer });
  await expect(page.getByText(/^Drop to import into /)).toBeVisible();
  await page
    .locator(".cal-drop-area .su-drop-zone")
    .dispatchEvent("drop", { dataTransfer: transfer });
  await expect(
    page.getByRole("dialog", { name: "Import calendar events" }).getByText("5 events"),
  ).toBeVisible();
  await transfer.dispose();
});
test("keeps offline saves across reload and syncs after reconnecting", async ({
  page,
  context,
}) => {
  await open(page);
  const popover = await quick(page);
  await popover.getByLabel("Title", { exact: true }).fill("Offline event");
  await context.setOffline(true);
  await popover.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved on this device, will sync", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Offline event,/ })).toHaveCount(1);
  await context.setOffline(false);
  await expect(page.locator(".cal-sync-status")).toHaveText("Saved");
  await page.reload();
  // A phone month shows events as marks; the day's agenda lists them as buttons.
  if ((page.viewportSize()?.width ?? 0) < 640) {
    await page.locator('.cal-month [data-day="2027-01-04"] .cal-month-open').click();
  }
  await expect(page.getByRole("button", { name: /^Offline event,/ })).toHaveCount(1);
  await saved(page);
});

test("warns before leaving out mixed monthly weekdays and imports the other event", async ({
  page,
}) => {
  await open(page, "2027-03-01");
  await menu(page);
  await page.getByRole("menuitem", { name: "Import…", exact: true }).press("Enter");
  await page.getByLabel("Import ICS file", { exact: true }).setInputFiles({
    name: "march.ics",
    mimeType: "text/calendar",
    buffer: Buffer.from(
      [
        "BEGIN:VCALENDAR",
        "BEGIN:VEVENT",
        "UID:mixed",
        "SUMMARY:Every Monday and the first Tuesday",
        "DTSTART:20270301T090000Z",
        "RRULE:FREQ=MONTHLY;BYDAY=MO,1TU;UNTIL=20270331T235959Z",
        "END:VEVENT",
        "BEGIN:VEVENT",
        "UID:one",
        "SUMMARY:Lunch on Monday",
        "DTSTART:20270301T120000Z",
        "DTEND:20270301T130000Z",
        "END:VEVENT",
        "END:VCALENDAR",
      ].join("\r\n"),
    ),
  });
  const dialog = page.getByRole("dialog", { name: "Import calendar events" });
  await expect(dialog.getByText("1 event · 1 left out", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("list", { name: "Import warnings" })).toContainText(
    "numbered weekdays",
  );
  const kept = dialog.getByRole("list", { name: "Events to import" });
  await expect(kept.getByRole("listitem")).toHaveCount(1);
  await expect(kept).toContainText("Lunch on Monday");
  await accessible(page);
  await dialog.getByRole("button", { name: "Import", exact: true }).press("Enter");
  await expect(dialog.getByRole("status")).toHaveText("1 event imported");
  await dialog.getByRole("button", { name: "Done", exact: true }).press("Enter");
  await closeNavigation(page);
  await page.goto("/calendar/week?d=2027-03-01");
  await expect(page.getByRole("button", { name: /^Lunch on Monday,/ })).toHaveCount(1);
});

test("imports a New York recurring series at the same New York wall time across both DST changes", async ({
  page,
}) => {
  // AUTHORED-BY Claude Opus 5.5
  await open(page, "2026-10-01");
  await menu(page);
  await page.getByRole("menuitem", { name: "Import…", exact: true }).click();
  await page.getByLabel("Import ICS file", { exact: true }).setInputFiles({
    name: "new-york.ics",
    mimeType: "text/calendar",
    buffer: Buffer.from(
      "BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:ny\nSUMMARY:New York weekly\nDTSTART;TZID=America/New_York:20261018T090000\nDTEND;TZID=America/New_York:20261018T100000\nRRULE:FREQ=WEEKLY;COUNT=4\nEND:VEVENT\nEND:VCALENDAR",
    ),
  });
  const dialog = page.getByRole("dialog", { name: "Import calendar events", exact: true });
  await expect(dialog.getByText("1 event", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  await expect(dialog.getByRole("status")).toHaveText("1 event imported");
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await closeNavigation(page);
  // London leaves BST on 25 Oct but New York keeps EDT until 1 Nov, so 09:00 New York is
  // 13:00 London that week and 14:00 London once both are on standard time.
  await page.goto("/calendar/week?d=2026-10-19");
  await expect(
    page.getByRole("button", { name: /^New York weekly, 13:00–14:00, Work$/ }),
  ).toHaveCount(1);
  await page.goto("/calendar/week?d=2026-11-02");
  await expect(
    page.getByRole("button", { name: /^New York weekly, 14:00–15:00, Work$/ }),
  ).toHaveCount(1);
});

// AUTHORED-BY GPT-6.3 Astra
test("imports changed and extra dates once, including a Journal reminder", async ({ page }) => {
  const calendar = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "BEGIN:VEVENT",
    "UID:club",
    "RECURRENCE-ID:20261103T090000Z",
    "SUMMARY:Moved club",
    "DTSTART:20261103T140000Z",
    "DURATION:PT45M",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "UID:club",
    "SUMMARY:Reading club",
    "DTSTART:20261102T090000Z",
    "DURATION:PT1H",
    "RRULE:FREQ=DAILY;COUNT=4",
    "RDATE:20261106T090000Z",
    "EXDATE:20261104T090000Z",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "UID:club",
    "RECURRENCE-ID:20261105T090000Z",
    "STATUS:CANCELLED",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "UID:https://suite.example/journal#writing-reminder",
    "SUMMARY:Write in your journal",
    "DTSTART:20261102T200000",
    "DTEND:20261102T201500",
    "RRULE:FREQ=WEEKLY;BYDAY=MO",
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    "DESCRIPTION:Write in your journal",
    "TRIGGER:PT0S",
    "END:VALARM",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "UID:missed",
    "SUMMARY:Broken date",
    "DTSTART:20261131T090000Z",
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
  for (const status of ["4 events imported", "0 events imported, 4 already in this calendar"]) {
    await open(page, "2026-11-02");
    await menu(page);
    await page.getByRole("menuitem", { name: "Import…", exact: true }).click();
    await page.getByLabel("Import ICS file", { exact: true }).setInputFiles({
      name: "meetings.ics",
      mimeType: "text/calendar",
      buffer: Buffer.from(calendar),
    });
    const dialog = page.getByRole("dialog", { name: "Import calendar events" });
    await expect(dialog.getByRole("list", { name: "Import warnings" })).toContainText(
      "Broken date",
    );
    await expect(
      dialog.getByRole("list", { name: "Events to import" }).getByRole("listitem"),
    ).toHaveCount(4);
    await accessible(page);
    await dialog.getByRole("button", { name: "Import", exact: true }).click();
    await expect(dialog.getByRole("status")).toHaveText(status);
    await dialog.getByRole("button", { name: "Done", exact: true }).click();
    await closeNavigation(page);
  }
  await page.goto("/calendar/week?d=2026-11-02");
  await expect(page.getByRole("button", { name: /^Reading club, 09:00–10:00, Work$/ })).toHaveCount(
    2,
  );
  await expect(page.getByRole("button", { name: /^Moved club, 14:00–14:45, Work$/ })).toHaveCount(
    1,
  );
  await expect(
    page.getByRole("button", { name: /^Write in your journal, 20:00–20:15, Work$/ }),
  ).toHaveCount(1);
});
