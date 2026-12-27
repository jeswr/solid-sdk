// AUTHORED-BY Codex GPT-6
import { expect, type Locator, type Page, test } from "@playwright/test";
import { backToList, createRoom, onPhone, resetChatDemo, send } from "../chat/helpers";
import { seedDemoSession } from "../demo-session";
import { noSidewaysScroll } from "../fixtures/notes";
import { searchBox, searchFor } from "../header-search";
import { historySettled } from "../history";

test.use({ hasTouch: true, isMobile: true, locale: "en-GB", actionTimeout: 20_000 });
const action = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const choose = (page: Page, name: string) =>
  page.getByRole("menuitem", { name, exact: true }).tap();

async function holdMessage(page: Page, article: Locator) {
  const words = article.locator(".chat-message-text");
  await words.scrollIntoViewIfNeeded();
  const box = await words.boundingBox();
  if (!box) throw new Error("The message is not on screen");
  const touch = await page.context().newCDPSession(page);
  try {
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
    });
    await expect(page.getByRole("menu", { name: "Message actions" })).toBeVisible();
  } finally {
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await touch.detach();
  }
}

test("Chat edits a message, finds it, cancels a deletion and undoes archiving", async ({
  page,
}) => {
  await resetChatDemo(page);
  await createRoom(page, "Saturday outing");
  const first = await send(page, "At the station");
  await holdMessage(page, first);
  await choose(page, "Edit");
  const edit = page.getByRole("textbox", { name: "Edit message", exact: true });
  await expect(edit).toBeFocused();
  await edit.fill("At the boathouse");
  await action(page, "Save edit").tap();
  const changed = page.getByRole("article").filter({ hasText: "At the boathouse" });
  await expect(changed).toContainText("edited");
  if (onPhone(page)) await backToList(page);
  await searchFor(page, "Search messages", "boathouse");
  const matches = page.getByRole("list", { name: "Search results", exact: true });
  await expect(matches.getByRole("link")).toHaveCount(1);
  await matches.getByRole("link").tap();
  await expect(changed).toBeInViewport();
  await noSidewaysScroll(page, "Chat result");
  const ask = async () => {
    await holdMessage(page, changed);
    await choose(page, "Delete");
  };
  const confirm = page.getByRole("alertdialog");
  await ask();
  await confirm.getByRole("button", { name: "Cancel", exact: true }).tap();
  await expect(changed).toBeVisible();
  const id = await changed.getAttribute("data-message-id");
  await ask();
  await confirm.getByRole("button", { name: "Delete message", exact: true }).tap();
  await expect(changed).toHaveCount(0);
  const deleted = page.locator(`[data-message-id="${id}"]`);
  await expect(deleted).toContainText("Message deleted");
  await expect(deleted).toBeFocused();
  await action(page, "Conversation options").tap();
  await choose(page, "Archive");
  await action(page, "Undo").tap();
  await expect(page.getByRole("heading", { name: "Saturday outing", level: 1 })).toBeVisible();
  await expect(deleted).toContainText("Message deleted");
});

test("Publish restores an edited draft and finds it by title without publishing it", async ({
  page,
}) => {
  await seedDemoSession(page);
  await page.goto("/publish?site=field-journal");
  const drafts = page.getByRole("region", { name: "Drafts", exact: true });
  await drafts.getByRole("link", { name: "A winter window box", exact: true }).tap();
  const name = "A winter greenhouse";
  const phrase = "Only for my early readers";
  const title = page.getByRole("textbox", { name: "Title", exact: true });
  const text = page.getByRole("textbox", { name: "Text", exact: true });
  await title.fill(name);
  await text.press("ControlOrMeta+End");
  await text.press("Enter");
  await page.keyboard.type(phrase);
  await expect(page.locator(".pub-save-state")).toHaveText("Saved");
  await action(page, "Back to The little field journal").tap();
  const draft = drafts.getByRole("link", { name, exact: true });
  await expect(draft).toBeVisible();
  await action(page, `More for ${name}`).tap();
  await choose(page, "Delete");
  await expect(draft).toHaveCount(0);
  await action(page, "Undo").tap();
  await expect(draft).toBeVisible();
  await historySettled(page);
  await page.reload();
  await expect(draft).toBeVisible();
  const query = await searchBox(page, "Search");
  await query.fill("greenhouse");
  const suggestion = page.getByRole("option", { name: /A winter greenhouse/ });
  await expect(suggestion).toBeVisible();
  await expect(suggestion).not.toContainText(phrase);
  await suggestion.tap();
  await expect(title).toHaveValue(name);
  await expect(text).toContainText(phrase);
  await expect(action(page, "Publish")).toBeVisible();
  await noSidewaysScroll(page, "Draft from Search");
});
