// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { mkdir } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

async function accessible(page: Page) {
  const result = await new AxeBuilder({ page }).analyze();
  expect(
    result.violations.filter(
      (violation) => violation.impact === "serious" || violation.impact === "critical",
    ),
  ).toEqual([]);
  // A modal hides the page from the accessibility tree, so count the h1 in the DOM.
  await expect(page.locator("h1")).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}
async function capture(page: Page, name: string, project: string) {
  await accessible(page);
  const directory = "../../artifacts/playwright/shell";
  await mkdir(directory, { recursive: true });
  await page.screenshot({
    path: `${directory}/notifications-${name}-${project}.png`,
    fullPage: true,
  });
}
async function demo(page: Page) {
  await page.goto("/signin");
  await page.getByRole("button", { name: "Try it with a demo pod" }).click();
  await expect(page).toHaveURL(/\/home$/);
  await page.goto("/search");
  // A full navigation returns before account restoration mounts the interactive shell.
  await page.getByRole("heading", { level: 1, name: "Search" }).click();
}
async function open(page: Page) {
  const mobile = (page.viewportSize()?.width ?? 1280) < 768;
  // Five demo events are unread. The demo pod's seeded legacy plan adds a sixth while its warning
  // window is open (a calendar-dependent state) and the tray lists it only once it is stored.
  const bell = page
    .getByRole(mobile ? "link" : "button", { name: /^Notifications, [56] unread$/ })
    .filter({ visible: true });
  await expect(bell).toBeVisible();
  await expect(bell.getByRole("status", { name: /^[56] unread$/ })).toBeVisible();
  await bell.focus();
  await bell.press("Enter");
  if (mobile) await expect(page).toHaveURL(/\/notifications$/);
  else await expect(page.getByRole("dialog", { name: "Notifications", exact: true })).toBeVisible();
}

