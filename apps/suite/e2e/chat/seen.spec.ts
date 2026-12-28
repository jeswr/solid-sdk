// AUTHORED-BY Claude Opus 5.6
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";
import { historySettled } from "../history";

// Read receipts in the demo pod, whose people have read some of the story's messages. Two real
// people on a real server are in e2e/live/chat-live.spec.ts.
test.use({ locale: "en", storageState: { cookies: [], origins: [] } });
test.beforeEach(async ({ page }) => {
  await seedDemoSession(page, { story: true });
});

async function open(page: Page, name: string) {
  await page.goto("/chat");
  await page
    .getByRole("navigation", { name: "Conversations", exact: true })
    .getByRole("link", { name: new RegExp(name) })
    .first()
    .click();
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible({ timeout: 15_000 });
}
async function closeSettings(page: Page) {
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Chat settings" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Chat settings", exact: true })).toBeFocused();
  await historySettled(page);
}
const message = (page: Page, text: string) =>
  page.getByRole("log", { name: "Messages" }).getByRole("article").filter({ hasText: text }).last();
/** Alice's last message there is a reply, in the thread it belongs to. */
async function openTarts(page: Page) {
  await open(page, "Lisbon weekend");
  await page
    .getByRole("button", { name: /^1 reply/ })
    .last()
    .click();
  await expect(page.getByRole("complementary", { name: "Thread" })).toBeVisible();
}
async function messageInfo(page: Page, text: string) {
  const article = message(page, text);
  await article.hover();
  await article.getByRole("button", { name: "Message actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Message info", exact: true }).click();
  return page.getByRole("dialog", { name: "Message info", exact: true });
}
const TARTS = "Tarts are also non-negotiable";
const NOTES = "That was the last thing on their list";

test("your messages say Seen once everyone has read them, and who has not yet", async ({
  page,
}) => {
  await open(page, "Harbour Map");
  await expect(message(page, NOTES).getByText("Seen", { exact: true })).toBeAttached({
    timeout: 15_000,
  });
  // Only one's own messages carry it.
  await expect(message(page, "Labels are done on my side").getByText(/^(Sent|Seen)/)).toHaveCount(
    0,
  );
  await openTarts(page);
  await expect(
    message(page, TARTS).getByText("Sent, seen by 1 of 2", { exact: true }),
  ).toBeAttached({ timeout: 15_000 });

  const dialog = await messageInfo(page, TARTS);
  await expect(dialog.getByRole("region", { name: "Seen by" }).getByRole("listitem")).toHaveText([
    /^.*Bob/,
  ]);
  await expect(
    dialog.getByRole("region", { name: "Not seen yet" }).getByRole("listitem"),
  ).toHaveText([/^.*Maya/]);
  await expect.poll(async () => (await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  // One Escape closes it, and the keyboard is back at the message.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(message(page, TARTS)).toBeFocused();
});

test("a new message is Sent, not Seen", async ({ page }) => {
  await open(page, "Harbour Map");
  const composer = page.getByRole("textbox", { name: "Message", exact: true });
  await composer.fill("Looking at the labels now");
  await composer.press("Enter");
  await expect(
    message(page, "Looking at the labels now").getByText("Sent", { exact: true }),
  ).toBeAttached({ timeout: 15_000 });
});

test("with read receipts off, nobody's reading shows, here or after a reload", async ({ page }) => {
  await page.goto("/chat");
  const settings = page.getByRole("button", { name: "Chat settings", exact: true });
  await settings.click();
  const receipts = page.getByRole("switch", { name: "Read receipts", exact: true });
  // Shown once the pod has said how it is set.
  await expect(receipts).toBeChecked({ timeout: 15_000 });
  await receipts.click();
  await expect(receipts).not.toBeChecked();
  await expect(receipts).toHaveAccessibleDescription(
    "Nobody sees what you've read, and you don't see what they've read.",
  );
  await expect.poll(async () => (await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await closeSettings(page);
  await open(page, "Harbour Map");
  await expect(message(page, NOTES).getByText("Sent", { exact: true })).toBeAttached({
    timeout: 15_000,
  });
  await expect(page.getByText("Seen", { exact: true })).toHaveCount(0);
  await page.reload();
  await expect(message(page, NOTES).getByText("Sent", { exact: true })).toBeAttached({
    timeout: 15_000,
  });

  await page.goto("/chat");
  await settings.click();
  await expect(receipts).not.toBeChecked();
  await receipts.click();
  await expect(receipts).toBeChecked();
  await closeSettings(page);
  await open(page, "Harbour Map");
  await expect(message(page, NOTES).getByText("Seen", { exact: true })).toBeAttached({
    timeout: 15_000,
  });
});

test("Message info fits a small phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await openTarts(page);
  const dialog = await messageInfo(page, TARTS);
  await expect(dialog).toBeVisible();
  const { width, scrollWidth } = await dialog.evaluate((node) => ({
    width: node.clientWidth,
    scrollWidth: node.scrollWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(width);
  await expect.poll(async () => (await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});
