// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

test.use({ locale: "en-GB", timezoneId: "Europe/London" });
test.beforeEach(async ({ page }) => {
  await page.route("**/__quick-add-reset", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Reset</title>" }),
  );
  await page.goto("/__quick-add-reset");
  await page.evaluate(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase("solid-suite-demo");
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("Demo database deletion blocked"));
    });
  });
  await page.unroute("**/__quick-add-reset");
  await seedDemoSession(page);
});
const title = (page: Page) => page.getByRole("textbox", { name: "Task title", exact: true });
const row = (page: Page, name: string) => page.locator("[data-tsk-row]").filter({ hasText: name });
async function open(page: Page, view: string, heading: string) {
  await page.goto(`/tasks/${view}`);
  await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
}

test("a phone's add button opens quick add for the view and stays open for the next task", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await open(page, "today", "Nothing due today");
  const add = page.locator(".tsk-fab");
  const bounds = await add.boundingBox();
  // Above the tab bar, and large enough to hit.
  expect(bounds?.height).toBeGreaterThanOrEqual(44);
  expect((bounds?.y ?? 812) + (bounds?.height ?? 0)).toBeLessThanOrEqual(812 - 56);
  await add.click();
  const sheet = page.getByRole("dialog", { name: "Add task", exact: true });
  await expect(sheet.getByRole("button", { name: "Remove Due Today", exact: true })).toBeVisible();
  await expect(add).toBeHidden();
  for (const name of ["Buy milk", "Post letter"]) {
    await title(page).fill(name);
    await title(page).press("Enter");
    await expect(title(page)).toHaveValue("");
    await expect(title(page)).toBeFocused();
    await expect(sheet.locator(".tsk-composer-status")).toHaveText(`Added '${name}'`);
  }
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.filter((item) => ["serious", "critical"].includes(item.impact ?? ""))).toEqual(
    [],
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await title(page).press("Escape");
  await expect(row(page, "Buy milk")).toBeVisible();
  await expect(row(page, "Post letter")).toBeVisible();
});

test("typing # @ and ! suggests, and typed text survives a reload", async ({ page }) => {
  await open(page, "inbox", "Your Inbox is empty");
  await page.keyboard.press("q");
  await title(page).pressSequentially("Pay rent !");
  const list = page.getByRole("listbox", { name: "Priority and reminders", exact: true });
  await expect(list.getByRole("option", { name: "Priority 1", exact: true })).toBeVisible();
  // Nothing is chosen until an arrow key moves into the list.
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(title(page)).toHaveValue("Pay rent p2 ");
  await expect(list).toHaveCount(0);
  await title(page).pressSequentially("#In");
  await page.keyboard.press("Tab");
  await expect(title(page)).toHaveValue("Pay rent p2 #Inbox ");
  await page.getByRole("textbox", { name: "Description", exact: true }).fill("Before the 1st");
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Your Inbox is empty", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("q");
  await expect(title(page)).toHaveValue("Pay rent p2 #Inbox ");
  await expect(page.getByRole("textbox", { name: "Description", exact: true })).toHaveValue(
    "Before the 1st",
  );
  await title(page).press("Enter");
  await expect(title(page)).toHaveValue("");
  await title(page).press("Escape");
  await expect(row(page, "Pay rent")).toBeVisible();
});

test("the arrows start at the first task, t takes a typed date, e completes, and ? lists the keys", async ({
  page,
}) => {
  await open(page, "inbox", "Your Inbox is empty");
  await page.keyboard.press("q");
  for (const name of ["First", "Second"]) {
    await title(page).fill(name);
    await title(page).press("Enter");
    await expect(title(page)).toHaveValue("");
  }
  await title(page).press("Escape");
  await expect(row(page, "Second")).toBeVisible();
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.keyboard.press("ArrowDown");
  await expect(row(page, "First")).toBeFocused();
  await page.keyboard.press("t");
  const date = page.getByRole("textbox", { name: "Type a date", exact: true });
  await date.fill("tomorrow 9am");
  await date.press("Enter");
  await expect(row(page, "First")).toContainText("Tomorrow 09:00");
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: "Due Tomorrow 09:00" });
  await toast.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(row(page, "First")).not.toContainText("Tomorrow");
  await row(page, "First").focus();
  await page.keyboard.press("e");
  await expect(row(page, "First")).toHaveCount(0);
  await page.keyboard.press("?");
  const help = page.getByRole("dialog").filter({ hasText: "Set the due date" });
  await expect(help).toBeVisible();
  await expect(help).toContainText("Select every task shown");
});
