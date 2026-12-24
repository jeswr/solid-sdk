// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { createRoom, resetChatDemo, send } from "./helpers";

test.use({ locale: "en" });
test.beforeEach(async ({ page }) => {
  await resetChatDemo(page);
});
async function choose(page: Page, message: Locator, item: string) {
  await message.hover();
  await message.getByRole("button", { name: "Message actions", exact: true }).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}

test("starred messages are kept in one list that leads back to each, until unstarred", async ({
  page,
}) => {
  await page.goto("/chat/starred");
  await expect(page.getByText("No starred messages", { exact: true })).toBeVisible();
  await createRoom(page, "Recipes");
  const message = await send(page, "Two eggs, not three");
  await send(page, "Nothing to keep");
  await choose(page, message, "Star message");
  await expect(message.getByRole("img", { name: "Starred", exact: true })).toBeVisible();
  await page.goto("/chat/starred");
  const list = page.getByRole("list", { name: "Starred messages", exact: true });
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await expect(list).toContainText("Recipes");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await list.getByRole("link").click();
  await expect(message).toHaveAttribute("data-highlighted", "");
  await expect(message.getByRole("img", { name: "Starred", exact: true })).toBeVisible();
  await page.goto("/chat/starred");
  await list.getByRole("button", { name: "Remove star", exact: true }).click();
  await expect(page.getByText("No starred messages", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(list.getByRole("listitem")).toHaveCount(1);
});

test("a starred message that was deleted says so", async ({ page }) => {
  await createRoom(page, "Secrets");
  const message = await send(page, "The code is 4711");
  await choose(page, message, "Star message");
  await expect(message.getByRole("img", { name: "Starred", exact: true })).toBeVisible();
  await choose(page, message, "Delete");
  await page
    .getByRole("dialog")
    .or(page.getByRole("alertdialog"))
    .getByRole("button", { name: /^Delete/ })
    .click();
  await expect(message).toBeHidden();
  await page.goto("/chat/starred");
  const list = page.getByRole("list", { name: "Starred messages", exact: true });
  await expect(list.getByText("This message was deleted", { exact: true })).toBeVisible();
  await expect(list).not.toContainText("4711");
});
