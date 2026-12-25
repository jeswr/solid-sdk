// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { createRoom, resetChatDemo, send } from "./helpers";

test.use({ locale: "en" });
test.beforeEach(async ({ page }) => {
  await resetChatDemo(page);
});

test("a message is forwarded with a comment, says so, and doesn't say from where", async ({
  page,
}) => {
  await createRoom(page, "Allotment");
  await createRoom(page, "Neighbours");
  const message = await send(page, "Water is off on Monday");
  await message.hover();
  await message.getByRole("button", { name: "Message actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Forward", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Forward message", exact: true });
  await expect(dialog.getByRole("button", { name: "Forward", exact: true })).toBeDisabled();
  await dialog.getByRole("searchbox", { name: "Search conversations" }).fill("allot");
  await expect(dialog.getByRole("checkbox")).toHaveCount(1);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await dialog.getByRole("checkbox", { name: "Allotment" }).check();
  await dialog.getByRole("textbox", { name: "Add a message (optional)" }).fill("Fill the cans");
  await dialog.getByRole("button", { name: "Forward", exact: true }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Allotment", level: 1 })).toBeVisible();
  await expect(page.getByRole("article")).toHaveText([/Fill the cans/, /Water is off on Monday/]);
  const forwarded = page.getByRole("article").filter({ hasText: "Water is off on Monday" });
  await expect(forwarded.getByText("Forwarded", { exact: true })).toBeVisible();
  await expect(forwarded).not.toContainText("Neighbours");
  await page.reload();
  await expect(forwarded.getByText("Forwarded", { exact: true })).toBeVisible();
});

test("a forwarded file is a copy in the other conversation, and outlives the first", async ({
  page,
}) => {
  await createRoom(page, "Archive");
  await createRoom(page, "Draft room");
  await page.locator(".chat-composer input[type=file]").setInputFiles({
    name: "plan.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Fictional plan"),
  });
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  const message = page.getByRole("article").filter({ hasText: "plan.txt" });
  const link = message.getByRole("link", { name: "plan.txt" });
  await expect(link).toBeVisible();
  const first = await link.getAttribute("href");
  await message.hover();
  await message.getByRole("button", { name: "Message actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Forward", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Forward message", exact: true });
  await dialog.getByRole("checkbox", { name: "Archive" }).check();
  await dialog.getByRole("button", { name: "Forward", exact: true }).click();
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Archive", level: 1 })).toBeVisible();
  const copy = page.getByRole("article").getByRole("link", { name: "plan.txt" });
  await expect(copy).toBeVisible();
  expect(await copy.getAttribute("href")).not.toBe(first);
});
