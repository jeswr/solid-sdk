// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { createRoom, resetChatDemo, send } from "./helpers";

// What people do in a chat app all day: pick a conversation, share a picture, catch up, reply to
// one person. Phone and desktop differ in where the conversation list is.
const BOB = "https://bob.example.org/profile/card#me";
test.use({ locale: "en" });
test.beforeEach(async ({ page }) => {
  await resetChatDemo(page);
});
const narrow = (page: Page) => (page.viewportSize()?.width ?? 1280) < 1024;
const conversations = (page: Page) =>
  page.getByRole("navigation", { name: "Conversations", exact: true });

test("the conversation list shows what was said last, and leads in and out of a room", async ({
  page,
}) => {
  await createRoom(page, "Garden club");
  await send(page, "Beans are up");
  await createRoom(page, "Book club");
  await send(page, "Chapter three next");
  if (narrow(page)) await page.getByRole("link", { name: "Back to conversations" }).click();
  const rows = conversations(page).locator(".chat-room-link");
  await expect(rows).toHaveText([
    /Book club.*You: Chapter three next/,
    /Garden club.*You: Beans are up/,
  ]);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await rows.nth(1).click();
  await expect(page.getByRole("heading", { name: "Garden club", level: 1 })).toBeVisible();
  // Writing there moves it to the top.
  await send(page, "Water them");
  if (narrow(page)) await page.getByRole("link", { name: "Back to conversations" }).click();
  await expect(rows.first()).toContainText("You: Water them");
});

test("a picture is shown in the conversation, opens larger, and a document stays a file", async ({
  page,
}) => {
  await createRoom(page, "Pictures");
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FAAhKDveksOjmAAAAAElFTkSuQmCC",
    "base64",
  );
  await page.locator(".chat-composer input[type=file]").setInputFiles([
    { name: "beds.png", mimeType: "image/png", buffer: png },
    { name: "plan.txt", mimeType: "text/plain", buffer: Buffer.from("Fictional plan") },
  ]);
  await expect(
    page.getByRole("list", { name: "Attached files" }).getByRole("listitem"),
  ).toHaveCount(2);
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  const image = page.getByRole("button", { name: "Open image beds.png", exact: true });
  await expect(image).toBeVisible();
  await expect(page.getByRole("article").getByRole("link", { name: "plan.txt" })).toBeVisible();
  await image.click();
  const dialog = page.getByRole("dialog", { name: "beds.png", exact: true });
  await expect(dialog.getByRole("img", { name: "beds.png", exact: true })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(image).toBeFocused();
});

test("scrolling up offers the way back to the latest message", async ({ page }) => {
  await createRoom(page, "Long room");
  for (let index = 1; index <= 4; index += 1)
    await send(
      page,
      Array.from({ length: 9 }, (_, line) => `Part ${index} line ${line}`).join("\n"),
    );
  const log = page.getByRole("log", { name: "Messages", exact: true });
  await expect(page.getByRole("button", { name: "Jump to latest", exact: true })).toHaveCount(0);
  await log.evaluate((node) => node.scrollTo({ top: 0 }));
  await page.getByRole("button", { name: "Jump to latest", exact: true }).click();
  await expect(page.getByRole("article").last()).toBeInViewport();
  await expect(page.getByRole("button", { name: "Jump to latest", exact: true })).toHaveCount(0);
});

test("a growing draft keeps the latest message in view", async ({ page }) => {
  await createRoom(page, "Growing draft");
  for (let index = 1; index <= 4; index += 1)
    await send(
      page,
      Array.from({ length: 9 }, (_, line) => `Part ${index} line ${line}`).join("\n"),
    );
  // Some browsers size the field only by measuring it.
  await page.addStyleTag({ content: "textarea { field-sizing: fixed !important; }" });
  const box = page.getByRole("textbox", { name: /^Message/ });
  await box.click();
  for (let line = 1; line <= 7; line += 1) {
    await page.keyboard.type(`Draft ${line}`);
    await page.keyboard.press("Shift+Enter");
    await expect(page.getByRole("button", { name: "Jump to latest", exact: true })).toHaveCount(0);
  }
  await expect(page.getByRole("article").last()).toBeInViewport();
  expect((await box.boundingBox())?.height).toBeGreaterThan(120);
});

test("a link names the person to write to, and later opens the same conversation", async ({
  page,
}) => {
  const link = `/chat/new?${new URLSearchParams({ with: BOB }).toString()}`;
  await page.goto(link);
  const dialog = page.getByRole("dialog", { name: "New conversation", exact: true });
  await expect(dialog.getByRole("list", { name: "Selected people", exact: true })).toContainText(
    "bob.example.org",
  );
  await dialog.getByRole("button", { name: "Start direct message", exact: true }).click();
  await page.getByRole("button", { name: "Open conversation", exact: true }).click();
  await expect(page).toHaveURL(/\/chat\/r\//);
  const direct = page.url();
  await page.goto(link);
  await expect(page).toHaveURL(direct);
  // The person in the header leads to Contacts.
  await page.locator(".chat-room-header .chat-person").click();
  await expect(page.getByRole("menuitem", { name: "Add to contacts" })).toHaveAttribute(
    "href",
    `/contacts/new?${new URLSearchParams({ name: "bob.example.org", webid: BOB }).toString()}`,
  );
});

test("the phone emoji menu fits the screen and leaves the room's header in view", async ({
  page,
}) => {
  await createRoom(page, "Emoji room");
  await page.getByRole("button", { name: "Insert emoji", exact: true }).click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  const box = await menu.boundingBox();
  expect(box?.x).toBeGreaterThanOrEqual(0);
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);
  await menu
    .getByRole("menuitem", { name: /^Insert/ })
    .last()
    .click();
  await expect(page.getByRole("textbox", { name: "Message", exact: true })).toBeFocused();
  // Focus used to scroll the room itself, which cut its header off.
  expect(await page.locator(".chat-room").evaluate((room) => room.scrollTop)).toBe(0);
});
