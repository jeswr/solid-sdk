// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { createRoom, resetChatDemo, send } from "./helpers";

// Links to a message, and going to a day. The demo's conversation with Carol has messages from
// about seventeen days ago and from today, with nothing between.
test.use({ locale: "en" });
test.beforeEach(async ({ page }) => {
  await resetChatDemo(page);
});
async function searchCarol(page: Page) {
  await resetChatDemo(page, { story: true });
  await page
    .getByRole("navigation", { name: "Conversations", exact: true })
    .locator(".chat-room-link")
    .filter({ hasText: "Lunch on Sunday?" })
    .click();
  await expect(page).toHaveURL(/\/chat\/r\/[^/?]+/);
  const ref = /\/chat\/r\/([^/?]+)/.exec(page.url())?.[1];
  await page.goto(`/chat/search?in=${ref}`);
  await page.getByRole("button", { name: "Go to a date", exact: true }).click();
  return page.getByRole("dialog", { name: "Go to a date", exact: true });
}

test("a copied link opens the conversation at its message", async ({ page }) => {
  await createRoom(page, "Links");
  const message = await send(page, "The one to find");
  await send(page, "Another");
  await message.hover();
  await message.getByRole("button", { name: "Message actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Copy link", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => sessionStorage.getItem("chat-test-clipboard")))
    .toMatch(/\/chat\/r\/[^/?]+\?message=/);
  const link = await page.evaluate(() => sessionStorage.getItem("chat-test-clipboard"));
  await page.goto("/chat");
  await page.goto(link ?? "");
  await expect(message).toBeFocused();
  await expect(message).toHaveAttribute("data-highlighted", "");
});

test("a conversation opens at its start, and leads back to now", async ({ page }) => {
  const dialog = await searchCarol(page);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await dialog.getByRole("button", { name: "Start of the conversation", exact: true }).click();
  await expect(
    page.getByRole("article").filter({ hasText: "Did you put the photos somewhere?" }),
  ).toBeInViewport();
  const latest = page.getByRole("article").filter({ hasText: "Lunch on Sunday?" });
  await expect(latest).toHaveCount(0);
  await page.getByRole("button", { name: "Go to latest", exact: true }).click();
  await expect(latest).toBeInViewport();
  await expect(page).not.toHaveURL(/[?&]on=/);
});

test("a day without messages leads on to the next one that has some", async ({ page }) => {
  const dialog = await searchCarol(page);
  await dialog.getByRole("button", { name: "Go to date", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Choose a date.");
  await dialog.getByRole("button", { name: "A week ago", exact: true }).click();
  await expect(page.getByRole("article").filter({ hasText: "Lunch on Sunday?" })).toBeInViewport();
});
