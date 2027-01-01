// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { finger, hideKeyboard, keyboardOverlay } from "../touch";
import {
  allowMailFaults,
  importSampleMailbox,
  mailFault,
  openThread,
  resetMailDemo,
} from "./helpers";

test.use({ locale: "en-GB", timezoneId: "Europe/London" });
const subject = "Dinner on Friday?";
const second = "Watering rota for March";
const row = (page: Page, text = subject) =>
  page.locator("tr[data-thread]").filter({ hasText: text });
const action = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const picker = (page: Page) => page.getByRole("dialog");
const saved = (page: Page) =>
  expect(page.getByRole("status", { name: "Mail save status", exact: true })).toHaveText("");
async function choose(page: Page, name: RegExp) {
  await picker(page).getByRole("button", { name }).click();
  await expect(picker(page)).toHaveCount(0);
  await saved(page);
}
test.beforeEach(async ({ page }) => {
  // The clocks go forward overnight. Tomorrow at 9 is 23 hours away.
  await page.clock.install({ time: new Date("2027-03-27T09:00:00Z") });
  await resetMailDemo(page);
  await importSampleMailbox(page);
});
test("Snooze returns an unread conversation at the top of the open Inbox", async ({ page }) => {
  const dinner = row(page);
  await expect(dinner).toHaveAttribute("data-unread", "true");
  const wide = (page.viewportSize()?.width ?? 0) >= 1024;
  if (wide) {
    await dinner.hover();
    await action(page, `Snooze: ${subject}`).click();
    await picker(page).getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(picker(page)).toHaveCount(0);
    await expect(dinner).toHaveAttribute("data-unread", "true");
  }
  await dinner.focus();
  await page.keyboard.press("b");
  await expect(picker(page)).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await choose(page, /^Tomorrow/);
  await expect(dinner).toHaveCount(0);
  if (!wide) await action(page, "Toggle sidebar").click();
  const navigation = wide
    ? page.getByRole("navigation", { name: "Mail", exact: true })
    : page.getByRole("dialog", { name: "Mail navigation", exact: true });
  await navigation.getByRole("link", { name: /^Snoozed 1 unread/ }).click();
  if (!wide) await expect(navigation).toBeHidden();
  await expect(page.getByRole("heading", { name: "Snoozed", exact: true })).toBeVisible();
  await expect(dinner).toHaveAttribute("data-unread", "true");
  await expect(dinner.locator(".mail-return")).toContainText("Snoozed until");
  await expect(dinner.locator(".mail-return")).toHaveAttribute(
    "datetime",
    "2027-03-28T08:00:00.000Z",
  );
  await page.goto("/mail/inbox");
  await expect(row(page, second)).toBeVisible();
  await expect(dinner).toHaveCount(0);
  await page.clock.fastForward(22 * 3600000);
  await expect(dinner).toHaveCount(0);
  await page.clock.fastForward(3600000);
  await expect(page.locator("tr[data-thread]").first()).toContainText(subject);
  await expect(dinner).toHaveAttribute("data-unread", "true");
  await expect(dinner.locator(".mail-return")).toContainText("Snoozed until");
  // Correct a fast clock after the last timer has already fired.
  await page.clock.setSystemTime(new Date("2027-03-28T07:30:00Z"));
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await expect(dinner).toHaveCount(0);
  await expect(row(page, second)).toBeVisible();
  await page.clock.fastForward(31 * 60000);
  await expect(dinner).toHaveAttribute("data-unread", "true");
  await page.goto("/mail/snoozed");
  await expect(page.getByRole("heading", { name: "Nothing in Snoozed" })).toBeVisible();
});
test("Undo stays available when a snooze saves but the response is lost", async ({ page }) => {
  await allowMailFaults(page);
  await page.reload();
  await expect(row(page)).toHaveAttribute("data-unread", "true");
  await mailFault(page, "snooze");
  await row(page).focus();
  await page.keyboard.press("b");
  await choose(page, /^Tomorrow/);
  await expect(page.locator("html")).toHaveAttribute("data-lost-snooze", "true");
  await expect(row(page)).toHaveCount(0);
  await action(page, "Undo").click();
  await saved(page);
  await page.reload();
  await expect(row(page)).toHaveAttribute("data-unread", "true");
});
test("Snooze a selection and undo it", async ({ page }) => {
  for (const title of [subject, second]) await row(page, title).getByRole("checkbox").check();
  await action(page, "Snooze").click();
  await choose(page, /^This weekend/);
  await expect(row(page)).toHaveCount(0);
  await expect(row(page, second)).toHaveCount(0);
  await action(page, "Undo").click();
  await expect(row(page)).toHaveAttribute("data-unread", "true");
  await expect(row(page, second)).toHaveAttribute("data-unread", "false");
  await saved(page);
  await page.reload();
  await expect(row(page)).toBeVisible();
  await expect(row(page, second)).toBeVisible();
});
test.describe("Snooze controls", () => {
  // The web shell tracks the on-screen keyboard only on touch-capable devices.
  test.use({ hasTouch: ({ viewport }, use) => use((viewport?.width ?? 0) < 640) });
  test("Choose a local time in the reader, change it and unsnooze", async ({ page }) => {
    await openThread(page, subject);
    await page
      .getByRole("region", { name: "Conversation", exact: true })
      .getByRole("button", { name: "Snooze", exact: true })
      .click();
    const time = picker(page).getByLabel("Date and time", { exact: true });
    await time.fill("yesterday 5pm");
    await action(page, "Save").click();
    await expect(picker(page).getByRole("alert")).toContainText("future");
    await time.fill("tomorrow 5pm");
    const phone = (page.viewportSize()?.width ?? 0) < 640;
    if (phone) {
      const { visible } = await keyboardOverlay(page, 380);
      for (const control of [time, action(page, "Save")]) {
        await expect(control).toBeInViewport({ ratio: 1 });
        await expect
          .poll(() => control.evaluate((el) => el.getBoundingClientRect().bottom))
          .toBeLessThanOrEqual(visible);
      }
    }
    await expect(action(page, "Save")).toBeInViewport();
    await action(page, "Save").click();
    if (phone) await hideKeyboard(page);
    await expect(picker(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/mail\/inbox/);
    await expect(row(page)).toHaveCount(0);
    await saved(page);
    await page.goto("/mail/snoozed");
    await expect(row(page).locator(".mail-return")).toHaveAttribute(
      "datetime",
      "2027-03-28T16:00:00.000Z",
    );
    await row(page).getByRole("checkbox").check();
    await action(page, "Change snooze time").click();
    await choose(page, /^Next week/);
    await expect(row(page).locator(".mail-return")).toHaveAttribute(
      "datetime",
      "2027-03-29T08:00:00.000Z",
    );
    await row(page).focus();
    await page.keyboard.press("b");
    await choose(page, /^Unsnooze$/);
    await expect(row(page)).toHaveCount(0);
    await page.goto("/mail/inbox");
    await expect(row(page)).toBeVisible();
    await expect(row(page).locator(".mail-return")).toHaveCount(0);
  });

  test("Right-click or long-press to snooze, then find the conversation in search", async ({
    page,
  }) => {
    const dinner = row(page);
    const heading = picker(page).getByRole("heading", { name: "Snooze", exact: true });
    await dinner.scrollIntoViewIfNeeded();
    if ((page.viewportSize()?.width ?? 0) < 640) {
      const box = await dinner.boundingBox();
      if (!box) throw new Error("Missing conversation");
      const touch = await finger(page);
      await touch.down([box.x + box.width / 2, box.y + box.height / 2]);
      // Wait for the real press and make sure lifting the finger keeps the picker open.
      await expect(heading).toBeVisible();
      await touch.up();
    } else {
      await dinner.click({ button: "right" });
    }
    await expect(heading).toBeVisible();
    await choose(page, /^Later today/);
    await expect(dinner).toHaveCount(0);
    await expect(page).toHaveURL(/\/mail\/inbox$/);
    await page.goto("/mail/search?q=Dinner");
    await expect(dinner).toHaveAttribute("data-unread", "true");
    await expect(dinner.locator(".mail-return")).toContainText("Snoozed until");
    await page.goto("/mail/search?q=in%3Ainbox%20Dinner");
    await expect(page.getByRole("heading", { name: /^No results/ })).toBeVisible();
    await expect(dinner).toHaveCount(0);
    await page.goto("/mail/search?q=in%3Asnoozed%20Dinner");
    await expect(dinner).toBeVisible();
  });
});
