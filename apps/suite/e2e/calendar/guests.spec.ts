// AUTHORED-BY GPT-6.3 Astra
import { expect, type Locator, type Page, test } from "@playwright/test";
import { keyboardOverlay } from "../touch";
import { accessible, eventEditor, prepareCalendar, saved } from "./fixtures";

test.use({ locale: "en-GB", timezoneId: "Europe/London" });
test.beforeEach(({ page }) => prepareCalendar(page));
test.setTimeout(120_000);

const day = "/calendar/day?d=2026-11-05";
const newEvent = (fields: Record<string, string> = {}) =>
  `/calendar/e/new?${new URLSearchParams({ d: "2026-11-05", return: day, ...fields })}`;
const button = (where: Page | Locator, name: string) =>
  where.getByRole("button", { name, exact: true });
const entry = (page: Page, name: string) =>
  page.locator(".cal-screen").getByRole("button", { name: new RegExp(`^${name},`) });
const details = (page: Page) => page.locator(".cal-details");
const guest = "https://sam.example/profile/card#me";
const guests = (page: Page) =>
  eventEditor(page).getByRole("combobox", { name: "Guests", exact: true });
const field = (page: Page, name: string) => eventEditor(page).getByLabel(name, { exact: true });
const save = (page: Page) => button(eventEditor(page), "Save");
const review = (page: Page) => page.getByRole("alertdialog");
const edit = async (page: Page, name: string) => {
  await entry(page, name).click();
  await button(details(page), "Edit").click();
  await expect(field(page, "Title")).toHaveValue(name);
};

test("adding a guest to an appointment keeps one event and one invitation", async ({ page }) => {
  const name = "Harbour lesson";
  await page.goto(newEvent());
  await field(page, "Title").fill(name);
  await field(page, "Description").fill("Bring a towel");
  await save(page).click();
  await expect(page).toHaveURL(/\/calendar\/day\?d=2026-11-05/);
  await saved(page);
  await entry(page, name).click();
  await details(page).getByRole("link", { name: "Invite people in Events", exact: true }).click();
  await expect(page).toHaveURL(/\/calendar\/e\/[^?]+\?.*focus=guests/);
  await expect(field(page, "Title")).toHaveValue(name);
  await expect(guests(page)).toBeFocused();
  expect(page.url()).not.toContain("towel");
  await guests(page).fill(guest);
  await guests(page).press("Enter");
  await save(page).click();
  await expect(review(page)).toContainText("Invite 1 guest?");
  await expect(review(page)).toContainText(guest);
  await expect(review(page)).toContainText("Bring a towel");
  await button(review(page), "Keep editing").click();
  await expect(eventEditor(page)).toContainText(guest);
  await accessible(page);
  await save(page).click();
  await button(review(page), "Save and invite").click();
  await expect(eventEditor(page)).toHaveCount(0);
  await saved(page);
  await page.reload();
  await expect(entry(page, name)).toHaveCount(1);
  await entry(page, name).click();
  await expect(details(page).getByRole("link", { name: "Invite people in Events" })).toHaveCount(0);
  await details(page).getByRole("link", { name: "Open in Events", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Bring a towel", { exact: true })).toBeVisible();
  await page.goto("/events");
  await expect(page.getByRole("article", { name, exact: true })).toHaveCount(1);
  await page.goto(day);
  await edit(page, name);
  await expect(eventEditor(page).getByRole("list", { name: "Invited guests" })).toContainText(
    guest,
  );
  await field(page, "Start time").fill("15:30");
  await save(page).click();
  await button(review(page), "Update invitation").click();
  await expect(entry(page, name)).toHaveAccessibleName(/^Harbour lesson, 15:30/);
  await saved(page);
  await page.reload();
  await expect(entry(page, name)).toHaveCount(1);
});

test("Mail suggestions stay editable and sharing by email needs a separate choice", async ({
  page,
}) => {
  await page.goto(
    newEvent({
      title: "Meet tomorrow at 4",
      people: `${guest},sam@example.org`,
      text: "From the message\nBring a coat",
    }),
  );
  await expect(field(page, "Title")).toHaveValue("Meet tomorrow at 4");
  await expect(field(page, "Description")).toHaveValue("From the message\nBring a coat");
  await expect(field(page, "Start time")).toHaveValue("09:00");
  await expect(eventEditor(page)).toContainText(guest);
  await expect(eventEditor(page)).toContainText("sam@example.org");
  await save(page).click();
  await expect(review(page)).toContainText("Anyone with the link");
  await button(review(page), "Keep editing").click();
  await button(eventEditor(page), "Remove sam@example.org").click();
  await field(page, "Description").fill("Just the coat");
  await save(page).click();
  await expect(review(page)).toContainText("Only invited accounts");
  await expect(review(page)).toContainText("Just the coat");
  await expect(review(page)).not.toContainText("From the message");
  await button(review(page), "Keep editing").click();
  await button(eventEditor(page), "Cancel").click();
  await button(review(page), "Discard").click();
  await expect(page).toHaveURL(/\/calendar\/day\?d=2026-11-05/);
  await expect(entry(page, "Meet tomorrow at 4")).toHaveCount(0);
});

test("an email invitation offers a draft and the returning host can review a moved time", async ({
  page,
}) => {
  const name = "Pier breakfast";
  await page.goto(newEvent({ title: name, people: "sam@example.org" }));
  await expect(field(page, "Start time")).toHaveValue("09:00");
  await save(page).click();
  await expect(review(page)).toContainText("Anyone with the link");
  await expect(review(page)).toContainText("sam@example.org");
  await button(review(page), "Save and share by link").click();
  const draft = page.getByRole("dialog", { name: "Event saved" });
  await expect(draft).toContainText("Send the email invitation");
  const addresses = draft.getByLabel("Email addresses", { exact: true });
  await expect(addresses).toHaveValue("sam@example.org");
  await expect(button(draft, "Email invitation")).toBeVisible();
  await addresses.fill("sam@example.org, pat@");
  await button(draft, "Email invitation").click();
  await expect(draft.getByRole("alert")).toContainText("Check the email addresses");
  await page.keyboard.press("Escape");
  await expect(addresses).toHaveValue("sam@example.org, pat@");
  await button(draft, "Discard email").click();
  await expect(entry(page, name)).toHaveCount(1);
  await saved(page);

  // Simulate the host's first visit from a different device. Keep everything on the pod.
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find(
      (key) => key.startsWith("events:reply:") && key.includes(":@host:"),
    );
    if (!key) throw new Error("Missing host version");
    localStorage.removeItem(key);
  });
  await page.reload();
  await entry(page, name).click();
  await details(page).getByRole("link", { name: "Open in Events", exact: true }).click();
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible({ timeout: 30_000 });
  await button(page, "Edit").click();
  const edit = page.getByRole("dialog", { name: "Edit event" });
  await edit.getByLabel("Start time", { exact: true }).fill("08:15");
  await edit.getByLabel("End time", { exact: true }).fill("09:15");
  await button(edit, "Save changes").click();
  await expect(edit).toBeHidden();
  const times = page.getByRole("region", { name: "Calendar time" });
  await expect(times).toContainText(/In your calendar.*09:00/);
  await expect(times).toContainText(/On the invitation.*08:15/);
  await button(times, "Update time").click();
  await expect(page.getByText("Time updated in your calendar.")).toBeVisible();
  await page.goto(day);
  await expect(entry(page, name)).toHaveCount(1);
  await expect(entry(page, name)).toHaveAccessibleName(/08:15–09:15/);
});

