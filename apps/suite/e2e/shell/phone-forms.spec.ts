// AUTHORED-BY Codex GPT-6
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { audit, noSidewaysScroll } from "../fixtures/notes";
import { searchFor } from "../header-search";
import { historySettled } from "../history";
import { importSampleMailbox, openThread, resetMailDemo } from "../mail/helpers";

test.use({ hasTouch: true, isMobile: true, locale: "en", actionTimeout: 20_000 });

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const sheet = (page: Page, name: string) => page.getByRole("dialog", { name, exact: true });
const height = (page: Page, height: number) =>
  page.setViewportSize({ width: page.viewportSize()?.width ?? 375, height });

async function expense(page: Page) {
  await expect(page.getByRole("heading", { level: 1, name: /^Good / })).toBeVisible();
  if ((page.viewportSize()?.width ?? 0) < 768) {
    await button(page, "Add").tap();
    await page.getByRole("menuitem", { name: "Expense", exact: true }).tap();
  } else {
    const palette = sheet(page, "Command palette");
    // Home paints before the shell has registered its keyboard shortcuts.
    await expect(async () => {
      if (!(await palette.isVisible())) await page.keyboard.press("ControlOrMeta+k");
      await expect(palette).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 20_000 });
    await palette.getByRole("combobox").fill("New transaction");
    await palette
      .getByRole("option", { name: /New transaction/ })
      .first()
      .tap();
  }
  const dialog = sheet(page, "Add transaction");
  await expect(dialog).toBeVisible({ timeout: 45_000 });
  await expect(page).toHaveURL(/\/money\/transactions$/);
  return dialog;
}

test("Back from a quick expense asks once, then keeps the amount for saving and Undo", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await seedDemoSession(page);
  await page.goto("/home");
  const prompts: string[] = [];
  page.on("dialog", async (dialog) => {
    prompts.push(dialog.type());
    if (dialog.type() === "beforeunload") await dialog.accept();
    else await dialog.dismiss();
  });
  const add = await expense(page);
  const amount = add.getByLabel("Amount (GBP)", { exact: true });
  await expect(amount).toBeFocused();
  await height(page, 400);
  await page.keyboard.type("3.45");
  await expect(amount).toHaveValue("3.45");
  const save = add.getByRole("button", { name: "Add transaction", exact: true });
  await expect(save).toBeInViewport();
  await page.goBack();
  const confirm = page.getByRole("alertdialog", { name: "Discard this transaction?" });
  await expect(confirm).toBeVisible();
  expect(prompts).toEqual([]);
  await confirm.getByRole("button", { name: "Keep editing" }).tap();
  await expect(amount).toHaveValue("3.45");
  await expect(save).toBeInViewport();
  await save.tap();
  await expect(add).toBeHidden();
  await height(page, 844);
  await historySettled(page);
  await expect(page.locator(".mon-save")).toHaveText("");
  const row = page.locator(".mon-tx").filter({ hasText: "-£3.45" }).filter({ hasText: "Expense" });
  await row
    .getByRole("button", { name: /^Expense/ })
    .first()
    .tap();
  const edit = sheet(page, "Edit transaction");
  await edit.getByRole("combobox", { name: "Paid to", exact: true }).fill("Pier kiosk");
  await edit.getByRole("button", { name: "Save changes", exact: true }).tap();
  await expect(edit).toBeHidden();
  await historySettled(page);
  await searchFor(page, "Search in Money", "Pier kiosk");
  const saved = page.getByRole("button", { name: /^Pier kiosk/ });
  await expect(page.locator(".mon-tx")).toHaveCount(1);
  await saved.tap();
  await expect(edit.getByLabel("Amount (GBP)", { exact: true })).toHaveValue("3.45");
  await edit.getByRole("button", { name: "Delete", exact: true }).tap();
  await expect(saved).toHaveCount(0);
  await button(page, "Undo").tap();
  await expect(saved).toBeVisible();
  await expect(page.locator(".mon-save")).toHaveText("");
  await historySettled(page);
  await page.reload({ timeout: 20_000 });
  expect(prompts).toEqual([]);
  await expect(saved).toBeVisible();
  await noSidewaysScroll(page, "Restored expense");
});

