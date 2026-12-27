// AUTHORED-BY Codex GPT-6
import { expect, type Page, test } from "@playwright/test";
import { eventEditor, prepareCalendar, saved } from "../calendar/fixtures";
import { contactCount, contactRow, openContacts, searchContacts } from "../contacts/helpers";
import { seedDemoSession } from "../demo-session";
import { noSidewaysScroll } from "../fixtures/notes";
import { searchFor } from "../header-search";
import { historySettled } from "../history";

test.use({
  hasTouch: true,
  isMobile: true,
  locale: "en-GB",
  timezoneId: "Europe/London",
  actionTimeout: 20_000,
});
const action = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

test("Calendar changes a dinner, finds it by its new name and restores the changed event", async ({
  page,
}) => {
  await prepareCalendar(page);
  await page.goto("/calendar/agenda?d=2026-11-01");
  await expect(page.getByText(/events loaded/)).toBeAttached();
  await page.getByRole("button", { name: /^Dinner with friends,/ }).tap();
  const details = page.locator(".cal-details");
  await expect(details).toContainText("Bring something to share.");
  await details.getByRole("button", { name: "Edit", exact: true }).tap();
  const form = eventEditor(page);
  const title = form.getByLabel("Title", { exact: true });
  await expect(title).toHaveValue("Dinner with friends");
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("Missing viewport");
  await page.setViewportSize({ ...viewport, height: 400 });
  await title.fill("Potluck dinner");
  const save = form.getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeInViewport();
  await save.tap();
  await expect(form).toBeHidden();
  await page.setViewportSize(viewport);
  await saved(page);
  await page.goto("/calendar/agenda?d=2026-11-01");
  const event = page.getByRole("button", { name: /^Potluck dinner,/ });
  await expect(event).toBeVisible();
  await searchFor(page, "Search in Calendar", "Potluck");
  await expect(page).toHaveURL(/\/calendar\/search\?q=Potluck/);
  await event.tap();
  await expect(details).toContainText("Bring something to share.");
  await details.getByRole("button", { name: "Delete", exact: true }).tap();
  await expect(event).toHaveCount(0);
  await action(page, "Undo").tap();
  await expect(event).toHaveCount(1);
  await saved(page);
  await historySettled(page);
  await page.reload();
  await event.tap();
  await expect(details).toContainText("Potluck dinner");
  await noSidewaysScroll(page, "Restored calendar event");
});

test("Contacts keeps a changed name and the original address after Delete and Undo", async ({
  page,
}) => {
  await seedDemoSession(page);
  await openContacts(page);
  await contactRow(page, "Ada Fern").tap();
  const card = page.getByRole("region", { name: "Contact details", exact: true });
  await card.getByRole("link", { name: "Edit", exact: true }).tap();
  await expect(page.getByLabel("Email 1", { exact: true })).toHaveValue("ada.fern@example.org");
  const name = "Ada Blackthorn";
  await page.getByLabel("Full name", { exact: true }).fill(name);
  await action(page, "Save contact").tap();
  await expect(card.getByRole("heading", { name })).toBeVisible();
  await expect(page.locator(".con-save")).toHaveText("");
  await page.goto("/contacts");
  await searchContacts(page, "Blackthorn");
  await expect(contactCount(page)).toHaveText("1 contact matching “Blackthorn”");
  await contactRow(page, name).tap();
  await card.getByRole("button", { name: /^More for / }).tap();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).tap();
  await expect(contactRow(page, name)).toHaveCount(0);
  await action(page, "Undo").tap();
  await expect(contactRow(page, name)).toBeVisible();
  await expect(page.locator(".con-save")).toHaveText("");
  await historySettled(page);
  await page.reload();
  await contactRow(page, name).tap();
  await expect(card).toContainText("ada.fern@example.org");
  await noSidewaysScroll(page, "Restored contact");
});