test("Save stays visible with the phone keyboard open while choosing a guest", async ({ page }) => {
  for (const size of [
    { width: 375, height: 380 },
    { width: 740, height: 200 },
  ]) {
    await page.setViewportSize(size);
    await page.goto(newEvent());
    await field(page, "Title").fill("Swimming");
    await guests(page).fill(guest);
    await expect(guests(page)).toBeInViewport({ ratio: 0.5 });
    await expect(save(page)).toBeInViewport({ ratio: 1 });
    await save(page).click();
    await expect(eventEditor(page).getByRole("alert")).toContainText("Add the guest");
    await expect(guests(page)).toHaveValue(guest);
    await guests(page).press("Enter");
    await save(page).click();
    await expect(button(review(page), "Save and invite")).toBeInViewport({ ratio: 1 });
    await button(review(page), "Keep editing").click();
    await button(eventEditor(page), "Cancel").click();
    await button(review(page), "Discard").click();
    await expect(eventEditor(page)).toHaveCount(0);
  }
});

test.describe(() => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 812 } });

  test("Save stays above a keyboard covering the page without resizing it", async ({ page }) => {
    await page.goto(newEvent({ title: "Swimming" }));
    await guests(page).fill(guest);
    await expect(guests(page)).toBeFocused();
    const { layout } = await keyboardOverlay(page);
    await expect(guests(page)).toBeFocused();
    await expect(save(page)).toBeVisible();
    await expect(async () => {
      const visible = await save(page).evaluate((button) => {
        const view = window.visualViewport as VisualViewport;
        const box = button.getBoundingClientRect();
        return {
          height: window.innerHeight,
          covered: window.innerHeight - view.height,
          above: box.top - view.offsetTop,
          below: view.offsetTop + view.height - box.bottom,
        };
      });
      expect(visible.height).toBe(layout);
      expect(visible.covered).toBeGreaterThan(150);
      expect(visible.above).toBeGreaterThanOrEqual(0);
      expect(visible.below).toBeGreaterThanOrEqual(0);
    }).toPass({ timeout: 5000 });
    await save(page).click();
    await expect(eventEditor(page).getByRole("alert")).toContainText("Add the guest");
    await expect(guests(page)).toHaveValue(guest);
  });
});

