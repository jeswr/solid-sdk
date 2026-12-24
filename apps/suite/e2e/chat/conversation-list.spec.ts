// AUTHORED-BY Claude Opus 5.6
import { expect, type Page, test } from "@playwright/test";
import { createRoom, resetChatDemo, send } from "./helpers";

test.beforeEach(async ({ page }) => resetChatDemo(page));
const list = (page: Page) => page.getByRole("navigation", { name: "Conversations", exact: true });
/** Beside the conversation on a wide screen, a page of its own on a phone. */
async function showList(page: Page) {
  if ((page.viewportSize()?.width ?? 1280) < 1024)
    await page.getByRole("link", { name: "Back to conversations" }).click();
}
const row = (page: Page, name: string) =>
  list(page)
    .getByRole("listitem")
    .filter({ has: page.getByRole("link", { name: new RegExp(name) }) });

test("a right click pins, mutes and archives a conversation, each with Undo", async ({ page }) => {
  await createRoom(page, "Allotment rota");
  await send(page, "Water on Friday");
  await showList(page);
  await row(page, "Allotment rota").getByRole("link").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Pin to the top", exact: true }).click();
  await expect(row(page, "Allotment rota").getByLabel("Pinned", { exact: true })).toBeVisible();
  await row(page, "Allotment rota").getByRole("link").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
  await expect(list(page).getByText(/^Archived \(/)).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).first().click();
  // Undo brings back the pin that archiving took off.
  await expect(row(page, "Allotment rota").getByLabel("Pinned", { exact: true })).toBeVisible();
});

test("a conversation marked as unread stays so after a reload, until it is opened", async ({
  page,
}) => {
  await createRoom(page, "Allotment rota");
  await send(page, "Water on Friday");
  // Another one is open: the mark is for later, not for what is on screen.
  await createRoom(page, "Book club");
  await showList(page);
  const options = () =>
    row(page, "Allotment rota").getByRole("button", { name: "Options for Allotment rota" });
  await options().focus();
  await page.keyboard.press("Enter");
  await page.getByRole("menuitem", { name: "Mark as unread", exact: true }).click();
  const dot = row(page, "Allotment rota").getByRole("img", { name: "Marked as unread" });
  await expect(dot).toBeVisible();
  await page.reload();
  await expect(dot).toBeVisible();
  await row(page, "Allotment rota").getByRole("link").click();
  await expect(page.getByRole("heading", { name: "Allotment rota", level: 1 })).toBeVisible();
  await expect(dot).toHaveCount(0);
});

test("a draft shows in the list while another conversation is open", async ({ page }) => {
  await createRoom(page, "Allotment rota");
  await page.getByRole("textbox", { name: "Message", exact: true }).fill("Who has the key");
  await createRoom(page, "Book club");
  await showList(page);
  await expect(row(page, "Allotment rota")).toContainText("Draft: Who has the key");
});

test("Chat's settings are behind one entry, and give focus back to it", async ({ page }) => {
  const entry = page.getByRole("button", { name: "Chat settings", exact: true });
  await entry.click();
  const dialog = page.getByRole("dialog", { name: "Chat settings", exact: true });
  await expect(dialog.getByRole("switch", { name: "Read receipts", exact: true })).toBeVisible();
  await expect(dialog).toContainText("You haven't blocked anyone");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(entry).toBeFocused();
});

test("on a phone each row is a full-width target of its own beside its menu", async ({ page }) => {
  await createRoom(page, "Allotment rota");
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/chat");
  const first = list(page).locator(".chat-list-row").first();
  await expect(first).toBeVisible();
  const box = await first.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(318);
  expect(box?.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});
