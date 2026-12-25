// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, type Request, test } from "@playwright/test";
import { encodeRef } from "../../src/lib/refs";
import { seedDemoSession } from "../demo-session";

// Rooms in other pods, blocking and reporting, in the demo pod. Two real accounts on a real server
// are in e2e/live/journeys.spec.ts.
test.use({ locale: "en", storageState: { cookies: [], origins: [] } });
test.beforeEach(async ({ page }, { title }) => {
  // The demo's own story has the other people's messages.
  await seedDemoSession(page, { story: !title.startsWith("a room in another pod") });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => sessionStorage.setItem("chat-test-clipboard", text),
      },
    });
  });
});

const violations = async (page: Page) =>
  (await new AxeBuilder({ page }).analyze()).violations.map(({ id, nodes }) => [
    id,
    nodes.map(({ html }) => html),
  ]);
const LAVENDER = "The lavender is ready. North border on Saturday?";
async function openLantern(page: Page) {
  await page.goto("/chat");
  await page
    .getByRole("navigation", { name: "Conversations", exact: true })
    .getByRole("link", { name: /Little Lantern/ })
    .click();
  await expect(page.getByRole("heading", { name: "Little Lantern", level: 1 })).toBeVisible({
    timeout: 15_000,
  });
}
async function messageMenu(page: Page, text: string, item: RegExp) {
  const article = page.getByRole("article").filter({ hasText: text }).last();
  await article.hover();
  await article.getByRole("button", { name: "Message actions", exact: true }).click();
  await page.getByRole("menuitem", { name: item }).click();
}

test("a blocked person's messages collapse, can be shown one at a time, and come back", async ({
  page,
}) => {
  await openLantern(page);
  await expect(page.getByRole("article").filter({ hasText: LAVENDER })).toBeVisible();
  await messageMenu(page, LAVENDER, /^Block /);
  const ask = page.getByRole("alertdialog");
  await expect(ask).toContainText(/Block Dana/);
  expect(await violations(page)).toEqual([]);
  await ask.getByRole("button", { name: /^Block/ }).click();
  await expect(ask).toBeHidden();
  const collapsed = page.getByText("Message from someone you blocked", { exact: true });
  await expect(collapsed).toHaveCount(2);
  await expect(page.getByText(LAVENDER, { exact: true })).toHaveCount(0);
  expect(await violations(page)).toEqual([]);
  await page
    .getByRole("article")
    .filter({ hasText: "Message from someone you blocked" })
    .last()
    .getByRole("button", { name: /Show/ })
    .click();
  await expect(page.getByRole("article").filter({ hasText: LAVENDER })).toBeVisible();

  // The block is in the pod: it survives a reload, and the list is where it is undone.
  await page.reload();
  await expect(collapsed).toHaveCount(2);
  await page.goto("/chat");
  await page.getByRole("button", { name: "Chat settings", exact: true }).click();
  await page.getByRole("button", { name: "Blocked people (1)", exact: true }).click();
  const people = page.getByRole("dialog", { name: "Blocked people", exact: true });
  // The page's title arrives just after its content, and Next replaces its element once more.
  await expect(page).toHaveTitle(/Chat/);
  await expect.poll(() => violations(page)).toEqual([]);
  await people.getByRole("button", { name: /^Unblock Dana/ }).click();
  await expect(people.getByRole("button", { name: /^Unblock/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(people).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Chat settings", exact: true })).toBeHidden();
  await openLantern(page);
  await expect(page.getByRole("article").filter({ hasText: LAVENDER })).toBeVisible();
  await expect(collapsed).toHaveCount(0);
});

test("blocking someone takes the conversation with them out of the list", async ({ page }) => {
  const list = page.getByRole("navigation", { name: "Conversations", exact: true });
  await page.goto("/chat");
  await list.getByRole("link", { name: /Carol/ }).first().click();
  await messageMenu(page, "Lunch on Sunday?", /^Block /);
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: /^Block/ })
    .click();
  await page.goto("/chat");
  await page.getByRole("button", { name: "Chat settings", exact: true }).click();
  await expect(page.getByRole("button", { name: "Blocked people (1)" })).toBeVisible();
  await page.keyboard.press("Escape");
  // The rooms Carol shares with others stay, but nothing previews what she said.
  await expect(list.getByRole("link", { name: /Lunch on Sunday/ })).toHaveCount(0);
  await expect(list.getByRole("link", { name: /Lisbon weekend/ })).toBeVisible();
});

test("a report in your own conversation says what you can do and can be copied", async ({
  page,
}) => {
  await openLantern(page);
  await messageMenu(page, LAVENDER, /^Report message/);
  const dialog = page.getByRole("dialog", { name: "Report message", exact: true });
  await expect(dialog).toContainText("You run this conversation");
  await expect(dialog.getByRole("button", { name: "Send report" })).toHaveCount(0);
  expect(await violations(page)).toEqual([]);
  await dialog.getByRole("radio").first().check();
  await dialog.getByRole("textbox", { name: "Note (optional)" }).fill("Third time this week");
  await dialog.getByRole("button", { name: "Copy report" }).click();
  await expect
    .poll(() => page.evaluate(() => sessionStorage.getItem("chat-test-clipboard")))
    .toMatch(/Third time this week/);
  const copied = await page.evaluate(() => sessionStorage.getItem("chat-test-clipboard"));
  expect(copied).toContain(LAVENDER);
  expect(copied).toContain("/chat/");
});

test("a room in another pod names its host and is asked nothing", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (request: Request) => {
    if (new URL(request.url()).hostname === "pod.elsewhere.example") asked.push(request.url());
  });
  const room = "https://pod.elsewhere.example/bob/chat/rooms/walking-club/";
  await page.goto(`/chat/r/${encodeRef(room)}`);
  await expect(
    page.getByRole("heading", { name: "Open a conversation in another pod?", level: 1 }),
  ).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("pod.elsewhere.example").first()).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await page.getByRole("link", { name: "Not now", exact: true }).click();
  await expect(page).toHaveURL(/\/chat$/);
  expect(asked).toEqual([]);
});