test("the invitation review scrolls from the keyboard", async ({ page }) => {
  await page.goto(newEvent({ title: "Swimming", people: guest }));
  await field(page, "Description").fill("Bring a towel and goggles.\n".repeat(150));
  await save(page).click();
  const summary = review(page).getByRole("region", { name: "Invitation details" });
  await button(review(page), "Keep editing").focus();
  await page.keyboard.press("Shift+Tab");
  await expect(summary).toBeFocused();
  await expect(summary).toHaveCSS("outline-style", "solid");
  await page.keyboard.press("End");
  await expect.poll(() => summary.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
  await expect(summary.getByText(guest, { exact: true })).toBeInViewport();
  await page.keyboard.press("Tab");
  await expect(button(review(page), "Keep editing")).toBeFocused();
});

test("reviewing a conflict keeps my title and the other tab's notes and time", async ({
  page,
  context,
}) => {
  const name = "Saturday market";
  await page.goto(newEvent({ title: name }));
  await save(page).click();
  await expect(entry(page, name)).toBeVisible();
  await saved(page);
  await edit(page, name);
  await field(page, "Title").fill("Farmers’ market");
  const tab = await context.newPage();
  await prepareCalendar(tab);
  await tab.goto(day);
  await edit(tab, name);
  await field(tab, "Description").fill("Meet at the west gate");
  await field(tab, "Start time").fill("11:15");
  await save(tab).click();
  await expect(entry(tab, name)).toHaveAccessibleName(/11:15/);
  await saved(tab);
  await save(page).click();
  await expect(eventEditor(page).getByRole("alert")).toContainText("changed elsewhere");
  await expect(field(page, "Title")).toHaveValue("Farmers’ market");
  await expect(field(page, "Description")).toHaveValue("Meet at the west gate");
  await expect(field(page, "Start time")).toHaveValue("11:15");
  await save(page).click();
  await expect(entry(page, "Farmers’ market")).toHaveAccessibleName(/11:15/);
  await saved(page);
  await tab.reload();
  await entry(tab, "Farmers’ market").click();
  await expect(details(tab)).toContainText("Meet at the west gate");
  await tab.close();
});

test("a second tab's edit survives an old offer to update the time", async ({ page, context }) => {
  const name = "Book club at Alex's";
  await page.goto("/events?show=invited");
  await page
    .getByRole("article", { name: "Event invitation", exact: true })
    .getByRole("link")
    .click();
  await button(page, "Send reply").click();
  await expect(page.getByText(/^'Book club at Alex's' is in your /)).toBeVisible();
  await page.goto(day);
  await edit(page, name);
  await field(page, "Start time").fill("18:15");
  await save(page).click();
  await expect(entry(page, name)).toHaveAccessibleName(/18:15/);
  await saved(page);
  // Forget only the reply, as on a new device. The event stays in the person's pod.
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find(
      (key) => key.startsWith("events:reply:") && key.endsWith("/events/book-club/index.ttl"),
    );
    if (!key) throw new Error("No invitation receipt");
    localStorage.removeItem(key);
  });
  await entry(page, name).click();
  await details(page).getByRole("link", { name: "Open the invitation in Events" }).click();
  const times = page.getByRole("region", { name: "Calendar time" });
  await expect(times).toContainText("18:15");
  await expect(times).toContainText("19:30");
  const tab = await context.newPage();
  await prepareCalendar(tab);
  await tab.goto(day);
  await edit(tab, name);
  await field(tab, "Description").fill("Bring my own book");
  await save(tab).click();
  await expect(entry(tab, name)).toBeVisible();
  await saved(tab);
  await button(times, "Update time").click();
  await expect(times.getByRole("alert")).toContainText("changed");
  await page.reload();
  await button(times, "Update time").click();
  await expect(page.getByText("Time updated in your calendar.")).toBeVisible();
  await tab.reload();
  await expect(entry(tab, name)).toHaveAccessibleName(/19:30/);
  await entry(tab, name).click();
  await expect(details(tab)).toContainText("Bring my own book");
  await tab.close();
});
