// AUTHORED-BY Claude Fable 5.2
import { expect, type Page, test } from "@playwright/test";
import { createRoom, resetChatDemo, send } from "./helpers";

// Threads, attachments and adding people (sst-02tk). One viewport-independent flow per test.
const BOB = "https://bob.example.org/profile/card#me";
test.use({ locale: "en" });
test.beforeEach(async ({ page }) => {
  await resetChatDemo(page);
});
const threadPane = (page: Page) => page.getByRole("complementary", { name: "Thread", exact: true });
const roomLog = (page: Page) =>
  page.locator(".chat-room").getByRole("log", { name: "Messages", exact: true });

/** Opens the thread of a message in the room from its actions menu. */
async function openThread(page: Page, text: string) {
  const message = roomLog(page).getByRole("article").filter({ hasText: text });
  await message.hover();
  await message.getByRole("button", { name: "Message actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Reply in thread", exact: true }).click();
  await expect(threadPane(page)).toBeVisible();
  return threadPane(page);
}
async function reply(page: Page, text: string) {
  const pane = threadPane(page);
  const field = pane.getByRole("textbox", { name: "Reply", exact: true });
  await field.fill(text);
  await field.press("Enter");
  const sent = pane.getByRole("article").filter({ hasText: text });
  await expect(sent).toBeVisible();
  await expect(sent.getByText("Sending…", { exact: true })).toBeHidden();
  return sent;
}

test("Reply in thread opens the thread at its own address with the reply field focused", async ({
  page,
}) => {
  await createRoom(page, "Thread room");
  const roomUrl = page.url();
  await send(page, "Lunch on Friday?");
  const pane = await openThread(page, "Lunch on Friday?");
  await expect(page).toHaveURL(
    new RegExp(`^${roomUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/t/[^/?]+$`),
  );
  await expect(pane.getByRole("article").filter({ hasText: "Lunch on Friday?" })).toBeVisible();
  await expect(pane.getByText("No replies yet.", { exact: true })).toBeVisible();
  await expect(pane.getByRole("textbox", { name: "Reply", exact: true })).toBeFocused();
});

test("replies appear in the thread and are counted under the first message in the room", async ({
  page,
}) => {
  await createRoom(page, "Thread room");
  await send(page, "Lunch on Friday?");
  const pane = await openThread(page, "Lunch on Friday?");
  await reply(page, "Yes, at noon");
  await expect(pane.getByText("No replies yet.", { exact: true })).toBeHidden();
  await reply(page, "I will book a table");
  // A phone shows the thread in place of the room, so count from the room once it is closed.
  await pane.getByRole("button", { name: "Close thread", exact: true }).click();
  const first = roomLog(page).getByRole("article").filter({ hasText: "Lunch on Friday?" });
  await expect(first.getByRole("button", { name: /^2 replies/ })).toBeVisible();
  await expect(roomLog(page).getByRole("article")).toHaveCount(1);
});

test("the reply count under a message reopens its thread after a reload", async ({ page }) => {
  await createRoom(page, "Thread room");
  const roomUrl = page.url();
  await send(page, "Lunch on Friday?");
  const pane = await openThread(page, "Lunch on Friday?");
  await reply(page, "Yes, at noon");
  await pane.getByRole("button", { name: "Close thread", exact: true }).click();
  await expect(pane).toBeHidden();
  await expect(page).toHaveURL(roomUrl);
  await page.reload();
  await roomLog(page)
    .getByRole("article")
    .filter({ hasText: "Lunch on Friday?" })
    .getByRole("button", { name: /^1 reply/ })
    .click();
  await expect(pane.getByRole("article").filter({ hasText: "Yes, at noon" })).toBeVisible();
});

