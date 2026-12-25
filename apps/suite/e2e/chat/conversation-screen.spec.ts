// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { expect, type Locator, type Page, test } from "@playwright/test";
import {
  aboveKeyboard,
  createRoom,
  keyboardOverlay,
  onPhone,
  resetChatDemo,
  send,
} from "./helpers";

// The conversation itself: where the focus goes, what a finger does, and how it fits the screen.
test.use({ locale: "en" });
test.beforeEach(async ({ page }) => {
  await resetChatDemo(page);
});
const composer = (page: Page) => page.getByRole("textbox", { name: "Message", exact: true });

test("editing a message from its menu goes to the message box and stays there once saved", async ({
  page,
}) => {
  await createRoom(page, "Focus room");
  const message = await send(page, "Meet at nine");
  await message.getByRole("button", { name: "Message actions" }).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("menuitem", { name: "Edit", exact: true }).press("Enter");
  // The menu used to take the focus back to its button, far from the box.
  const editor = page.getByRole("textbox", { name: "Edit message", exact: true });
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue("Meet at nine");
  await editor.fill("Meet at ten");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("article").filter({ hasText: "Meet at ten" })).toContainText(
    "edited",
  );
  await expect(composer(page)).toBeFocused();
  await expect(composer(page)).toHaveValue("");
  await expect(page.getByRole("status").filter({ hasText: "Message edited" })).toHaveCount(1);
});

test("deleting a message leaves the focus on what is left of it, and says so", async ({ page }) => {
  await createRoom(page, "Focus room");
  const message = await send(page, "Sent too soon");
  const id = await message.getAttribute("data-message-id");
  await message.getByRole("button", { name: "Message actions" }).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("menuitem", { name: "Delete", exact: true }).press("Enter");
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Delete message", exact: true })
    .click();
  const left = page.locator(`[data-message-id="${id}"]`);
  await expect(left).toContainText("Message deleted");
  await expect(left).toBeFocused();
  await expect(page.getByRole("status").filter({ hasText: "Message deleted" })).toHaveCount(1);
});