test("Back leaves a blank quick expense without a warning", async ({ page }) => {
  await seedDemoSession(page);
  await page.goto("/home");
  const add = await expense(page);
  await page.goBack();
  await expect(add).toBeHidden();
  await expect(page).toHaveURL(/\/home$/);
});

test("Health opens on the number, then finds, corrects and restores the reading", async ({
  page,
}) => {
  await seedDemoSession(page);
  await page.goto("/health");
  await button(page, "Add measurement").filter({ visible: true }).first().tap();
  const add = sheet(page, "Add measurement");
  const field = add.getByLabel("Value", { exact: true });
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute("inputmode", "decimal");
  await expect(add.getByLabel("Metric", { exact: true })).toHaveValue("weight");
  await height(page, 400);
  await page.keyboard.type("72.4");
  await expect(field).toHaveValue("72.4");
  const save = add.getByRole("button", { name: "Save measurement" });
  await expect(save).toBeInViewport();
  await save.tap();
  await expect(add).toBeHidden();
  await height(page, 844);
  await historySettled(page);
  await expect(page.getByTestId("health-card-weight")).toContainText("72.4");
  await searchFor(page, "Search in Health", "Weight");
  await page
    .getByRole("main")
    .getByRole("link", { name: /^Weight/ })
    .first()
    .tap();
  await page.getByRole("button", { name: /^Actions for 72\.4 kg/ }).tap();
  await page.getByRole("menuitem", { name: "Edit", exact: true }).tap();
  const edit = sheet(page, "Edit measurement");
  await edit.getByLabel("Value", { exact: true }).fill("73.8");
  await edit.getByRole("button", { name: "Save measurement" }).tap();
  await expect(edit).toBeHidden();
  const restored = page
    .locator(".hlt-entry")
    .filter({ has: page.getByRole("button", { name: /^Actions for 73\.8 kg, Today/ }) });
  await expect(restored).toContainText("73.8 kg");
  await restored.getByRole("button", { name: /^Actions for/ }).tap();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).tap();
  await expect(restored).toHaveCount(0);
  await button(page, "Undo").tap();
  await expect(restored).toHaveCount(1);
  await expect(page.getByText("Saving to your pod…")).toHaveCount(0);
  await historySettled(page);
  await page.reload();
  await expect(restored).toHaveCount(1);
  await noSidewaysScroll(page, "Health reading");
});

test("Mail folds a quote while typing, saves the whole reply and restores a deleted conversation", async ({
  page,
}) => {
  await resetMailDemo(page);
  await importSampleMailbox(page);
  const subject = "Dinner on Friday?";
  await openThread(page, subject);
  await page
    .getByRole("navigation", { name: "Answer this message", exact: true })
    .last()
    .getByRole("link", { name: "Reply", exact: true })
    .tap();
  const message = page.getByLabel("Message", { exact: true });
  await expect(message).toBeFocused();
  await expect(message).toHaveValue("");
  await height(page, 400);
  await page.keyboard.type("Can I bring dessert?");
  await expect(message).toHaveValue("Can I bring dessert?");
  await expect(button(page, "Send")).toBeInViewport();
  await expect(page.locator(".suite-bottom-tabs:visible")).toHaveCount(0);
  await height(page, 844);
  await button(page, "Show quoted message").tap();
  await expect(message).toHaveValue(
    /^Can I bring dessert\?\n\nOn .*wrote:\n> I am making mushroom pie/,
  );
  await message.press("ControlOrMeta+Home");
  await page.keyboard.type("Thanks! ");
  await button(page, "Hide quoted message").tap();
  await expect(message).toHaveValue("Thanks! Can I bring dessert?");
  await audit(page, "Reply with folded quote");
  await button(page, "Send").tap();
  await expect(page).toHaveURL(/\/mail\/t\//);
  await expect(page.getByText("Thanks! Can I bring dessert?", { exact: false })).toBeVisible();
  await searchFor(page, "Search mail", "dessert");
  const dinner = page.locator("tr[data-thread]").filter({ hasText: subject });
  await dinner.getByRole("checkbox").check();
  await button(page, "Delete").tap();
  await expect(dinner).toHaveCount(0);
  await button(page, "Undo").tap();
  await expect(dinner).toHaveCount(1);
  await expect(page.getByRole("status", { name: "Mail save status" })).toHaveText("");
  await noSidewaysScroll(page, "Restored conversation");
});