test("Escape in the reply field closes the thread and returns to the room", async ({ page }) => {
  await createRoom(page, "Thread room");
  const roomUrl = page.url();
  await send(page, "Lunch on Friday?");
  const pane = await openThread(page, "Lunch on Friday?");
  await expect(pane.getByRole("textbox", { name: "Reply", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(pane).toBeHidden();
  await expect(page).toHaveURL(roomUrl);
});

test("a search result for a reply opens the thread it belongs to", async ({ page }) => {
  await createRoom(page, "Thread room");
  await send(page, "Lunch on Friday?");
  await openThread(page, "Lunch on Friday?");
  await reply(page, "Bring the quarterly figures");
  await page.goto("/chat/search?q=quarterly");
  const results = page.getByRole("list", { name: "Search results", exact: true });
  await expect(results.getByRole("link")).toHaveCount(1);
  await results.getByRole("link").click();
  await expect(page).toHaveURL(/\/chat\/r\/[^/?]+\/t\/[^/?]+/);
  await expect(
    threadPane(page).getByRole("article").filter({ hasText: "Bring the quarterly figures" }),
  ).toBeVisible();
});

test("an attached file waits under the draft and the sent message links to it in Drive", async ({
  page,
}) => {
  await createRoom(page, "Files room");
  const composer = page.getByRole("textbox", { name: "Message", exact: true });
  await composer.fill("Minutes attached");
  await page.locator(".chat-composer input[type=file]").setInputFiles({
    name: "minutes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Fictional meeting minutes"),
  });
  // The file sits under the message box; its address is never put in the text.
  await expect(
    page.getByRole("list", { name: "Attached files", exact: true }).getByRole("listitem"),
  ).toContainText("minutes.txt");
  await expect(composer).toHaveValue("Minutes attached");
  await composer.press("Enter");
  const sent = page.getByRole("article").filter({ hasText: "Minutes attached" });
  await expect(sent).toBeVisible();
  await expect(sent.getByText("Sending…", { exact: true })).toBeHidden();
  await expect(sent.getByRole("link", { name: "minutes.txt", exact: true })).toHaveAttribute(
    "href",
    /^\/drive\/p\//,
  );
});

test("the room's creator adds a person, who is then counted as a member", async ({ page }) => {
  await createRoom(page, "People room");
  await expect(page.getByRole("list", { name: "1 member", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add people", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Add people", exact: true });
  const submit = dialog.getByRole("button", { name: "Add people", exact: true });
  await expect(submit).toBeDisabled();
  const picker = dialog.getByRole("combobox", { name: "Add people", exact: true });
  await picker.fill(BOB);
  // The button, not Enter: at phone width the dialog recentres between pointer down and up,
  // and keepPickerFocus keeps the button under the pointer (sst-ig5t).
  await dialog.getByRole("button", { name: "Add person", exact: true }).click();
  await expect(dialog.getByRole("list", { name: "Selected people", exact: true })).toContainText(
    BOB,
  );
  await submit.click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Added 1 person", { exact: true })).toBeVisible();
  await expect(page.getByRole("list", { name: "2 members", exact: true })).toBeVisible();
});

test("a room whose access was never confirmed offers Check access before Add people", async ({
  page,
}) => {
  await createRoom(page, "Unchecked room");
  // The mark an interrupted add leaves behind (chat local state, keyed by account and room).
  await page.evaluate(() => {
    const pod = window.__suiteDemoPod;
    if (!pod) throw new Error("Demo pod fixture is unavailable");
    const webId = `${pod.root}profile/card#me`;
    const room = `${pod.root}chat/rooms/unchecked-room/`;
    localStorage.setItem(
      `solid-suite:chat:v1:access:${JSON.stringify([webId, room])}`,
      JSON.stringify({ v: 1, webId, room, data: true }),
    );
  });
  await page.reload();
  await expect(
    page.getByRole("status").filter({ hasText: "Couldn't confirm who has access to this room." }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Add people", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Add people", exact: true });
  await expect(dialog.getByRole("combobox", { name: "Add people", exact: true })).toBeDisabled();
  await dialog.getByRole("button", { name: "Check access", exact: true }).click();
  await expect(page.getByText("Access now matches the member list", { exact: true })).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Couldn't confirm who has access to this room.")).toHaveCount(0);
  await page.getByRole("button", { name: "Add people", exact: true }).click();
  await expect(dialog.getByRole("combobox", { name: "Add people", exact: true })).toBeEnabled();
  await expect(dialog.getByRole("button", { name: "Check access", exact: true })).toHaveCount(0);
});

test("a room somebody else can still open lets people be added, and offers the check", async ({
  page,
}) => {
  await createRoom(page, "Shared folder room");
  // The mark left when only a folder's sharing still lets somebody in.
  await page.evaluate(() => {
    const pod = window.__suiteDemoPod;
    if (!pod) throw new Error("Demo pod fixture is unavailable");
    const webId = `${pod.root}profile/card#me`;
    const room = `${pod.root}chat/rooms/shared-folder-room/`;
    localStorage.setItem(
      `solid-suite:chat:v1:access:${JSON.stringify([webId, room])}`,
      JSON.stringify({ v: 1, webId, room, data: "elsewhere" }),
    );
  });
  await page.reload();
  await page.getByRole("button", { name: "Add people", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Add people", exact: true });
  await expect(
    dialog.getByText("Someone who isn't a member may still be able to open this room."),
  ).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: "Add people", exact: true })).toBeEnabled();
  await expect(dialog.getByRole("button", { name: "Add people", exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Check access", exact: true }).click();
  await expect(page.getByText("Access now matches the member list", { exact: true })).toBeVisible();
  await expect(dialog).toBeHidden();
});

test("the thread takes the room's place when the details leave no space for both", async ({
  page,
}) => {
  test.skip((page.viewportSize()?.width ?? 0) < 1280, "Details cover the page on narrow screens");
  await createRoom(page, "Thread room");
  await send(page, "Lunch on Friday?");
  const pane = await openThread(page, "Lunch on Friday?");
  await expect(roomLog(page)).toBeVisible();
  await page.getByRole("button", { name: "Toggle details pane", exact: true }).click();
  await expect(roomLog(page)).toBeHidden();
  await expect(pane).toBeVisible();
  await page.getByRole("button", { name: "Close details", exact: true }).click();
  await expect(roomLog(page)).toBeVisible();
});

test("opening and closing a thread keeps the place someone was reading at", async ({ page }) => {
  await createRoom(page, "Long room");
  for (let number = 1; number <= 24; number += 1) await send(page, `Note ${number}`);
  const log = roomLog(page);
  const note = log.getByRole("article").filter({ hasText: /Note 3(?!\d)/ });
  await note.scrollIntoViewIfNeeded();
  const pane = await openThread(page, "Note 3");
  await pane.getByRole("button", { name: "Close thread", exact: true }).click();
  await expect(pane).toBeHidden();
  // The room used to be mounted again, which went back to the latest message.
  await expect(note).toBeInViewport();
  await expect(page.getByRole("button", { name: "Jump to latest", exact: true })).toBeVisible();
});