test("closing a thread goes back to the message it belongs to", async ({ page }) => {
  await createRoom(page, "Focus room");
  const message = await send(page, "Who has the keys?");
  await message.getByRole("button", { name: "Message actions" }).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("menuitem", { name: "Reply in thread", exact: true }).press("Enter");
  const pane = page.getByRole("complementary", { name: "Thread", exact: true });
  await expect(pane.getByRole("textbox", { name: "Reply", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(pane).toBeHidden();
  await expect(message).toBeFocused();
});

test("a room's name and description are changed from its details", async ({ page }) => {
  await createRoom(page, "Allotment");
  await page.locator(".chat-room-name").click();
  const about = page.getByRole("region", { name: "About this conversation" });
  await about.getByRole("button", { name: "Edit name and description" }).click();
  await about.getByRole("textbox", { name: "Room name", exact: true }).fill("Allotment 2027");
  await about.getByPlaceholder("What this room is for").fill("Seeds, rota and the shed key");
  await about.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Room details saved")).toBeVisible();
  await expect(about).toContainText("Seeds, rota and the shed key");
  await page.reload();
  await expect(page.locator(".chat-room-header")).toContainText("Allotment 2027");
});

test("a conversation fits the screen: nothing sticks out, and few messages sit by the box", async ({
  page,
}) => {
  await createRoom(page, "Short room");
  const message = await send(page, "Hello");
  await send(page, `A very long word ${"solid".repeat(40)} and an end`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  const log = page.getByRole("log", { name: "Messages", exact: true });
  expect(await log.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  const [box, last, first] = await Promise.all([
    page.locator(".chat-composer").boundingBox(),
    page.getByRole("article").last().boundingBox(),
    message.boundingBox(),
  ]);
  if (!box || !last || !first) throw new Error("The conversation is not on screen");
  // It used to hang from the top of the window, with a gap as tall as the screen below it.
  expect(box.y - (last.y + last.height)).toBeLessThan(40);
  // One's own messages are on the right.
  const bubble = await message.locator(".chat-bubble").boundingBox();
  if (!bubble) throw new Error("The message has no bubble");
  expect(first.x + first.width - (bubble.x + bubble.width)).toBeLessThan(40);
  expect(bubble.x - first.x).toBeGreaterThan(60);
});

test.describe("with a finger", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  type Point = [number, number];
  async function finger(page: Page) {
    const session = await page.context().newCDPSession(page);
    const point = (type: string, at?: Point) =>
      session.send("Input.dispatchTouchEvent", {
        type: type as "touchStart",
        touchPoints: at ? [{ x: at[0], y: at[1] }] : [],
      });
    return {
      down: (at: Point) => point("touchStart", at),
      move: (at: Point) => point("touchMove", at),
      up: () => point("touchEnd"),
    };
  }
  async function inside(message: Locator): Promise<Point> {
    const box = await message.locator(".chat-message-text").boundingBox();
    if (!box) throw new Error("The message is not on screen");
    return [box.x + 8, box.y + box.height / 2];
  }

  test("holding a message opens its menu with the reactions first, and one tap reacts", async ({
    page,
  }) => {
    await createRoom(page, "Touch room");
    const message = await send(page, "Shall we?");
    const touch = await finger(page);
    await touch.down(await inside(message));
    const menu = page.getByRole("menu", { name: "Message actions" });
    await expect(menu).toBeVisible();
    await touch.up();
    // Letting go is not a tap on whatever the menu has put under the finger.
    await expect(menu).toBeVisible();
    const items = menu.getByRole("menuitem");
    await expect(items.first()).toHaveAccessibleName("React with 👍");
    await expect(menu.getByRole("menuitem", { name: "More emoji" })).toBeInViewport({ ratio: 1 });
    await items.first().tap();
    await expect(message.getByRole("button", { name: /^👍 1 reaction/ })).toBeVisible();
  });

  test("pulling a message to the right replies to it, and scrolling does not", async ({ page }) => {
    await createRoom(page, "Touch room");
    const message = await send(page, "Which day?");
    const touch = await finger(page);
    const [x, y] = await inside(message);
    await touch.down([x, y]);
    for (const step of [20, 60, 120]) await touch.move([x, y - step]);
    await touch.up();
    const pane = page.getByRole("complementary", { name: "Thread", exact: true });
    await expect(pane).toBeHidden();
    const [, at] = await inside(message);
    await touch.down([x, at]);
    for (const step of [15, 40, 70]) await touch.move([x + step, at]);
    await expect(message).toHaveAttribute("data-pulled", "far");
    await touch.up();
    await expect(pane).toBeVisible();
  });
});

// The window's bar and the conversation's own used to leave the message box half in view.
test("with a phone's keyboard open the message box is whole, with messages above it", async ({
  page,
}) => {
  test.skip(!onPhone(page), "A keyboard on the screen is a phone's");
  await createRoom(page, "Keyboard room");
  await send(page, "Are you nearly there?");
  await page.getByRole("textbox", { name: "Message", exact: true }).focus();
  await page.setViewportSize({ width: 375, height: 380 });
  await expect(page.locator(".chat-composer")).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("link", { name: "Back to conversations" })).toBeInViewport({
    ratio: 1,
  });
  const log = await page.getByRole("log", { name: "Messages", exact: true }).boundingBox();
  expect(log?.height).toBeGreaterThan(200);
  await expect(page.getByText("Are you nearly there?", { exact: true })).toBeInViewport();
});

test.describe("Phone keyboard", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test("at 390 by 380 a long message and Save stay above either kind of keyboard", async ({
    page,
  }) => {
    await createRoom(page, "Keyboard room");
    const message = await send(page, "Leave the keys downstairs");
    const field = composer(page);
    const form = page.locator(".chat-room > .chat-composer");
    const back = page.getByRole("link", { name: "Back to conversations", exact: true });
    const log = page.getByRole("log", { name: "Messages", exact: true });
    await field.focus();
    await page.setViewportSize({ width: 390, height: 380 });
    await aboveKeyboard(form);
    await aboveKeyboard(back);
    await aboveKeyboard(field);
    expect((await log.boundingBox())?.height).toBeGreaterThan(200);
    await expect(message).toBeInViewport();
    const long = Array.from({ length: 12 }, (_, index) => `Line ${index + 1}`).join("\n");
    await field.fill(long);
    await field.press("End");
    await field.press("Enter");
    await expect(field).toHaveValue(`${long}\n`);
    await aboveKeyboard(form);
    await aboveKeyboard(page.getByRole("button", { name: "Send message", exact: true }));
    await expect(field).toBeFocused();
    await field.fill("");
    await page.setViewportSize({ width: 390, height: 844 });
    await field.press("ArrowUp");
    const edit = page.getByRole("textbox", { name: "Edit message", exact: true });
    await expect(edit).toHaveValue("Leave the keys downstairs");
    await keyboardOverlay(page);
    await edit.fill(long);
    await aboveKeyboard(form);
    await aboveKeyboard(edit);
    await aboveKeyboard(back);
    const save = page.getByRole("button", { name: "Save edit", exact: true });
    await aboveKeyboard(save);
    await save.tap();
    await expect(message).toHaveCount(0);
    await expect(page.getByRole("article").filter({ hasText: "Line 12" })).toContainText("edited");
    await expect(field).toBeFocused();
    await aboveKeyboard(form);
  });
});
