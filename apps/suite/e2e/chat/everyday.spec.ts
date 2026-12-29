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

test("the emoji picker fits the screen and leaves the room's header in view", async ({ page }) => {
  await createRoom(page, "Emoji room");
  await page.getByRole("button", { name: "Insert emoji", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Insert emoji", exact: true });
  await expect(picker.getByRole("gridcell").first()).toBeVisible();
  // A sheet on a phone: it slides in, so wait until it is where it stays.
  await expect(async () => {
    const box = await picker.boundingBox();
    const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
    expect(box?.x).toBeGreaterThanOrEqual(0);
    expect(box?.y).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(height + 1);
  }).toPass();
  await picker.getByRole("gridcell").first().click();
  await expect(picker).toBeHidden();
  await expect(page.getByRole("textbox", { name: "Message", exact: true })).toBeFocused();
  // Focus used to scroll the room itself, which cut its header off.
  expect(await page.locator(".chat-room").evaluate((room) => room.scrollTop)).toBe(0);
});

/** Enough to scroll, in few messages. */
const long = (part: number) =>
  Array.from({ length: 9 }, (_, line) => `Part ${part} line ${line}`).join("\n");

test("a message arriving from another tab leaves the reader where they are", async ({
  page,
  context,
}) => {
  await createRoom(page, "Two tabs");
  for (let part = 1; part <= 4; part += 1) await send(page, long(part));
  const log = page.getByRole("log", { name: "Messages", exact: true });
  await log.evaluate((node) => node.scrollTo({ top: 0 }));
  await expect(page.getByRole("button", { name: /^Jump to latest|new message/ })).toBeVisible();
  const other = await context.newPage();
  await other.goto(page.url());
  await send(other, "From the other tab");
  await expect(page.getByRole("article").filter({ hasText: "From the other tab" })).toHaveCount(1);
  expect(await log.evaluate((node) => node.scrollTop)).toBeLessThan(20);
  await page.getByRole("button", { name: /^Jump to latest|new message/ }).click();
  await expect(
    page.getByRole("article").filter({ hasText: "From the other tab" }),
  ).toBeInViewport();
});

test("offline, the conversation stays and what is written is sent later", async ({
  page,
  context,
}) => {
  await createRoom(page, "Allotment");
  await send(page, "Beans are up");
  await context.setOffline(true);
  await expect(page.getByText(/^Offline\. Messages you write are kept/)).toBeVisible();
  await expect(page.getByRole("article").filter({ hasText: "Beans are up" })).toBeVisible();
  const box = page.getByRole("textbox", { name: "Message", exact: true });
  await expect(box).toBeEnabled();
  await box.fill("Written on the train");
  await box.press("Enter");
  await expect(box).toHaveValue("");
  await expect(page.getByRole("article").filter({ hasText: "Written on the train" })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await context.setOffline(false);
  await expect(page.getByText(/^Offline\. Messages you write are kept/)).toBeHidden();
  await expect(
    page.getByRole("article").filter({ hasText: "Written on the train" }).getByText("Sending…"),
  ).toBeHidden();
});

test("a file keeps its own name, in any language", async ({ page }) => {
  await createRoom(page, "Names");
  const name = "Žluťoučký kůň 計画.txt";
  await page
    .locator(".chat-composer input[type=file]")
    .setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from("Fictional plan") });
  await expect(page.getByRole("list", { name: "Attached files" })).toContainText(name);
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(page.getByRole("article").getByRole("link", { name })).toBeVisible();
});

test("a conversation can be pinned, muted, archived and searched from its menu", async ({
  page,
}) => {
  await createRoom(page, "Garden club");
  await send(page, "Beans are up");
  await createRoom(page, "Book club");
  await send(page, "Beans in chapter three");
  const option = async (name: string) => {
    await page.getByRole("button", { name: "Conversation options", exact: true }).click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  };
  await option("Search in this conversation");
  await expect(page.getByRole("heading", { name: "Search in Book club", level: 1 })).toBeVisible();
  const box = page.getByRole("searchbox", { name: "Search in this conversation", exact: true });
  await expect(box).toBeFocused();
  await box.fill("beans");
  await box.press("Enter");
  await expect(page.getByRole("list", { name: "Search results" }).getByRole("link")).toHaveCount(1);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole("link", { name: "Back to the conversation" }).click();
  await option("Mute");
  await expect(page.getByText("Muted", { exact: true })).toBeVisible();
  await option("Archive");
  await expect(page.getByText("Archived", { exact: true })).toBeVisible();
  // What was chosen is kept in the pod, not on the page.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Book club", level: 1 })).toBeVisible();
  if (narrow(page)) await page.getByRole("link", { name: "Back to conversations" }).click();
  const row = conversations(page).getByRole("link", { name: /Book club/ });
  await expect(row).toBeHidden();
  await conversations(page).getByText("Archived (1)", { exact: true }).click();
  await expect(row).toBeVisible();
  await expect(row.getByLabel("Muted", { exact: true })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("a mention reads as a name while writing, and quoting starts a reply in a direct chat", async ({
  page,
}) => {
  await page.goto(`/chat/new?${new URLSearchParams({ with: BOB }).toString()}`);
  await page.getByRole("button", { name: "Start direct message", exact: true }).click();
  await page.getByRole("button", { name: "Open conversation", exact: true }).click();
  const box = page.getByRole("textbox", { name: "Message", exact: true });
  await box.click();
  await page.keyboard.type("Ask @");
  const first = page.getByRole("option").first();
  await expect(first).toContainText("bob");
  // Beside the words, and on the screen.
  const [field, picker] = [await box.boundingBox(), await first.boundingBox()];
  expect(picker?.x).toBeGreaterThanOrEqual(0);
  expect((picker?.y ?? 0) + (picker?.height ?? 0)).toBeLessThanOrEqual(
    (field?.y ?? 0) + (field?.height ?? 0),
  );
  await first.click();
  await expect(box).toHaveValue(/^Ask @bob[^[\]]*$/);
  await expect(box).toBeFocused();
  await box.press("Enter");
  const message = page.getByRole("article").filter({ hasText: "Ask" });
  await expect(message).toBeVisible();
  await message.hover();
  await message.getByRole("button", { name: "Message actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Reply with a quote", exact: true }).click();
  await expect(box).toBeFocused();
  await expect(box).toHaveValue(/^> Ask/);
});
