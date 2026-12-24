// AUTHORED-BY Claude Opus 5.6
import { expect, type Page, test } from "@playwright/test";
import { createRoom, resetChatDemo, send } from "./helpers";

// Where the keyboard is after each step, what stays usable without a connection, and a long
// conversation read backwards. These need a real browser: layout, history and the network.
test.use({ locale: "en-GB" });
test.beforeEach(async ({ page }) => {
  await resetChatDemo(page);
});
const narrow = (page: Page) => (page.viewportSize()?.width ?? 1280) < 1024;
const field = (page: Page, name = "Message") => page.getByRole("textbox", { name, exact: true });
const timeline = (page: Page) => page.locator(".chat-room .chat-timeline");
async function choose(page: Page, text: string, item: string) {
  const article = page.getByRole("article").filter({ hasText: text });
  await article.hover();
  await article.getByRole("button", { name: "Message actions", exact: true }).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}
async function toConversation(page: Page, name: string) {
  if (narrow(page)) await page.getByRole("link", { name: "Back to conversations" }).click();
  await page.locator(".chat-room-link", { hasText: name }).click();
  await expect(page.getByRole("heading", { name, level: 1, exact: true })).toBeVisible();
}

test("editing, deleting and a thread each leave the keyboard where the reader was", async ({
  page,
}) => {
  await createRoom(page, "Garden club");
  await send(page, "Beans are up");
  await send(page, "Peas are not");
  await choose(page, "Beans are up", "Edit");
  await expect(field(page, "Edit message")).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.type(" today");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Beans are up today", { exact: true })).toBeVisible();
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue("");

  await choose(page, "Beans are up", "Reply in thread");
  await field(page, "Reply").fill("Lovely");
  await field(page, "Reply").press("Enter");
  await expect(page.locator(".chat-thread").getByText("Lovely", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Close thread", exact: true }).click();
  await expect(page.locator(".chat-thread-summary")).toBeFocused();

  await choose(page, "Peas are not", "Delete");
  await page.getByRole("button", { name: "Delete message", exact: true }).click();
  await expect(page.getByRole("article").filter({ hasText: "Message deleted" })).toBeFocused();
});

test("another conversation opens without a connection, and what is written there is sent later", async ({
  page,
  context,
}) => {
  await createRoom(page, "Garden club");
  await send(page, "Beans are up");
  await createRoom(page, "Book club");
  await send(page, "Chapter three next");
  await context.setOffline(true);
  await expect(page.getByText(/^Offline\. Messages you write/)).toBeVisible();
  // The list and the way back to it stay in Chat: no page is asked for.
  await toConversation(page, "Garden club");
  await field(page).fill("Written on the train");
  await field(page).press("Enter");
  const written = page.getByRole("article").filter({ hasText: "Written on the train" });
  await expect(written).toContainText("Sending…");
  await toConversation(page, "Book club");
  await expect(page.getByRole("article").filter({ hasText: "Chapter three next" })).toBeVisible();
  await context.setOffline(false);
  await toConversation(page, "Garden club");
  await expect(written).toBeVisible();
  await expect(written).not.toContainText("Sending…");
});

test("archiving can be undone, and Back returns to the conversation before", async ({ page }) => {
  await createRoom(page, "Garden club");
  await createRoom(page, "Book club");
  await toConversation(page, "Garden club");
  await toConversation(page, "Book club");
  await page.goBack();
  if (narrow(page)) await page.goBack();
  await expect(page.getByRole("heading", { name: "Garden club", level: 1 })).toBeVisible();
  await page.getByRole("button", { name: "Conversation options" }).click();
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await page.getByRole("button", { name: "Conversation options" }).click();
  await expect(page.getByRole("menuitem", { name: "Archive", exact: true })).toBeVisible();
});

test("a long conversation goes on loading upwards and keeps the reader's place", async ({
  page,
}) => {
  await createRoom(page, "Garden club");
  await seedDays(page, 40);
  await page.reload();
  await expect(page.getByText("Day 40, note 6", { exact: true })).toBeVisible();
  const node = timeline(page);
  // Up with the wheel, as a reader does; what is on screen must never be swapped for another day.
  await node.hover();
  for (let turn = 0; turn < 60; turn++) {
    const before = await node.evaluate((element) => element.scrollTop);
    if (before === 0 && (await page.getByText("Day 1, note 1", { exact: true }).count())) break;
    await node.evaluate((element) => element.scrollBy(0, -500));
    await page.waitForTimeout(80);
  }
  await expect(page.getByText("Day 1, note 1", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /Jump to latest|new message/ }).click();
  await expect(page.getByText("Day 40, note 6", { exact: true })).toBeInViewport();
});

/** Six notes a day for so many days up to yesterday, in one's own part of the open room. */
async function seedDays(page: Page, days: number) {
  await page.waitForFunction(() => window.__suiteDemoPod !== undefined);
  await page.evaluate(async (days) => {
    const pod = window.__suiteDemoPod;
    if (!pod) throw new Error("Demo pod fixture is unavailable");
    const room = `${pod.root}chat/rooms/garden-club/`;
    const me = `${pod.root}profile/card#me`;
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(me));
    const member = [...new Uint8Array(hash)]
      .slice(0, 16)
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
    const as = "https://www.w3.org/ns/activitystreams#";
    const index = await (await pod.fetch(`${room}index.ttl`)).text();
    const created = new Date(Date.now() - (days + 2) * 864e5).toISOString();
    const put = async (url: string, body: string) => {
      const answer = await pod.fetch(url, {
        method: "PUT",
        headers: { "content-type": "text/turtle" },
        body,
      });
      if (!answer.ok) throw new Error(`${url} ${answer.status}`);
    };
    // The room is as old as its messages.
    await put(`${room}index.ttl`, index.replace(/"\d{4}-\d\d-\d\dT[^"]+"/, `"${created}"`));
    for (let day = 1; day <= days; day++) {
      const at = new Date(Date.now() - (days + 1 - day) * 864e5);
      const url = `${room}members/${member}/${at.toISOString().slice(0, 10).replaceAll("-", "/")}.ttl`;
      const notes = Array.from({ length: 6 }, (_, n) => {
        const published = new Date(at.setUTCHours(9, n * 7, 0, 0)).toISOString();
        return `<${url}#n${n}> a <${as}Note>; <${as}content> "Day ${day}, note ${n + 1}"; <${as}mediaType> "text/plain"; <${as}attributedTo> <${me}>; <${as}published> "${published}"^^<http://www.w3.org/2001/XMLSchema#dateTime>; <${as}context> <${room}index.ttl#it>.`;
      });
      await put(url, notes.join("\n"));
    }
  }, days);
}

// The list and a conversation replace each other on a phone, and the focus was lost each time.
test("the keyboard follows into a conversation and back to its row", async ({ page }) => {
  test.skip(!narrow(page), "Beside each other on a wide screen, nothing is replaced");
  await createRoom(page, "Garden club");
  await page.getByRole("link", { name: "Back to conversations" }).click();
  const row = page.getByRole("main").getByRole("link", { name: /^Garden club/ });
  await expect(row).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    page.locator(".chat-room-header").getByRole("button", { name: "Garden club", exact: true }),
  ).toBeFocused();
});