test("demo tray groups notifications, links to a request, marks read and dismisses all", async ({
  page,
}, info) => {
  await demo(page);
  await open(page);
  await expect(page.getByRole("region", { name: "Today", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Earlier", exact: true })).toBeVisible();
  await capture(page, "populated", info.project.name);
  const row = page.getByRole("listitem").filter({ hasText: "MaraCoach requested access" });
  await expect(row.getByRole("link", { name: /^Review request/ })).toHaveAttribute(
    "href",
    /^\/permissions\/requests\?request=/,
  );
  await expect(row.getByRole("button", { name: /^Approve/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Mark all read", exact: true }).click();
  const bell = page
    .getByRole((page.viewportSize()?.width ?? 1280) < 768 ? "link" : "button", {
      name: "Notifications, 0 unread",
      exact: true,
    })
    .filter({ visible: true });
  await expect(bell).toBeVisible();
  await expect(bell.getByRole("status")).toHaveCount(0);
  // The demo pod's seeded legacy warning may join the tray, so dismiss until none is left.
  const dismiss = page.getByRole("button", { name: /^Dismiss / });
  await expect(async () => {
    if (await dismiss.count()) await dismiss.first().click();
    await expect(dismiss).toHaveCount(0, { timeout: 1_000 });
  }).toPass();
  await expect(page.getByText("You're all caught up", { exact: true })).toBeVisible();
  await capture(page, "empty", info.project.name);
  if ((page.viewportSize()?.width ?? 1280) >= 768) {
    await page.keyboard.press("Escape");
    if (await page.getByRole("dialog", { name: "Notifications", exact: true }).count())
      await page.keyboard.press("Escape");
    await expect(bell).toBeFocused();
  }
});

test("fixture covers loading, errors, decision retry, durations and sync conflicts", async ({
  page,
}, info) => {
  await page.goto("/dev/components/notifications-tray");
  await page.getByRole("checkbox", { name: "Show list", exact: true }).check();
  await page.getByRole("combobox", { name: "Fixture state", exact: true }).selectOption("loading");
  await expect(
    page.getByRole("status", { name: "Loading notifications", exact: true }),
  ).toBeVisible();
  await capture(page, "loading", info.project.name);
  await page.getByRole("combobox", { name: "Fixture state", exact: true }).selectOption("error");
  await expect(page.getByRole("alert").filter({ hasText: /Couldn't load/ })).toBeVisible();
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await capture(page, "error", info.project.name);
  await page
    .getByRole("combobox", { name: "Fixture state", exact: true })
    .selectOption("decision-error");
  const row = page.getByRole("listitem").filter({ hasText: "Rowan Vale requested access" });
  await row.getByRole("combobox", { name: /^Role for / }).click();
  await page.getByRole("option", { name: "Editor", exact: true }).click();
  await row.getByRole("radio", { name: "1 day", exact: true }).click();
  await expect(row.getByRole("radio", { name: "1 day", exact: true })).toBeChecked();
  await expect(row.getByRole("radio", { name: "Custom", exact: true })).toHaveCount(0);
  await row.getByRole("button", { name: /^Approve access to / }).click();
  await expect(row.getByRole("alert")).toContainText("Couldn't save this decision");
  await capture(page, "decision-error", info.project.name);
  await row.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(row.getByRole("status")).toHaveText("Approved for Editor");
  await page.getByRole("button", { name: "Open sync details", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("Project plan");
  await capture(page, "sync", info.project.name);
});

test("keyboard denial, notification shortcut and 320px reflow", async ({ page }, info) => {
  await demo(page);
  await page.keyboard.press("g");
  await page.keyboard.press("n");
  await expect(page).toHaveURL(/\/notifications$/);
  await page.goto("/dev/components/notifications-tray");
  await page.getByRole("checkbox", { name: "Show list", exact: true }).check();
  await page.setViewportSize({ width: 320, height: 900 });
  const row = page.getByRole("listitem").filter({ hasText: "Rowan Vale requested access" });
  const deny = row.getByRole("button", { name: /^Deny access to / });
  await deny.focus();
  await deny.press("Enter");
  await expect(row.getByRole("status")).toHaveText("Denied");
  await capture(page, "320-denied", info.project.name);
});

// AUTHORED-BY Claude Opus 5.6
test("older notifications are said to be missing and can be shown (sst-8db7)", async ({
  page,
}, info) => {
  await page.goto("/dev/components/notifications-tray");
  await page.getByRole("checkbox", { name: "Show list", exact: true }).check();
  await page.getByRole("combobox", { name: "Fixture state", exact: true }).selectOption("older");
  await expect(page.getByText("Older notifications aren't shown.", { exact: true })).toBeVisible();
  await expect(page.locator("li[data-unread]")).toHaveCount(3);
  await capture(page, "older", info.project.name);
  const more = page.getByRole("button", { name: "Show older", exact: true });
  await more.focus();
  await more.press("Enter");
  await expect(page.locator("li[data-unread]")).toHaveCount(6);
  await expect(page.getByText("3 older notifications added.", { exact: true })).toBeAttached();
  await expect(more).toBeFocused();
  await more.press("Enter");
  await expect(page.locator("li[data-unread]")).toHaveCount(9);
  await expect(more).toHaveCount(0);
});

test("old notifications are cleared by keyboard, once the person has confirmed (sst-7d21)", async ({
  page,
}, info) => {
  await page.goto("/dev/components/notifications-tray");
  await page.getByRole("combobox", { name: "Fixture state", exact: true }).selectOption("full");
  await page.getByRole("checkbox", { name: "Show list", exact: true }).check();
  await capture(page, "full", info.project.name);
  const options = page.getByRole("button", { name: "Notification options", exact: true });
  const ask = async () => {
    await options.press("Enter");
    await page
      .getByRole("menuitem", { name: "Clear old notifications", exact: true })
      .press("Enter");
    const dialog = page.getByRole("alertdialog", { name: "Clear old notifications" });
    await expect(
      dialog.getByText("12 notifications will be deleted. This can't be undone.", { exact: true }),
    ).toBeVisible();
    return dialog;
  };
  await capture(page, "clear-menu", info.project.name);
  await ask();
  await capture(page, "clear-question", info.project.name);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(options).toBeFocused();
  const dialog = await ask();
  await dialog.getByRole("button", { name: "Delete 12 notifications", exact: true }).press("Enter");
  await expect(dialog.getByRole("status")).toHaveText("12 notifications deleted.");
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(options).toBeFocused();
  await expect(page.getByText(/^You have too many notifications/)).toHaveCount(0);
});

test("a new device lists the old notifications before it deletes them", async ({ page }, info) => {
  // Nothing was read here, so the tray said "Clear old ones" and then found none.
  await page.goto("/dev/components/notifications-tray");
  await page
    .getByRole("combobox", { name: "Fixture state", exact: true })
    .selectOption("new-device");
  await page.getByRole("checkbox", { name: "Show list", exact: true }).check();
  await expect(page.getByText(/^You have too many notifications/)).toBeVisible();
  await page.getByRole("button", { name: "Clear old notifications", exact: true }).click();
  const dialog = page.getByRole("alertdialog", { name: "Clear old notifications" });
  await expect(dialog.getByRole("status")).toHaveText(
    "You haven't read these 12 notifications on this device. Delete them? This can't be undone.",
  );
  const list = dialog.getByRole("region", { name: "Notifications to delete" });
  await expect(list.getByRole("listitem")).toHaveCount(12);
  await capture(page, "clear-new-device", info.project.name);
  // A long list scrolls inside the question, so the buttons stay in view.
  await list.getByRole("listitem").last().scrollIntoViewIfNeeded();
  const remove = dialog.getByRole("button", { name: "Delete 12 notifications", exact: true });
  await expect(remove).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole("heading")).toBeInViewport({ ratio: 1 });
  await remove.click();
  await expect(dialog.getByRole("status")).toHaveText("12 notifications deleted.");
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByText(/^You have too many notifications/)).toHaveCount(0);
});

test("the question stays above the panel that asked it", async ({ page }) => {
  // Phones show notifications on a page of their own instead of a panel.
  if ((page.viewportSize()?.width ?? 1280) < 768)
    await page.setViewportSize({ width: 768, height: 900 });
  await page.goto("/dev/components/notifications-tray");
  await page.getByRole("combobox", { name: "Fixture state", exact: true }).selectOption("full");
  await page
    .getByRole("button", { name: "Notifications, 0 unread", exact: true })
    .filter({ visible: true })
    .first()
    .click();
  const panel = page.getByRole("dialog", { name: "Notifications", exact: true });
  await panel.getByRole("button", { name: "Notification options", exact: true }).click();
  await page.getByRole("menuitem", { name: "Clear old notifications", exact: true }).click();
  const dialog = page.getByRole("alertdialog", { name: "Clear old notifications" });
  await dialog.getByRole("button", { name: "Delete 12 notifications", exact: true }).click();
  await expect(dialog.getByRole("status")).toHaveText("12 notifications deleted.");
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(panel).toBeVisible();
});
