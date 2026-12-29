// AUTHORED-BY Claude Opus 5.6
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { accessible, saved } from "./fixtures";

// In the demo's story, on 24 December 2026, Alice hosts drinks on 1 January.
test.use({ locale: "en-GB", timezoneId: "Europe/London" });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page, { story: true });
  await page.clock.setFixedTime(new Date("2026-12-24T12:00:00Z"));
});

const DRINKS = "Harbour Map launch drinks";
const WEEK = "/calendar/week?d=2027-01-01";
const drinks = (page: Page) => page.getByRole("button", { name: new RegExp(`^${DRINKS},`) });
const details = (page: Page) => page.locator(".cal-details");
const show = (page: Page) => page.getByRole("checkbox", { name: "Show Events calendar" });
/** The sidebar is a drawer below 1024 px. */
const drawer = (page: Page) => (page.viewportSize()?.width ?? 1280) < 1024;
const sidebar = async (page: Page) => {
  if (drawer(page)) await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
};
const leaveSidebar = async (page: Page) => {
  if (drawer(page)) await page.keyboard.press("Escape");
};
/** The demo gets its events when Events is first opened, as an account that uses it has. */
async function useEvents(page: Page) {
  await page.goto("/events");
  // All the sample events are written first, which takes a busy machine a while.
  await expect(page.getByRole("article", { name: DRINKS, exact: true })).toBeVisible({
    timeout: 30_000,
  });
}

test("an event the person hosts is in their calendar by itself", async ({ page }, info) => {
  await useEvents(page);
  await page.goto(WEEK);
  await expect(drinks(page)).toHaveCount(1);
  await drinks(page).scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("week.png") });
  await drinks(page).click();
  await expect(details(page).getByRole("heading", { name: DRINKS })).toBeVisible();
  await expect(details(page)).toContainText("The Blue Door, Harbour steps, Merewick");
  await expect(details(page)).toContainText("You're hosting");
  for (const name of ["Edit", "Delete"])
    await expect(details(page).getByRole("button", { name, exact: true })).toHaveCount(0);
  await accessible(page);
  await page.screenshot({ path: info.outputPath("details.png") });
  // The address leads back to it.
  await page.reload();
  await expect(details(page)).toContainText("You're hosting");
  await details(page).getByRole("link", { name: "Open in Events", exact: true }).click();
  await expect(page).toHaveURL(/\/events\?event=/);
  await expect(page.getByRole("heading", { name: DRINKS })).toBeVisible();
});

test("the layer has a box and a colour, and both are kept", async ({ page }, info) => {
  await useEvents(page);
  await page.goto(WEEK);
  await expect(drinks(page)).toHaveCount(1);
  await sidebar(page);
  await page.getByRole("button", { name: "Events calendar menu", exact: true }).click();
  await page.getByRole("menuitem", { name: "Change colour…", exact: true }).click();
  await page.getByRole("radio", { name: "Purple", exact: true }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Colour of Events" })).toHaveCount(0);
  await show(page).scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("sidebar.png") });
  await show(page).click();
  await leaveSidebar(page);
  await expect(drinks(page)).toHaveCount(0);
  await page.reload();
  await sidebar(page);
  await expect(show(page)).not.toBeChecked();
  await page.getByRole("button", { name: "Events calendar menu", exact: true }).click();
  await page.getByRole("menuitem", { name: "Change colour…", exact: true }).click();
  await expect(page.getByRole("radio", { name: "Purple", exact: true })).toBeChecked();
});

test("one that is also in a calendar is shown there, once", async ({ page }) => {
  await useEvents(page);
  await page.getByRole("article", { name: DRINKS, exact: true }).getByRole("link").first().click();
  await page.getByRole("button", { name: "Add to calendar", exact: true }).click();
  await page.getByRole("button", { name: "Add event", exact: true }).click();
  await expect(page.getByText(/^Added to /).first()).toBeVisible();
  await page.goto(WEEK);
  await sidebar(page);
  await expect(show(page)).toBeChecked();
  await leaveSidebar(page);
  await expect(drinks(page)).toHaveCount(1);
  await drinks(page).click();
  await expect(details(page).getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await expect(details(page)).not.toContainText("You're hosting");
  await saved(page);
});

test("somebody who never used Events sees no trace of it", async ({ page }) => {
  await page.goto(WEEK);
  // The story is written first, which takes a busy machine a while.
  await expect(page.getByText(/events loaded/)).toBeAttached({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: /^Harbour Map/ }).first()).toBeVisible();
  await sidebar(page);
  await expect(page.getByRole("heading", { name: "My calendars" })).toBeVisible();
  await expect(show(page)).toHaveCount(0);
  await expect(page.getByText(/events you host/)).toHaveCount(0);
});
