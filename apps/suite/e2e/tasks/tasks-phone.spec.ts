// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
/** One thumb: add several tasks in a row, then swipe one done and give another a date. */
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { finger, hideKeyboard, keyboardOverlay, panKeyboard } from "../touch";

test.use({ locale: "en-GB", timezoneId: "Europe/London", hasTouch: true, isMobile: true });
test.beforeEach(async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1280) > 400, "Phone only");
  await seedDemoSession(page);
});

async function swipe(page: Page, title: string, distance: number) {
  const row = page.locator("[data-task-url]").filter({ hasText: title });
  const box = await row.boundingBox();
  if (!box) throw new Error(`Missing row ${title}`);
  const touch = await finger(page);
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await touch.down([x, y]);
  for (let step = 1; step <= 8; step++) await touch.move([x + (distance * step) / 8, y + 2]);
  // Pulling a row aside must not let the page scroll sideways.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await touch.up();
}

test("Add task stays above the keyboard with a long description", async ({ page }) => {
  await page.goto("/tasks/inbox");
  await expect(page.getByRole("heading", { level: 1, name: "Inbox" })).toBeVisible();
  await page.keyboard.press("q");
  const sheet = page.locator(".tsk-composer-sheet");
  const title = sheet.getByRole("textbox", { name: "Task title", exact: true });
  const description = sheet.getByRole("textbox", { name: "Description" });
  const add = sheet.getByRole("button", { name: "Add task", exact: true });
  const note = `${"Take the receipt\n".repeat(32)}Ask for Pat`;
  await title.fill("Collect parcel");
  await description.fill(note);
  const { visible } = await keyboardOverlay(page, 350);
  for (const top of [0, 42]) {
    await panKeyboard(page, top);
    for (const end of [false, true]) {
      await sheet.evaluate((node, end) => {
        node.scrollTop = end ? node.scrollHeight : 0;
      }, end);
      await expect(async () => {
        const box = await add.boundingBox();
        if (!box) throw new Error("Add task is missing");
        expect(box.y).toBeGreaterThanOrEqual(top);
        expect(box.y + box.height).toBeLessThanOrEqual(top + visible);
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(await sheet.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
      }).toPass({ timeout: 5_000 });
    }
  }
  await add.tap();
  await expect(title).toHaveValue("");
  await expect(description).toHaveValue("");
  await hideKeyboard(page);
  await title.press("Escape");
  await page.getByRole("link", { name: "Collect parcel", exact: true }).click();
  await expect(
    page.locator(".tsk-detail").getByRole("textbox", { name: "Description", exact: true }),
  ).toHaveValue(note);
});

test("adds five tasks without leaving the field, then swipes to complete and to reschedule", async ({
  page,
}) => {
  await page.goto("/tasks/inbox");
  await expect(page.getByRole("heading", { level: 1, name: "Inbox" })).toBeVisible();
  await page.keyboard.press("q");
  const input = page.getByRole("textbox", { name: "Task title", exact: true });
  await expect(input).toBeFocused();
  // Losing focus, even for a moment, closes the on-screen keyboard.
  await input.evaluate((field) => {
    field.addEventListener("blur", () => field.setAttribute("data-lost-focus", ""));
  });
  const add = page.getByRole("dialog").getByRole("button", { name: "Add task", exact: true });
  const titles = ["Phone milk", "Phone eggs", "Phone bread", "Phone cheese", "Phone jam"];
  for (const [index, title] of titles.entries()) {
    await input.pressSequentially(title);
    if (index % 2) await input.press("Enter");
    else await add.tap();
    await expect(input).toHaveValue("");
  }
  await expect(input).toBeFocused();
  await expect(input).not.toHaveAttribute("data-lost-focus");
  await input.press("Escape");
  for (const title of titles)
    await expect(page.locator("[data-task-url]").filter({ hasText: title })).toHaveCount(1);

  // A short pull puts the row back.
  await swipe(page, "Phone milk", 50);
  await expect(page.locator("[data-swipe]")).toHaveCount(0);
  await swipe(page, "Phone milk", 120);
  await expect(page.locator("[data-task-url]").filter({ hasText: "Phone milk" })).toHaveCount(0);
  await expect(page.getByText("Completed 'Phone milk'")).toBeVisible();
  // One swipe and one tap give an undated task a date, with no menu.
  await swipe(page, "Phone eggs", -120);
  // Browsers ignore a tap in the instant after a swipe; nobody reads the dates that fast.
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: /^Tomorrow/ }).tap();
  await expect(
    page.locator("[data-task-url]").filter({ hasText: "Phone eggs" }).locator(".tsk-due"),
  ).toHaveText("Tomorrow");
  // Neither gesture opened a task.
  expect(new URL(page.url()).searchParams.has("task")).toBe(false);
});

// The circle took a tap only on its own 24 pixels; beside it, the tap opened the task.
test("a tap beside the circle completes the task", async ({ page }) => {
  await page.goto("/tasks/inbox");
  await expect(page.getByRole("heading", { level: 1, name: "Inbox" })).toBeVisible();
  await page.keyboard.press("q");
  const input = page.getByRole("textbox", { name: "Task title", exact: true });
  await input.fill("Phone tea");
  await input.press("Enter");
  await expect(input).toHaveValue("");
  await input.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const row = page.locator("[data-task-url]").filter({ hasText: "Phone tea" });
  const box = await row.locator(".tsk-check").boundingBox();
  if (!box) throw new Error("Missing circle");
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  const target = (dx: number, dy: number) =>
    page.evaluate(
      ([x, y]) => Boolean(document.elementFromPoint(x ?? 0, y ?? 0)?.closest(".tsk-check-target")),
      [x + dx, y + dy],
    );
  for (const [dx, dy] of [
    [-17, 0],
    [25, 0],
    [0, -21],
    [0, 21],
  ] as const)
    expect(await target(dx, dy)).toBe(true);
  await page.touchscreen.tap(x + 24, y + 15);
  await expect(page).toHaveURL(/\/tasks\/inbox$/);
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Completed" })).toBeVisible();
});
