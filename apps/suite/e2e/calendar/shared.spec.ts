// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// Calendars that other people keep, and sharing one's own, in the demo.
import { expect, type Page, test } from "@playwright/test";
import { encodeRef } from "../../src/lib/refs";
import { accessible, prepareCalendar } from "./fixtures";

// The clock stands at 12:00 on Sunday 1 November 2026.
test.use({ locale: "en-GB", timezoneId: "Europe/London" });
test.beforeEach(({ page }) => prepareCalendar(page));

const TEAM = `/calendar/shared?calendar=${encodeRef("https://friends.demo.pod/calendar/work.ttl")}`;
/** On a phone the list of calendars is behind the menu button. */
async function showList(page: Page) {
  const heading = page.getByRole("heading", { name: "Shared with me", exact: true });
  if (!(await heading.isVisible()))
    await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
  await expect(heading).toBeVisible();
}

test("a calendar opened from its link is added beside the person's own, and removed", async ({
  page,
}) => {
  await page.goto(TEAM);
  await expect(page.getByRole("heading", { name: "Team calendar", exact: true })).toBeVisible();
  await expect(page.getByText(/From .*friends\.demo\.pod.*You can view it\./)).toBeVisible();
  await accessible(page);
  await page.getByRole("button", { name: "Add to my calendars", exact: true }).click();
  await expect(page.getByText(/It is in your calendars/)).toBeVisible();
  // It is kept in the person's pod, so it is there after a reload.
  await page.goto("/calendar/week?d=2026-11-01");
  await expect(page.getByText(/events loaded/)).toBeAttached();
  await showList(page);
  await expect(page.getByRole("checkbox", { name: "Show Team calendar calendar" })).toBeChecked();
  await page.getByRole("button", { name: "Team calendar calendar menu", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Turn on reminders" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Remove from my calendars" }).click();
  await expect(page.getByText("Removed 'Team calendar' from your calendars")).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await showList(page);
  await expect(page.getByRole("checkbox", { name: "Show Team calendar calendar" })).toBeChecked();
});

test("a link that names no calendar says so", async ({ page }) => {
  await page.goto("/calendar/shared");
  await expect(page.getByText("This link can't be opened", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Open your calendar", exact: true }).click();
  await expect(page).toHaveURL(/\/calendar/);
});

test("the calendar's menu shares it with every event in it", async ({ page }) => {
  await page.goto("/calendar/week?d=2026-11-01");
  await expect(page.getByText(/events loaded/)).toBeAttached();
  await showList(page);
  await page.getByRole("button", { name: "Personal calendar menu", exact: true }).click();
  await page.getByRole("menuitem", { name: "Share…", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(/People see every event in Personal, now and later/)).toBeVisible();
  await expect(dialog.getByText(/Your other calendars stay private\./)).toBeVisible();
  // On a phone, the calendar list is a second dialog beneath this one.
  await expect(page.getByRole("dialog", { name: "Share Personal", exact: true })).toBeVisible();
  await expect(dialog.filter({ hasText: "Nobody is told" })).toHaveCount(0);
  await expect(dialog.getByRole("combobox", { name: "Add people", exact: true })).toBeVisible();
  await accessible(page);
});
